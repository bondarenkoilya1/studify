package main

import (
	"context"
	"database/sql"
	"time"

	"github.com/prometheus/client_golang/prometheus"
)

type queueMetrics struct {
	db      *sql.DB
	mailJob func() *int64
	fileJob func() *string
	oldest  *prometheus.Desc
	entries *prometheus.Desc
	success *prometheus.Desc
}

func newQueueMetrics(db *sql.DB, mailJob func() *int64, fileJob func() *string) *queueMetrics {
	return &queueMetrics{
		db:      db,
		mailJob: mailJob,
		fileJob: fileJob,
		oldest:  prometheus.NewDesc("studify_queue_oldest_ready_seconds", "Seconds overdue for the oldest runnable job, zero if none", []string{"queue"}, nil),
		entries: prometheus.NewDesc("studify_queue_entries", "Queue entries by scheduling state",
			[]string{"queue", "state"}, nil),
		success: prometheus.NewDesc("studify_queue_scrape_success",
			"Whether the background queue counts could be read from PostgreSQL", nil, nil),
	}
}

func (q *queueMetrics) Describe(ch chan<- *prometheus.Desc) {
	ch <- q.oldest
	ch <- q.entries
	ch <- q.success
}

func (q *queueMetrics) Collect(ch chan<- prometheus.Metric) {
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	defer cancel()

	type stats struct {
		ready, deferred, active, age float64
	}
	var mail, files stats
	// A mail lease moves the due time forward, while file cleanup holds a row lock.
	// Classify the active row first so neither worker inflates the backlog.
	err := q.db.QueryRowContext(ctx, `
		WITH jobs AS (
			SELECT 'mail' AS queue, next_attempt_at AS due, id IS NOT DISTINCT FROM $1 AS active
			FROM mail_outbox WHERE expires_at > now()
			UNION ALL
			SELECT 'file_cleanup', retry_after, path IS NOT DISTINCT FROM $2
			FROM subject_file_cleanup
		), counts AS (
			SELECT queue,
				count(*) FILTER (WHERE NOT active AND due <= now()) AS ready,
				count(*) FILTER (WHERE NOT active AND due > now()) AS deferred,
				count(*) FILTER (WHERE active) AS running,
				extract(epoch FROM now() - min(due) FILTER (WHERE NOT active AND due <= now())) AS age
			FROM jobs GROUP BY queue
		)
		SELECT coalesce(m.ready,0), coalesce(m.deferred,0), coalesce(m.running,0), coalesce(m.age,0),
		       coalesce(f.ready,0), coalesce(f.deferred,0), coalesce(f.running,0), coalesce(f.age,0)
		FROM (SELECT 1) seed
		LEFT JOIN counts m ON m.queue = 'mail'
		LEFT JOIN counts f ON f.queue = 'file_cleanup'
	`, q.mailJob(), q.fileJob()).Scan(
		&mail.ready, &mail.deferred, &mail.active, &mail.age,
		&files.ready, &files.deferred, &files.active, &files.age,
	)
	if err != nil {
		ch <- prometheus.MustNewConstMetric(q.success, prometheus.GaugeValue, 0)
		return
	}
	ch <- prometheus.MustNewConstMetric(q.success, prometheus.GaugeValue, 1)
	emit := func(name string, s stats) {
		ch <- prometheus.MustNewConstMetric(q.entries, prometheus.GaugeValue, s.ready, name, "ready")
		ch <- prometheus.MustNewConstMetric(q.entries, prometheus.GaugeValue, s.deferred, name, "deferred")
		ch <- prometheus.MustNewConstMetric(q.entries, prometheus.GaugeValue, s.active, name, "in_progress")
		ch <- prometheus.MustNewConstMetric(q.oldest, prometheus.GaugeValue, s.age, name)
	}
	emit("mail", mail)
	emit("file_cleanup", files)
}
