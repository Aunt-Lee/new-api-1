package controller

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"net/http/httptest"
	"net/textproto"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// ---------------------------------------------------------------------------
// Helpers: drive the real gin handlers with real multipart / HTTP requests.
// ---------------------------------------------------------------------------

type videoMetaResponse struct {
	Success bool `json:"success"`
	Data    struct {
		Exists  bool   `json:"exists"`
		Version string `json:"version"`
	} `json:"data"`
}

type videoActionResponse struct {
	Success bool   `json:"success"`
	Message string `json:"message"`
}

func uploadVideoPart(t *testing.T, field, filename, contentType string, data []byte) *httptest.ResponseRecorder {
	t.Helper()
	var body bytes.Buffer
	mw := multipart.NewWriter(&body)
	header := make(textproto.MIMEHeader)
	header.Set("Content-Disposition", fmt.Sprintf(`form-data; name=%q; filename=%q`, field, filename))
	header.Set("Content-Type", contentType)
	part, err := mw.CreatePart(header)
	require.NoError(t, err)
	_, err = part.Write(data)
	require.NoError(t, err)
	require.NoError(t, mw.Close())

	req := httptest.NewRequest(http.MethodPost, "/api/pelican-test/admin/video", &body)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	rec := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(rec)
	ctx.Request = req
	UploadDegradationVideo(ctx)
	return rec
}

func getVideoMeta(t *testing.T) *httptest.ResponseRecorder {
	t.Helper()
	rec := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(rec)
	ctx.Request = httptest.NewRequest(http.MethodGet, "/api/degradation-video/meta", nil)
	GetDegradationVideoMeta(ctx)
	return rec
}

func getVideo(t *testing.T, headers map[string]string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodGet, "/api/degradation-video", nil)
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	rec := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(rec)
	ctx.Request = req
	GetDegradationVideo(ctx)
	return rec
}

func deleteVideo(t *testing.T) *httptest.ResponseRecorder {
	t.Helper()
	rec := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(rec)
	ctx.Request = httptest.NewRequest(http.MethodPost, "/api/pelican-test/admin/video/delete", nil)
	DeleteDegradationVideo(ctx)
	return rec
}

func mustVideoMeta(t *testing.T, rec *httptest.ResponseRecorder) videoMetaResponse {
	t.Helper()
	var payload videoMetaResponse
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &payload), "body=%s", rec.Body.String())
	return payload
}

// ---------------------------------------------------------------------------
// 1. Happy path: upload -> meta -> GET -> replace (old variant removed).
// ---------------------------------------------------------------------------

func TestDegradationVideoUploadMetaGetAndReplace(t *testing.T) {
	t.Setenv(degradationVideoDirEnv, t.TempDir())

	mp4Bytes := []byte("\x00\x00\x00\x18ftypmp42isommp42fake-mp4-payload-for-test")
	rec := uploadVideoPart(t, "file", "demo.mp4", "video/mp4", mp4Bytes)
	require.Equal(t, http.StatusOK, rec.Code, "body=%s", rec.Body.String())
	var action videoActionResponse
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &action))
	assert.True(t, action.Success)
	assert.Equal(t, "video uploaded", action.Message)

	// meta must report exists=true and a non-empty cache-busting version.
	metaRec := getVideoMeta(t)
	require.Equal(t, http.StatusOK, metaRec.Code)
	meta := mustVideoMeta(t, metaRec)
	assert.True(t, meta.Success)
	assert.True(t, meta.Data.Exists)
	assert.NotEmpty(t, meta.Data.Version, "version must be non-empty when a video exists")

	// GET returns the exact bytes with a video content type.
	videoRec := getVideo(t, nil)
	require.Equal(t, http.StatusOK, videoRec.Code)
	assert.Equal(t, mp4Bytes, videoRec.Body.Bytes())
	contentType := videoRec.Header().Get("Content-Type")
	assert.True(t, strings.HasPrefix(contentType, "video/mp4"), "unexpected Content-Type %q", contentType)

	// Replace with webm: old mp4 must be gone, only webm remains.
	webmBytes := []byte("\x1a\x45\xdf\xa3webm-fake-payload-for-test")
	rec = uploadVideoPart(t, "file", "demo.webm", "video/webm", webmBytes)
	require.Equal(t, http.StatusOK, rec.Code, "body=%s", rec.Body.String())

	dir := degradationVideoDir()
	_, err := os.Stat(filepath.Join(dir, "claude-max.mp4"))
	assert.True(t, os.IsNotExist(err), "old mp4 should have been removed after webm upload")
	_, err = os.Stat(filepath.Join(dir, "claude-max.webm"))
	assert.NoError(t, err, "new webm should exist")

	videoRec = getVideo(t, nil)
	require.Equal(t, http.StatusOK, videoRec.Code)
	assert.Equal(t, webmBytes, videoRec.Body.Bytes())
	assert.True(t, strings.HasPrefix(videoRec.Header().Get("Content-Type"), "video/webm"))
}

// ---------------------------------------------------------------------------
// 2. Unsupported / spoofed MIME types are rejected and never written to disk.
// ---------------------------------------------------------------------------

func TestDegradationVideoRejectsUnsupportedMIME(t *testing.T) {
	for _, contentType := range []string{"text/html", "application/octet-stream", "image/png", "video/x-msdownload"} {
		t.Run(contentType, func(t *testing.T) {
			t.Setenv(degradationVideoDirEnv, t.TempDir())

			rec := uploadVideoPart(t, "file", "evil.mp4", contentType, []byte("<script>alert(1)</script>"))
			assert.Equal(t, http.StatusBadRequest, rec.Code, "body=%s", rec.Body.String())

			var action videoActionResponse
			require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &action))
			assert.False(t, action.Success)

			// Nothing should be persisted: directory either absent or empty.
			entries, err := os.ReadDir(degradationVideoDir())
			if err == nil {
				assert.Empty(t, entries, "rejected upload must not leave files behind")
			} else {
				assert.True(t, os.IsNotExist(err), "unexpected ReadDir error: %v", err)
			}
		})
	}
}

// ---------------------------------------------------------------------------
// 3. Missing field: no "file" part -> 400.
// ---------------------------------------------------------------------------

func TestDegradationVideoMissingFileField(t *testing.T) {
	t.Setenv(degradationVideoDirEnv, t.TempDir())

	var body bytes.Buffer
	mw := multipart.NewWriter(&body)
	header := make(textproto.MIMEHeader)
	header.Set("Content-Disposition", `form-data; name="wrong"; filename="demo.mp4"`)
	header.Set("Content-Type", "video/mp4")
	part, err := mw.CreatePart(header)
	require.NoError(t, err)
	_, err = part.Write([]byte("video"))
	require.NoError(t, err)
	require.NoError(t, mw.Close())

	req := httptest.NewRequest(http.MethodPost, "/api/pelican-test/admin/video", &body)
	req.Header.Set("Content-Type", mw.FormDataContentType())
	rec := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(rec)
	ctx.Request = req
	UploadDegradationVideo(ctx)

	assert.Equal(t, http.StatusBadRequest, rec.Code, "body=%s", rec.Body.String())
}

// ---------------------------------------------------------------------------
// 4. Oversize: stream 200 MiB + epsilon without buffering it in RAM.
//    Note: this intentionally writes ~200 MiB to a temp dir; t.TempDir()
//    removes it automatically after the test. Skipped under -short.
// ---------------------------------------------------------------------------

func TestDegradationVideoRejectsOversize(t *testing.T) {
	if testing.Short() {
		t.Skip("streams ~200 MiB to disk; skipped in short mode")
	}
	t.Setenv(degradationVideoDirEnv, t.TempDir())

	pr, pw := io.Pipe()
	mw := multipart.NewWriter(pw)
	req := httptest.NewRequest(http.MethodPost, "/api/pelican-test/admin/video", pr)
	req.Header.Set("Content-Type", mw.FormDataContentType())

	done := make(chan struct{})
	go func() {
		defer close(done)
		header := make(textproto.MIMEHeader)
		header.Set("Content-Disposition", `form-data; name="file"; filename="big.mp4"`)
		header.Set("Content-Type", "video/mp4")
		part, err := mw.CreatePart(header)
		if err != nil {
			return
		}
		chunk := bytes.Repeat([]byte{0x61}, 64*1024)
		remaining := degradationVideoMaxBytes + 4096
		for remaining > 0 {
			n := min(len(chunk), remaining)
			if _, err := part.Write(chunk[:n]); err != nil {
				return // handler stopped reading after 200 MiB + 1; expected
			}
			remaining -= n
		}
		_ = mw.Close()
		_ = pw.Close()
	}()

	rec := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(rec)
	ctx.Request = req
	UploadDegradationVideo(ctx)
	_ = pr.Close() // unblock the producer if the handler stopped early
	<-done

	require.Equal(t, http.StatusRequestEntityTooLarge, rec.Code, "body=%s", rec.Body.String())
	var action videoActionResponse
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &action))
	assert.False(t, action.Success)

	// Oversize upload must not become the stored video.
	_, err := os.Stat(filepath.Join(degradationVideoDir(), "claude-max.mp4"))
	assert.True(t, os.IsNotExist(err), "oversize upload must not be persisted")
}

// ---------------------------------------------------------------------------
// 5. Path traversal in the client filename cannot escape the storage dir.
// ---------------------------------------------------------------------------

func TestDegradationVideoFilenamePathTraversal(t *testing.T) {
	root := t.TempDir()
	store := filepath.Join(root, "store")
	t.Setenv(degradationVideoDirEnv, store)

	rec := uploadVideoPart(t, "file", "../../evil.mp4", "video/mp4", []byte("safe-content"))
	require.Equal(t, http.StatusOK, rec.Code, "body=%s", rec.Body.String())

	// Only the fixed basename inside the storage dir may exist.
	entries, err := os.ReadDir(store)
	require.NoError(t, err)
	names := make([]string, 0, len(entries))
	for _, e := range entries {
		names = append(names, e.Name())
	}
	assert.Equal(t, []string{"claude-max.mp4"}, names)

	// No file should be created outside the storage dir.
	for _, escaped := range []string{
		filepath.Join(root, "evil.mp4"),
		filepath.Join(filepath.Dir(root), "evil.mp4"),
	} {
		_, err := os.Stat(escaped)
		assert.True(t, os.IsNotExist(err), "unexpected file outside storage: %s", escaped)
	}
}

// ---------------------------------------------------------------------------
// 6. Range request must return 206 with correct Content-Range (gzip bypass).
// ---------------------------------------------------------------------------

func TestDegradationVideoRangeRequest(t *testing.T) {
	t.Setenv(degradationVideoDirEnv, t.TempDir())

	data := bytes.Repeat([]byte("0123456789abcdef"), 16) // 256 bytes
	require.GreaterOrEqual(t, len(data), 100)
	rec := uploadVideoPart(t, "file", "demo.mp4", "video/mp4", data)
	require.Equal(t, http.StatusOK, rec.Code, "body=%s", rec.Body.String())

	videoRec := getVideo(t, map[string]string{"Range": "bytes=0-99"})
	require.Equal(t, http.StatusPartialContent, videoRec.Code, "body=%s", videoRec.Body.String())
	assert.Equal(t, fmt.Sprintf("bytes 0-99/%d", len(data)), videoRec.Header().Get("Content-Range"))
	assert.Equal(t, data[:100], videoRec.Body.Bytes())
	assert.Empty(t, videoRec.Header().Get("Content-Encoding"), "206 must not be gzip-compressed")

	// A second range proves seeking beyond the first chunk also works.
	videoRec = getVideo(t, map[string]string{"Range": "bytes=60-69"})
	require.Equal(t, http.StatusPartialContent, videoRec.Code)
	assert.Equal(t, fmt.Sprintf("bytes 60-69/%d", len(data)), videoRec.Header().Get("Content-Range"))
	assert.Equal(t, data[60:70], videoRec.Body.Bytes())
}

// ---------------------------------------------------------------------------
// 7. Empty state: GET and DELETE return 404, meta reports exists=false.
// ---------------------------------------------------------------------------

func TestDegradationVideoEmptyState(t *testing.T) {
	t.Setenv(degradationVideoDirEnv, t.TempDir())

	videoRec := getVideo(t, nil)
	assert.Equal(t, http.StatusNotFound, videoRec.Code)
	assert.Equal(t, "no-store", videoRec.Header().Get("Cache-Control"))

	deleteRec := deleteVideo(t)
	assert.Equal(t, http.StatusNotFound, deleteRec.Code, "body=%s", deleteRec.Body.String())

	metaRec := getVideoMeta(t)
	require.Equal(t, http.StatusOK, metaRec.Code)
	meta := mustVideoMeta(t, metaRec)
	assert.True(t, meta.Success)
	assert.False(t, meta.Data.Exists)
	assert.Empty(t, meta.Data.Version)
}

// ---------------------------------------------------------------------------
// 8. DELETE resets the public state and reloads meta to exists=false.
// ---------------------------------------------------------------------------

func TestDegradationVideoDeleteResetsMeta(t *testing.T) {
	t.Setenv(degradationVideoDirEnv, t.TempDir())

	rec := uploadVideoPart(t, "file", "demo.mp4", "video/mp4", []byte("video-bytes"))
	require.Equal(t, http.StatusOK, rec.Code, "body=%s", rec.Body.String())
	assert.True(t, mustVideoMeta(t, getVideoMeta(t)).Data.Exists)

	deleteRec := deleteVideo(t)
	require.Equal(t, http.StatusOK, deleteRec.Code, "body=%s", deleteRec.Body.String())
	var action videoActionResponse
	require.NoError(t, json.Unmarshal(deleteRec.Body.Bytes(), &action))
	assert.True(t, action.Success)
	assert.Equal(t, "video deleted", action.Message)

	meta := mustVideoMeta(t, getVideoMeta(t))
	assert.False(t, meta.Data.Exists)
	assert.Empty(t, meta.Data.Version)
	assert.Equal(t, http.StatusNotFound, getVideo(t, nil).Code)
}

// ---------------------------------------------------------------------------
// 9. Cache headers: meta is no-store, video GET is long-lived immutable.
// ---------------------------------------------------------------------------

func TestDegradationVideoCacheHeaders(t *testing.T) {
	t.Setenv(degradationVideoDirEnv, t.TempDir())

	rec := uploadVideoPart(t, "file", "demo.mp4", "video/mp4", []byte("video-bytes"))
	require.Equal(t, http.StatusOK, rec.Code, "body=%s", rec.Body.String())

	metaRec := getVideoMeta(t)
	assert.Equal(t, "no-store", metaRec.Header().Get("Cache-Control"))

	videoRec := getVideo(t, nil)
	require.Equal(t, http.StatusOK, videoRec.Code)
	assert.Equal(t, "public, max-age=31536000, immutable", videoRec.Header().Get("Cache-Control"))
	assert.NotEmpty(t, videoRec.Header().Get("Last-Modified"))
	assert.Equal(t, "bytes", videoRec.Header().Get("Accept-Ranges"))
}
