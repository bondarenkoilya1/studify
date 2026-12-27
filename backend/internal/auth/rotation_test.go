package auth

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"studify/internal"
	"studify/internal/auth/credentials"
	"studify/internal/auth/session"
	"studify/internal/auth/token"
	"studify/internal/testdb"
	"studify/internal/user"
)

func rotationFixture(t *testing.T) (*Handler, token.Pair) {
	t.Helper()
	ctx := t.Context()
	db := testdb.OpenMigrated(t, ctx)
	manager := token.NewManager([]byte("test-access"), []byte("test-refresh"), "test", time.Minute, time.Hour)
	cookies := token.NewCookies(false, time.Minute, time.Hour)
	service := NewService(db, manager, cookies, nil, session.NewService(db), nil)
	owner, err := user.InsertUser(ctx, db, "owner@example.test", "unused")
	if err != nil {
		t.Fatal(err)
	}
	pair, err := service.newSession(ctx, db, internal.UserID(owner.ID), session.Input{})
	if err != nil {
		t.Fatal(err)
	}
	return &Handler{Service: service, Cookies: cookies}, pair
}

func checkRefresh(h *Handler, refresh token.RefreshToken) *httptest.ResponseRecorder {
	req := httptest.NewRequest(http.MethodGet, "/api/auth/session", nil)
	req.AddCookie(&http.Cookie{Name: "refresh_token", Value: string(refresh)})
	w := httptest.NewRecorder()
	h.CheckSession(w, req)
	return w
}

func expectRotation(t *testing.T, h *Handler, w *httptest.ResponseRecorder, old token.RefreshToken) token.RefreshToken {
	t.Helper()
	var body sessionResponse
	if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &body) != nil || !body.Authenticated || body.User == nil || body.User.Email != "owner@example.test" {
		t.Fatalf("expected authenticated owner, got %d %s", w.Code, w.Body.String())
	}
	req := httptest.NewRequest(http.MethodGet, "/", nil)
	for _, c := range w.Result().Cookies() {
		req.AddCookie(c)
	}
	access, err := h.Cookies.AccessToken(req)
	if err != nil {
		t.Fatal(err)
	}
	owner, err := h.Service.userFromAccess(t.Context(), access)
	if err != nil || owner == nil || owner.ID != body.User.ID {
		t.Fatalf("invalid access cookie: %v", err)
	}
	next, err := h.Cookies.RefreshToken(req)
	if err != nil || next == old || next == "" {
		t.Fatal("missing replacement refresh cookie")
	}
	return next
}

func TestRefreshRollsBackOnProfileFailure(t *testing.T) {
	h, pair := rotationFixture(t)
	db := h.Service.db
	// Break only the profile read in this test's private schema. The owner
	// lock, session update and token replacement can all still execute.
	if _, err := db.ExecContext(t.Context(), "ALTER TABLE users RENAME avatar_url TO unavailable_avatar"); err != nil {
		t.Fatal(err)
	}
	failed := checkRefresh(h, pair.Refresh)
	if failed.Code != 500 || len(failed.Header().Values("Set-Cookie")) != 0 {
		t.Fatalf("expected 500 without cookies, got %d", failed.Code)
	}
	if _, err := db.ExecContext(t.Context(), "ALTER TABLE users RENAME unavailable_avatar TO avatar_url"); err != nil {
		t.Fatal(err)
	}
	expectRotation(t, h, checkRefresh(h, pair.Refresh), pair.Refresh)
}

func TestConcurrentRefreshAndLostResponse(t *testing.T) {
	h, pair := rotationFixture(t)
	start := make(chan struct{})
	responses := make(chan *httptest.ResponseRecorder, 2)
	for range 2 {
		go func() { <-start; responses <- checkRefresh(h, pair.Refresh) }()
	}
	close(start)
	winner, loser := <-responses, <-responses
	if winner.Code != http.StatusOK {
		winner, loser = loser, winner
	}
	next := expectRotation(t, h, winner, pair.Refresh)
	// If the winner's response never arrives, the browser still presents
	// the old token. Neither endpoint may reissue the replacement or clear it.
	for _, w := range []*httptest.ResponseRecorder{loser, checkRefresh(h, pair.Refresh)} {
		var body struct {
			Code string `json:"code"`
		}
		if w.Code != 409 || json.Unmarshal(w.Body.Bytes(), &body) != nil || body.Code != "session_already_refreshed" || len(w.Header().Values("Set-Cookie")) != 0 {
			t.Fatalf("expected conflict without cookies, got %d %s", w.Code, w.Body.String())
		}
	}
	req := httptest.NewRequest(http.MethodPost, "/api/auth/refresh", nil)
	req.AddCookie(&http.Cookie{Name: "refresh_token", Value: string(pair.Refresh)})
	w := httptest.NewRecorder()
	h.RefreshTokens(w, req)
	if w.Code != 401 || len(w.Header().Values("Set-Cookie")) != 0 {
		t.Fatalf("expected 401 without cookies, got %d", w.Code)
	}
	expectRotation(t, h, checkRefresh(h, next), next)
}

func TestRefreshRejectsInvalidSession(t *testing.T) {
	for _, scenario := range []string{"expired", "revoked", "logout", "different owner", "password change"} {
		t.Run(scenario, func(t *testing.T) {
			h, pair := rotationFixture(t)
			ctx := t.Context()
			s := h.Service
			id, sid, err := s.tokenManager.ParseAccess(pair.Access)
			if err != nil {
				t.Fatal(err)
			}
			switch scenario {
			case "expired":
				_, err = s.db.ExecContext(ctx, "UPDATE refresh_tokens SET expires_at = NOW() - INTERVAL '1 minute'")
			case "revoked":
				err = s.sessions.RevokeSession(ctx, int64(id), sid)
			case "logout":
				err = s.logout(ctx, pair.Refresh)
			case "different owner":
				other, e := user.InsertUser(ctx, s.db, "other@example.test", "unused")
				if e != nil {
					t.Fatal(e)
				}
				_, err = s.db.ExecContext(ctx, "UPDATE sessions SET user_id=$1 WHERE id=$2", other.ID, sid)
			case "password change":
				hash, e := credentials.HashPassword("oldPassword123")
				if e != nil {
					t.Fatal(e)
				}
				if _, e = s.db.ExecContext(ctx, "UPDATE users SET password_hash=$1 WHERE id=$2", hash, id); e != nil {
					t.Fatal(e)
				}
				err = user.NewService(s.db, nil).UpdateUserPassword(ctx, int64(id), "oldPassword123", "newPassword123")
			}
			if err != nil {
				t.Fatal(err)
			}
			w := checkRefresh(h, pair.Refresh)
			var body sessionResponse
			if w.Code != 200 || json.Unmarshal(w.Body.Bytes(), &body) != nil || body.Authenticated || body.User != nil {
				t.Fatalf("expected guest, got %d %s", w.Code, w.Body.String())
			}
			cookies := w.Result().Cookies()
			if len(cookies) != 2 || cookies[0].MaxAge >= 0 || cookies[1].MaxAge >= 0 {
				t.Fatal("expected expired cookies")
			}
		})
	}
}

func TestRefreshCookiesWaitForCommit(t *testing.T) {
	h, pair := rotationFixture(t)
	ctx := t.Context()
	db := h.Service.db
	// Both rows share a session ID. This test-only constraint lets the
	// rotation finish all SQL statements but rejects the transaction at commit.
	if _, err := db.ExecContext(ctx, `ALTER TABLE refresh_tokens ADD CONSTRAINT fail_rotation
 UNIQUE (session_id) DEFERRABLE INITIALLY DEFERRED`); err != nil {
		t.Fatal(err)
	}
	post := func() *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, "/api/auth/refresh", nil)
		req.AddCookie(&http.Cookie{Name: "refresh_token", Value: string(pair.Refresh)})
		w := httptest.NewRecorder()
		h.RefreshTokens(w, req)
		return w
	}
	failed := post()
	if failed.Code != http.StatusInternalServerError || len(failed.Header().Values("Set-Cookie")) != 0 {
		t.Fatalf("expected 500 without cookies, got %d", failed.Code)
	}
	if _, err := db.ExecContext(ctx, "ALTER TABLE refresh_tokens DROP CONSTRAINT fail_rotation"); err != nil {
		t.Fatal(err)
	}
	w := post()
	if w.Code != http.StatusNoContent || len(w.Result().Cookies()) != 2 {
		t.Fatalf("expected 204 and both cookies, got %d", w.Code)
	}
}
