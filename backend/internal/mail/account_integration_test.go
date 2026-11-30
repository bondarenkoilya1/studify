package mail

import (
	"context"
	"testing"
	"time"

	"studify/internal/config"
	"studify/internal/testdb"
)

func TestDeletedAccountDoesNotDeliverLeasedEmail(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 15*time.Second)
	defer cancel()
	db := testdb.OpenMigrated(t, ctx)
	var userID int64
	if err := db.QueryRowContext(ctx, `INSERT INTO users (email, password_hash)
		VALUES ('removed@example.com', 'fixture') RETURNING id`).Scan(&userID); err != nil {
		t.Fatal(err)
	}
	mailer, connections := temporarilyUnavailableSMTP(t, ctx)
	service, err := NewService(db, mailer, &config.Config{TOTPEncryptionKey: make([]byte, 32)})
	if err != nil {
		t.Fatal(err)
	}
	if err := service.QueuePasswordChanged(ctx, userID, "removed@example.com"); err != nil {
		t.Fatal(err)
	}

	deletion, err := db.BeginTx(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = deletion.Rollback() }()
	var lockedID int64
	if err := deletion.QueryRowContext(ctx, `SELECT id FROM users WHERE id = $1 FOR UPDATE`, userID).Scan(&lockedID); err != nil {
		t.Fatal(err)
	}

	done := make(chan error, 1)
	go func() {
		_, err := service.deliverNext(ctx, func(string) {})
		done <- err
	}()
	ticker := time.NewTicker(20 * time.Millisecond)
	defer ticker.Stop()
	for {
		var attempts int
		if err := db.QueryRowContext(ctx, `SELECT attempts FROM mail_outbox WHERE user_id = $1`, userID).Scan(&attempts); err != nil {
			t.Fatal(err)
		}
		if attempts == 1 {
			break
		}
		select {
		case err := <-done:
			t.Fatalf("delivery finished before account deletion: %v", err)
		case <-ctx.Done():
			t.Fatal(ctx.Err())
		case <-ticker.C:
		}
	}
	if _, err := deletion.ExecContext(ctx, `DELETE FROM users WHERE id = $1`, userID); err != nil {
		t.Fatal(err)
	}
	if err := deletion.Commit(); err != nil {
		t.Fatal(err)
	}
	select {
	case err := <-done:
		if err != nil {
			t.Fatal(err)
		}
	case <-ctx.Done():
		t.Fatal(ctx.Err())
	}
	if connections.Load() != 0 {
		t.Fatal("SMTP was contacted for a deleted account")
	}
}
