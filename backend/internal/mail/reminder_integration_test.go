package mail

import (
	"context"
	"database/sql"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"studify/internal/config"
	"studify/internal/httpx"
	"studify/internal/reminder"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/stdlib"
)

func TestCanceledStudyReminderDoesNotRetry(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 20*time.Second)
	defer cancel()
	db := migratedReminderTestDB(t, ctx)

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

func migratedReminderTestDB(t *testing.T, ctx context.Context) *sql.DB {
	t.Helper()
	dsn := os.Getenv("STUDIFY_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("set STUDIFY_TEST_DATABASE_URL to run the PostgreSQL integration test")
	}
	connection, err := pgx.ParseConfig(dsn)
	if err != nil {
		t.Fatal(err)
	}
	admin := stdlib.OpenDB(*connection)
	t.Cleanup(func() { _ = admin.Close() })
	schema := "reminder_test_" + strings.ReplaceAll(uuid.NewString(), "-", "")
	identifier := pgx.Identifier{schema}.Sanitize()
	if _, err := admin.ExecContext(ctx, "CREATE SCHEMA "+identifier); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		cleanup, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if _, err := admin.ExecContext(cleanup, "DROP SCHEMA "+identifier+" CASCADE"); err != nil {
			t.Errorf("drop integration test schema: %v", err)
		}
	})

	isolated := connection.Copy()
	isolated.RuntimeParams["search_path"] = schema
	db := stdlib.OpenDB(*isolated)
	t.Cleanup(func() { _ = db.Close() })
	migrations, err := filepath.Glob("../../migrations/*.up.sql")
	if err != nil || len(migrations) == 0 {
		t.Fatalf("find migrations: found=%d, err=%v", len(migrations), err)
	}
	for _, migration := range migrations {
		script, err := os.ReadFile(migration)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := db.ExecContext(ctx, string(script)); err != nil {
			t.Fatalf("apply %s: %v", migration, err)
		}
	}
	return db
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
