package main

import (
	"context"
	"database/sql"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"studify/internal/auth/emailconfirm"
	"studify/internal/auth/session"
	"studify/internal/sharedproject"
	"sync"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/stdlib"
	"github.com/lmittmann/tint"
	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/collectors"
	"github.com/prometheus/client_golang/prometheus/promauto"
	"github.com/prometheus/client_golang/prometheus/promhttp"
	slogctx "github.com/veqryn/slog-context"

	"studify/internal/auth"
	"studify/internal/auth/mfa"
	"studify/internal/auth/resetpassword"
	"studify/internal/auth/token"
	"studify/internal/calendar"
	"studify/internal/config"
	"studify/internal/dashboard"
	"studify/internal/mail"
	"studify/internal/reminder"
	"studify/internal/studysearch"
	"studify/internal/subject"
	"studify/internal/task"
	"studify/internal/user"
)

type application struct {
	addr     string
	db       *sql.DB
	router   http.Handler
	subjects *subject.Service
	mail     *mail.Service
}

// TODO
// #1. Rename all Handler from Auth -> AuthHandler, .etc
// #2. Rename own package services from AuthService -> to Service. (Inside packages)

// Handler holds all handlers and services needed by the router.
type Handler struct {
	Config               *config.Config
	TokenManager         *token.Manager
	Auth                 *auth.Handler
	User                 *user.Handler
	UserService          *user.Service
	Mfa                  *mfa.Handler
	MfaService           *mfa.Service
	ResetPassword        *resetpassword.Handler
	ResetPasswordService *resetpassword.Service
	EmailConfirm         *emailconfirm.Handler
	EmailConfirmService  *emailconfirm.Service
	Subject              *subject.Handler
	Task                 *task.Handler
	Dashboard            *dashboard.Handler
	Calendar             *calendar.Handler
	Reminder             *reminder.Handler
	Search               *studysearch.Handler
	SharedProjectHandler *sharedproject.Handler
	Session              *session.Handler
}

type Metrics struct {
	requestsTotal    *prometheus.CounterVec
	requestsDuration *prometheus.HistogramVec
	mailDelivery     *prometheus.CounterVec
	workerOutcomes   *prometheus.CounterVec
}

func run() error {
	mode := config.Config{Env: os.Getenv("ENV")}
	slog.SetDefault(newLogger(os.Stdout, mode.IsProduction()))
	cfg, err := config.Load()
	if err != nil {
		return err
	}
	reg, m := initPrometheus()

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	app, err := newApplication(ctx, cfg, reg, m)
	if err != nil {
		return err
	}
	defer app.close()

	cleanupCtx, cancelCleanup := context.WithCancel(context.Background())
	var cleanup sync.WaitGroup
	cleanup.Go(func() {
		app.subjects.RunFileCleanup(cleanupCtx, func(outcome string) {
			m.workerOutcomes.WithLabelValues("file_cleanup", outcome).Inc()
		})
	})
	cleanup.Go(func() { token.RunCleanup(cleanupCtx, app.db) })
	cleanup.Go(func() {
		app.mail.RunStudyReminders(cleanupCtx, func() {
			m.workerOutcomes.WithLabelValues("reminder_scheduler", "error").Inc()
		})
	})
	cleanup.Go(func() {
		app.mail.RunOutbox(cleanupCtx, func(outcome string) {
			m.mailDelivery.WithLabelValues(outcome).Inc()
		}, func() {
			m.workerOutcomes.WithLabelValues("mail_outbox", "error").Inc()
		})
	})
	defer func() {
		cancelCleanup()
		cleanup.Wait()
	}()

	servers := []*http.Server{newHTTPServer(app.addr, app.router)}
	if cfg.MetricsAddr != "" {
		metrics := http.NewServeMux()
		metrics.Handle("GET /metrics", promhttp.HandlerFor(reg, promhttp.HandlerOpts{}))
		servers = append(servers, newHTTPServer(cfg.MetricsAddr, metrics))
	}
	return serveHTTP(ctx, servers...)
}

func newApplication(ctx context.Context, cfg *config.Config, reg *prometheus.Registry, m *Metrics) (*application, error) {
	db, err := openDB(ctx, cfg)
	if err != nil {
		return nil, err
	}
	reg.MustRegister(collectors.NewDBStatsCollector(db, "studify"))

	// Services
	mailer := mail.NewMailer(cfg.SMTPAddr, cfg.MailFrom, cfg.SMTPUsername, cfg.SMTPPassword)
	tokenManager := token.NewManager([]byte(cfg.JWTAccessSecret), []byte(cfg.JWTRefreshSecret), cfg.Issuer, config.AccessTokenTTL, config.RefreshTokenTTL)
	cookiesService := token.NewCookies(cfg.IsProduction(), config.AccessTokenTTL, config.RefreshTokenTTL)
	mailService, err := mail.NewService(db, mailer, cfg)
	if err != nil {
		_ = db.Close()
		return nil, err
	}
	emailConfirmService := emailconfirm.NewService(db, mailService)
	mfaService := mfa.NewService(db, cfg)
	resetPasswordService := resetpassword.NewService(db, mailService)
	userService := user.NewService(db, emailConfirmService)
	sessionService := session.NewService(db)
	authService := auth.NewService(db, tokenManager, cookiesService, emailConfirmService, sessionService, cfg)
	taskService := task.NewService(db)
	subjectService := subject.NewService(db)
	reg.MustRegister(newQueueMetrics(db, mailService.ActiveJob, subjectService.ActiveJob))
	sharedProjectService := sharedproject.NewService(db)

	// Handlers
	h := &Handler{
		Config:       cfg,
		TokenManager: tokenManager,

		Auth: &auth.Handler{
			Service: authService,
			Cookies: cookiesService,
		},

		User: &user.Handler{Service: userService, Cookies: cookiesService},

		Mfa:        &mfa.Handler{Service: mfaService},
		MfaService: mfaService,

		ResetPassword: &resetpassword.Handler{
			ResetPasswordService: resetPasswordService,
		},
		ResetPasswordService: resetPasswordService,

		EmailConfirm: &emailconfirm.Handler{
			Service:     emailConfirmService,
			UserService: userService,
		},
		EmailConfirmService: emailConfirmService,

		Subject:   &subject.Handler{Service: subjectService},
		Task:      &task.Handler{Service: taskService},
		Dashboard: &dashboard.Handler{DB: db},
		Calendar:  &calendar.Handler{DB: db},
		Reminder:  &reminder.Handler{DB: db},
		Search:    &studysearch.Handler{DB: db},

		SharedProjectHandler: &sharedproject.Handler{Service: sharedProjectService},

		Session: &session.Handler{
			Service: sessionService,
		},
	}

	return &application{
		addr:     cfg.ServerAddr,
		db:       db,
		router:   newRouter(h, db.PingContext, cfg.CORSOrigins, reg, m),
		subjects: subjectService,
		mail:     mailService,
	}, nil
}

func (a *application) close() error {
	return a.db.Close()
}

func openDB(ctx context.Context, cfg *config.Config) (*sql.DB, error) {
	connection, err := pgx.ParseConfig(cfg.DatabaseURL)
	if err != nil {
		return nil, fmt.Errorf("parse database configuration: %w", err)
	}
	if _, set := connection.RuntimeParams["statement_timeout"]; !set {
		connection.RuntimeParams["statement_timeout"] = "10000"
	}
	db := stdlib.OpenDB(*connection)
	db.SetMaxOpenConns(cfg.DBMaxOpenConns)
	db.SetMaxIdleConns(cfg.DBMaxIdleConns)
	db.SetConnMaxIdleTime(5 * time.Minute)
	db.SetConnMaxLifetime(30 * time.Minute)

	startup, cancel := context.WithTimeout(ctx, 15*time.Second)
	defer cancel()
	var pingErr error
	for {
		if pingErr = db.PingContext(startup); pingErr == nil {
			return db, nil
		}
		timer := time.NewTimer(time.Second)
		select {
		case <-startup.Done():
			timer.Stop()
			_ = db.Close()
			return nil, fmt.Errorf("connect to database: %w", pingErr)
		case <-timer.C:
		}
	}
}

const (
	keyEnvironment = "environment"
	keyService     = "service"
	keyRelease     = "release"
)

func newLogger(out io.Writer, production bool) *slog.Logger {
	var h slog.Handler

	if production {
		h = slog.NewJSONHandler(out, &slog.HandlerOptions{
			Level: slog.LevelInfo,
		})
	} else {
		h = tint.NewTextHandler(out, &tint.Options{
			Level:      slog.LevelDebug,
			TimeFormat: time.Kitchen,
		})
	}

	env := os.Getenv("STUDIFY_ENVIRONMENT")
	if env == "" {
		env = "dev"
		if production {
			env = "production"
		}
	}
	release := os.Getenv("STUDIFY_RELEASE")
	if release == "" {
		release = "unknown"
	}
	return slog.New(slogctx.NewHandler(h, nil)).With(
		slog.String(keyEnvironment, env),
		slog.String(keyService, "api"),
		slog.String(keyRelease, release),
	)
}

func initPrometheus() (*prometheus.Registry, *Metrics) {
	reg := prometheus.NewRegistry()
	reg.MustRegister(
		collectors.NewGoCollector(),
		collectors.NewProcessCollector(collectors.ProcessCollectorOpts{}),
	)

	return reg, newMetrics(reg)
}

func newMetrics(reg prometheus.Registerer) *Metrics {
	m := &Metrics{
		requestsTotal: promauto.With(reg).NewCounterVec(
			prometheus.CounterOpts{
				Name: "studify_requests_total",
				Help: "Total processed requests",
			},
			[]string{"method", "route", "status"},
		),
		mailDelivery: promauto.With(reg).NewCounterVec(
			prometheus.CounterOpts{
				Name: "studify_mail_delivery_total",
				Help: "Mail outbox delivery outcomes",
			},
			[]string{"outcome"},
		),
		workerOutcomes: promauto.With(reg).NewCounterVec(
			prometheus.CounterOpts{
				Name: "studify_worker_outcomes_total",
				Help: "Background worker outcomes after processing queued work",
			},
			[]string{"worker", "outcome"},
		),
		requestsDuration: promauto.With(reg).NewHistogramVec(
			prometheus.HistogramOpts{
				Name:    "studify_http_request_duration_seconds",
				Help:    "HTTP request latency in seconds",
				Buckets: []float64{0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5},
			},
			[]string{"method", "route"},
		),
	}
	for _, outcome := range []string{"accepted", "retry", "exhausted", "invalid"} {
		m.mailDelivery.WithLabelValues(outcome)
	}
	for _, outcome := range []string{"removed", "skipped", "retry", "error"} {
		m.workerOutcomes.WithLabelValues("file_cleanup", outcome)
	}
	m.workerOutcomes.WithLabelValues("mail_outbox", "error")
	m.workerOutcomes.WithLabelValues("reminder_scheduler", "error")
	return m
}
