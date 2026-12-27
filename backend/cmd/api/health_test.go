package main

import (
	"context"
	"errors"
	"net/http/httptest"
	"testing"
	"time"

	"studify/internal/auth/session"
	"studify/internal/config"
)

func TestHealthProbes(t *testing.T) {
	registry, metrics := initPrometheus()
	calls := 0
	ping := func(ctx context.Context) error {
		calls++
		deadline, ok := ctx.Deadline()
		if !ok || time.Until(deadline) > time.Second {
			t.Fatal("unbounded database check")
		}
		switch calls {
		case 1:
			return nil
		case 2:
			return errors.New("private database connection details")
		default:
			<-ctx.Done()
			return ctx.Err()
		}
	}
	router := newRouter(&Handler{Config: &config.Config{}, Session: &session.Handler{}}, ping, nil, registry, metrics)
	for _, probe := range []struct {
		path          string
		status, calls int
	}{
		{"/livez", 200, 0}, {"/readyz", 200, 1}, {"/readyz", 503, 2}, {"/livez", 200, 2}, {"/readyz", 503, 3},
	} {
		w := httptest.NewRecorder()
		router.ServeHTTP(w, httptest.NewRequestWithContext(t.Context(), "GET", probe.path, nil))
		if w.Code != probe.status || calls != probe.calls || w.Body.Len() != 0 || w.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("%s: status=%d calls=%d body=%q", probe.path, w.Code, calls, w.Body.String())
		}
	}
}
