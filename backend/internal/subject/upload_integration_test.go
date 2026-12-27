package subject

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"mime/multipart"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"studify/internal/httpx"
	"studify/internal/testdb"
)

type padding struct{}

func (padding) Read(p []byte) (int, error) { clear(p); return len(p), nil }

func TestUploadBoundariesAndConcurrentQuota(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 45*time.Second)
	defer cancel()
	db := testdb.OpenMigrated(t, ctx)
	t.Chdir(t.TempDir())
	t.Setenv("TMPDIR", t.TempDir())
	var uid int64
	if err := db.QueryRowContext(ctx, "INSERT INTO users(email,password_hash) VALUES ('upload@example.com','fixture') RETURNING id").Scan(&uid); err != nil {
		t.Fatal(err)
	}
	if _, err := db.ExecContext(ctx, "INSERT INTO subjects(user_id,name) VALUES ($1,'A'),($1,'B')", uid); err != nil {
		t.Fatal(err)
	}
	h := &Handler{Service: NewService(db)}
	router := chi.NewRouter()
	router.Post("/{id}", h.UploadFile)
	router.Post("/{id}/thumbnail", h.UploadThumbnail)
	ctx = context.WithValue(ctx, httpx.UserIDKey, uid)
	// Stream the multipart body, including a request without Content-Length.
	var head bytes.Buffer
	writer := multipart.NewWriter(&head)
	if _, err := writer.CreateFormFile("file", "notes.pdf"); err != nil {
		t.Fatal(err)
	}
	split := head.Len()
	if err := writer.Close(); err != nil {
		t.Fatal(err)
	}
	upload := func(id int, size int64, known bool) int {
		body := io.MultiReader(bytes.NewReader(head.Bytes()[:split]), strings.NewReader("%PDF-"), io.LimitReader(padding{}, size-5), bytes.NewReader(head.Bytes()[split:]))
		req := httptest.NewRequestWithContext(ctx, "POST", fmt.Sprintf("/%d", id), body)
		if known {
			req.ContentLength = size + int64(head.Len())
		}
		req.Header.Set("Content-Type", writer.FormDataContentType())
		w := httptest.NewRecorder()
		router.ServeHTTP(w, req)
		return w.Code
	}
	for _, test := range []struct {
		size  int64
		known bool
	}{{maxFileSize + 1, true}, {maxFileSize + 2<<20, true}, {maxFileSize + 2<<20, false}} {
		if got := upload(1, test.size, test.known); got != 413 {
			t.Fatalf("oversize %+v: %d", test, got)
		}
	}
	w := httptest.NewRecorder()
	router.ServeHTTP(w, httptest.NewRequestWithContext(ctx, "POST", "/1/thumbnail", io.LimitReader(padding{}, 2<<20+1)))
	if w.Code != 413 {
		t.Fatalf("thumbnail: %d", w.Code)
	}
	if got := upload(999, 1024, true); got != 404 {
		t.Fatalf("missing subject: %d", got)
	}
	if got := upload(1, maxFileSize, true); got != 200 {
		t.Fatalf("exact limit: %d", got)
	}
	if entries, err := os.ReadDir(os.TempDir()); err != nil || len(entries) != 0 {
		t.Fatalf("temporary files: %v %v", entries, err)
	}
	if _, err := db.ExecContext(ctx, "DELETE FROM subjects_files"); err != nil {
		t.Fatal(err)
	}
	if result, err := h.Service.cleanNextFile(ctx); err != nil || result != "removed" {
		t.Fatalf("cleanup: %s %v", result, err)
	}
	// Fill quota via metadata; only the last slot is contested by real uploads.
	for _, q := range []struct{ count, size int }{{maxUserFiles - 1, 1024}, {10, (maxUserFileSize - 1024) / 10}} {
		if _, err := db.ExecContext(ctx, "TRUNCATE subjects_files"); err != nil {
			t.Fatal(err)
		}
		if _, err := db.ExecContext(ctx, `INSERT INTO subjects_files(subject_id,path,original_name,mime_type,size_bytes)
 SELECT 1,'fixture-'||i,'file','application/pdf',$1 FROM generate_series(1,$2::int) i`, q.size, q.count); err != nil {
			t.Fatal(err)
		}
		lock, err := db.BeginTx(ctx, nil)
		if err != nil {
			t.Fatal(err)
		}
		if _, err = lock.ExecContext(ctx, "SELECT id FROM users WHERE id=$1 FOR KEY SHARE", uid); err != nil {
			_ = lock.Rollback()
			t.Fatal(err)
		}
		results := make(chan int, 8)
		for i := range cap(results) {
			go func() { results <- upload(1+i%2, 1024, true) }()
		}
		counts := map[int]int{}
		for range cap(results) {
			select {
			case code := <-results:
				counts[code]++
			case <-time.After(5 * time.Second):
				_ = lock.Rollback()
				t.Fatal("upload blocked by SMTP account lock")
			}
		}
		_ = lock.Rollback()
		if counts[200] != 1 || counts[409] != 7 {
			t.Fatalf("quota %+v: %v", q, counts)
		}
		entries, err := os.ReadDir(filesDir)
		if err != nil || len(entries) != 1 {
			t.Fatalf("orphaned files: %v %v", entries, err)
		}
		if _, err = db.ExecContext(ctx, "DELETE FROM subjects_files WHERE path LIKE '/static/files/%'"); err != nil {
			t.Fatal(err)
		}
		if outcome, err := h.Service.cleanNextFile(ctx); err != nil || outcome != "removed" {
			t.Fatalf("cleanup: %s %v", outcome, err)
		}
		if entries, err = os.ReadDir(filesDir); err != nil || len(entries) != 0 {
			t.Fatalf("after cleanup: %v %v", entries, err)
		}
	}
}
