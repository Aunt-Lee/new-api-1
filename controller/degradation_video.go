package controller

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
	"mime/multipart"
	"net/http"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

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
	// degradationVideoMaxCount is the number of cells shown on the pricing
	// page. Uploads beyond this count evict the oldest video (lowest id).
	degradationVideoMaxCount = 4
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

// degradationVideoAllowedExts is the reverse lookup used when scanning disk.
var degradationVideoAllowedExts = map[string]bool{
	".mp4":  true,
	".webm": true,
	".mov":  true,
	".m4v":  true,
}

// degradationVideoMu serializes the filesystem mutations (evict + rename, and
// delete) so concurrent uploads can never both think there is a free slot,
// and an upload racing a delete cannot resurrect a removed video. Reads stay
// lock-free: rename is atomic and listDegradationVideos tolerates a brief
// transition window.
var degradationVideoMu sync.Mutex

// degradationVideoEntry is one stored video. ID is monotonic: a larger ID was
// uploaded later, which is what defines the on-page order (oldest cell first).
type degradationVideoEntry struct {
	ID      int64
	Path    string
	ModTime time.Time
	Size    int64
}

// version is a cache-busting token derived from the file itself, so an
// immutable CDN cache is invalidated the moment a file is replaced.
func (e degradationVideoEntry) version() string {
	return strconv.FormatInt(e.ModTime.UnixMilli(), 10) + "-" +
		strconv.FormatInt(e.Size, 10)
}

func degradationVideoDir() string {
	if dir := strings.TrimSpace(os.Getenv(degradationVideoDirEnv)); dir != "" {
		return dir
	}
	return degradationVideoDirDefault
}

// parseDegradationVideoID accepts exactly two filename shapes:
//
//	claude-max.mp4          -> id 0 (legacy single-video layout, kept readable)
//	claude-max-000003.mp4   -> id 3 (current multi-video layout)
//
// Anything else (temp files, injected names, other extensions) is ignored.
func parseDegradationVideoID(name string) (int64, bool) {
	ext := filepath.Ext(name)
	if !degradationVideoAllowedExts[ext] {
		return 0, false
	}
	stem := strings.TrimSuffix(name, ext)
	if stem == degradationVideoBaseName {
		return 0, true // legacy file, oldest possible
	}
	prefix := degradationVideoBaseName + "-"
	if !strings.HasPrefix(stem, prefix) {
		return 0, false
	}
	digits := strings.TrimPrefix(stem, prefix)
	if digits == "" {
		return 0, false
	}
	id, err := strconv.ParseInt(digits, 10, 64)
	if err != nil || id <= 0 {
		return 0, false
	}
	return id, true
}

// listDegradationVideos returns all stored videos ordered oldest first.
func listDegradationVideos() ([]degradationVideoEntry, error) {
	dir := degradationVideoDir()
	entries, err := os.ReadDir(dir)
	if err != nil {
		if os.IsNotExist(err) {
			return nil, nil
		}
		return nil, err
	}
	out := make([]degradationVideoEntry, 0, len(entries))
	for _, entry := range entries {
		if entry.IsDir() {
			continue
		}
		name := entry.Name()
		if strings.HasPrefix(name, ".") {
			continue // in-progress temp files
		}
		id, ok := parseDegradationVideoID(name)
		if !ok {
			continue
		}
		info, err := entry.Info()
		if err != nil || !info.Mode().IsRegular() {
			continue
		}
		out = append(out, degradationVideoEntry{
			ID:      id,
			Path:    filepath.Join(dir, name),
			ModTime: info.ModTime(),
			Size:    info.Size(),
		})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ID < out[j].ID })
	return out, nil
}

// UploadDegradationVideo appends one video to the rotating gallery. The
// multipart field name is "file". When the gallery is full the oldest video
// (lowest id) is removed first. The file is streamed to a temporary file and
// atomically renamed, so a failed upload never leaves a half-written video.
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

	existing, listErr := listDegradationVideos()
	if listErr != nil {
		c.JSON(http.StatusInternalServerError, gin.H{
			"success": false,
			"message": listErr.Error(),
		})
		return
	}
	if len(existing) >= degradationVideoMaxCount {
		// Evaluations are oldest-first, so index 0 is the one to evict.
		_ = os.Remove(existing[0].Path)
	}
	nextID := int64(1)
	if len(existing) > 0 {
		nextID = existing[len(existing)-1].ID + 1
	}
	target := filepath.Join(dir, fmt.Sprintf("%s-%06d%s", degradationVideoBaseName, nextID, ext))
	if err := os.Rename(tmpName, target); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{
			"success": false,
			"message": err.Error(),
		})
		return
	}

	common.SysLog("degradation video: added " + target)
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "video uploaded",
		"data":    gin.H{"id": nextID},
	})
}

// GetDegradationVideo serves one stored video to the public pricing page.
// With no ?id it serves the newest video for backward compatibility with the
// previous single-video frontend. http.ServeFile implements HTTP Range /
// If-Range / If-Modified-Since, which native players need for seeking, and
// derives Content-Type from the validated extension.
func GetDegradationVideo(c *gin.Context) {
	videos, _ := listDegradationVideos()
	var path string
	if raw := c.Query("id"); raw != "" {
		id, err := strconv.ParseInt(raw, 10, 64)
		if err != nil || id < 0 {
			c.Header("Cache-Control", "no-store")
			c.AbortWithStatus(http.StatusNotFound)
			return
		}
		for _, v := range videos {
			if v.ID == id {
				path = v.Path
				break
			}
		}
	} else if len(videos) > 0 {
		path = videos[len(videos)-1].Path
	}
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

// GetDegradationVideoMeta returns the current gallery plus cache-busting
// versions. `videos` is ordered oldest-first and maps directly onto the
// pricing page's four cells. The flat `exists`/`version` fields are kept so an
// older cached frontend still works during a rolling deploy.
func GetDegradationVideoMeta(c *gin.Context) {
	videos, _ := listDegradationVideos()
	items := make([]gin.H, 0, len(videos))
	for _, v := range videos {
		items = append(items, gin.H{
			"id":      v.ID,
			"version": v.version(),
		})
	}
	data := gin.H{"videos": items, "exists": len(videos) > 0, "version": ""}
	if len(videos) > 0 {
		data["version"] = videos[len(videos)-1].version()
	}
	c.Header("Cache-Control", "no-store")
	c.JSON(http.StatusOK, gin.H{"success": true, "data": data})
}

// DeleteDegradationVideo removes either one video ({"id": N}) or every video
// ({"all": true}, or an empty body for backward compatibility with the former
// single-video delete endpoint). Returns 404 when nothing was removed.
func DeleteDegradationVideo(c *gin.Context) {
	var req struct {
		ID  *int64 `json:"id"`
		All bool   `json:"all"`
	}
	if body, err := io.ReadAll(c.Request.Body); err == nil && len(body) > 0 {
		// A malformed body is treated as "delete all" to preserve the old
		// endpoint's forgiving behaviour.
		_ = json.Unmarshal(body, &req)
	}

	degradationVideoMu.Lock()
	defer degradationVideoMu.Unlock()

	videos, err := listDegradationVideos()
	if err != nil || len(videos) == 0 {
		c.JSON(http.StatusNotFound, gin.H{
			"success": false,
			"message": "no video to delete",
		})
		return
	}
	removed := false
	if req.ID != nil {
		for _, v := range videos {
			if v.ID == *req.ID && os.Remove(v.Path) == nil {
				removed = true
			}
		}
	} else {
		for _, v := range videos {
			if os.Remove(v.Path) == nil {
				removed = true
			}
		}
	}
	if !removed {
		c.JSON(http.StatusNotFound, gin.H{
			"success": false,
			"message": "no video to delete",
		})
		return
	}
	common.SysLog("degradation video: deleted")
	c.JSON(http.StatusOK, gin.H{"success": true, "message": "video deleted"})
}
