package missav

import (
	"context"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"sync"
	"time"

	"github.com/ppxb/miyabi/internal/domain"
	"github.com/ppxb/miyabi/internal/netx"
)

const (
	defaultTimeout   = 20 * time.Second
	maxSavedPages    = 50
	maxCoverBytes    = 5 << 20
	maxRedirectHops  = 6
	maxSavedBodySize = 8 << 20
)

// Client fetches MissAV pages and proxies its media through the configured
// proxy, browser identity and login cookie.
type Client struct {
	fetch     *netx.Client
	media     *http.Client
	mu        sync.RWMutex
	config    Config
	closeOnce sync.Once
}

func NewClient(proxy *netx.ProxyManager) (*Client, error) {
	fetch, err := netx.NewFingerprint(proxy, defaultTimeout, netx.Config{
		Source:  Provider,
		MaxBody: maxSavedBodySize,
		Status: func(response *netx.Response) error {
			switch response.StatusCode {
			case http.StatusMovedPermanently, http.StatusFound, http.StatusSeeOther, http.StatusTemporaryRedirect, http.StatusPermanentRedirect:
				return netx.ErrSkipBody
			}
			return nil
		},
		CloudflareError: func() error {
			return domain.Blocked("MissAV 触发了 Cloudflare 验证，请在设置中更新 Cookie")
		},
	})
	if err != nil {
		return nil, fmt.Errorf("create MissAV fingerprint client: %w", err)
	}
	media := netx.NewSafeDownloadClient(proxy, 0)
	// Redirects are followed manually so cookies never leak to another host
	// while every hop still passes through the SSRF-protected transport.
	media.CheckRedirect = func(*http.Request, []*http.Request) error {
		return http.ErrUseLastResponse
	}
	return &Client{
		fetch:  fetch,
		media:  media,
		config: Config{}.Normalized(),
	}, nil
}

func (c *Client) Close() {
	c.closeOnce.Do(func() {
		if c.fetch != nil {
			c.fetch.Close()
		}
	})
}

func (c *Client) Config() Config {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return c.config
}

func (c *Client) SetConfig(cfg Config) {
	c.mu.Lock()
	c.config = cfg.Normalized()
	c.mu.Unlock()
}

func (c *Client) headers(cfg Config, target string) http.Header {
	header := make(http.Header)
	header.Set("User-Agent", cfg.UserAgent)
	header.Set("Accept", "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8")
	header.Set("Accept-Language", "zh-CN,zh;q=0.9,en;q=0.8")
	if cfg.SiteURL != "" {
		header.Set("Referer", cfg.SiteURL+"/")
	}
	if cfg.Cookie != "" && sameSite(target, cfg.SiteURL) {
		header.Set("Cookie", cfg.Cookie)
	}
	return header
}

// sameSite reports whether target is the exact configured MissAV origin, so the
// login cookie is never sent to CDN hosts, subdomains or plain HTTP.
func sameSite(target, site string) bool {
	targetURL, err := url.Parse(target)
	if err != nil {
		return false
	}
	siteURL, err := url.Parse(site)
	if err != nil {
		return false
	}
	return strings.EqualFold(targetURL.Scheme, siteURL.Scheme) &&
		strings.EqualFold(targetURL.Host, siteURL.Host)
}

// fetchPage downloads one MissAV page, following redirects manually because
// the fingerprint transport never follows them. It returns the final URL so
// callers resolve relative links against the page that actually answered.
func (c *Client) fetchPage(ctx context.Context, target string) ([]byte, string, error) {
	cfg := c.Config()
	current := target
	for hop := 0; hop <= maxRedirectHops; hop++ {
		if _, err := netx.ValidateSafeURL(ctx, current); err != nil {
			return nil, "", domain.E(domain.KindInvalid, "MissAV 地址不安全或无法解析", err)
		}
		response, err := c.fetch.Do(ctx, netx.Request{Method: http.MethodGet, URL: current, Header: c.headers(cfg, current)}, netx.Call{Source: Provider})
		if err != nil {
			return nil, "", err
		}
		switch response.StatusCode {
		case http.StatusMovedPermanently, http.StatusFound, http.StatusSeeOther, http.StatusTemporaryRedirect, http.StatusPermanentRedirect:
			location := strings.TrimSpace(response.Header.Get("Location"))
			if location == "" {
				return nil, "", domain.E(domain.KindUpstream, "MissAV 重定向缺少目标地址", nil)
			}
			base, err := url.Parse(current)
			if err != nil {
				return nil, "", err
			}
			next, err := base.Parse(location)
			if err != nil {
				return nil, "", err
			}
			current = next.String()
			continue
		}
		if response.StatusCode < 200 || response.StatusCode >= 300 {
			return nil, "", domain.E(domain.KindUpstream, fmt.Sprintf("MissAV 请求失败（HTTP %d）", response.StatusCode), nil)
		}
		return response.Body, current, nil
	}
	return nil, "", domain.E(domain.KindUpstream, "MissAV 重定向次数过多", nil)
}

// FetchSaved reads every page of the configured saved list.
func (c *Client) FetchSaved(ctx context.Context) ([]Item, error) {
	cfg := c.Config()
	if cfg.Cookie == "" {
		return nil, domain.E(domain.KindUnauthorized, "请先在设置中填写 MissAV Cookie", nil)
	}
	target := cfg.SavedURL()
	seen := make(map[string]bool)
	var items []Item
	for page := 0; page < maxSavedPages && target != ""; page++ {
		body, finalURL, err := c.fetchPage(ctx, target)
		if err != nil {
			return nil, err
		}
		if len(body) > 0 && looksLikeLoginPage(body) {
			return nil, domain.E(domain.KindUnauthorized, "MissAV 未登录或 Cookie 已失效，请更新 Cookie 后重试", nil)
		}
		pageURL, err := url.Parse(finalURL)
		if err != nil {
			return nil, err
		}
		pageItems, next := ParseSaved(body, pageURL)
		for _, item := range pageItems {
			if seen[item.URL] {
				continue
			}
			seen[item.URL] = true
			items = append(items, item)
		}
		if next == target {
			break
		}
		target = next
	}
	return items, nil
}

func looksLikeLoginPage(body []byte) bool {
	lower := strings.ToLower(string(body))
	return strings.Contains(lower, `type="password"`) || strings.Contains(lower, `type='password'`)
}

// ResolveStream reads one video page and returns its HLS playlist URL.
func (c *Client) ResolveStream(ctx context.Context, pageURL string) (string, error) {
	body, _, err := c.fetchPage(ctx, pageURL)
	if err != nil {
		return "", err
	}
	stream := ParseStream(body)
	if stream == "" {
		return "", domain.E(domain.KindUpstream, "未在 MissAV 播放页中找到在线播放地址", nil)
	}
	return stream, nil
}

// OpenMedia proxies media requests with MissAV's browser headers and cookie.
// The caller owns the returned body. Redirects are followed manually so the
// login cookie stays on the exact MissAV origin.
func (c *Client) OpenMedia(ctx context.Context, method, address string, headers http.Header) (*http.Response, error) {
	cfg := c.Config()
	current := address
	for hop := 0; hop <= maxRedirectHops; hop++ {
		request, err := http.NewRequestWithContext(ctx, method, current, nil)
		if err != nil {
			return nil, domain.E(domain.KindInvalid, "MissAV 播放地址无效", err)
		}
		if request.URL.User != nil {
			return nil, domain.E(domain.KindInvalid, "MissAV 播放地址无效", nil)
		}
		request.Header.Set("User-Agent", cfg.UserAgent)
		request.Header.Set("Accept", "*/*")
		request.Header.Set("Accept-Encoding", "identity")
		if cfg.SiteURL != "" {
			request.Header.Set("Referer", cfg.SiteURL+"/")
		}
		if cfg.Cookie != "" && sameSite(current, cfg.SiteURL) {
			request.Header.Set("Cookie", cfg.Cookie)
		}
		for _, name := range []string{"Range", "If-Range"} {
			if value := headers.Get(name); value != "" {
				request.Header.Set(name, value)
			}
		}
		response, err := c.media.Do(request)
		if err != nil {
			return nil, domain.E(domain.KindUpstream, "MissAV 媒体请求失败", err)
		}
		switch response.StatusCode {
		case http.StatusMovedPermanently, http.StatusFound, http.StatusSeeOther, http.StatusTemporaryRedirect, http.StatusPermanentRedirect:
			location := strings.TrimSpace(response.Header.Get("Location"))
			response.Body.Close()
			if location == "" {
				return nil, domain.E(domain.KindUpstream, "MissAV 媒体重定向缺少目标地址", nil)
			}
			base, err := url.Parse(current)
			if err != nil {
				return nil, err
			}
			next, err := base.Parse(location)
			if err != nil {
				return nil, err
			}
			current = next.String()
			continue
		}
		return response, nil
	}
	return nil, domain.E(domain.KindUpstream, "MissAV 媒体重定向次数过多", nil)
}

// FetchCover downloads a cover image found on the saved page.
func (c *Client) FetchCover(ctx context.Context, coverURL string) ([]byte, error) {
	if strings.TrimSpace(coverURL) == "" {
		return nil, domain.E(domain.KindInvalid, "封面地址为空", nil)
	}
	ctx, cancel := context.WithTimeout(ctx, defaultTimeout)
	defer cancel()
	response, err := c.OpenMedia(ctx, http.MethodGet, coverURL, nil)
	if err != nil {
		return nil, err
	}
	defer response.Body.Close()
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return nil, domain.E(domain.KindUpstream, fmt.Sprintf("封面下载失败（HTTP %d）", response.StatusCode), nil)
	}
	body, err := io.ReadAll(io.LimitReader(response.Body, maxCoverBytes+1))
	if err != nil {
		return nil, err
	}
	if len(body) > maxCoverBytes {
		return nil, domain.E(domain.KindUpstream, "封面图片过大", nil)
	}
	return body, nil
}
