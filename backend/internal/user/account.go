package user

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"strconv"

	"studify/internal/httpx"
	"studify/internal/media"
	"studify/internal/util"

	"github.com/go-chi/chi/v5"
)

func (s *Service) deleteAccount(ctx context.Context, userID int64, password string) error {
	tx, err := s.db.BeginTx(ctx, nil)
	if err != nil {
		return fmt.Errorf("begin account deletion: %w", err)
	}
	defer func() { _ = tx.Rollback() }()

	current, err := GetUserByIDForUpdate(ctx, tx, userID)
	if err != nil {
		return err
	}
	if err := VerifyCurrentPassword(current, password); err != nil {
		return err
	}
	if current.AvatarURL != nil {
		if dir, _, ok := media.StoredAsset(*current.AvatarURL); ok && dir == media.AvatarsDir {
			if _, err := tx.ExecContext(ctx, `INSERT INTO subject_file_cleanup (path) VALUES ($1)
				ON CONFLICT (path) DO NOTHING`, *current.AvatarURL); err != nil {
				return fmt.Errorf("queue account avatar removal: %w", err)
			}
		}
	}
	// The foreign keys remove owned rows atomically. Subject and attachment
	// triggers queue their files in the same transaction.
	if err := execExpectOne(ctx, tx, `DELETE FROM users WHERE id = $1`, "delete account", userID); err != nil {
		return err
	}
	if err := tx.Commit(); err != nil {
		return fmt.Errorf("commit account deletion: %w", err)
	}
	return nil
}

func (h *Handler) DeleteAccount(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	var request struct {
		CurrentPassword string `json:"current_password"`
	}
	if err := httpx.ReadJSON(r.Body, &request); err != nil {
		httpx.WriteDecodeError(w, err)
		return
	}
	userID, err := httpx.GetUserID(r)
	if err != nil {
		httpx.WriteError(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	if err := h.Service.deleteAccount(r.Context(), userID, request.CurrentPassword); err != nil {
		switch {
		case errors.Is(err, ErrCurrentPasswordRequired):
			httpx.WriteError(w, err.Error(), http.StatusBadRequest)
		case errors.Is(err, ErrInvalidCurrentPassword):
			httpx.WriteCodedError(w, http.StatusForbidden, "invalid_current_password", err.Error())
		case errors.Is(err, ErrUserNotFound):
			httpx.WriteError(w, "user not found", http.StatusNotFound)
		default:
			slog.ErrorContext(r.Context(), "failed to delete account",
				util.AttrError(err),
				util.AttrUserID(userID),
			)
			httpx.WriteError(w, "internal server error", http.StatusInternalServerError)
		}
		return
	}

	h.Cookies.Clear(w)
	w.WriteHeader(http.StatusNoContent)
}

func (h *Handler) ExportAccount(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	userID, err := httpx.GetUserID(r)
	if err != nil {
		httpx.WriteError(w, "unauthorized", http.StatusUnauthorized)
		return
	}
	if err := h.writeAccountExport(w, r, userID); err != nil {
		switch {
		case errors.Is(err, ErrUserNotFound):
			httpx.WriteError(w, "user not found", http.StatusNotFound)
		case errors.Is(err, errExportAssetUnavailable):
			slog.WarnContext(r.Context(), "account export asset unavailable",
				util.AttrError(err),
				util.AttrUserID(userID),
			)
			httpx.WriteCodedError(w, http.StatusConflict, "export_file_unavailable", errExportAssetUnavailable.Error())
		default:
			slog.ErrorContext(r.Context(), "failed to prepare account export",
				util.AttrError(err),
				util.AttrUserID(userID),
			)
			httpx.WriteError(w, "internal server error", http.StatusInternalServerError)
		}
	}
}

func (h *Handler) writeAccountExport(w http.ResponseWriter, r *http.Request, userID int64) error {
	file, err := os.CreateTemp("", "studify-account-*.zip")
	if err != nil {
		return err
	}
	defer file.Close()
	// Remove the directory entry before writing personal data. The OS reclaims
	// the temporary file when its last descriptor closes, even on a crash.
	if err := os.Remove(file.Name()); err != nil {
		return err
	}
	if err := h.Service.exportAccount(r.Context(), userID, file); err != nil {
		return err
	}
	size, err := file.Seek(0, io.SeekCurrent)
	if err != nil {
		return err
	}
	if _, err := file.Seek(0, io.SeekStart); err != nil {
		return err
	}
	w.Header().Set("Content-Type", "application/zip")
	w.Header().Set("Content-Disposition", `attachment; filename="studify-data.zip"`)
	w.Header().Set("Content-Length", strconv.FormatInt(size, 10))
	w.Header().Set("X-Content-Type-Options", "nosniff")
	if _, err := io.Copy(w, file); err != nil {
		slog.DebugContext(r.Context(), "account export transfer ended", util.AttrError(err))
	}
	return nil
}

func (h *Handler) DownloadAvatar(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "private, no-store")
	filename := chi.URLParam(r, "filename")
	var inUse bool
	err := h.Service.db.QueryRowContext(r.Context(), `SELECT EXISTS (
		SELECT 1 FROM users WHERE avatar_url = $1
	)`, media.AvatarsPublicDir+filename).Scan(&inUse)
	if err != nil {
		slog.ErrorContext(r.Context(), "failed to check avatar reference", util.AttrError(err))
		httpx.WriteError(w, "internal server error", http.StatusInternalServerError)
		return
	}
	if !inUse {
		httpx.WriteError(w, "file not found", http.StatusNotFound)
		return
	}
	media.ServeStoredFile(w, r, media.AvatarsDir, filename)
}
