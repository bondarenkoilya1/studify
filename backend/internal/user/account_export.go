package user

import (
	"archive/zip"
	"context"
	"database/sql"
	"errors"
	"fmt"
	"io"
	"os"
	"strings"

	"studify/internal/media"
)

var errExportAssetUnavailable = errors.New("an account file could not be read for export")

var exportCollections = [...]struct {
	name, query string
}{
	{"subjects.json", `SELECT id, name, note, type, scope, exam_type, exam_date, course, term, thumbnail_url
		FROM subjects WHERE user_id = $1 ORDER BY id`},
	{"lecturers.json", `SELECT l.id, l.subject_id, l.name, l.position
		FROM lecturers l JOIN subjects s ON s.id = l.subject_id WHERE s.user_id = $1 ORDER BY l.id`},
	{"tasks.json", `SELECT t.id, t.subject_id, t.name, t.type, t.description, t.estimated_time,
		t.scheduled_at, t.scheduled_date, t.deadline, t.deadline_date, t.status, t.difficulty,
		t.priority, t.created_at, t.updated_at
		FROM tasks t JOIN subjects s ON s.id = t.subject_id WHERE s.user_id = $1 ORDER BY t.id`},
	{"reminders.json", `SELECT r.id, r.task_id, r.subject_id, r.lead_minutes, r.time_zone, r.handled_for, r.outcome
		FROM study_reminders r LEFT JOIN tasks t ON t.id = r.task_id
		JOIN subjects s ON s.id = COALESCE(t.subject_id, r.subject_id) WHERE s.user_id = $1 ORDER BY r.id`},
	{"attachments.json", `SELECT f.id, f.subject_id, f.path, f.original_name, f.mime_type, f.size_bytes, f.created_at
		FROM subjects_files f JOIN subjects s ON s.id = f.subject_id WHERE s.user_id = $1 ORDER BY f.id`},
	{"shared_projects.json", `SELECT id, name, url, author, author_avatar_url, is_public
		FROM shared_projects WHERE user_id = $1 ORDER BY id`},
}

func (s *Service) exportAccount(ctx context.Context, userID int64, dst io.Writer) error {
	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelRepeatableRead, ReadOnly: true})
	if err != nil {
		return fmt.Errorf("begin account export: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	var profile []byte
	err = tx.QueryRowContext(ctx, `SELECT row_to_json(profile) FROM (
		SELECT id, email, is_email_verified, is_totp_enabled, avatar_url, created_at, updated_at
		FROM users WHERE id = $1
	) AS profile`, userID).Scan(&profile)
	if errors.Is(err, sql.ErrNoRows) {
		return ErrUserNotFound
	}
	if err != nil {
		return fmt.Errorf("export account profile: %w", err)
	}

	archive := zip.NewWriter(dst)
	entry, err := archive.Create("profile.json")
	if err != nil {
		return err
	}
	if _, err := entry.Write(profile); err != nil {
		return err
	}
	for _, collection := range exportCollections {
		if err := writeExportCollection(ctx, tx, archive, userID, collection.name, collection.query); err != nil {
			return fmt.Errorf("export %s: %w", collection.name, err)
		}
	}

	assets, err := tx.QueryContext(ctx, `
		SELECT f.path FROM subjects_files f JOIN subjects s ON s.id = f.subject_id WHERE s.user_id = $1
		UNION
		SELECT thumbnail_url FROM subjects WHERE user_id = $1 AND thumbnail_url LIKE '/static/thumbnails/%'
		UNION
		SELECT avatar_url FROM users WHERE id = $1 AND avatar_url LIKE '/static/users/%'
		ORDER BY 1
	`, userID)
	if err != nil {
		return fmt.Errorf("list account export assets: %w", err)
	}
	var urls []string
	for assets.Next() {
		var url string
		if err := assets.Scan(&url); err != nil {
			_ = assets.Close()
			return fmt.Errorf("read account export assets: %w", err)
		}
		urls = append(urls, url)
	}
	if err := assets.Err(); err != nil {
		return fmt.Errorf("list account export assets: %w", err)
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("finish account export snapshot: %w", err)
	}

	// Each stored file is immutable. If a concurrent deletion removed an asset
	// from the snapshot, discard the whole archive so the request can be retried.
	for _, url := range urls {
		if err := writeExportAsset(ctx, archive, url); err != nil {
			return err
		}
	}
	return archive.Close()
}

func writeExportCollection(ctx context.Context, tx *sql.Tx, archive *zip.Writer, userID int64, name, query string) error {
	rows, err := tx.QueryContext(ctx, "SELECT row_to_json(record) FROM ("+query+") AS record", userID)
	if err != nil {
		return err
	}
	defer rows.Close()
	entry, err := archive.Create(name)
	if err != nil {
		return err
	}
	separator := "["
	for rows.Next() {
		var row []byte
		if err := rows.Scan(&row); err != nil {
			return err
		}
		if _, err := io.WriteString(entry, separator); err != nil {
			return err
		}
		if _, err := entry.Write(row); err != nil {
			return err
		}
		separator = ",\n"
	}
	if err := rows.Err(); err != nil {
		return err
	}
	closing := "\n]"
	if separator == "[" {
		closing = "[]"
	}
	_, err = io.WriteString(entry, closing)
	return err
}

func writeExportAsset(ctx context.Context, archive *zip.Writer, url string) error {
	dir, name, ok := media.StoredAsset(url)
	if !ok {
		return fmt.Errorf("%w: invalid storage path", errExportAssetUnavailable)
	}
	root, err := os.OpenRoot(dir)
	if err != nil {
		return fmt.Errorf("%w: %w", errExportAssetUnavailable, err)
	}
	defer root.Close()
	file, err := root.Open(name)
	if err != nil {
		return fmt.Errorf("%w: %w", errExportAssetUnavailable, err)
	}
	defer file.Close()
	info, err := file.Stat()
	if err != nil {
		return fmt.Errorf("%w: %w", errExportAssetUnavailable, err)
	}
	if !info.Mode().IsRegular() {
		return fmt.Errorf("%w: expected regular file", errExportAssetUnavailable)
	}

	entry, err := archive.CreateHeader(&zip.FileHeader{
		Name:   "assets/" + strings.TrimPrefix(url, "/static/"),
		Method: zip.Store,
	})
	if err != nil {
		return err
	}
	n, err := io.Copy(entry, exportReader{ctx: ctx, r: file})
	if err == nil && n != info.Size() {
		return errExportAssetUnavailable
	}
	return err
}

type exportReader struct {
	ctx context.Context
	r   io.Reader
}

func (r exportReader) Read(p []byte) (int, error) {
	if err := r.ctx.Err(); err != nil {
		return 0, err
	}
	return r.r.Read(p)
}
