package sharedproject

import (
	"bytes"
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"studify/internal/httpx"
	"studify/internal/testdb"
)

const localAvatar = "/static/users/26c15f91-1756-4be7-b4b5-4ea6732dbe11.webp"

func boundaryURL() string {
	const prefix = "https://example.test/"
	return prefix + strings.Repeat("я", 1000) + strings.Repeat("a", 2048-len(prefix)-2000)
}

func TestProjectValidation(t *testing.T) {
	label := strings.Repeat("📚", 100)
	for _, avatar := range []string{"", localAvatar, "http://localhost:8080/a.webp", boundaryURL()} {
		in := sharedProjectRequest{Name: " " + label + " ", Author: "\t" + label, URL: " " + boundaryURL() + " ", AuthorAvatarURL: " " + avatar + " "}
		if err := in.validate(); err != nil {
			t.Fatal(err)
		}
		if in.Name != label || in.Author != label || in.URL != boundaryURL() || in.AuthorAvatarURL != avatar {
			t.Fatal("incorrect trimming")
		}
	}
	for _, raw := range []string{"http://localhost:5173", "https://[::1]/", "https://example.test/курс?q=1#notes", "https://example.test/a%20b"} {
		if !validWebURL(raw) {
			t.Errorf("valid URL rejected: %s", raw)
		}
	}
}

func projectWrite(t *testing.T, h Handler, method string, fields map[string]string) *httptest.ResponseRecorder {
	t.Helper()
	data, err := json.Marshal(fields)
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.WithValue(t.Context(), httpx.UserIDKey, int64(1))
	r := httptest.NewRequestWithContext(ctx, method, "/api/shared-projects", bytes.NewReader(data))
	r.SetPathValue("id", "1")
	w := httptest.NewRecorder()
	if method == http.MethodPost {
		h.Create(w, r)
	} else {
		h.Update(w, r)
	}
	return w
}

func TestInvalidProjectWrites(t *testing.T) {
	// Invalid input must be rejected before the first database call.
	h := Handler{Service: NewService(nil)}
	cases := map[string][]string{
		"name":              {"", " ", "a\x00b", strings.Repeat("📚", 101)},
		"author":            {"", "  ", "a\x00b", strings.Repeat("я", 101)},
		"url":               {"", boundaryURL() + "a", "/notes", "https:///notes", "https://example.test/a b", "https://example.test/?q=%xx", "https://example.test/\x00", "ftp://example.test", "https://[abc]/", "http://localhost:70000"},
		"author_avatar_url": {"//example.test/a", "data:image/png;base64,abc", localAvatar + "/..", "https://example.test/a\x00", boundaryURL() + "a"},
	}
	for field, values := range cases {
		for _, value := range values {
			fields := map[string]string{"name": "Notes", "author": "Student", "url": "https://example.test/"}
			fields[field] = value
			for _, method := range []string{http.MethodPost, http.MethodPut} {
				w := projectWrite(t, h, method, fields)
				if w.Code != 400 || strings.Contains(w.Body.String(), "example.test") {
					t.Errorf("%s %s: %d %s", method, field, w.Code, w.Body.String())
				}
			}
		}
	}
}

func TestProjectWriteBoundariesAndDatabaseError(t *testing.T) {
	db := testdb.OpenMigrated(t, t.Context())
	h := Handler{Service: NewService(db)}
	if _, err := db.ExecContext(t.Context(), "INSERT INTO users (id,email,password_hash) VALUES (1,'test@example.test','unused')"); err != nil {
		t.Fatal(err)
	}
	fields := map[string]string{"name": strings.Repeat("📚", 100), "author": " Студент ", "url": boundaryURL(), "author_avatar_url": localAvatar}
	for _, tc := range []struct {
		method string
		want   int
	}{{http.MethodPost, http.StatusCreated}, {http.MethodPut, http.StatusOK}} {
		w := projectWrite(t, h, tc.method, fields)
		var saved SharedProject
		if w.Code != tc.want || json.Unmarshal(w.Body.Bytes(), &saved) != nil || saved.Author != "Студент" || saved.URL != fields["url"] {
			t.Fatalf("write: %d %s", w.Code, w.Body.String())
		}
	}
	if _, err := db.ExecContext(t.Context(), "ALTER TABLE shared_projects RENAME TO unavailable_projects"); err != nil {
		t.Fatal(err)
	}
	for _, method := range []string{"POST", "PUT"} {
		w := projectWrite(t, h, method, fields)
		if w.Code != 500 || strings.Contains(w.Body.String(), "shared_projects") || strings.Contains(w.Body.String(), "SQLSTATE") {
			t.Fatalf("unexpected error: %d %s", w.Code, w.Body.String())
		}
	}
}
