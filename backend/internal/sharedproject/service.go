package sharedproject

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
)

func NewService(db *sql.DB) *Service {
	return &Service{db: db}
}

func (s *Service) createSharedProject(ctx context.Context, userID int64, in sharedProjectRequest) (*SharedProject, error) {
	if err := in.validate(); err != nil {
		return nil, err
	}
	project, err := InsertSharedProject(
		ctx, s.db, userID, in.Name, in.URL, in.Author, in.AuthorAvatarURL, in.IsPublic,
	)
	if err != nil {
		return nil, fmt.Errorf("create shared project: %w", err)
	}

	return project, nil
}

func (s *Service) getSharedProjectByID(ctx context.Context, userID, id int64) (*SharedProject, error) {
	if id <= 0 {
		return nil, fmt.Errorf("%w: id must be positive", ErrInvalidInput)
	}

	project, err := GetSharedProjectByID(ctx, s.db, id, userID)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, ErrSharedProjectNotFound
		}
		return nil, fmt.Errorf("get shared project: %w", err)
	}

	return project, nil
}

func (s *Service) getSharedProjectsByUserID(ctx context.Context, userID int64) ([]SharedProject, error) {
	projects, err := GetSharedProjectsByUserID(ctx, s.db, userID)
	if err != nil {
		return nil, fmt.Errorf("get shared projects by user id: %w", err)
	}

	return projects, nil
}

func (s *Service) getCatalog(ctx context.Context, before int64) (*CatalogPage, error) {
	const pageSize = 24
	projects, err := GetPublicSharedProjects(ctx, s.db, before, pageSize+1)
	if err != nil {
		return nil, err
	}
	page := &CatalogPage{Items: projects}
	if len(projects) > pageSize {
		page.Items = projects[:pageSize]
		page.NextBefore = &projects[pageSize-1].ID
	}
	return page, nil
}

func (s *Service) deleteSharedProject(ctx context.Context, userID, id int64) error {
	if id <= 0 {
		return fmt.Errorf("%w: id must be positive", ErrInvalidInput)
	}

	if err := DeleteSharedProjectByID(ctx, s.db, userID, id); err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return ErrSharedProjectNotFound
		}
		return fmt.Errorf("delete shared project: %w", err)
	}

	return nil
}

func (s *Service) updateSharedProject(ctx context.Context, userID, id int64, in sharedProjectRequest) (*SharedProject, error) {
	if id <= 0 {
		return nil, fmt.Errorf("%w: id must be positive", ErrInvalidInput)
	}

	if err := in.validate(); err != nil {
		return nil, err
	}
	project, err := UpdateSharedProject(ctx, s.db, userID, id, in.Name, in.URL, in.Author, in.AuthorAvatarURL, in.IsPublic)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, ErrSharedProjectNotFound
		}
		return nil, fmt.Errorf("update shared project: %w", err)
	}

	return project, nil
}
