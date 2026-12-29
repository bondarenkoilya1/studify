package mail

import (
	"context"
	"fmt"
	"net"
	"net/textproto"
	"slices"
	"testing"
	"time"

	"studify/internal/config"
	"studify/internal/testdb"
)

// Accept one message, holding the greeting until the test releases it.
func heldSMTP(t *testing.T, ctx context.Context) (*Mailer, <-chan struct{}, chan<- struct{}, <-chan error) {
	t.Helper()
	l, err := (&net.ListenConfig{}).Listen(ctx, "tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { l.Close() })
	ready, release, done := make(chan struct{}), make(chan struct{}), make(chan error, 1)
	go func() {
		done <- func() error {
			c, err := l.Accept()
			if err != nil {
				return err
			}
			defer c.Close()
			if err := c.SetDeadline(time.Now().Add(5 * time.Second)); err != nil {
				return err
			}
			close(ready)
			select {
			case <-release:
			case <-ctx.Done():
				return ctx.Err()
			}
			p := textproto.NewConn(c)
			for _, line := range []string{"220 localhost", "250 localhost", "250 sender", "250 recipient", "354 data"} {
				if err := p.PrintfLine("%s", line); err != nil {
					return err
				}
				if line == "354 data" {
					_, err = p.ReadDotBytes()
				} else {
					_, err = p.ReadLine()
				}
				if err != nil {
					return err
				}
			}
			if err = p.PrintfLine("250 accepted"); err != nil {
				return err
			}
			if _, err = p.ReadLine(); err != nil {
				return err
			}
			return p.PrintfLine("221 bye")
		}()
	}()
	return NewMailer(l.Addr().String(), "sender@example.com", "", ""), ready, release, done
}

func TestOutboxRestartAndAccountLocks(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Second)
	defer cancel()
	db := testdb.OpenMigrated(t, ctx)
	uid, _, _ := dueReminder(t, ctx, db)
	cfg := &config.Config{AppURL: "http://localhost", TOTPEncryptionKey: make([]byte, 32)}
	failed, _ := temporarilyUnavailableSMTP(t, ctx)
	first, err := NewService(db, failed, cfg)
	if err != nil {
		t.Fatal(err)
	}
	if ok, err := first.queueStudyReminder(ctx); err != nil || !ok {
		t.Fatalf("queue: %v %v", ok, err)
	}
	var outcomes []string
	record := func(s string) { outcomes = append(outcomes, s) }
	if err = first.deliverBatch(ctx, record); err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(outcomes, []string{"retry"}) {
		t.Fatal(outcomes)
	}
	smtp, ready, release, done := heldSMTP(t, ctx)
	restarted, err := NewService(db, smtp, cfg)
	if err != nil {
		t.Fatal(err)
	}
	if ok, err := restarted.deliverNext(ctx, record); err != nil || ok {
		t.Fatalf("premature retry: %v %v", ok, err)
	}
	if _, err = db.ExecContext(ctx, "UPDATE mail_outbox SET next_attempt_at=clock_timestamp()"); err != nil {
		t.Fatal(err)
	}
	sent := make(chan error, 1)
	go func() { sent <- restarted.deliverBatch(ctx, record) }()
	select {
	case <-ready:
	case err := <-sent:
		t.Fatalf("expected SMTP: %v", err)
	case <-ctx.Done():
		t.Fatal(ctx.Err())
	}
	if first.ActiveJob() != nil || restarted.ActiveJob() == nil {
		t.Fatal("unexpected active SMTP lease")
	}
	// Compare both lock strengths with the same SMTP connection held open.
	for _, lock := range []string{"NO KEY UPDATE", "UPDATE"} {
		results := make(chan error, 8)
		start := time.Now()
		for range cap(results) {
			go func() {
				probe, stop := context.WithTimeout(ctx, 250*time.Millisecond)
				defer stop()
				_, err := db.ExecContext(probe, "SELECT id FROM users WHERE id=$1 FOR "+lock, uid)
				if err != nil && probe.Err() == nil {
					err = fmt.Errorf("query: %w", err)
				} else {
					err = probe.Err()
				}
				results <- err
			}()
		}
		timedOut := 0
		for range cap(results) {
			switch err := <-results; err {
			case context.DeadlineExceeded:
				timedOut++
			case nil:
			default:
				t.Fatal(err)
			}
		}
		t.Logf("FOR %s: %d/8 timed out, elapsed %v, pool open %d", lock, timedOut, time.Since(start), db.Stats().OpenConnections)
	}
	close(release)
	if err := <-sent; err != nil {
		t.Fatal(err)
	}
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	var outcome string
	var backlog int
	if err = db.QueryRowContext(ctx, "SELECT outcome,(SELECT count(*) FROM mail_outbox) FROM study_reminders").Scan(&outcome, &backlog); err != nil || outcome != "accepted" || backlog != 0 || !slices.Equal(outcomes, []string{"retry", "accepted"}) {
		t.Fatalf("outcome=%s backlog=%d events=%v err=%v", outcome, backlog, outcomes, err)
	}
}

// Simulate process shutdown before SMTP accepts DATA, with a second worker
// picking up the outstanding lease and a full batch of waiting messages.
func TestWorkerShutdownWithBacklog(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Second)
	defer cancel()
	db := testdb.OpenMigrated(t, ctx)
	uid, _, _ := dueReminder(t, ctx, db)
	cfg := &config.Config{TOTPEncryptionKey: make([]byte, 32)}
	worker, stop := context.WithCancel(ctx)
	defer stop()
	smtp, ready, _, _ := heldSMTP(t, worker)
	first, err := NewService(db, smtp, cfg)
	if err != nil {
		t.Fatal(err)
	}
	for range 40 {
		if err := first.QueuePasswordChanged(ctx, uid, "student@example.com"); err != nil {
			t.Fatal(err)
		}
	}
	done := make(chan struct{})
	go func() {
		defer close(done)
		first.RunOutbox(worker, func(s string) { t.Errorf("unexpected delivery: %s", s) }, func() { t.Error("worker failed") })
	}()
	select {
	case <-ready:
	case <-ctx.Done():
		t.Fatal(ctx.Err())
	}
	stop()
	<-done
	failed, connections := temporarilyUnavailableSMTP(t, ctx)
	restarted, err := NewService(db, failed, cfg)
	if err != nil {
		t.Fatal(err)
	}
	var leasedID int64
	if err := db.QueryRowContext(ctx, "SELECT id FROM mail_outbox WHERE attempts=1 AND next_attempt_at>clock_timestamp()").Scan(&leasedID); err != nil {
		t.Fatal(err)
	}
	check := func(waiting, leased, retries int) {
		t.Helper()
		var pending, held, deferred int
		err := db.QueryRowContext(ctx, `SELECT count(*) FILTER(WHERE attempts=0),
 count(*) FILTER(WHERE attempts=1 AND id=$1),
 count(*) FILTER(WHERE attempts>0 AND (id<>$1 OR attempts=2))
 FROM mail_outbox`, leasedID).Scan(&pending, &held, &deferred)
		if err != nil || waiting != pending || leased != held || retries != deferred {
			t.Fatalf("pending=%d held=%d retry=%d err=%v", pending, held, deferred, err)
		}
	}
	check(39, 1, 0)
	start := time.Now()
	retry := func(s string) {
		if s != "retry" {
			t.Errorf("unexpected result: %s", s)
		}
	}
	if err = restarted.deliverBatch(ctx, retry); err != nil {
		t.Fatal(err)
	}
	check(19, 1, 20)
	if _, err = db.ExecContext(ctx, "UPDATE mail_outbox SET next_attempt_at=clock_timestamp() WHERE id=$1", leasedID); err != nil {
		t.Fatal(err)
	}
	if err = restarted.deliverBatch(ctx, retry); err != nil {
		t.Fatal(err)
	}
	check(0, 0, 40)
	if connections.Load() != 40 {
		t.Fatal(connections.Load())
	}
	t.Logf("40 deferred after two batches in %v", time.Since(start))
}
