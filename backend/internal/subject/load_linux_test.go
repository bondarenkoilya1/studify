package subject

import (
	"bytes"
	"context"
	"fmt"
	"image"
	"net/http"
	"net/http/httptest"
	"os"
	"runtime"
	"slices"
	"strconv"
	"sync"
	"syscall"
	"testing"
	"time"

	"github.com/chai2010/webp"
	"studify/internal/dashboard"
	"studify/internal/httpx"
	"studify/internal/media"
	"studify/internal/task"
	"studify/internal/testdb"
)

// Run each profile in a separate process: Maxrss is the process high-water mark.
func profileWorkers(t *testing.T) int {
	t.Helper()
	value := os.Getenv("STUDIFY_LOAD_WORKERS")
	if value == "" {
		t.Skip("opt in with STUDIFY_LOAD_WORKERS")
	}
	n, err := strconv.Atoi(value)
	if err != nil || n < 1 || n > 32 {
		t.Fatal("expected 1..32 workers")
	}
	return n
}

func usage(t *testing.T) (time.Duration, int64) {
	t.Helper()
	var r syscall.Rusage
	if err := syscall.Getrusage(syscall.RUSAGE_SELF, &r); err != nil {
		t.Fatal(err)
	}
	return time.Duration(r.Utime.Nano() + r.Stime.Nano()), r.Maxrss
}

func measure(t *testing.T, n, total int, work func(int) error) {
	t.Helper()
	runtime.GC()
	cpu, rss := usage(t)
	durations := make([]time.Duration, total)
	var wg sync.WaitGroup
	start := time.Now()
	for i := range n {
		wg.Go(func() {
			for j := i; j < total; j += n {
				begin := time.Now()
				if err := work(j); err != nil {
					t.Error(err)
					return
				}
				durations[j] = time.Since(begin)
			}
		})
	}
	wg.Wait()
	elapsed := time.Since(start)
	end, peak := usage(t)
	slices.Sort(durations)
	t.Logf("n=%d workers=%d p95=%v elapsed=%v CPU=%v peakRSS=%d KiB (before %d)", total, n, durations[(95*total-1)/100], elapsed, end-cpu, peak, rss)
}

func TestReadBaseline(t *testing.T) {
	n := profileWorkers(t)
	ctx, cancel := context.WithTimeout(t.Context(), 2*time.Minute)
	defer cancel()
	db := testdb.OpenMigrated(t, ctx)
	db.SetMaxOpenConns(20)
	db.SetMaxIdleConns(5)
	_, err := db.ExecContext(ctx, `
 INSERT INTO users(email,password_hash) SELECT 'reader'||i||'@example.com','fixture' FROM generate_series(1,100) i;
 INSERT INTO subjects(user_id,name) SELECT id,'Subject '||i FROM users CROSS JOIN generate_series(1,8) i;
 INSERT INTO tasks(subject_id,name,type,deadline) SELECT id,'Exercise '||i,'other',now()+(i-10)*interval '1 day' FROM subjects CROSS JOIN generate_series(1,25) i;
 ANALYZE users; ANALYZE subjects; ANALYZE tasks;`)
	if err != nil {
		t.Fatal(err)
	}
	for _, route := range []struct {
		name    string
		handler http.HandlerFunc
	}{
		{"subjects", (&Handler{Service: NewService(db)}).GetUserSubjects},
		{"tasks", (&task.Handler{Service: task.NewService(db)}).GetUserTasks},
		{"dashboard", (&dashboard.Handler{DB: db}).GetDashboardStatus},
	} {
		t.Run(route.name, func(t *testing.T) {
			before := db.Stats()
			measure(t, n, 400, func(i int) error {
				req := httptest.NewRequestWithContext(context.WithValue(ctx, httpx.UserIDKey, int64(i%100+1)), "GET", "/", nil)
				w := httptest.NewRecorder()
				route.handler(w, req)
				if w.Code != 200 || w.Body.Len() < 10 {
					return fmt.Errorf("unexpected response %d: %.100s", w.Code, w.Body.String())
				}
				return nil
			})
			after := db.Stats()
			t.Logf("pool open=%d idle=%d waits=%d aggregate wait=%v", after.OpenConnections, after.Idle, after.WaitCount-before.WaitCount, after.WaitDuration-before.WaitDuration)
		})
	}
}

func TestWebPBaseline(t *testing.T) {
	n := profileWorkers(t)
	var data bytes.Buffer
	img := image.NewRGBA(image.Rect(0, 0, 2560, 2560))
	for i := 0; i < len(img.Pix); i += 4 {
		img.Pix[i] = byte(i / 4)
		img.Pix[i+1] = byte(i / 10240)
		img.Pix[i+3] = 255
	}
	if err := webp.Encode(&data, img, &webp.Options{Quality: 85}); err != nil {
		t.Fatal(err)
	}
	if data.Len() > 2<<20 {
		t.Fatal("fixture exceeds upload limit")
	}
	dir := t.TempDir()
	measure(t, n, 8, func(_ int) error {
		_, err := media.SaveImageAsWebp(bytes.NewReader(data.Bytes()), thumbnailConstraints, dir)
		return err
	})
}
