package util

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"net/textproto"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/jackc/pgx/v5/pgconn"
)

const (
	KeyError         = "error"
	KeyUserID        = "user_id"
	KeySessionID     = "session_id"
	KeySubjectID     = "subject_id"
	KeyTaskID        = "task_id"
	KeyMethod        = "method"
	KeyPath          = "path"
	KeyStatus        = "status"
	KeyDuration      = "duration_ms"
	KeyCorrelationID = "correlation_id"
)

// Driver messages can contain SQL values, email addresses and credentials.
func AttrError(err error) slog.Attr {
	var pg *pgconn.PgError
	var smtp *textproto.Error
	switch {
	case err == nil:
		return slog.String(KeyError, "")
	case errors.Is(err, context.Canceled):
		return slog.String(KeyError, "canceled")
	case errors.Is(err, context.DeadlineExceeded):
		return slog.String(KeyError, "timeout")
	case errors.As(err, &pg) && pg != nil:
		if len(pg.Code) == 5 && strings.Trim(pg.Code, "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ") == "" {
			return slog.String(KeyError, "postgres:"+pg.Code)
		}
		return slog.String(KeyError, "postgres")
	case errors.As(err, &smtp) && smtp != nil:
		return slog.String(KeyError, fmt.Sprintf("smtp:%d", smtp.Code))
	}
	for errors.Unwrap(err) != nil {
		err = errors.Unwrap(err)
	}
	return slog.String(KeyError, fmt.Sprintf("%T", err))
}

func AttrUserID(id int64) slog.Attr {
	return slog.Int64(KeyUserID, id)
}

func AttrSessionID(id int64) slog.Attr {
	return slog.Int64(KeySessionID, id)
}

func AttrSubjectID(id int64) slog.Attr {
	return slog.Int64(KeySubjectID, id)
}

func AttrTaskID(id int64) slog.Attr {
	return slog.Int64(KeyTaskID, id)
}

func HTTPMethod(method string) string {
	switch method {
	case http.MethodGet, http.MethodHead, http.MethodPost, http.MethodPut, http.MethodPatch, http.MethodDelete, http.MethodOptions:
		return method
	default:
		return "other"
	}
}

func AttrMethod(method string) slog.Attr {
	return slog.String(KeyMethod, HTTPMethod(method))
}

func Route(r *http.Request) string {
	if rc := chi.RouteContext(r.Context()); rc != nil {
		if pattern := rc.RoutePattern(); pattern != "" && !strings.HasSuffix(pattern, "/*") {
			return pattern
		}
	}
	return "unknown"
}

func AttrRoute(r *http.Request) slog.Attr {
	return slog.String(KeyPath, Route(r))
}

func AttrStatus(status int) slog.Attr {
	return slog.Int(KeyStatus, status)
}

func AttrDuration(d time.Duration) slog.Attr {
	return slog.Float64(KeyDuration, float64(d)/float64(time.Millisecond))
}

func AttrCorrelationID(id string) slog.Attr {
	return slog.String(KeyCorrelationID, id)
}
