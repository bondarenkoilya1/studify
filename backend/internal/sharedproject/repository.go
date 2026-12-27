package sharedproject

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"studify/internal"

	"github.com/jackc/pgx/v5/pgconn"
)

func scanSharedProject(scanner interface{ Scan(dest ...any) error }) (*SharedProject, error) {
	p := &SharedProject{}
	if err := scanner.Scan(&p.ID, &p.UserID, &p.Name, &p.URL, &p.Author, &p.AuthorAvatarURL, &p.IsPublic); err != nil {
		return nil, err
	}
	return p, nil
}

func InsertSharedProject(ctx context.Context, db internal.DBTX, userID int64, name, url, author, authorAvatarURL string, isPublic *bool) (*SharedProject, error) {
	const query = `
		INSERT INTO shared_projects (user_id, name, url, author, author_avatar_url, is_public)
		VALUES ($1, $2, $3, $4, $5, COALESCE($6, false))
		RETURNING id, user_id, name, url, author, author_avatar_url, is_public;
	`

	p, err := scanSharedProject(db.QueryRowContext(ctx, query, userID, name, url, author, authorAvatarURL, isPublic))
	if err != nil {
		return nil, fmt.Errorf("insert shared project: %w", normalizeUniqueSharedProjectError(err))
	}
	return p, nil
}

func GetSharedProjectByID(ctx context.Context, db internal.DBTX, id, userID int64) (*SharedProject, error) {
	const query = `
		SELECT id, user_id, name, url, author, author_avatar_url, is_public
		FROM shared_projects WHERE id = $1 AND (is_public OR user_id = $2);
	`

	p, err := scanSharedProject(db.QueryRowContext(ctx, query, id, userID))
	if err != nil {
		return nil, fmt.Errorf("get shared project by id: %w", err)
	}
	return p, nil
}

func GetSharedProjectsByUserID(ctx context.Context, db internal.DBTX, userID int64) ([]SharedProject, error) {
	const query = `
       SELECT id, user_id, name, url, author, author_avatar_url, is_public
       FROM shared_projects
       WHERE user_id = $1
       ORDER BY id DESC;
    `

	rows, err := db.QueryContext(ctx, query, userID)
	if err != nil {
		return nil, fmt.Errorf("get shared projects by user id: %w", err)
	}
	return scanSharedProjects(rows)
}

func GetPublicSharedProjects(ctx context.Context, db internal.DBTX, before int64, limit int) ([]CatalogItem, error) {
	// Group before applying the cursor so an older publication of a URL
	// cannot reappear on a later page. Each owner has at most one row per URL.
	const query = `
        WITH grouped AS (
            SELECT max(id) AS id, count(*) AS publisher_count
            FROM shared_projects
            WHERE is_public
            GROUP BY url
            HAVING $1::bigint = 0 OR max(id) < $1
            ORDER BY max(id) DESC LIMIT $2
        )
        SELECT p.id, p.user_id, p.name, p.url, p.author, p.author_avatar_url,
               p.is_public, g.publisher_count
        FROM grouped g JOIN shared_projects p ON p.id = g.id
        ORDER BY p.id DESC`
	rows, err := db.QueryContext(ctx, query, before, limit)
	if err != nil {
		return nil, fmt.Errorf("get project catalog: %w", err)
	}
	defer rows.Close()
	items := make([]CatalogItem, 0, limit)
	for rows.Next() {
		var item CatalogItem
		if err := rows.Scan(&item.ID, &item.UserID, &item.Name, &item.URL, &item.Author, &item.AuthorAvatarURL, &item.IsPublic, &item.PublisherCount); err != nil {
			return nil, fmt.Errorf("scan catalog item: %w", err)
		}
		items = append(items, item)
	}
	return items, rows.Err()
}

func scanSharedProjects(rows *sql.Rows) ([]SharedProject, error) {
	defer rows.Close()

	projects := make([]SharedProject, 0)
	for rows.Next() {
		p, err := scanSharedProject(rows)
		if err != nil {
			return nil, fmt.Errorf("scan shared project: %w", err)
		}
		projects = append(projects, *p)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("read shared projects rows: %w", err)
	}

	return projects, nil
}

func UpdateSharedProject(ctx context.Context, db internal.DBTX, userID, id int64, name, url, author, authorAvatarURL string, isPublic *bool) (*SharedProject, error) {
	const query = `
		UPDATE shared_projects
		SET name = $1, url = $2, author = $3, author_avatar_url = $4, is_public = COALESCE($7, is_public)
		WHERE id = $5 AND user_id = $6
		RETURNING id, user_id, name, url, author, author_avatar_url, is_public;
	`

	project, err := scanSharedProject(db.QueryRowContext(ctx, query, name, url, author, authorAvatarURL, id, userID, isPublic))
	if err != nil {
		return nil, fmt.Errorf("update shared project: %w", normalizeUniqueSharedProjectError(err))
	}
	return project, nil
}

func DeleteSharedProjectByID(ctx context.Context, db internal.DBTX, userID, id int64) error {
	result, err := db.ExecContext(ctx, `DELETE FROM shared_projects WHERE id = $1 AND user_id = $2;`, id, userID)
	if err != nil {
		return fmt.Errorf("delete shared project: %w", err)
	}

	n, err := result.RowsAffected()
	if err != nil {
		return fmt.Errorf("get deleted shared project count: %w", err)
	}
	if n == 0 {
		return sql.ErrNoRows
	}

	return nil
}

func normalizeUniqueSharedProjectError(err error) error {
	if err == nil {
		return nil
	}
	if pgErr, ok := errors.AsType[*pgconn.PgError](err); ok && pgErr.Code == "23505" && pgErr.ConstraintName == "shared_projects_user_url_key" {
		return ErrSharedProjectAlreadyExists
	}
	return err
}
