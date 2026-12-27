package sharedproject

import (
	"fmt"
	"net/netip"
	"net/url"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"

	"studify/internal/media"
)

const (
	maxLabelRunes = 100
	// Both URL indexes store the full UTF-8 string. Bound bytes, not runes.
	maxURLBytes = 2048
)

func (in *sharedProjectRequest) validate() error {
	in.Name = strings.TrimSpace(in.Name)
	in.Author = strings.TrimSpace(in.Author)
	in.URL = strings.TrimSpace(in.URL)
	in.AuthorAvatarURL = strings.TrimSpace(in.AuthorAvatarURL)

	if !validLabel(in.Name) || !validLabel(in.Author) {
		return fmt.Errorf("%w: name and author must contain 1 to %d characters without NUL", ErrInvalidInput, maxLabelRunes)
	}
	if !validWebURL(in.URL) {
		return fmt.Errorf("%w: url must be an absolute HTTP(S) URL of at most %d bytes", ErrInvalidInput, maxURLBytes)
	}
	if avatar := in.AuthorAvatarURL; avatar != "" && !validWebURL(avatar) {
		if dir, _, ok := media.StoredAsset(avatar); !ok || dir != media.AvatarsDir {
			return fmt.Errorf("%w: invalid author_avatar_url", ErrInvalidInput)
		}
	}
	return nil
}

func validLabel(s string) bool {
	return s != "" && !strings.ContainsRune(s, 0) && utf8.RuneCountInString(s) <= maxLabelRunes
}

func validWebURL(raw string) bool {
	if len(raw) > maxURLBytes || strings.ContainsRune(raw, '\\') || strings.IndexFunc(raw, func(r rune) bool {
		return unicode.IsControl(r) || unicode.IsSpace(r)
	}) >= 0 {
		return false
	}
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Hostname() == "" {
		return false
	}
	if _, err := url.PathUnescape(u.RawQuery); err != nil {
		return false
	}
	if strings.HasPrefix(u.Host, "[") {
		addr, err := netip.ParseAddr(u.Hostname())
		if err != nil || !addr.Is6() || addr.Zone() != "" {
			return false
		}
	}
	if port := u.Port(); port != "" {
		if _, err := strconv.ParseUint(port, 10, 16); err != nil {
			return false
		}
	}
	return true
}
