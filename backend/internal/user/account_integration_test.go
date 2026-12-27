package user_test

import (
	"archive/zip"
	"bytes"
	"context"
	"database/sql"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"studify/internal/auth/credentials"
	"studify/internal/auth/token"
	"studify/internal/httpx"
	"studify/internal/media"
	"studify/internal/subject"
	"studify/internal/testdb"
	"studify/internal/user"

	"github.com/go-chi/chi/v5"
)

func TestAccountExportAndDeletion(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 25*time.Second)
	defer cancel()
	db := testdb.OpenMigrated(t, ctx)
	t.Chdir(t.TempDir())

	const (
		password = "ValidPasswordForFixture123"
		file     = "d0fb0680-3b56-4d5d-8b2a-7cde89b1e7eb.txt"
		avatar   = "1eb95c94-3249-4d90-a8c5-19af60586be7.webp"
		cover    = "70c3d5f5-35e2-4cfb-81aa-c705684ef2d9.webp"
	)
	hash, err := credentials.HashPassword(password)
	if err != nil {
		t.Fatal(err)
	}
	execAccountFixture(t, ctx, db, `
		INSERT INTO users (id, email, password_hash, is_totp_enabled, totp_encrypted, avatar_url)
		VALUES (1, 'owner@example.com', $1, true, 'totp-secret-fixture', $2),
		       (2, 'other@example.com', $1, false, '', NULL),
		       (3, 'empty@example.com', $1, false, '', NULL)
	`, hash, media.AvatarsPublicDir+avatar)
	execAccountFixture(t, ctx, db, `
		INSERT INTO subjects (id, user_id, name, thumbnail_url)
		VALUES (1, 1, 'Mathematics', $1), (2, 2, 'Another Account Subject', NULL)
	`, media.ThumbnailsPublicDir+cover)
	execAccountFixture(t, ctx, db, `
		INSERT INTO tasks (id, subject_id, name, type, deadline_date)
		VALUES (1, 1, 'Practice sheet', 'other', '2026-12-04'),
		       (2, 2, 'Another Account Task', 'other', '2026-12-05');
		INSERT INTO lecturers (subject_id, name) VALUES (1, 'Test Lecturer');
		INSERT INTO study_reminders (task_id, lead_minutes, time_zone) VALUES (1, 30, 'UTC'), (2, 60, 'UTC');
		INSERT INTO shared_projects (user_id, name, url, author, author_avatar_url, is_public)
		VALUES (1, 'Reference', 'https://example.com/fixture', 'Writer', '', true);
		INSERT INTO sessions (id, user_id) VALUES (1, 1), (2, 1), (3, 2);
		INSERT INTO refresh_tokens (user_id, session_id, token_id, token_hash, expires_at)
		VALUES (1, 1, 'refresh-fixture', 'refresh-hash-fixture', now() + interval '1 hour');
		INSERT INTO auth_tokens (user_id, token_hash, type, expires_at)
		VALUES (1, '\x0123', 'email_confirmation', now() + interval '1 hour');
		INSERT INTO recovery_codes (user_id, code_hash) VALUES (1, 'recovery-secret-fixture');
		INSERT INTO mail_outbox (user_id, token_hash, payload, next_attempt_at, expires_at)
		VALUES (1, '\x0123', '\x1234', now() + interval '5 minutes', now() + interval '1 hour'),
		       (2, NULL, '\x1234', now() + interval '5 minutes', now() + interval '1 hour');
	`)
	execAccountFixture(t, ctx, db, `
		INSERT INTO subjects_files (subject_id, path, original_name, mime_type, size_bytes)
		VALUES (1, $1, 'lecture-notes.txt', 'text/plain', 10)
	`, media.FilesPublicDir+file)

	storedPaths := map[string]string{
		filepath.Join(media.FilesDir, file):       "Study note",
		filepath.Join(media.AvatarsDir, avatar):   "Avatar contents",
		filepath.Join(media.ThumbnailsDir, cover): "Cover contents",
	}
	for path, contents := range storedPaths {
		if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(contents), 0o600); err != nil {
			t.Fatal(err)
		}
	}

	handler := &user.Handler{
		Service: user.NewService(db, nil),
		Cookies: token.NewCookies(true, time.Minute, time.Hour),
	}
	router := chi.NewRouter()
	router.Get("/api/users/me/export", handler.ExportAccount)
	router.Delete("/api/users/me", handler.DeleteAccount)
	router.Get("/static/users/{filename}", handler.DownloadAvatar)
	request := func(method, url, body string, userID int64, status int) *httptest.ResponseRecorder {
		t.Helper()
		r := httptest.NewRequestWithContext(context.WithValue(ctx, httpx.UserIDKey, userID), method, url, strings.NewReader(body))
		w := httptest.NewRecorder()
		router.ServeHTTP(w, r)
		if w.Code != status {
			t.Fatalf("%s %s = %d, want %d: %s", method, url, w.Code, status, w.Body)
		}
		return w
	}

	w := request(http.MethodGet, "/api/users/me/export", "", 3, http.StatusOK)
	if w.Header().Get("Cache-Control") != "no-store" || w.Header().Get("Content-Type") != "application/zip" {
		t.Fatalf("unexpected export headers: %v", w.Header())
	}
	empty := accountArchive(t, w.Body.Bytes())
	if len(empty) != 7 || !strings.Contains(empty["profile.json"], "empty@example.com") ||
		empty["tasks.json"] != "[]" || empty["attachments.json"] != "[]" {
		t.Fatalf("unexpected empty-account archive: %v", empty)
	}

	archive := accountArchive(t, request(http.MethodGet, "/api/users/me/export", "", 1, http.StatusOK).Body.Bytes())
	for name, value := range map[string]string{
		"profile.json":               "owner@example.com",
		"subjects.json":              "Mathematics",
		"tasks.json":                 "2026-12-04",
		"lecturers.json":             "Test Lecturer",
		"reminders.json":             `"lead_minutes":30`,
		"attachments.json":           "lecture-notes.txt",
		"shared_projects.json":       "Reference",
		"assets/files/" + file:       "Study note",
		"assets/users/" + avatar:     "Avatar contents",
		"assets/thumbnails/" + cover: "Cover contents",
	} {
		if !strings.Contains(archive[name], value) {
			t.Errorf("export entry %q does not contain %q", name, value)
		}
	}
	for name, contents := range archive {
		for _, forbidden := range []string{"Another Account", "other@example.com", hash, "totp-secret-fixture", "refresh-hash-fixture", "recovery-secret-fixture", "password_hash"} {
			if strings.Contains(contents, forbidden) {
				t.Errorf("export entry %q contains private credential or foreign account data", name)
			}
		}
	}
	filePath := filepath.Join(media.FilesDir, file)
	if err := os.Remove(filePath); err != nil {
		t.Fatal(err)
	}
	w = request(http.MethodGet, "/api/users/me/export", "", 1, http.StatusConflict)
	if w.Header().Get("Content-Disposition") != "" || !strings.Contains(w.Body.String(), "export_file_unavailable") {
		t.Fatal("incomplete archive was not reported as an export error")
	}
	if err := os.WriteFile(filePath, []byte(storedPaths[filePath]), 0o600); err != nil {
		t.Fatal(err)
	}

	request(http.MethodDelete, "/api/users/me", `{"current_password":"wrong"}`, 1, http.StatusForbidden)
	execAccountFixture(t, ctx, db, `
		CREATE FUNCTION fail_account_delete() RETURNS trigger LANGUAGE plpgsql AS
		$$ BEGIN RAISE EXCEPTION 'test deletion failure'; END; $$;
		CREATE TRIGGER zz_fail_account_delete AFTER DELETE ON users
		FOR EACH ROW EXECUTE FUNCTION fail_account_delete();
	`)
	deleteBody := `{"current_password":"` + password + `"}`
	request(http.MethodDelete, "/api/users/me", deleteBody, 1, http.StatusInternalServerError)
	assertAccountCount(t, ctx, db, "users WHERE id=1", 1)
	assertAccountCount(t, ctx, db, "sessions WHERE user_id=1", 2)
	assertAccountCount(t, ctx, db, "mail_outbox WHERE user_id=1", 1)
	assertAccountCount(t, ctx, db, "subject_file_cleanup", 0)
	request(http.MethodGet, media.AvatarsPublicDir+avatar, "", 2, http.StatusOK)
	execAccountFixture(t, ctx, db, "DROP TRIGGER zz_fail_account_delete ON users")

	w = request(http.MethodDelete, "/api/users/me", deleteBody, 1, http.StatusNoContent)
	cookies := w.Result().Cookies()
	if len(cookies) != 2 || cookies[0].MaxAge != -1 || cookies[1].MaxAge != -1 {
		t.Fatal("expected both cookies to be cleared on account deletion")
	}
	request(http.MethodGet, "/api/users/me/export", "", 1, http.StatusNotFound)
	request(http.MethodGet, media.AvatarsPublicDir+avatar, "", 2, http.StatusNotFound)
	for _, rows := range []string{
		"users WHERE id=1", "subjects WHERE user_id=1", "tasks WHERE subject_id=1",
		"lecturers WHERE subject_id=1", "study_reminders WHERE task_id=1", "subjects_files WHERE subject_id=1",
		"shared_projects WHERE user_id=1", "sessions WHERE user_id=1", "refresh_tokens WHERE user_id=1",
		"auth_tokens WHERE user_id=1", "recovery_codes WHERE user_id=1", "mail_outbox WHERE user_id=1",
	} {
		assertAccountCount(t, ctx, db, rows, 0)
	}
	assertAccountCount(t, ctx, db, "tasks WHERE subject_id=2", 1)
	assertAccountCount(t, ctx, db, "mail_outbox WHERE user_id=2", 1)
	assertAccountCount(t, ctx, db, "subject_file_cleanup", 3)

	// A nonempty directory at the avatar path produces a real removal error.
	// The other assets are still removed and the avatar stays queued for retry.
	avatarPath := filepath.Join(media.AvatarsDir, avatar)
	if err := os.Remove(avatarPath); err != nil {
		t.Fatal(err)
	}
	if err := os.Mkdir(avatarPath, 0o700); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(avatarPath, "blocker"), nil, 0o600); err != nil {
		t.Fatal(err)
	}
	runCleanupUntilCount(t, ctx, db, 1)
	assertAccountCount(t, ctx, db, "subject_file_cleanup WHERE retry_after > now()", 1)
	if err := os.RemoveAll(avatarPath); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(avatarPath, []byte(storedPaths[avatarPath]), 0o600); err != nil {
		t.Fatal(err)
	}
	execAccountFixture(t, ctx, db, "UPDATE subject_file_cleanup SET retry_after = now()")
	runCleanupUntilCount(t, ctx, db, 0)
	for path := range storedPaths {
		if _, err := os.Stat(path); !errors.Is(err, os.ErrNotExist) {
			t.Errorf("asset %q remains after cleanup: %v", path, err)
		}
	}
}

func accountArchive(t *testing.T, payload []byte) map[string]string {
	t.Helper()
	archive, err := zip.NewReader(bytes.NewReader(payload), int64(len(payload)))
	if err != nil {
		t.Fatal(err)
	}
	entries := make(map[string]string, len(archive.File))
	for _, file := range archive.File {
		entry, err := file.Open()
		if err != nil {
			t.Fatal(err)
		}
		contents, err := io.ReadAll(entry)
		_ = entry.Close()
		if err != nil {
			t.Fatal(err)
		}
		entries[file.Name] = string(contents)
	}
	return entries
}

func execAccountFixture(t *testing.T, ctx context.Context, db *sql.DB, query string, args ...any) {
	t.Helper()
	if _, err := db.ExecContext(ctx, query, args...); err != nil {
		t.Fatal(err)
	}
}

func assertAccountCount(t *testing.T, ctx context.Context, db *sql.DB, from string, want int) {
	t.Helper()
	var count int
	if err := db.QueryRowContext(ctx, "SELECT count(*) FROM "+from).Scan(&count); err != nil || count != want {
		t.Fatalf("count from %s = %d, want %d: %v", from, count, want, err)
	}
}

func runCleanupUntilCount(t *testing.T, ctx context.Context, db *sql.DB, want int) {
	t.Helper()
	workerCtx, cancel := context.WithCancel(ctx)
	done := make(chan struct{})
	go func() {
		defer close(done)
		subject.NewService(db).RunFileCleanup(workerCtx, func(string) {})
	}()
	defer func() { cancel(); <-done }()
	ticker := time.NewTicker(20 * time.Millisecond)
	defer ticker.Stop()
	for {
		var count, deferred int
		if err := db.QueryRowContext(ctx, `SELECT count(*), count(*) FILTER (WHERE retry_after > now())
			FROM subject_file_cleanup`).Scan(&count, &deferred); err != nil {
			t.Fatal(err)
		}
		if count == want && deferred == want {
			return
		}
		select {
		case <-ctx.Done():
			t.Fatalf("waiting for cleanup to reach %d entries, got %d: %v", want, count, ctx.Err())
		case <-ticker.C:
		}
	}
}

func TestPublishedProjectDoesNotKeepOldAvatarAccessible(t *testing.T) {
	ctx := t.Context()
	db := testdb.OpenMigrated(t, ctx)
	t.Chdir(t.TempDir())
	if err := os.MkdirAll(media.AvatarsDir, 0700); err != nil {
		t.Fatal(err)
	}
	const first = "1eb95c94-3249-4d90-a8c5-19af60586be7.webp"
	const next = "70c3d5f5-35e2-4cfb-81aa-c705684ef2d9.webp"
	// Leave both files on disk so this exercises authorization even if cleanup lags.
	for _, name := range []string{first, next} {
		if err := os.WriteFile(filepath.Join(media.AvatarsDir, name), []byte("fixture"), 0600); err != nil {
			t.Fatal(err)
		}
	}
	execAccountFixture(t, ctx, db, `INSERT INTO users (id,email,password_hash,avatar_url)
 VALUES (1,'owner@example.test','unused',$1),(2,'reader@example.test','unused',NULL)`, media.AvatarsPublicDir+first)
	execAccountFixture(t, ctx, db, `INSERT INTO shared_projects (user_id,name,url,author,author_avatar_url,is_public)
 VALUES (1,'Notes','https://example.test/notes','Writer',$1,true)`, media.AvatarsPublicDir+first)
	h := user.Handler{Service: user.NewService(db, nil)}
	router := chi.NewRouter()
	router.Get("/static/users/{filename}", h.DownloadAvatar)
	check := func(filename string, want int) {
		t.Helper()
		r := httptest.NewRequestWithContext(context.WithValue(ctx, httpx.UserIDKey, int64(2)), "GET", media.AvatarsPublicDir+filename, nil)
		w := httptest.NewRecorder()
		router.ServeHTTP(w, r)
		if w.Code != want || w.Header().Get("Cache-Control") != "private, no-store" {
			t.Fatalf("avatar %s: %d %v", filename, w.Code, w.Header())
		}
	}
	check(first, 200)
	if _, err := user.ReplaceUserAvatar(ctx, db, 1, media.AvatarsPublicDir+next); err != nil {
		t.Fatal(err)
	}
	check(first, 404)
	check(next, 200)
	execAccountFixture(t, ctx, db, "UPDATE shared_projects SET author_avatar_url=$1", media.AvatarsPublicDir+next)
	if _, err := user.DeleteUserAvatar(ctx, db, 1); err != nil {
		t.Fatal(err)
	}
	check(next, 404)
}
