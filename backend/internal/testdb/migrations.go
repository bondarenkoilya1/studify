package testdb

import (
	"context"
	"database/sql"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/stdlib"
)

// OpenMigrated runs integration tests against independent schemas in one database.
func OpenMigrated(t *testing.T, ctx context.Context) *sql.DB {
	t.Helper()
	dsn := os.Getenv("STUDIFY_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("set STUDIFY_TEST_DATABASE_URL to run PostgreSQL integration tests")
	}
	connection, err := pgx.ParseConfig(dsn)
	if err != nil {
		t.Fatal(err)
	}
	admin := stdlib.OpenDB(*connection)
	t.Cleanup(func() { _ = admin.Close() })
	schema := "test_" + strings.ReplaceAll(uuid.NewString(), "-", "")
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
