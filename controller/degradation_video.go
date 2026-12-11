package controller

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"mime"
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
	// degradationPosterMaxBytes caps the browser-generated cover image. A
	// JPEG first frame at 480px is well under this; the cap only stops abuse.
	degradationPosterMaxBytes = 5 << 20 // 5 MiB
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

// degradationPosterExtensions maps a cover-image MIME type to its extension.
var degradationPosterExtensions = map[string]string{
	"image/jpeg": ".jpg",
	"image/png":  ".png",
	"image/webp": ".webp",
}

// degradationPosterExtOrder is the lookup order when scanning for a cover.
var degradationPosterExtOrder = []string{".jpg", ".png", ".webp"}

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

func degradationVideoBase(dir string, id int64) string {
	return filepath.Join(dir, fmt.Sprintf("%s-%06d", degradationVideoBaseName, id))
}

// degradationPosterPaths lists every possible cover path for a numbered id.
func degradationPosterPaths(dir string, id int64) []string {
	base := degradationVideoBase(dir, id)
	paths := make([]string, 0, len(degradationPosterExtOrder))
	for _, ext := range degradationPosterExtOrder {
		paths = append(paths, base+ext)
	}
	return paths
}

// degradationLegacyPosterPaths lists cover paths for the old unnumbered
// video (id 0), kept so a cover can be attached to a pre-existing upload.
func degradationLegacyPosterPaths(dir string) []string {
	paths := make([]string, 0, len(degradationPosterExtOrder))
	for _, ext := range degradationPosterExtOrder {
		paths = append(paths, filepath.Join(dir, degradationVideoBaseName+ext))
	}
	return paths
}

// findDegradationPoster returns the newest cover for an id, or "" if none.
func findDegradationPoster(dir string, id int64) (string, os.FileInfo) {
	paths := degradationPosterPaths(dir, id)
	if id == 0 {
		paths = append(degradationLegacyPosterPaths(dir), paths...)
	}
	var best string
	var bestInfo os.FileInfo
	for _, p := range paths {
		info, err := os.Stat(p)
		if err != nil || !info.Mode().IsRegular() {
			continue
		}
		if bestInfo == nil || info.ModTime().After(bestInfo.ModTime()) {
			best, bestInfo = p, info
		}
	}
	return best, bestInfo
}

// removeDegradationPosters removes every cover variant for an id.
func removeDegradationPosters(dir string, id int64) {
	for _, p := range degradationPosterPaths(dir, id) {
		_ = os.Remove(p)
	}
	if id == 0 {
		for _, p := range degradationLegacyPosterPaths(dir) {
			_ = os.Remove(p)
		}
	}
}

// parseDegradationVideoID accepts exactly two filename shapes:
//
//	claude-max.mp4          -> id 0 (legacy single-video layout, kept readable)
//	claude-max-000003.mp4   -> id 3 (current multi-video layout)
//
// Anything else (covers, temp files, injected names) is ignored.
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

// UploadDegradationVideo appends one video (and its optional browser-generated
// cover image) to the rotating gallery. Multipart fields: "file" (required,
// video) and "poster" (optional, image). When the gallery is full the oldest
// video and its cover are removed first. Both parts are streamed straight to
// temp files so a 200 MiB upload never sits in memory.
func UploadDegradationVideo(c *gin.Context) {
	multipartReader, err := c.Request.MultipartReader()
	if err != nil {
		c.JSON(http.StatusBadRequest, gin.H{
			"success": false,
			"message": "expected multipart/form-data",
		})
		return
	}

	dir := degradationVideoDir()
	if err := os.MkdirAll(dir, 0o755); err != nil {
		c.JSON(http.StatusInternalServerError, gin.H{"success": false, "message": err.Error()})
		return
	}

	var videoTmp, posterTmp, videoExt, posterExt string
	defer func() {
		if videoTmp != "" {
			_ = os.Remove(videoTmp)
		}
		if posterTmp != "" {
			_ = os.Remove(posterTmp)
		}
	}()

	fail := func(status int, message string) {
		c.JSON(status, gin.H{"success": false, "message": message})
	}

	for {
		part, err := multipartReader.NextPart()
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			fail(http.StatusBadRequest, "invalid multipart body")
			return
		}
		name := part.FormName()
		if name != "file" && name != "poster" {
			_ = part.Close()
			continue
		}

		mediaType, _, merr := mime.ParseMediaType(part.Header.Get("Content-Type"))
		if name == "file" {
			if merr != nil {
				_ = part.Close()
				fail(http.StatusBadRequest, "invalid video content type")
				return
			}
			ext, ok := degradationVideoExtensions[mediaType]
			if !ok {
				_ = part.Close()
				fail(http.StatusBadRequest, "unsupported video format")
				return
			}
			tmp, err := os.CreateTemp(dir, "."+degradationVideoBaseName+"-*.tmp")
			if err != nil {
				_ = part.Close()
				fail(http.StatusInternalServerError, err.Error())
				return
			}
			videoTmp = tmp.Name()
			written, cerr := io.Copy(tmp, io.LimitReader(part, degradationVideoMaxBytes+1))
			closeErr := tmp.Close()
			_ = part.Close()
			if cerr != nil {
				fail(http.StatusInternalServerError, cerr.Error())
				return
			}
			if closeErr != nil {
				fail(http.StatusInternalServerError, closeErr.Error())
				return
			}
			if written > degradationVideoMaxBytes {
				fail(http.StatusRequestEntityTooLarge, "video exceeds 200 MB")
				return
			}
			videoExt = ext
			continue
		}

		// Optional cover. A bad/absent cover must never fail the video upload.
		if merr != nil {
			_ = part.Close()
			continue
		}
		ext, ok := degradationPosterExtensions[mediaType]
		if !ok {
			_ = part.Close()
			continue
		}
		tmp, err := os.CreateTemp(dir, ".poster-*.tmp")
		if err != nil {
			_ = part.Close()
			continue
		}
		candidate := tmp.Name()
		written, cerr := io.Copy(tmp, io.LimitReader(part, degradationPosterMaxBytes+1))
		closeErr := tmp.Close()
		_ = part.Close()
		if cerr != nil || closeErr != nil || written > degradationPosterMaxBytes {
			_ = os.Remove(candidate)
			continue
		}
		posterTmp, posterExt = candidate, ext
	}

	if videoTmp == "" {
		fail(http.StatusBadRequest, "missing video file")
		return
	}

	degradationVideoMu.Lock()
	defer degradationVideoMu.Unlock()

	existing, listErr := listDegradationVideos()
	if listErr != nil {
		fail(http.StatusInternalServerError, listErr.Error())
		return
	}
	if len(existing) >= degradationVideoMaxCount {
		oldest := existing[0]
		_ = os.Remove(oldest.Path)
		removeDegradationPosters(dir, oldest.ID)
	}
	nextID := int64(1)
	if len(existing) > 0 {
		nextID = existing[len(existing)-1].ID + 1
	}
	base := degradationVideoBase(dir, nextID)
	target := base + videoExt
	if err := os.Rename(videoTmp, target); err != nil {
		fail(http.StatusInternalServerError, err.Error())
		return
	}
	videoTmp = ""
	if posterTmp != "" {
		if err := os.Rename(posterTmp, base+posterExt); err != nil {
			// Cover is an enhancement: keep the video even if this fails.
			_ = os.Remove(posterTmp)
		}
		posterTmp = ""
	}

	common.SysLog("degradation video: added " + target)
	c.JSON(http.StatusOK, gin.H{
		"success": true,
		"message": "video uploaded",
		"data":    gin.H{"id": nextID},
	})
}

// GetDegradationVideo serves one stored video to the public pricing page.
// With no ?id it serves the newest video for backward compatibility. http.ServeFile
// implements HTTP Range / If-Range / If-Modified-Since for native seeking.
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
	c.Header("Cache-Control", "public, max-age=31536000, immutable")
	http.ServeFile(c.Writer, c.Request, path)
}

// GetDegradationVideoPoster serves the browser-generated first-frame cover.
// The frontend appends ?v=<poster_version> so immutable caching is safe.
func GetDegradationVideoPoster(c *gin.Context) {
	raw := c.Query("id")
	if raw == "" {
		c.Header("Cache-Control", "no-store")
		c.AbortWithStatus(http.StatusNotFound)
		return
	}
	id, err := strconv.ParseInt(raw, 10, 64)
	if err != nil || id < 0 {
		c.Header("Cache-Control", "no-store")
		c.AbortWithStatus(http.StatusNotFound)
		return
	}
	videos, _ := listDegradationVideos()
	found := false
	for _, v := range videos {
		if v.ID == id {
			found = true
			break
		}
	}
	if !found {
		c.Header("Cache-Control", "no-store")
		c.AbortWithStatus(http.StatusNotFound)
		return
	}
	path, info := findDegradationPoster(degradationVideoDir(), id)
	if path == "" || info == nil {
		c.Header("Cache-Control", "no-store")
		c.AbortWithStatus(http.StatusNotFound)
		return
	}
	c.Header("Cache-Control", "public, max-age=31536000, immutable")
	http.ServeFile(c.Writer, c.Request, path)
}

// GetDegradationVideoMeta returns the current gallery plus cache-busting
// versions for both the video and its optional cover. `videos` is ordered
// oldest-first and maps directly onto the pricing page's four cells. The flat
// `exists`/`version` fields are kept for an older cached frontend.
func GetDegradationVideoMeta(c *gin.Context) {
	dir := degradationVideoDir()
	videos, _ := listDegradationVideos()
	items := make([]gin.H, 0, len(videos))
	for _, v := range videos {
		item := gin.H{
			"id":             v.ID,
			"version":        v.version(),
			// created_at is the file write time (i.e. when this video was
			// uploaded), in seconds, matching the degradation-probe results so
			// the pricing card can render the same timestamp format.
			"created_at":     v.ModTime.Unix(),
			"has_poster":     false,
			"poster_version": "",
		}
		if _, info := findDegradationPoster(dir, v.ID); info != nil {
			item["has_poster"] = true
			item["poster_version"] = strconv.FormatInt(info.ModTime().UnixMilli(), 10) + "-" +
				strconv.FormatInt(info.Size(), 10)
		}
		items = append(items, item)
	}
	data := gin.H{"videos": items, "exists": len(videos) > 0, "version": ""}
	if len(videos) > 0 {
		data["version"] = videos[len(videos)-1].version()
	}
	c.Header("Cache-Control", "no-store")
	c.JSON(http.StatusOK, gin.H{"success": true, "data": data})
}

// DeleteDegradationVideo removes one video ({"id": N}) with its cover, or all
// videos ({"all": true}, or an empty body for backward compatibility). Returns
// 404 when no video was removed.
func DeleteDegradationVideo(c *gin.Context) {
	var req struct {
		ID  *int64 `json:"id"`
		All bool   `json:"all"`
	}
	if body, err := io.ReadAll(c.Request.Body); err == nil && len(body) > 0 {
		_ = json.Unmarshal(body, &req)
	}

	degradationVideoMu.Lock()
	defer degradationVideoMu.Unlock()

	dir := degradationVideoDir()
	videos, err := listDegradationVideos()
	if err != nil || len(videos) == 0 {
		c.JSON(http.StatusNotFound, gin.H{"success": false, "message": "no video to delete"})
		return
	}
	removed := false
	if req.ID != nil {
		for _, v := range videos {
			if v.ID == *req.ID {
				if os.Remove(v.Path) == nil {
					removed = true
				}
				removeDegradationPosters(dir, v.ID)
			}
		}
	} else {
		for _, v := range videos {
			if os.Remove(v.Path) == nil {
				removed = true
			}
			removeDegradationPosters(dir, v.ID)
		}
	}
	if !removed {
		c.JSON(http.StatusNotFound, gin.H{"success": false, "message": "no video to delete"})
		return
	}
	common.SysLog("degradation video: deleted")
	c.JSON(http.StatusOK, gin.H{"success": true, "message": "video deleted"})
}
