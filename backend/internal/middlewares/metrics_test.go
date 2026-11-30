package middlewares

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/go-chi/chi/v5"
	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/promhttp"
)

func TestMetricsRecordWireStatusAndBoundedLabels(t *testing.T) {
	reg := prometheus.NewRegistry()
	requests := prometheus.NewCounterVec(prometheus.CounterOpts{Name: "test_requests_total"},
		[]string{"method", "route", "status"})
	duration := prometheus.NewHistogramVec(prometheus.HistogramOpts{Name: "test_request_seconds"},
		[]string{"method", "route"})
	reg.MustRegister(requests, duration)

	router := chi.NewRouter()
	router.Use(RequestLogger, Metrics(requests, duration))
	router.Get("/files/{filename}", func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte("fixture"))
		w.WriteHeader(http.StatusInternalServerError)
	})
	router.Get("/outage", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusServiceUnavailable)
	})
	for _, req := range []*http.Request{
		httptest.NewRequest(http.MethodGet, "/files/private-name.txt", nil),
		httptest.NewRequest(http.MethodGet, "/outage", nil),
		httptest.NewRequest("CUSTOM", "/unknown/resource", nil),
	} {
		router.ServeHTTP(httptest.NewRecorder(), req)
	}
	out := httptest.NewRecorder()
	promhttp.HandlerFor(reg, promhttp.HandlerOpts{}).ServeHTTP(out, httptest.NewRequest(http.MethodGet, "/metrics", nil))
	body := out.Body.String()
	for _, series := range []string{
		`test_requests_total{method="GET",route="/files/{filename}",status="200"} 1`,
		`test_requests_total{method="GET",route="/outage",status="503"} 1`,
		`test_requests_total{method="other",route="unknown",status="405"} 1`,
	} {
		if !strings.Contains(body, series) {
			t.Errorf("missing metrics series %s", series)
		}
	}
	if strings.Contains(body, "private-name") || strings.Contains(body, "CUSTOM") {
		t.Error("metrics included a raw path or method")
	}
}
