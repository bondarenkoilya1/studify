package subject

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"log/slog"
	"os"
	"path/filepath"
	"time"

	"studify/internal/media"
	"studify/internal/util"
)

// RunFileCleanup removes locally stored assets queued by committed deletions.
func (s *Service) RunFileCleanup(ctx context.Context) {
	ticker := time.NewTicker(5 * time.Second)
	defer ticker.Stop()
	for ctx.Err() == nil {
		for range 100 {
			found, err := s.cleanNextFile(ctx)
			if err != nil && ctx.Err() == nil {
				slog.ErrorContext(ctx, "failed to process file cleanup", util.AttrError(err))
			}
			if err != nil || !found {
				break
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func (s *Service) cleanNextFile(ctx context.Context) (bool, error) {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return false, err
	}
	defer func() { _ = tx.Rollback() }()

	var url string
	err = tx.QueryRowContext(ctx, `SELECT path FROM subject_file_cleanup
		WHERE retry_after <= now() ORDER BY retry_after, path
		LIMIT 1 FOR UPDATE SKIP LOCKED`).Scan(&url)
	if errors.Is(err, sql.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}

	dir, filename, valid := media.StoredAsset(url)
	if valid && dir != media.FilesDir {
		var inUse bool
		err = tx.QueryRowContext(ctx, `SELECT EXISTS (
			SELECT 1 FROM subjects WHERE thumbnail_url = $1
			UNION ALL SELECT 1 FROM users WHERE avatar_url = $1
		)`, url).Scan(&inUse)
		if err != nil {
			return false, err
		}
		valid = !inUse
	}

	query := `DELETE FROM subject_file_cleanup WHERE path = $1`
	if valid {
		path := filepath.Join(dir, filename)
		if err := os.Remove(path); err != nil && !errors.Is(err, os.ErrNotExist) {
			slog.ErrorContext(ctx, "failed to remove deleted asset",
				util.AttrPath(path),
				util.AttrError(err),
			)
			query = `UPDATE subject_file_cleanup SET retry_after = now() + interval '1 minute' WHERE path = $1`
		}
	}
	if _, err := tx.ExecContext(ctx, query, url); err != nil {
		return false, fmt.Errorf("update file cleanup queue: %w", err)
	}

	return true, tx.Commit()
}
