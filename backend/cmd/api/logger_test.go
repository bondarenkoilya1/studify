package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"net/textproto"
	"strings"
	"testing"

	"studify/internal/middlewares"
	"studify/internal/util"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

func TestProductionLogs(t *testing.T) {
	t.Setenv("STUDIFY_ENVIRONMENT", "staging")
	t.Setenv("STUDIFY_RELEASE", "abc1234")
	var buf bytes.Buffer
	old := slog.Default()
	t.Cleanup(func() { slog.SetDefault(old) })
	slog.SetDefault(newLogger(&buf, true))
	r := chi.NewRouter()
	reg, m := initPrometheus()
	r.Use(middlewares.RequestID, middlewares.RequestLogger, middlewares.Metrics(m.requestsTotal, m.requestsDuration), middlewares.Recover)
	r.Get("/livez", live)
	var dbErr error
	r.Get("/readyz", ready(func(context.Context) error { return dbErr }))
	r.Get("/file/{id}", func(w http.ResponseWriter, r *http.Request) {
		slog.ErrorContext(r.Context(), "query failed", util.AttrError(fmt.Errorf("private-password: %w", &pgconn.PgError{Code: "23505", Detail: "private-email"})))
		slog.ErrorContext(r.Context(), "delivery failed", util.AttrError(&textproto.Error{Code: 550, Msg: "https://private-link/?token=private-jwt"}))
		panic("private-content")
	})
	request := func(path string) string {
		req := httptest.NewRequest(http.MethodGet, path, strings.NewReader("private-body"))
		req.Header.Set("Authorization", "Bearer private-jwt")
		req.Header.Set("Cookie", "session=private-cookie")
		w := httptest.NewRecorder()
		r.ServeHTTP(w, req)
		return w.Header().Get("X-Correlation-ID")
	}
	request("/livez")
	request("/readyz")
	if buf.Len() != 0 {
		t.Fatal("healthy probes reached INFO")
	}
	dbErr = errors.New("private-password")
	request("/readyz")
	request("/private-unknown")
	id := request("/file/private-name?code=private-2fa")
	raw := buf.String()
	if strings.Contains(raw, "private-") || id == "" || strings.Count(raw, id) != 4 {
		t.Fatal("unsafe or incomplete logs")
	}
	for _, want := range []string{"postgres:23505", "smtp:550", `"path":"/file/{id}"`, `"path":"unknown"`, `"status":503`, `"status":500`} {
		if !strings.Contains(raw, want) {
			t.Errorf("missing %s", want)
		}
	}
	for _, line := range strings.Split(strings.TrimSpace(raw), "\n") {
		var row map[string]any
		if json.Unmarshal([]byte(line), &row) != nil || row["service"] != "api" || row["release"] != "abc1234" || row["environment"] != "staging" {
			t.Fatal("invalid log metadata")
		}
		if row["msg"] == "request completed" && row["duration_ms"] == nil {
			t.Fatal("missing duration")
		}
	}
	families, err := reg.Gather()
	if err != nil {
		t.Fatal(err)
	}
	for _, family := range families {
		if family.GetName() == "studify_requests_total" && len(family.Metric) == 5 {
			return
		}
	}
	t.Fatal("missing request metrics")
}
