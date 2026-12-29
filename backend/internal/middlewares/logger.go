package middlewares

import (
	"log/slog"
	"net/http"
	"studify/internal/util"
	"time"

	chimiddleware "github.com/go-chi/chi/v5/middleware"
	"github.com/google/uuid"
	slogctx "github.com/veqryn/slog-context"
)

const correlationHeader = "X-Correlation-ID"

func RequestID(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		ctx := r.Context()

		correlationID := r.Header.Get(correlationHeader)

		if len(correlationID) != 36 || uuid.Validate(correlationID) != nil {
			correlationID = uuid.New().String()
		}

		ctx = slogctx.Prepend(ctx, util.AttrCorrelationID(correlationID))

		r = r.WithContext(ctx)

		w.Header().Set(correlationHeader, correlationID)

		next.ServeHTTP(w, r)
	})
}

func RequestLogger(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()

		rw := chimiddleware.NewWrapResponseWriter(w, r.ProtoMajor)

		next.ServeHTTP(rw, r)

		status := rw.Status()
		if status == 0 {
			status = http.StatusOK
		}

		route := util.Route(r)
		level := slog.LevelInfo
		switch {
		case status >= 200 && status < 300 && (route == "/livez" || route == "/readyz"):
			level = slog.LevelDebug
		case status >= http.StatusInternalServerError:
			level = slog.LevelError
		case status >= http.StatusBadRequest && status != http.StatusUnauthorized:
			level = slog.LevelWarn
		}

		slog.LogAttrs(
			r.Context(),
			level,
			"request completed",
			util.AttrMethod(r.Method),
			util.AttrRoute(r),
			util.AttrStatus(status),
			util.AttrDuration(time.Since(start)),
		)
	})
}

// Recover logs no panic values or raw request targets.
func Recover(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if v := recover(); v != nil {
				if v == http.ErrAbortHandler {
					panic(v)
				}
				slog.ErrorContext(r.Context(), "request panic", util.AttrRoute(r))
				w.WriteHeader(http.StatusInternalServerError)
			}
		}()
		next.ServeHTTP(w, r)
	})
}
