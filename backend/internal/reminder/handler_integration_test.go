package reminder

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"studify/internal/httpx"
	"studify/internal/testdb"
)

func TestReminderPreviewUsesSameTimezoneAsSave(t *testing.T) {
	ctx, cancel := context.WithTimeout(t.Context(), 30*time.Second)
	defer cancel()
	db := testdb.OpenMigrated(t, ctx)
	var userID, subjectID int64
	if err := db.QueryRowContext(ctx, `
		WITH account AS (
			INSERT INTO users (email, password_hash, is_email_verified)
			VALUES ('preview@example.com', 'fixture', true) RETURNING id
		)
		INSERT INTO subjects (user_id, name) SELECT id, 'Preview fixture' FROM account
		RETURNING user_id, id`).Scan(&userID, &subjectID); err != nil {
		t.Fatal(err)
	}
	h := &Handler{DB: db}
	router := chi.NewRouter()
	router.Get("/api/reminders/{target}/{id}", h.Get)
	router.Put("/api/reminders/{target}/{id}", h.Put)
	request := func(method, path, body string, status int) state {
		t.Helper()
		req := httptest.NewRequestWithContext(
			context.WithValue(ctx, httpx.UserIDKey, userID), method, path, strings.NewReader(body),
		)
		if body != "" {
			req.Header.Set("Content-Type", "application/json")
		}
		response := httptest.NewRecorder()
		router.ServeHTTP(response, req)
		if response.Code != status {
			t.Fatalf("%s %s: got status %d, want %d: %s", method, path, response.Code, status, response.Body)
		}
		var result state
		if status == http.StatusOK {
			if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil {
				t.Fatal(err)
			}
		}
		return result
	}

	// US daylight-saving transitions, with a deadline on the transition day.
	// Always choose a future year so the PUT timing check remains meaningful.
	year := time.Now().UTC().Year() + 1
	firstSunday := func(month time.Month) int {
		return 1 + (7-int(time.Date(year, month, 1, 0, 0, 0, 0, time.UTC).Weekday()))%7
	}
	for _, tc := range []struct {
		month   time.Month
		day     int
		utcHour int
	}{
		{time.March, firstSunday(time.March) + 7, 4},
		{time.November, firstSunday(time.November), 5},
	} {
		date := time.Date(year, tc.month, tc.day, 0, 0, 0, 0, time.UTC)
		var taskID int64
		if err := db.QueryRowContext(ctx, `
			INSERT INTO tasks (subject_id, name, type, deadline_date)
			VALUES ($1, 'Date-only fixture', 'other', $2::date) RETURNING id
		`, subjectID, date.Format(time.DateOnly)).Scan(&taskID); err != nil {
			t.Fatal(err)
		}
		path := fmt.Sprintf("/api/reminders/task/%d", taskID)
		legacy := request(http.MethodGet, path, "", http.StatusOK)
		expectedUTC := date.AddDate(0, 0, 1)
		if legacy.TimeZone != "UTC" || legacy.EventAt == nil || !legacy.EventAt.Equal(expectedUTC) {
			t.Fatalf("omitting time_zone must retain UTC fallback: %+v", legacy)
		}
		request(http.MethodGet, path+"?time_zone=Local", "", http.StatusBadRequest)
		request(http.MethodGet, path+"?time_zone=", "", http.StatusBadRequest)

		preview := request(http.MethodGet, path+"?time_zone=America%2FNew_York", "", http.StatusOK)
		expected := expectedUTC.Add(time.Duration(tc.utcHour) * time.Hour)
		if preview.TimeZone != "America/New_York" || preview.EventAt == nil || !preview.EventAt.Equal(expected) ||
			preview.LeadMinutes != nil || preview.SendAt != nil {
			t.Fatalf("new preview: expected %s and no configured reminder, got %+v", expected, preview)
		}
		saved := request(http.MethodPut, path, `{"lead_minutes":60,"time_zone":"America/New_York"}`, http.StatusOK)
		if saved.EventAt == nil || !saved.EventAt.Equal(*preview.EventAt) ||
			saved.SendAt == nil || !saved.SendAt.Equal(expected.Add(-time.Hour)) {
			t.Fatalf("save did not match preview: %+v", saved)
		}
		reloaded := request(http.MethodGet, path+"?time_zone=Asia%2FTokyo", "", http.StatusOK)
		if reloaded.TimeZone != saved.TimeZone || reloaded.EventAt == nil || !reloaded.EventAt.Equal(*saved.EventAt) ||
			reloaded.SendAt == nil || !reloaded.SendAt.Equal(*saved.SendAt) {
			t.Fatalf("GET must keep the saved time zone and event: %+v", reloaded)
		}
	}
}
