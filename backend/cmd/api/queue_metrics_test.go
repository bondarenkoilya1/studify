package main

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"studify/internal/testdb"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/promhttp"
)

func TestQueueMetricsExposeBacklogAndFailedScrape(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 15*time.Second)
	defer cancel()
	db := testdb.OpenMigrated(t, ctx)
	if _, err := db.ExecContext(ctx, `
		WITH owner AS (
			INSERT INTO users (email, password_hash)
			VALUES ('queue-metrics@example.com', 'fixture') RETURNING id
		)
		INSERT INTO mail_outbox (user_id, payload, next_attempt_at, expires_at)
		SELECT id, '\x00', now() + delay, now() + interval '1 hour'
		FROM owner CROSS JOIN (VALUES (interval '-1 hour'), (interval '10 minutes')) AS due(delay);
		INSERT INTO subject_file_cleanup (path, retry_after)
		VALUES ('ready-fixture', now()), ('deferred-fixture', now() + interval '1 minute');
	`); err != nil {
		t.Fatal(err)
	}

	reg := prometheus.NewRegistry()
	reg.MustRegister(newQueueMetrics(db))
	handler := promhttp.HandlerFor(reg, promhttp.HandlerOpts{})
	scrape := func() string {
		w := httptest.NewRecorder()
		handler.ServeHTTP(w, httptest.NewRequest(http.MethodGet, "/metrics", nil))
		if w.Code != http.StatusOK {
			t.Fatalf("scrape returned %d: %s", w.Code, w.Body)
		}
		return w.Body.String()
	}

	body := scrape()
	for _, series := range []string{
		"studify_queue_scrape_success 1",
		`studify_queue_entries{queue="mail",state="ready"} 1`,
		`studify_queue_entries{queue="mail",state="deferred"} 1`,
		`studify_queue_entries{queue="file_cleanup",state="ready"} 1`,
		`studify_queue_entries{queue="file_cleanup",state="deferred"} 1`,
	} {
		if !strings.Contains(body, series) {
			t.Errorf("missing metric %s", series)
		}
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	body = scrape()
	if !strings.Contains(body, "studify_queue_scrape_success 0") || strings.Contains(body, "studify_queue_entries") {
		t.Fatalf("expected a failed scrape without stale queue counts: %s", body)
	}
}
