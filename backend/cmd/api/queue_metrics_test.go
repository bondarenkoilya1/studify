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
	"github.com/prometheus/client_golang/prometheus/collectors"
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
	var activeMail *int64
	var activeFile *string
	reg.MustRegister(newQueueMetrics(db, func() *int64 { return activeMail }, func() *string { return activeFile }))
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
	var id int64
	if err := db.QueryRowContext(ctx, "SELECT id FROM mail_outbox WHERE next_attempt_at > now()").Scan(&id); err != nil {
		t.Fatal(err)
	}
	file := "ready-fixture"
	activeMail, activeFile = &id, &file
	body = scrape()
	for _, want := range []string{
		`studify_queue_entries{queue="mail",state="in_progress"} 1`,
		`studify_queue_entries{queue="mail",state="deferred"} 0`,
		`studify_queue_entries{queue="file_cleanup",state="in_progress"} 1`,
		`studify_queue_entries{queue="file_cleanup",state="ready"} 0`,
		`studify_queue_oldest_ready_seconds{queue="file_cleanup"} 0`,
	} {
		if !strings.Contains(body, want) {
			t.Errorf("missing %s", want)
		}
	}
	families, err := reg.Gather()
	if err != nil {
		t.Fatal(err)
	}
	var mailAge float64
	for _, family := range families {
		if family.GetName() != "studify_queue_oldest_ready_seconds" {
			continue
		}
		for _, sample := range family.Metric {
			if sample.Label[0].GetValue() == "mail" {
				mailAge = sample.GetGauge().GetValue()
			}
		}
	}
	if mailAge < 3600 || mailAge > 3615 {
		t.Fatalf("expected one hour overdue, got %f seconds", mailAge)
	}
	if err := db.Close(); err != nil {
		t.Fatal(err)
	}
	body = scrape()
	if !strings.Contains(body, "studify_queue_scrape_success 0") || strings.Contains(body, "studify_queue_entries") || strings.Contains(body, "studify_queue_oldest_ready_seconds") {
		t.Fatalf("expected a failed scrape without stale queue counts: %s", body)
	}
}

func TestPoolWaitMetrics(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
	defer cancel()
	db := testdb.OpenMigrated(t, ctx)
	db.SetMaxOpenConns(1)
	conn, err := db.Conn(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Close()
	wait, stop := context.WithTimeout(ctx, 75*time.Millisecond)
	defer stop()
	if db.PingContext(wait) == nil {
		t.Fatal("expected blocked connection")
	}
	reg := prometheus.NewRegistry()
	reg.MustRegister(collectors.NewDBStatsCollector(db, "studify"))
	families, err := reg.Gather()
	if err != nil {
		t.Fatal(err)
	}
	seen := 0
	for _, family := range families {
		switch family.GetName() {
		case "go_sql_wait_count_total", "go_sql_wait_duration_seconds_total":
			if family.Metric[0].GetCounter().GetValue() <= 0 {
				t.Errorf("%s did not increase", family.GetName())
			}
			seen++
		}
	}
	if seen != 2 {
		t.Fatal("missing pool wait metrics")
	}
}
