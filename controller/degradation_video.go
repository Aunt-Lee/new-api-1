package controller

import (
	"errors"
	"io"
	"mime"
	"mime/multipart"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"

	"github.com/QuantumNous/new-api/common"
	"github.com/gin-gonic/gin"
)

const (
	// degradationVideoDirEnv overrides the storage root for local testing. The
	// default lives under /data, which is a persistent bind mount in production.
	degradationVideoDirEnv     = "DEGRADATION_VIDEO_DIR"
	degradationVideoDirDefault = "/data/degradation-video"
	// degradationVideoBaseName is fixed: client-supplied filenames are never
	// used, so an upload cannot write outside the storage directory.
	degradationVideoBaseName = "claude-max"
	degradationVideoMaxBytes = 200 << 20 // 200 MiB
)

// degradationVideoExtensions maps a validated upload MIME type to the single
// on-disk extension we store. The extension comes from the MIME type, not from
// the client filename, and every candidate is a fixed, safe relative path.
var degradationVideoExtensions = map[string]string{
	"video/mp4":       ".mp4",
	"video/webm":      ".webm",
	"video/quicktime": ".mov",
	"video/x-m4v":     ".m4v",
}

// degradationVideoCandidateExtensions is the lookup order for "the one" stored
// video. Newest-by-modtime wins, which also covers the brief window during a
// replacement when the new file exists but an older variant is not yet removed.
var degradationVideoCandidateExtensions = []string{".mp4", ".webm", ".mov", ".m4v"}

// degradationVideoMu serializes the filesystem mutations (rename + removing
// old variants, and delete) so two concurrent cross-format uploads cannot
// interleave and leave zero videos on disk. Read paths stay lock-free: rename
// is atomic and findDegradationVideo picks the newest variant by modtime.
var degradationVideoMu sync.Mutex

// degradationVideoDir returns the configured storage directory.
func degradationVideoDir() string {
	if dir := strings.TrimSpace(os.Getenv(degradationVideoDirEnv)); dir != "" {
		return dir
	}
	return degradationVideoDirDefault
}

// findDegradationVideo returns the path and file info of the currently stored
// video, or an empty path and nil info when none has been uploaded.
func findDegradationVideo() (string, os.FileInfo) {
	dir := degradationVideoDir()
	var path string
	var info os.FileInfo
	for _, ext := range degradationVideoCandidateExtensions {
		candidate := filepath.Join(dir, degradationVideoBaseName+ext)
		stat, err := os.Stat(candidate)
		if err != nil || !stat.Mode().IsRegular() {
			continue
		}
		if info == nil || stat.ModTime().After(info.ModTime()) {
			path, info = candidate, stat
		}
	}
	return path, info
}

// UploadDegradationVideo replaces the single public demo video shown on the
// pricing page. The multipart field name is "file". The file is streamed to a
// temporary file and atomically renamed, so a failed upload never leaves a
// half-written video behind.
func UploadDegradationVideo(c *gin.Context) {
	// Stream the part straight to our temporary file instead of FormFile,
	// which buffers up to 32 MiB in memory and spills larger uploads to the OS
	// temp directory. A 200 MiB video should only touch the storage volume.
	multipartReader, err := c.Request.MultipartReader()
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{
			"success": false,
			"message": "expected multipart/form-data",
		})
		return
	}

	var filePart *multipart.Part
	for {
		part, err := multipartReader.NextPart()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			c.JSON(http.StatusBadRequest, gin.H{
				"success": false,
				"message": "invalid multipart body",
			})
			return
		}
		if part.FormName() == "file" {
			filePart = part
			break
		}
		_ = part.Close()
	}
	if filePart == nil {
		c.JSON(http.StatusBadRequest, gin.H{
			"success": false,
			"message": "missing video file",
		})
		return
	}
	defer filePart.Close()

	mediaType, _, err := mime.ParseMediaType(filePart.Header.Get("Content-Type"))
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{
			"success": false,
			"message": "invalid video content type",
		})
		return
	}
	ext, ok := degradationVideoExtensions[mediaType]
	if !ok {
		c.JSON(http.StatusBadRequest, gin.H{
			"success": false,
			"message": "unsupported video format",
		})
		return
	}

	dir := degradationVideoDir()
	if err := os.MkdirAll(dir, 0o755); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{
			"success": false,
			"message": err.Error(),
		})
		return
	}

	tmp, err := os.CreateTemp(dir, "."+degradationVideoBaseName+"-*.tmp")
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{
			"success": false,
			"message": err.Error(),
		})
		return
	}
	tmpName := tmp.Name()
	defer func() { _ = os.Remove(tmpName) }()

	written, err := io.Copy(tmp, io.LimitReader(filePart, degradationVideoMaxBytes+1))
	if closeErr := tmp.Close(); err == nil {
		err = closeErr
	}
	if err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{
			"success": false,
			"message": err.Error(),
		})
		return
	}
	if written > degradationVideoMaxBytes {
		c.JSON(http.StatusRequestEntityTooLarge, gin.H{
			"success": false,
			"message": "video exceeds 200 MB",
		})
		return
	}

	// Only the filesystem mutations are serialized. Reading the multipart
	// stream and writing the temp file above stay outside the critical section.
	degradationVideoMu.Lock()
	defer degradationVideoMu.Unlock()

	target := filepath.Join(dir, degradationVideoBaseName+ext)
	if err := os.Rename(tmpName, target); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{
			"success": false,
			"message": err.Error(),
		})
		return
	}

	// Old variants are best-effort removals: the renamed file is authoritative.
	for _, other := range degradationVideoCandidateExtensions {
		if other == ext {
			continue
		}
		_ = os.Remove(filepath.Join(dir, degradationVideoBaseName+other))
	}

	common.SysLog("degradation video: replaced " + target)
	c.JSON(http.StatusOK, gin.H{"success": true, "message": "video uploaded"})
}

// GetDegradationVideo serves the current video to the public pricing page.
// http.ServeFile implements HTTP Range / If-Range / If-Modified-Since, which is
// required for seeking, and derives Content-Type from the validated extension.
func GetDegradationVideo(c *gin.Context) {
	path, _ := findDegradationVideo()
	if path == "" {
		c.Header("Cache-Control", "no-store")
		c.AbortWithStatus(http.StatusNotFound)
		return
	}
	// The frontend always appends ?v=<version>, so a long immutable cache is
	// safe: a new upload produces a new URL and bypasses the cached response.
	c.Header("Cache-Control", "public, max-age=31536000, immutable")
	http.ServeFile(c.Writer, c.Request, path)
}

// GetDegradationVideoMeta lets the public page decide whether to render the
// player or an empty state, and supplies a cache-busting version (modtime + size).
func GetDegradationVideoMeta(c *gin.Context) {
	_, info := findDegradationVideo()
	data := gin.H{"exists": false, "version": ""}
	if info != nil {
		// Mix in the size so two replacements inside the same millisecond
		// still produce a different cache-busting URL for immutable caching.
		data = gin.H{
			"exists": true,
			"version": strconv.FormatInt(info.ModTime().UnixMilli(), 10) + "-" +
				strconv.FormatInt(info.Size(), 10),
		}
	}
	c.Header("Cache-Control", "no-store")
	c.JSON(http.StatusOK, gin.H{"success": true, "data": data})
}

// DeleteDegradationVideo removes the stored video so the pricing page falls
// back to its empty state. Deleting when nothing is stored is a 404.
func DeleteDegradationVideo(c *gin.Context) {
	degradationVideoMu.Lock()
	dir := degradationVideoDir()
	removed := false
	for _, ext := range degradationVideoCandidateExtensions {
		if err := os.Remove(filepath.Join(dir, degradationVideoBaseName+ext)); err == nil {
			removed = true
		}
	}
	degradationVideoMu.Unlock()

	if !removed {
		c.JSON(http.StatusNotFound, gin.H{
			"success": false,
			"message": "no video to delete",
		})
		return
	}
	common.SysLog("degradation video: removed")
	c.JSON(http.StatusOK, gin.H{"success": true, "message": "video deleted"})
}
