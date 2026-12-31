package missav

import (
	"context"
	"net/url"
	"strings"

	"github.com/ppxb/miyabi/internal/database"
	"github.com/ppxb/miyabi/internal/domain"
	"github.com/ppxb/miyabi/internal/ent"
	"github.com/ppxb/miyabi/internal/netx"
)

const (
	// Provider identifies movies imported from MissAV.
	Provider = "missav"

	SettingKey       = "missav.config"
	DefaultSiteURL   = "https://missav.ai"
	DefaultSavedPath = "/saved"
	DefaultBackupURL = "https://jable.tv/videos/{code}/"
)

// Config holds the MissAV site and login cookie used to read the saved list.
type Config struct {
	SiteURL   string `json:"site_url"`
	SavedPath string `json:"saved_path"`
	UserAgent string `json:"user_agent"`
	Cookie    string `json:"cookie"`
	BackupURL string `json:"backup_url"`
}

// PublicConfig is the API view of Config; the cookie is never echoed back.
type PublicConfig struct {
	SiteURL   string `json:"site_url"`
	SavedPath string `json:"saved_path"`
	UserAgent string `json:"user_agent"`
	CookieSet bool   `json:"cookie_set"`
	BackupURL string `json:"backup_url"`
}

func (c Config) Normalized() Config {
	c.SiteURL = strings.TrimRight(strings.TrimSpace(c.SiteURL), "/")
	if c.SiteURL == "" {
		c.SiteURL = DefaultSiteURL
	}
	c.SavedPath = strings.TrimSpace(c.SavedPath)
	if c.SavedPath == "" {
		c.SavedPath = DefaultSavedPath
	}
	if !strings.HasPrefix(c.SavedPath, "/") && !strings.HasPrefix(c.SavedPath, "http://") && !strings.HasPrefix(c.SavedPath, "https://") {
		c.SavedPath = "/" + c.SavedPath
	}
	c.UserAgent = strings.TrimSpace(c.UserAgent)
	if c.UserAgent == "" {
		c.UserAgent = netx.DefaultUserAgent
	}
	c.Cookie = strings.TrimSpace(c.Cookie)
	c.BackupURL = strings.TrimSpace(c.BackupURL)
	if c.BackupURL == "" {
		c.BackupURL = DefaultBackupURL
	}
	return c
}

func (c Config) Validate() error {
	site, err := url.Parse(c.SiteURL)
	if err != nil || (site.Scheme != "http" && site.Scheme != "https") || site.Host == "" {
		return domain.E(domain.KindInvalid, "MissAV 站点地址无效", nil)
	}
	if strings.HasPrefix(c.SavedPath, "http://") || strings.HasPrefix(c.SavedPath, "https://") {
		saved, err := url.Parse(c.SavedPath)
		if err != nil || saved.Host == "" {
			return domain.E(domain.KindInvalid, "MissAV 收藏页地址无效", nil)
		}
	}
	backup, err := url.Parse(strings.ReplaceAll(c.BackupURL, "{code}", "code"))
	if err != nil || (backup.Scheme != "http" && backup.Scheme != "https") || backup.Host == "" {
		return domain.E(domain.KindInvalid, "备用播放节点地址无效", nil)
	}
	if !strings.Contains(c.BackupURL, "{code}") {
		return domain.E(domain.KindInvalid, "备用播放节点需包含 {code} 占位符", nil)
	}
	return nil
}

// SavedURL resolves the configured saved-list page.
func (c Config) SavedURL() string {
	if strings.HasPrefix(c.SavedPath, "http://") || strings.HasPrefix(c.SavedPath, "https://") {
		return c.SavedPath
	}
	return c.SiteURL + c.SavedPath
}

func (c Config) Public() PublicConfig {
	return PublicConfig{
		SiteURL: c.SiteURL, SavedPath: c.SavedPath, UserAgent: c.UserAgent,
		CookieSet: c.Cookie != "", BackupURL: c.BackupURL,
	}
}

func LoadConfig(ctx context.Context, client *ent.Client) (Config, error) {
	cfg, found, err := database.LoadSetting[Config](ctx, client, SettingKey)
	if err != nil {
		return Config{}, err
	}
	if !found {
		return Config{}.Normalized(), nil
	}
	cfg = cfg.Normalized()
	if err := cfg.Validate(); err != nil {
		return Config{}.Normalized(), nil
	}
	return cfg, nil
}

func SaveConfig(ctx context.Context, client *ent.Client, cfg Config) (Config, error) {
	cfg = cfg.Normalized()
	if err := cfg.Validate(); err != nil {
		return Config{}, err
	}
	if err := database.SaveSetting(ctx, client, SettingKey, cfg); err != nil {
		return Config{}, err
	}
	return cfg, nil
}
