package main

import (
	"net/http"
	"net/http/httptest"
	"testing"
	"time"

	"studify/internal/auth"
	"studify/internal/auth/session"
	"studify/internal/auth/token"
	"studify/internal/config"
)

func TestAPIOriginPolicy(t *testing.T) {
	const frontend = "https://app.example.test"
	h := &Handler{Config: &config.Config{}, Auth: &auth.Handler{Cookies: token.NewCookies(true, time.Minute, time.Hour)}, Session: &session.Handler{}}
	registry, metrics := initPrometheus()
	server := httptest.NewTLSServer(newRouter(h, nil, []string{frontend}, registry, metrics))
	defer server.Close()
	send := func(method, path string, headers http.Header, want int) {
		t.Helper()
		req, err := http.NewRequestWithContext(t.Context(), method, server.URL+path, nil)
		if err != nil {
			t.Fatal(err)
		}
		req.Header = headers
		resp, err := server.Client().Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		if resp.StatusCode != want {
			t.Errorf("%s %s %v returned %d, want %d", method, path, headers, resp.StatusCode, want)
		}
		if want == 403 && (len(resp.Cookies()) != 0 || resp.Header.Get("Access-Control-Allow-Origin") != "") {
			t.Error("rejected request changed cookies or allowed origin")
		}
		if method == "OPTIONS" && resp.Header.Get("Access-Control-Allow-Origin") != frontend {
			t.Fatal("valid preflight rejected")
		}
	}
	for _, route := range []struct{ method, path string }{
		{"POST", "/api/auth/logout"}, {"POST", "/api/auth/logout-all"}, {"POST", "/api/auth/refresh"},
		{"POST", "/api/users/me/avatar"}, {"POST", "/api/auth/login"}, {"GET", "/api/auth/session"},
		{"PUT", "/api/shared-projects/1"}, {"PATCH", "/api/users/me/email"}, {"DELETE", "/api/users/me"},
	} {
		send(route.method, route.path, http.Header{"Origin": {"https://other.example.test"}, "Content-Type": {"multipart/form-data; boundary=example"}, "Sec-Fetch-Site": {"same-site"}}, 403)
	}
	const logout = "/api/auth/logout"
	for _, headers := range []http.Header{
		{"Origin": {"null"}}, {"Origin": {frontend, "https://other.example.test"}},
		{"Origin": {frontend + ".invalid"}}, {"Origin": {"http://app.example.test"}},
		{"Origin": {frontend + ":1234"}}, {"Sec-Fetch-Site": {"cross-site"}},
		{"Sec-Fetch-Site": {"same-site"}}, {"Referer": {"https://other.example.test/form"}},
	} {
		send("POST", logout, headers, 403)
	}
	send("POST", logout, http.Header{"Origin": {frontend}, "Sec-Fetch-Site": {"same-site"}}, 204)
	send("POST", logout, http.Header{"Referer": {frontend + "/share"}}, 204)
	send("POST", logout, http.Header{}, 204)
	send("GET", "/api/auth/session", http.Header{"Sec-Fetch-Site": {"same-origin"}}, 200)
	send("OPTIONS", logout, http.Header{"Origin": {frontend}, "Access-Control-Request-Method": {"POST"}}, 200)
}
