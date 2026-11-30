package subject

import (
	"path/filepath"
	"studify/internal/media"
	"testing"
)

func TestStoredAssetPath(t *testing.T) {
	const id = "3ef23fae-32f0-4f21-aae3-f3c697df8ad0"
	cases := []struct {
		url  string
		path string
	}{
		{filesPublicDir + id + ".pdf", filepath.Join(filesDir, id+".pdf")},
		{filesPublicDir + id + ".txt", filepath.Join(filesDir, id+".txt")},
		{thumbnailsPublicDir + id + ".webp", filepath.Join(thumbnailsDir, id+".webp")},
		{media.AvatarsPublicDir + id + ".webp", filepath.Join(media.AvatarsDir, id+".webp")},
		{thumbnailsPublicDir + id + ".txt", ""},
		{filesPublicDir + "../" + id + ".pdf", ""},
		{media.AvatarsPublicDir + "../" + id + ".webp", ""},
		{thumbnailsPublicDir + "other.webp", ""},
		{"https://example.com/image.webp", ""},
	}
	for _, tc := range cases {
		dir, name, valid := media.StoredAsset(tc.url)
		var path string
		if valid {
			path = filepath.Join(dir, name)
		}
		if path != tc.path {
			t.Errorf("StoredAsset(%q) resolved to %q, want %q", tc.url, path, tc.path)
		}
	}
}
