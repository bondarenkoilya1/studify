package main

import (
	"context"
	"database/sql"
	"time"

	"github.com/prometheus/client_golang/prometheus"
)

type queueMetrics struct {
	db      *sql.DB
	entries *prometheus.Desc
	success *prometheus.Desc
}

func newQueueMetrics(db *sql.DB) *queueMetrics {
	return &queueMetrics{
		db: db,
		entries: prometheus.NewDesc("studify_queue_entries", "Entries waiting in a background queue",
			[]string{"queue", "state"}, nil),
		success: prometheus.NewDesc("studify_queue_scrape_success",
			"Whether the background queue counts could be read from PostgreSQL", nil, nil),
	}
}

func (q *queueMetrics) Describe(ch chan<- *prometheus.Desc) {
	ch <- q.entries
	ch <- q.success
}

func (q *queueMetrics) Collect(ch chan<- prometheus.Metric) {
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()

	var mailReady, mailDeferred, filesReady, filesDeferred int64
	err := q.db.QueryRowContext(ctx, `
		SELECT mail.ready, mail.total - mail.ready, files.ready, files.total - files.ready
		FROM (SELECT count(*) FILTER (WHERE next_attempt_at <= now()) AS ready, count(*) AS total
			FROM mail_outbox WHERE expires_at > now()) mail
		CROSS JOIN (SELECT count(*) FILTER (WHERE retry_after <= now()) AS ready, count(*) AS total
			FROM subject_file_cleanup) files
	`).Scan(&mailReady, &mailDeferred, &filesReady, &filesDeferred)
	if err != nil {
		ch <- prometheus.MustNewConstMetric(q.success, prometheus.GaugeValue, 0)
		return
	}

	ch <- prometheus.MustNewConstMetric(q.success, prometheus.GaugeValue, 1)
	ch <- prometheus.MustNewConstMetric(q.entries, prometheus.GaugeValue, float64(mailReady), "mail", "ready")
	ch <- prometheus.MustNewConstMetric(q.entries, prometheus.GaugeValue, float64(mailDeferred), "mail", "deferred")
	ch <- prometheus.MustNewConstMetric(q.entries, prometheus.GaugeValue, float64(filesReady), "file_cleanup", "ready")
	ch <- prometheus.MustNewConstMetric(q.entries, prometheus.GaugeValue, float64(filesDeferred), "file_cleanup", "deferred")
}
