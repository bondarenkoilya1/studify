package sharedproject

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"testing"

	"studify/internal/httpx"
	"studify/internal/testdb"
)

func TestSharedProjectIsolation(t *testing.T) {
	ctx := t.Context()
	db := testdb.OpenMigrated(t, ctx)
	if _, err := db.ExecContext(ctx, `INSERT INTO users (id,email,password_hash)
 SELECT i, 'reader'||i||'@example.test', 'unused' FROM generate_series(1,3) i`); err != nil {
		t.Fatal(err)
	}
	h := Handler{Service: NewService(db)}
	request := func(owner int64, method string, id int64, body string, want int) string {
		t.Helper()
		r := httptest.NewRequestWithContext(context.WithValue(ctx, httpx.UserIDKey, owner), method, "/api/shared-projects", strings.NewReader(body))
		r.SetPathValue("id", strconv.FormatInt(id, 10))
		w := httptest.NewRecorder()
		switch method {
		case http.MethodPost:
			h.Create(w, r)
		case http.MethodGet:
			h.GetByID(w, r)
		case http.MethodPut:
			h.Update(w, r)
		case http.MethodDelete:
			h.Delete(w, r)
		}
		if w.Code != want {
			t.Fatalf("%s owner %d id %d: want %d, got %d %s", method, owner, id, want, w.Code, w.Body.String())
		}
		return w.Body.String()
	}
	const private = `{"name":"Private notes","url":"https://example.test/notes","author":"Private"}`
	const published = `{"name":"Course","url":"https://example.test/notes","author":"Teacher","is_public":true}`
	const other = `{"name":"Other","url":"https://example.test/other","author":"Teacher"}`
	create := func(owner int64, body string) int64 {
		t.Helper()
		var item SharedProject
		if err := json.Unmarshal([]byte(request(owner, "POST", 0, body, 201)), &item); err != nil {
			t.Fatal(err)
		}
		if item.UserID != owner || item.ID == 0 {
			t.Fatal("invalid ownership")
		}
		return item.ID
	}
	first := create(1, private)
	second := create(2, private)
	request(2, "GET", first, "", 404)
	request(2, "PUT", first, published, 404)
	request(2, "DELETE", first, "", 404)
	another := create(1, other)
	for _, result := range []string{request(1, "POST", 0, published, 409), request(1, "PUT", another, published, 409)} {
		var conflict httpx.ErrorBody
		if err := json.Unmarshal([]byte(result), &conflict); err != nil || conflict.Code != "shared_project_url_exists" {
			t.Fatalf("unexpected conflict: %s", result)
		}
	}
	check := func(id, count int64) {
		t.Helper()
		w := httptest.NewRecorder()
		h.GetCatalog(w, httptest.NewRequest("GET", "/api/shared-projects/catalog", nil))
		var page CatalogPage
		if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &page) != nil || page.Items == nil {
			t.Fatalf("catalog: %s", w.Body.String())
		}
		if count == 0 && len(page.Items) == 0 {
			return
		}
		if len(page.Items) != 1 || page.Items[0].ID != id || page.Items[0].PublisherCount != count || page.Items[0].Name != "Course" {
			t.Fatalf("unexpected catalog: %s", w.Body.String())
		}
	}
	check(0, 0)
	request(1, "PUT", first, published, 200)
	request(2, "GET", first, "", 200)
	check(first, 1)
	request(2, "PUT", second, published, 200)
	create(3, private) // A newer private item must not win or increase the count.
	check(second, 2)
	const unpublished = `{"name":"Private notes","url":"https://example.test/notes","author":"Private","is_public":false}`
	request(2, "PUT", second, unpublished, 200)
	check(first, 1)
	request(1, "DELETE", first, "", 204)
	check(0, 0)
	request(2, "GET", second, "", 200)
}

func TestCatalogGroupsBeforePagination(t *testing.T) {
	ctx := t.Context()
	db := testdb.OpenMigrated(t, ctx)
	_, err := db.ExecContext(ctx, `
 INSERT INTO users (id,email,password_hash) VALUES (1,'one@example.test','unused'),(2,'two@example.test','unused');
 INSERT INTO shared_projects (user_id,name,url,author,author_avatar_url,is_public)
 SELECT 1,'Notes','https://example.test/'||i,'First','',true FROM generate_series(1,25) i ORDER BY i;
 INSERT INTO shared_projects (user_id,name,url,author,author_avatar_url,is_public)
 VALUES (2,'Newest','https://example.test/1','Second','',true);`)
	if err != nil {
		t.Fatal(err)
	}
	s := NewService(db)
	first, err := s.getCatalog(ctx, 0)
	if err != nil {
		t.Fatal(err)
	}
	if len(first.Items) != 24 || first.NextBefore == nil || first.Items[0].Name != "Newest" || first.Items[0].PublisherCount != 2 {
		t.Fatalf("invalid first page: %+v", first)
	}
	last, err := s.getCatalog(ctx, *first.NextBefore)
	if err != nil {
		t.Fatal(err)
	}
	if len(last.Items) != 1 || last.Items[0].URL != "https://example.test/2" || last.NextBefore != nil {
		t.Fatalf("invalid last page: %+v", last)
	}
}
