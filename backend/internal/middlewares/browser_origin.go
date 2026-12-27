package middlewares

import (
	"net/http"
	"net/url"
	"slices"
	"studify/internal/httpx"
)

// BrowserOrigin covers the entire API, including GET /auth/session, which
// can rotate cookies. Static files are served under separate access rules.
func BrowserOrigin(origins []string) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Method != http.MethodOptions {
				w.Header().Add("Vary", "Origin, Sec-Fetch-Site, Referer")
				if !trustedSource(r.Header, origins) {
					httpx.WriteCodedError(w, http.StatusForbidden, "origin_forbidden", "request origin is not allowed")
					return
				}
			}
			next.ServeHTTP(w, r)
		})
	}
}

func trustedSource(headers http.Header, origins []string) bool {
	if values := headers.Values("Origin"); len(values) > 0 {
		return len(values) == 1 && slices.Contains(origins, values[0])
	}
	switch headers.Get("Sec-Fetch-Site") {
	case "same-origin":
		return true
	case "cross-site", "same-site":
		// A sibling host or a different port is not a trusted origin.
		return false
	}
	if refs := headers.Values("Referer"); len(refs) > 0 {
		u, err := url.Parse(refs[0])
		return len(refs) == 1 && err == nil && u.User == nil && slices.Contains(origins, u.Scheme+"://"+u.Host)
	}
	// Preserve non-browser clients and direct navigations without an initiator.
	return headers.Get("Sec-Fetch-Site") == "none" ||
		(headers.Get("Sec-Fetch-Site") == "" && headers.Get("Sec-Fetch-Mode") == "" && headers.Get("Sec-Fetch-Dest") == "")
}
