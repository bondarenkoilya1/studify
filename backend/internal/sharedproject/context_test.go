package sharedproject

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"studify/internal/httpx"
	"studify/internal/testdb"
)

func TestCancelledProjectOperations(t *testing.T) {
	db := testdb.OpenMigrated(t, t.Context())
	s := NewService(db)
	ctx, cancel := context.WithCancel(t.Context())
	cancel()
	in := sharedProjectRequest{Name: "Notes", URL: "https://example.test/notes", Author: "Student"}
	check := func(operation string, err error) {
		t.Helper()
		if !errors.Is(err, context.Canceled) {
			t.Errorf("%s: expected cancellation, got %v", operation, err)
		}
	}
	_, err := s.createSharedProject(ctx, 1, in)
	check("create", err)
	_, err = s.getSharedProjectByID(ctx, 1, 1)
	check("read", err)
	_, err = s.getSharedProjectsByUserID(ctx, 1)
	check("list", err)
	_, err = s.updateSharedProject(ctx, 1, 1, in)
	check("update", err)
	check("delete", s.deleteSharedProject(ctx, 1, 1))
	_, err = s.getCatalog(ctx, 0)
	check("catalog", err)
}

func TestCancelBlockedDelete(t *testing.T) {
	db := testdb.OpenMigrated(t, t.Context())
	ctx, stop := context.WithTimeout(t.Context(), 10*time.Second)
	defer stop()
	if _, err := db.ExecContext(ctx, `
  INSERT INTO users (id,email,password_hash) VALUES (1,'test@example.test','unused');
  INSERT INTO shared_projects (id,user_id,name,url,author,author_avatar_url)
  VALUES (1,1,'Notes','https://example.test','Student','')`); err != nil {
		t.Fatal(err)
	}

	blocker, err := db.BeginTx(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = blocker.Rollback() }()
	if _, err := blocker.ExecContext(ctx, "LOCK TABLE shared_projects IN ACCESS EXCLUSIVE MODE"); err != nil {
		t.Fatal(err)
	}

	// Confirm that PostgreSQL is actually waiting on this schema's table.
	// Keep the lock until both the HTTP handler and the SQL waiter are gone.
	waitForLock := func(want bool) {
		t.Helper()
		for {
			var waiting bool
			err := blocker.QueryRowContext(ctx, `
    SELECT EXISTS (SELECT FROM pg_locks
       WHERE relation='shared_projects'::regclass
         AND database=(SELECT oid FROM pg_database WHERE datname=current_database())
         AND NOT granted)`).Scan(&waiting)
			if err != nil {
				t.Fatalf("waiting for blocked=%t: %v", want, err)
			}
			if waiting == want {
				return
			}
			time.Sleep(10 * time.Millisecond)
		}
	}
	reqCtx, cancel := context.WithCancel(context.WithValue(ctx, httpx.UserIDKey, int64(1)))
	defer cancel()
	req := httptest.NewRequestWithContext(reqCtx, http.MethodDelete, "/api/shared-projects/1", nil)
	req.SetPathValue("id", "1")
	h := Handler{Service: NewService(db)}
	w := httptest.NewRecorder()
	done := make(chan struct{})
	go func() {
		defer close(done)
		h.Delete(w, req)
	}()
	waitForLock(true)
	cancel()
	select {
	case <-done:
	case <-ctx.Done():
		t.Fatal("handler did not stop on request cancellation")
	}
	if w.Body.Len() != 0 || w.Code >= 500 {
		t.Errorf("client disconnect reported as HTTP error: %d %s", w.Code, w.Body.String())
	}
	waitForLock(false)
	if err := blocker.Rollback(); err != nil {
		t.Fatal(err)
	}
	if _, err := h.Service.getSharedProjectByID(ctx, 1, 1); err != nil {
		t.Fatalf("cancelled delete lost the record: %v", err)
	}
}
