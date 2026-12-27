package mail

import (
	"context"
	"database/sql"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"slices"
	"sync/atomic"
	"testing"
	"time"

	"studify/internal/config"
	"studify/internal/httpx"
	"studify/internal/reminder"
	"studify/internal/testdb"

	"github.com/go-chi/chi/v5"
)

func TestCanceledStudyReminderDoesNotRetry(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Second)
	defer cancel()
	db := testdb.OpenMigrated(t, ctx)

	userID, taskID, reminderID := dueReminder(t, ctx, db)

	mailer, connections := temporarilyUnavailableSMTP(t, ctx)
	service, err := NewService(db, mailer, &config.Config{
		AppURL: "http://localhost", TOTPEncryptionKey: make([]byte, 32),
	})
	if err != nil {
		t.Fatal(err)
	}
	var deliveries []string
	record := func(outcome string) { deliveries = append(deliveries, outcome) }
	if queued, err := service.queueStudyReminder(ctx); err != nil || !queued {
		t.Fatalf("queue due reminder: queued=%t, err=%v", queued, err)
	}
	if attempted, err := service.deliverNext(ctx, record); err != nil || !attempted {
		t.Fatalf("attempt first delivery: attempted=%t, err=%v", attempted, err)
	}
	if !slices.Equal(deliveries, []string{"retry"}) {
		t.Fatalf("expected a scheduled retry after SMTP rejection, got %v", deliveries)
	}

	var attempts int
	var waiting bool
	err = db.QueryRowContext(ctx, `SELECT attempts, next_attempt_at > clock_timestamp()
		FROM mail_outbox WHERE reminder_id = $1`, reminderID).Scan(&attempts, &waiting)
	if err != nil || attempts != 1 || !waiting {
		t.Fatalf("expected one failed attempt waiting to retry: attempts=%d, waiting=%t, err=%v", attempts, waiting, err)
	}
	// Advance the job to its retry window without sleeping or running the background worker.
	if _, err := db.ExecContext(ctx, `UPDATE mail_outbox SET next_attempt_at = clock_timestamp() WHERE reminder_id = $1`, reminderID); err != nil {
		t.Fatal(err)
	}

	router := chi.NewRouter()
	router.Delete("/api/reminders/{target}/{id}", (&reminder.Handler{DB: db}).Delete)
	request := httptest.NewRequestWithContext(context.WithValue(ctx, httpx.UserIDKey, userID), http.MethodDelete,
		fmt.Sprintf("/api/reminders/task/%d", taskID), nil)
	response := httptest.NewRecorder()
	router.ServeHTTP(response, request)
	if response.Code != http.StatusNoContent {
		t.Fatalf("cancel reminder: status %d, response %s", response.Code, response.Body)
	}

	var stillQueued bool
	err = db.QueryRowContext(ctx, `SELECT EXISTS (SELECT 1 FROM mail_outbox WHERE reminder_id = $1)`, reminderID).Scan(&stillQueued)
	if err != nil || stillQueued {
		t.Fatalf("canceled retry should be removed from the outbox: queued=%t, err=%v", stillQueued, err)
	}
	if queued, err := service.queueStudyReminder(ctx); err != nil || queued {
		t.Fatalf("canceled reminder should not be queued again: queued=%t, err=%v", queued, err)
	}
	if err := service.deliverBatch(ctx, record); err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(deliveries, []string{"retry"}) || connections.Load() != 1 {
		t.Fatalf("canceled reminder reached delivery again: outcomes=%v, connections=%d", deliveries, connections.Load())
	}
}

func temporarilyUnavailableSMTP(t *testing.T, ctx context.Context) (*Mailer, *atomic.Int32) {
	t.Helper()
	listener, err := (&net.ListenConfig{}).Listen(ctx, "tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	connections := new(atomic.Int32)
	done := make(chan struct{})
	go func() {
		defer close(done)
		for {
			conn, err := listener.Accept()
			if err != nil {
				return
			}
			connections.Add(1)
			_, _ = io.WriteString(conn, "421 Temporary SMTP failure\r\n")
			_ = conn.Close()
		}
	}()
	t.Cleanup(func() {
		_ = listener.Close()
		<-done
	})
	return NewMailer(listener.Addr().String(), "sender@example.com", "", ""), connections
}

func dueReminder(t *testing.T, ctx context.Context, db *sql.DB) (int64, int64, int64) {
	t.Helper()
	var userID, taskID, reminderID int64
	err := db.QueryRowContext(ctx, `
		WITH account AS (
			INSERT INTO users (email, password_hash, is_email_verified)
			VALUES ('student@example.com', 'fixture', true) RETURNING id
		), subject AS (
			INSERT INTO subjects (user_id, name) SELECT id, 'Mathematics' FROM account RETURNING id
		), task AS (
			INSERT INTO tasks (subject_id, name, type, deadline)
			SELECT id, 'Exercises', 'other', clock_timestamp() + interval '10 minutes' FROM subject RETURNING id
		)
		INSERT INTO study_reminders (task_id, lead_minutes, time_zone)
		SELECT id, 30, 'UTC' FROM task RETURNING (SELECT id FROM account), task_id, id
	`).Scan(&userID, &taskID, &reminderID)
	if err != nil {
		t.Fatal(err)
	}

	return userID, taskID, reminderID
}

func TestReminderChangedWhileLeased(t *testing.T) {
	for name, change := range map[string]string{
		"cancel": "DELETE FROM study_reminders WHERE task_id=$1",
		"move":   "UPDATE tasks SET deadline=deadline+interval '1 day' WHERE id=$1",
	} {
		t.Run(name, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
			defer cancel()
			db := testdb.OpenMigrated(t, ctx)
			uid, taskID, _ := dueReminder(t, ctx, db)
			mailer, connections := temporarilyUnavailableSMTP(t, ctx)
			service, err := NewService(db, mailer, &config.Config{AppURL: "http://localhost", TOTPEncryptionKey: make([]byte, 32)})
			if err != nil {
				t.Fatal(err)
			}
			if ok, err := service.queueStudyReminder(ctx); err != nil || !ok {
				t.Fatalf("queue: %v %v", ok, err)
			}
			// Pause delivery at the account check, after the lease has committed.
			tx, err := db.BeginTx(ctx, nil)
			if err != nil {
				t.Fatal(err)
			}
			defer func() { _ = tx.Rollback() }()
			if _, err = tx.ExecContext(ctx, "SELECT id FROM users WHERE id=$1 FOR UPDATE", uid); err != nil {
				t.Fatal(err)
			}
			done := make(chan error, 1)
			go func() { _, err := service.deliverNext(ctx, func(string) {}); done <- err }()
			for {
				var attempts int
				if err = db.QueryRowContext(ctx, "SELECT attempts FROM mail_outbox").Scan(&attempts); err != nil {
					t.Fatal(err)
				}
				if attempts == 1 {
					break
				}
				time.Sleep(5 * time.Millisecond)
			}
			if _, err = tx.ExecContext(ctx, change, taskID); err != nil {
				t.Fatal(err)
			}
			if err = tx.Commit(); err != nil {
				t.Fatal(err)
			}
			if err = <-done; err != nil {
				t.Fatal(err)
			}
			if connections.Load() != 0 {
				t.Fatal("stale reminder reached SMTP")
			}
			if err = service.deliverBatch(ctx, func(string) {}); err != nil {
				t.Fatal(err)
			}
			var count int
			if err = db.QueryRowContext(ctx, "SELECT count(*) FROM mail_outbox").Scan(&count); err != nil || count != 0 {
				t.Fatalf("obsolete backlog=%d err=%v", count, err)
			}
		})
	}
}
