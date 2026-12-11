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
	"time"

	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

// ---------------------------------------------------------------------------
// Helpers: drive the real gin handlers with real multipart / HTTP requests.
// ---------------------------------------------------------------------------

type videoMetaItem struct {
	ID            int64  `json:"id"`
	Version       string `json:"version"`
	CreatedAt     int64  `json:"created_at"`
	HasPoster     bool   `json:"has_poster"`
	PosterVersion string `json:"poster_version"`
}

type videoMetaResponse struct {
	Success bool `json:"success"`
	Data    struct {
		Exists  bool            `json:"exists"`
		Version string          `json:"version"`
		Videos  []videoMetaItem `json:"videos"`
	} `json:"data"`
}

type videoActionResponse struct {
	Success bool  `json:"success"`
	Message string `json:"message"`
	Data    struct {
		ID int64 `json:"id"`
	} `json:"data"`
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

// uploadVideoWithPoster sends both a video part and an optional cover part in
// one multipart body, mirroring what the browser upload card does.
func uploadVideoWithPoster(t *testing.T, videoData []byte, posterData []byte, posterMIME string) *httptest.ResponseRecorder {
	t.Helper()
	var body bytes.Buffer
	mw := multipart.NewWriter(&body)

	videoHeader := make(textproto.MIMEHeader)
	videoHeader.Set("Content-Disposition", `form-data; name="file"; filename="demo.mp4"`)
	videoHeader.Set("Content-Type", "video/mp4")
	part, err := mw.CreatePart(videoHeader)
	require.NoError(t, err)
	_, err = part.Write(videoData)
	require.NoError(t, err)

	if posterData != nil {
		posterHeader := make(textproto.MIMEHeader)
		posterHeader.Set("Content-Disposition", `form-data; name="poster"; filename="cover.jpg"`)
		posterHeader.Set("Content-Type", posterMIME)
		ppart, err := mw.CreatePart(posterHeader)
		require.NoError(t, err)
		_, err = ppart.Write(posterData)
		require.NoError(t, err)
	}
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

func getPoster(t *testing.T, id string) *httptest.ResponseRecorder {
	t.Helper()
	req := httptest.NewRequest(http.MethodGet, "/api/degradation-video/poster?id="+id, nil)
	rec := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(rec)
	ctx.Request = req
	GetDegradationVideoPoster(ctx)
	return rec
}

func getVideo(t *testing.T, id string, headers map[string]string) *httptest.ResponseRecorder {
	t.Helper()
	url := "/api/degradation-video"
	if id != "" {
		url += "?id=" + id
	}
	req := httptest.NewRequest(http.MethodGet, url, nil)
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	rec := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(rec)
	ctx.Request = req
	GetDegradationVideo(ctx)
	return rec
}

func deleteVideo(t *testing.T, body string) *httptest.ResponseRecorder {
	t.Helper()
	rec := httptest.NewRecorder()
	ctx, _ := gin.CreateTestContext(rec)
	ctx.Request = httptest.NewRequest(http.MethodPost, "/api/pelican-test/admin/video/delete", strings.NewReader(body))
	ctx.Request.Header.Set("Content-Type", "application/json")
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
// 1. Upload -> meta lists one video -> GET by id and no-id -> correct bytes.
// ---------------------------------------------------------------------------

func TestDegradationVideoUploadMetaGet(t *testing.T) {
	t.Setenv(degradationVideoDirEnv, t.TempDir())

	mp4Bytes := []byte("\x00\x00\x00\x18ftypmp42isommp42fake-mp4-payload-for-test")
	rec := uploadVideoPart(t, "file", "demo.mp4", "video/mp4", mp4Bytes)
	require.Equal(t, http.StatusOK, rec.Code, "body=%s", rec.Body.String())
	var action videoActionResponse
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &action))
	assert.True(t, action.Success)
	assert.Equal(t, int64(1), action.Data.ID, "first video id should be 1")

	metaRec := getVideoMeta(t)
	require.Equal(t, http.StatusOK, metaRec.Code)
	meta := mustVideoMeta(t, metaRec)
	assert.True(t, meta.Data.Exists)
	require.Len(t, meta.Data.Videos, 1)
	assert.Equal(t, int64(1), meta.Data.Videos[0].ID)
	assert.NotEmpty(t, meta.Data.Videos[0].Version)
	// created_at must be a plausible Unix-seconds timestamp (seconds consistent
	// with the degradation-probe results the pricing card renders alongside it).
	nowSec := time.Now().Unix()
	assert.Greater(t, meta.Data.Videos[0].CreatedAt, int64(1_600_000_000))
	assert.LessOrEqual(t, meta.Data.Videos[0].CreatedAt, nowSec+60)

	// GET by id and GET without id both return the exact bytes.
	byID := getVideo(t, "1", nil)
	require.Equal(t, http.StatusOK, byID.Code)
	assert.Equal(t, mp4Bytes, byID.Body.Bytes())
	assert.True(t, strings.HasPrefix(byID.Header().Get("Content-Type"), "video/mp4"))

	noID := getVideo(t, "", nil)
	require.Equal(t, http.StatusOK, noID.Code)
	assert.Equal(t, mp4Bytes, noID.Body.Bytes())
}

// ---------------------------------------------------------------------------
// 2. Rolling gallery: 4 videos kept in id order, 5th evicts the oldest.
// ---------------------------------------------------------------------------

func TestDegradationVideoRollingEviction(t *testing.T) {
	t.Setenv(degradationVideoDirEnv, t.TempDir())

	payloads := [][]byte{
		[]byte("video-1-payload"),
		[]byte("video-2-payload"),
		[]byte("video-3-payload"),
		[]byte("video-4-payload"),
		[]byte("video-5-payload"),
	}
	ids := make([]int64, 0, 5)
	for i, data := range payloads {
		rec := uploadVideoPart(t, "file", fmt.Sprintf("demo-%d.mp4", i+1), "video/mp4", data)
		require.Equal(t, http.StatusOK, rec.Code, "body=%s", rec.Body.String())
		var action videoActionResponse
		require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &action))
		ids = append(ids, action.Data.ID)
	}
	assert.Equal(t, []int64{1, 2, 3, 4, 5}, ids)

	meta := mustVideoMeta(t, getVideoMeta(t))
	require.Len(t, meta.Data.Videos, degradationVideoMaxCount, "gallery must cap at 4")
	gotIDs := make([]int64, 0, len(meta.Data.Videos))
	for _, v := range meta.Data.Videos {
		gotIDs = append(gotIDs, v.ID)
	}
	assert.Equal(t, []int64{2, 3, 4, 5}, gotIDs, "oldest must be evicted, order preserved")

	// Evicted id 1 is gone; kept id 2 still serves its own bytes.
	assert.Equal(t, http.StatusNotFound, getVideo(t, "1", nil).Code)
	kept := getVideo(t, "2", nil)
	require.Equal(t, http.StatusOK, kept.Code)
	assert.Equal(t, payloads[1], kept.Body.Bytes())

	// No-id serves the newest.
	assert.Equal(t, payloads[4], getVideo(t, "", nil).Body.Bytes())

	// Bad / negative ids are rejected cleanly.
	assert.Equal(t, http.StatusNotFound, getVideo(t, "abc", nil).Code)
	assert.Equal(t, http.StatusNotFound, getVideo(t, "-1", nil).Code)
}

// ---------------------------------------------------------------------------
// 3. Legacy single file claude-max.mp4 is still readable and oldest-ordered.
// ---------------------------------------------------------------------------

func TestDegradationVideoLegacyFileCompat(t *testing.T) {
	dir := t.TempDir()
	t.Setenv(degradationVideoDirEnv, dir)
	legacy := []byte("legacy-single-video")
	require.NoError(t, os.WriteFile(filepath.Join(dir, "claude-max.mp4"), legacy, 0o644))

	meta := mustVideoMeta(t, getVideoMeta(t))
	require.Len(t, meta.Data.Videos, 1)
	assert.Equal(t, int64(0), meta.Data.Videos[0].ID, "legacy file is id 0")
	assert.Equal(t, legacy, getVideo(t, "0", nil).Body.Bytes())

	// Uploading a new video keeps the legacy one and appends id 1.
	uploadVideoPart(t, "file", "new.mp4", "video/mp4", []byte("new-video"))
	meta = mustVideoMeta(t, getVideoMeta(t))
	require.Len(t, meta.Data.Videos, 2)
	assert.Equal(t, int64(0), meta.Data.Videos[0].ID)
	assert.Equal(t, int64(1), meta.Data.Videos[1].ID)
}

// ---------------------------------------------------------------------------
// 4. Unsupported / spoofed MIME types are rejected and never written to disk.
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
// 5. Missing field: no "file" part -> 400.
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
// 6. Oversize: stream 200 MiB + epsilon without buffering it in RAM.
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

	meta := mustVideoMeta(t, getVideoMeta(t))
	assert.Empty(t, meta.Data.Videos, "oversize upload must not be persisted")
}

// ---------------------------------------------------------------------------
// 7. Path traversal in the client filename cannot escape the storage dir.
// ---------------------------------------------------------------------------

func TestDegradationVideoFilenamePathTraversal(t *testing.T) {
	root := t.TempDir()
	store := filepath.Join(root, "store")
	t.Setenv(degradationVideoDirEnv, store)

	rec := uploadVideoPart(t, "file", "../../evil.mp4", "video/mp4", []byte("safe-content"))
	require.Equal(t, http.StatusOK, rec.Code, "body=%s", rec.Body.String())

	entries, err := os.ReadDir(store)
	require.NoError(t, err)
	names := make([]string, 0, len(entries))
	for _, e := range entries {
		names = append(names, e.Name())
	}
	assert.Equal(t, []string{"claude-max-000001.mp4"}, names)

	for _, escaped := range []string{
		filepath.Join(root, "evil.mp4"),
		filepath.Join(filepath.Dir(root), "evil.mp4"),
	} {
		_, err := os.Stat(escaped)
		assert.True(t, os.IsNotExist(err), "unexpected file outside storage: %s", escaped)
	}
}

// ---------------------------------------------------------------------------
// 8. Range request must return 206 with correct Content-Range (gzip bypass).
// ---------------------------------------------------------------------------

func TestDegradationVideoRangeRequest(t *testing.T) {
	t.Setenv(degradationVideoDirEnv, t.TempDir())

	data := bytes.Repeat([]byte("0123456789abcdef"), 16) // 256 bytes
	require.GreaterOrEqual(t, len(data), 100)
	rec := uploadVideoPart(t, "file", "demo.mp4", "video/mp4", data)
	require.Equal(t, http.StatusOK, rec.Code, "body=%s", rec.Body.String())

	videoRec := getVideo(t, "1", map[string]string{"Range": "bytes=0-99"})
	require.Equal(t, http.StatusPartialContent, videoRec.Code, "body=%s", videoRec.Body.String())
	assert.Equal(t, fmt.Sprintf("bytes 0-99/%d", len(data)), videoRec.Header().Get("Content-Range"))
	assert.Equal(t, data[:100], videoRec.Body.Bytes())
	assert.Empty(t, videoRec.Header().Get("Content-Encoding"), "206 must not be gzip-compressed")

	videoRec = getVideo(t, "1", map[string]string{"Range": "bytes=60-69"})
	require.Equal(t, http.StatusPartialContent, videoRec.Code)
	assert.Equal(t, fmt.Sprintf("bytes 60-69/%d", len(data)), videoRec.Header().Get("Content-Range"))
	assert.Equal(t, data[60:70], videoRec.Body.Bytes())
}

// ---------------------------------------------------------------------------
// 9. Empty state: GET and DELETE return 404, meta reports no videos.
// ---------------------------------------------------------------------------

func TestDegradationVideoEmptyState(t *testing.T) {
	t.Setenv(degradationVideoDirEnv, t.TempDir())

	videoRec := getVideo(t, "", nil)
	assert.Equal(t, http.StatusNotFound, videoRec.Code)
	assert.Equal(t, "no-store", videoRec.Header().Get("Cache-Control"))

	deleteRec := deleteVideo(t, `{"all":true}`)
	assert.Equal(t, http.StatusNotFound, deleteRec.Code, "body=%s", deleteRec.Body.String())

	metaRec := getVideoMeta(t)
	require.Equal(t, http.StatusOK, metaRec.Code)
	meta := mustVideoMeta(t, metaRec)
	assert.True(t, meta.Success)
	assert.False(t, meta.Data.Exists)
	assert.Empty(t, meta.Data.Version)
	assert.Empty(t, meta.Data.Videos)
}

// ---------------------------------------------------------------------------
// 10. Delete one by id, and delete all — meta and public state follow.
// ---------------------------------------------------------------------------

func TestDegradationVideoDeleteOneAndAll(t *testing.T) {
	t.Setenv(degradationVideoDirEnv, t.TempDir())

	for i := 1; i <= 3; i++ {
		rec := uploadVideoPart(t, "file", fmt.Sprintf("d%d.mp4", i), "video/mp4", []byte(fmt.Sprintf("v%d", i)))
		require.Equal(t, http.StatusOK, rec.Code)
	}

	// Delete only id 2.
	delRec := deleteVideo(t, `{"id":2}`)
	require.Equal(t, http.StatusOK, delRec.Code, "body=%s", delRec.Body.String())
	meta := mustVideoMeta(t, getVideoMeta(t))
	require.Len(t, meta.Data.Videos, 2)
	assert.Equal(t, int64(1), meta.Data.Videos[0].ID)
	assert.Equal(t, int64(3), meta.Data.Videos[1].ID)
	assert.Equal(t, http.StatusNotFound, getVideo(t, "2", nil).Code)

	// Deleting a missing id is a no-op 404 and leaves others untouched.
	assert.Equal(t, http.StatusNotFound, deleteVideo(t, `{"id":999}`).Code)
	assert.Len(t, mustVideoMeta(t, getVideoMeta(t)).Data.Videos, 2)

	// Delete all.
	allRec := deleteVideo(t, `{"all":true}`)
	require.Equal(t, http.StatusOK, allRec.Code, "body=%s", allRec.Body.String())
	meta = mustVideoMeta(t, getVideoMeta(t))
	assert.False(t, meta.Data.Exists)
	assert.Empty(t, meta.Data.Videos)
	assert.Equal(t, http.StatusNotFound, getVideo(t, "", nil).Code)
}

// ---------------------------------------------------------------------------
// 11. Cache headers: meta is no-store, video GET is long-lived immutable.
// ---------------------------------------------------------------------------

func TestDegradationVideoCacheHeaders(t *testing.T) {
	t.Setenv(degradationVideoDirEnv, t.TempDir())

	rec := uploadVideoPart(t, "file", "demo.mp4", "video/mp4", []byte("video-bytes"))
	require.Equal(t, http.StatusOK, rec.Code, "body=%s", rec.Body.String())

	metaRec := getVideoMeta(t)
	assert.Equal(t, "no-store", metaRec.Header().Get("Cache-Control"))

	videoRec := getVideo(t, "1", nil)
	require.Equal(t, http.StatusOK, videoRec.Code)
	assert.Equal(t, "public, max-age=31536000, immutable", videoRec.Header().Get("Cache-Control"))
	assert.NotEmpty(t, videoRec.Header().Get("Last-Modified"))
	assert.Equal(t, "bytes", videoRec.Header().Get("Accept-Ranges"))
}

// ---------------------------------------------------------------------------
// 12. Poster: uploaded cover is tracked in meta and served; video alone still
//     works (has_poster=false). A bad poster never fails the video upload.
// ---------------------------------------------------------------------------

func TestDegradationVideoPosterUploadAndServe(t *testing.T) {
	t.Setenv(degradationVideoDirEnv, t.TempDir())

	videoBytes := []byte("fake-video-bytes")
	posterBytes := []byte("\xff\xd8\xff\xe0JFIF-fake-jpeg-cover")
	rec := uploadVideoWithPoster(t, videoBytes, posterBytes, "image/jpeg")
	require.Equal(t, http.StatusOK, rec.Code, "body=%s", rec.Body.String())

	// Meta must expose the poster flag + a non-empty cache-busting version.
	meta := mustVideoMeta(t, getVideoMeta(t))
	require.Len(t, meta.Data.Videos, 1)
	assert.True(t, meta.Data.Videos[0].HasPoster, "meta must report a cover")
	assert.NotEmpty(t, meta.Data.Videos[0].PosterVersion)

	// Poster GET returns the exact bytes with an image content type and
	// immutable cache header.
	posterRec := getPoster(t, "1")
	require.Equal(t, http.StatusOK, posterRec.Code, "body=%s", posterRec.Body.String())
	assert.Equal(t, posterBytes, posterRec.Body.Bytes())
	assert.True(t, strings.HasPrefix(posterRec.Header().Get("Content-Type"), "image/jpeg"))
	assert.Equal(t, "public, max-age=31536000, immutable", posterRec.Header().Get("Cache-Control"))

	// Video GET is unaffected and still serves its own bytes.
	assert.Equal(t, videoBytes, getVideo(t, "1", nil).Body.Bytes())

	// No cover -> has_poster=false and poster GET is 404.
	t.Setenv(degradationVideoDirEnv, t.TempDir())
	rec = uploadVideoWithPoster(t, []byte("v2"), nil, "")
	require.Equal(t, http.StatusOK, rec.Code)
	meta = mustVideoMeta(t, getVideoMeta(t))
	require.Len(t, meta.Data.Videos, 1)
	assert.False(t, meta.Data.Videos[0].HasPoster)
	assert.Empty(t, meta.Data.Videos[0].PosterVersion)
	assert.Equal(t, http.StatusNotFound, getPoster(t, "1").Code)
}

func TestDegradationVideoBadPosterIgnored(t *testing.T) {
	t.Setenv(degradationVideoDirEnv, t.TempDir())

	// A poster with a non-image MIME type must be ignored, not fail the upload.
	rec := uploadVideoWithPoster(t, []byte("video-bytes"), []byte("<svg>bad</svg>"), "image/svg+xml")
	require.Equal(t, http.StatusOK, rec.Code, "bad cover must not fail video upload")
	var action videoActionResponse
	require.NoError(t, json.Unmarshal(rec.Body.Bytes(), &action))
	assert.True(t, action.Success)

	meta := mustVideoMeta(t, getVideoMeta(t))
	require.Len(t, meta.Data.Videos, 1)
	assert.False(t, meta.Data.Videos[0].HasPoster)
	assert.Equal(t, http.StatusNotFound, getPoster(t, "1").Code)
}

// ---------------------------------------------------------------------------
// 13. Poster lifecycle: eviction, delete-one and delete-all remove covers too.
// ---------------------------------------------------------------------------

func TestDegradationVideoPosterLifecycle(t *testing.T) {
	t.Setenv(degradationVideoDirEnv, t.TempDir())
	dir := degradationVideoDir()

	// Three videos each with a cover.
	for i := 1; i <= 3; i++ {
		rec := uploadVideoWithPoster(t, []byte(fmt.Sprintf("v%d", i)), []byte(fmt.Sprintf("poster%d", i)), "image/png")
		require.Equal(t, http.StatusOK, rec.Code)
	}
	meta := mustVideoMeta(t, getVideoMeta(t))
	require.Len(t, meta.Data.Videos, 3)
	for _, v := range meta.Data.Videos {
		assert.True(t, v.HasPoster, "every uploaded video should have a cover")
	}

	// Delete id 2 -> its cover file is gone, others remain.
	require.Equal(t, http.StatusOK, deleteVideo(t, `{"id":2}`).Code)
	_, err := os.Stat(filepath.Join(dir, "claude-max-000002.png"))
	assert.True(t, os.IsNotExist(err), "deleted video's cover must be removed")
	assert.Equal(t, http.StatusNotFound, getPoster(t, "2").Code)
	assert.Equal(t, http.StatusOK, getPoster(t, "1").Code)

	// Delete all -> every cover is gone.
	require.Equal(t, http.StatusOK, deleteVideo(t, `{"all":true}`).Code)
	for _, id := range []string{"1", "2", "3"} {
		assert.Equal(t, http.StatusNotFound, getPoster(t, id).Code)
	}

	// Rolling eviction: fill 4 + 1, the oldest cover must be evicted.
	for i := 1; i <= 5; i++ {
		rec := uploadVideoWithPoster(t, []byte(fmt.Sprintf("r%d", i)), []byte(fmt.Sprintf("rp%d", i)), "image/jpeg")
		require.Equal(t, http.StatusOK, rec.Code)
	}
	meta = mustVideoMeta(t, getVideoMeta(t))
	require.Len(t, meta.Data.Videos, 4)
	gotIDs := make([]int64, 0, 4)
	for _, v := range meta.Data.Videos {
		gotIDs = append(gotIDs, v.ID)
		assert.True(t, v.HasPoster)
	}
	assert.Equal(t, []int64{2, 3, 4, 5}, gotIDs)
	assert.Equal(t, http.StatusNotFound, getPoster(t, "1").Code, "evicted cover must be removed")
	assert.Equal(t, http.StatusOK, getPoster(t, "5").Code)
}
