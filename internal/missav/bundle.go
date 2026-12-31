package missav

import (
	"fmt"
	"time"

	"github.com/ppxb/miyabi/internal/domain"
)

const BundleVersion = 1

// Bundle is the portable export produced on a machine that can reach MissAV
// and consumed by the server when it cannot pass Cloudflare itself.
type Bundle struct {
	Version    int          `json:"version"`
	SiteURL    string       `json:"site_url,omitempty"`
	ExportedAt time.Time    `json:"exported_at,omitempty"`
	Items      []BundleItem `json:"items"`
}

// BundleItem is one movie in a Bundle. Cover is base64-encoded image bytes
// (encoding/json encodes []byte automatically).
type BundleItem struct {
	Code      string `json:"code"`
	Title     string `json:"title,omitempty"`
	URL       string `json:"url"`
	StreamURL string `json:"stream_url,omitempty"`
	CoverURL  string `json:"cover_url,omitempty"`
	Cover     []byte `json:"cover,omitempty"`
	Error     string `json:"error,omitempty"`
}

func (b Bundle) Validate() error {
	if b.Version != BundleVersion {
		return domain.E(domain.KindInvalid, fmt.Sprintf("不支持的导入包版本：%d", b.Version), nil)
	}
	if len(b.Items) == 0 {
		return domain.E(domain.KindInvalid, "导入包中没有影片", nil)
	}
	return nil
}
