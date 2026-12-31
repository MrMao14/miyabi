package missav

import (
	"context"
	"net/http"
	"net/url"
	"path"
	"strings"
	"sync"
	"time"

	"github.com/ppxb/miyabi/internal/codeid"
	"github.com/ppxb/miyabi/internal/domain"
	"github.com/ppxb/miyabi/internal/ent"
	"github.com/ppxb/miyabi/internal/ent/movie"
	"github.com/ppxb/miyabi/internal/netx"
)

const maxReportedErrors = 20

// Scraper resolves metadata and artwork for one online movie.
type Scraper interface {
	ScrapeOnlineMovie(ctx context.Context, movieID int, refresh bool, fallbackCover []byte) error
}

// Notifier wakes library views after an import changes movie rows.
type Notifier interface {
	NotifyLibraryChanged()
}

// ImportStatus is the in-memory progress of the background import.
type ImportStatus struct {
	Running    bool       `json:"running"`
	Total      int        `json:"total"`
	Processed  int        `json:"processed"`
	Imported   int        `json:"imported"`
	Scraped    int        `json:"scraped"`
	Failed     int        `json:"failed"`
	Current    string     `json:"current,omitempty"`
	Error      string     `json:"error,omitempty"`
	Errors     []string   `json:"errors,omitempty"`
	StartedAt  *time.Time `json:"started_at,omitempty"`
	FinishedAt *time.Time `json:"finished_at,omitempty"`
}

// Service imports a MissAV account's saved movies into the local library.
type Service struct {
	db       *ent.Client
	client   *Client
	scraper  Scraper
	notifier Notifier

	mu     sync.Mutex
	status ImportStatus
	cancel context.CancelFunc
	wg     sync.WaitGroup
	closed bool
}

func New(db *ent.Client, proxy *netx.ProxyManager, scraper Scraper, notifier Notifier) (*Service, error) {
	client, err := NewClient(proxy)
	if err != nil {
		return nil, err
	}
	cfg, err := LoadConfig(context.Background(), db)
	if err != nil {
		client.Close()
		return nil, err
	}
	client.SetConfig(cfg)
	return &Service{db: db, client: client, scraper: scraper, notifier: notifier, status: ImportStatus{Errors: []string{}}}, nil
}

func (s *Service) Close() {
	s.mu.Lock()
	s.closed = true
	cancel := s.cancel
	s.mu.Unlock()
	if cancel != nil {
		cancel()
	}
	s.wg.Wait()
	s.client.Close()
}

func (s *Service) Config() PublicConfig {
	return s.client.Config().Public()
}

// UpdateConfig persists the configuration. An empty cookie keeps the stored
// one unless clearCookie is set, so the settings form never has to echo it.
func (s *Service) UpdateConfig(ctx context.Context, cfg Config, clearCookie bool) (PublicConfig, error) {
	s.mu.Lock()
	running := s.status.Running
	s.mu.Unlock()
	if running {
		return PublicConfig{}, domain.E(domain.KindConflict, "MissAV 导入进行中，请稍后再修改配置", nil)
	}
	current := s.client.Config()
	cfg.Cookie = strings.TrimSpace(cfg.Cookie)
	if cfg.Cookie == "" && !clearCookie {
		cfg.Cookie = current.Cookie
	}
	if clearCookie {
		cfg.Cookie = ""
	}
	saved, err := SaveConfig(ctx, s.db, cfg)
	if err != nil {
		return PublicConfig{}, err
	}
	s.client.SetConfig(saved)
	return saved.Public(), nil
}

func (s *Service) ImportStatus() ImportStatus {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.copyStatusLocked()
}

func (s *Service) copyStatusLocked() ImportStatus {
	status := s.status
	status.Errors = append([]string(nil), s.status.Errors...)
	return status
}

func (s *Service) StartImport() (ImportStatus, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return s.copyStatusLocked(), domain.E(domain.KindInvalid, "MissAV 服务已关闭", nil)
	}
	if s.status.Running {
		return s.copyStatusLocked(), domain.E(domain.KindConflict, "MissAV 导入正在进行中", nil)
	}
	if s.client.Config().Cookie == "" {
		return s.copyStatusLocked(), domain.E(domain.KindInvalid, "请先在设置中填写 MissAV Cookie", nil)
	}
	now := time.Now()
	ctx, cancel := context.WithCancel(context.Background())
	s.cancel = cancel
	s.status = ImportStatus{Running: true, Errors: []string{}, StartedAt: &now}
	s.wg.Add(1)
	go s.runImport(ctx)
	return s.copyStatusLocked(), nil
}

// StartBundleImport imports a local export produced by cmd/missav-export.
func (s *Service) StartBundleImport(bundle Bundle) (ImportStatus, error) {
	if err := bundle.Validate(); err != nil {
		return s.ImportStatus(), err
	}
	return s.startBundleImport(bundle.Items)
}

// StartCodeImport adds manually entered codes as MissAV movies. The page URL
// is built from the configured site so playback can resolve the stream later.
func (s *Service) StartCodeImport(codes []string) (ImportStatus, error) {
	site := s.client.Config().SiteURL
	seen := make(map[string]bool, len(codes))
	items := make([]BundleItem, 0, len(codes))
	for _, raw := range codes {
		code := codeid.Normalize(raw)
		if code == "" || seen[code] {
			continue
		}
		seen[code] = true
		item := BundleItem{Code: code, Title: strings.TrimSpace(raw)}
		if codeid.Valid(code) {
			item.Title = ""
			item.URL = site + "/" + strings.ToLower(code)
		}
		items = append(items, item)
	}
	if len(items) == 0 {
		return s.ImportStatus(), domain.E(domain.KindInvalid, "请输入至少一个番号", nil)
	}
	return s.startBundleImport(items)
}

func (s *Service) startBundleImport(items []BundleItem) (ImportStatus, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.closed {
		return s.copyStatusLocked(), domain.E(domain.KindInvalid, "MissAV 服务已关闭", nil)
	}
	if s.status.Running {
		return s.copyStatusLocked(), domain.E(domain.KindConflict, "MissAV 导入正在进行中", nil)
	}
	now := time.Now()
	ctx, cancel := context.WithCancel(context.Background())
	s.cancel = cancel
	s.status = ImportStatus{Running: true, Total: len(items), Errors: []string{}, StartedAt: &now}
	s.wg.Add(1)
	go s.runBundleImport(ctx, items)
	return s.copyStatusLocked(), nil
}

func (s *Service) runImport(ctx context.Context) {
	defer s.wg.Done()
	defer s.finishRun()
	items, err := s.client.FetchSaved(ctx)
	if err != nil {
		s.finishError(err)
		return
	}
	s.mu.Lock()
	s.status.Total = len(items)
	s.mu.Unlock()
	entries := make([]BundleItem, 0, len(items))
	for _, item := range items {
		entries = append(entries, BundleItem{Code: item.Code, Title: item.Title, URL: item.URL, CoverURL: item.Cover})
	}
	s.importItems(ctx, entries)
}

func (s *Service) runBundleImport(ctx context.Context, items []BundleItem) {
	defer s.wg.Done()
	defer s.finishRun()
	s.importItems(ctx, items)
}

func (s *Service) finishRun() {
	finished := time.Now()
	s.mu.Lock()
	s.status.Running = false
	s.status.Current = ""
	s.status.FinishedAt = &finished
	s.mu.Unlock()
	if s.notifier != nil {
		s.notifier.NotifyLibraryChanged()
	}
}

func (s *Service) importItems(ctx context.Context, items []BundleItem) {
	if len(items) == 0 {
		s.addError("收藏页未解析到影片，请检查收藏页地址、Cookie 或页面结构")
		return
	}
	for _, item := range items {
		if ctx.Err() != nil {
			s.addError("导入已取消")
			return
		}
		s.processItem(ctx, item)
		s.mu.Lock()
		s.status.Processed++
		s.mu.Unlock()
		if s.notifier != nil {
			s.notifier.NotifyLibraryChanged()
		}
	}
}

func errorMessage(err error) string {
	if err == nil {
		return ""
	}
	if message := domain.PublicMessage(err); message != "" && message != "内部服务错误" {
		return message
	}
	return err.Error()
}

func (s *Service) finishError(err error) {
	message := errorMessage(err)
	s.mu.Lock()
	s.status.Error = message
	s.appendErrorLocked(message)
	s.mu.Unlock()
}

func (s *Service) addError(message string) {
	s.mu.Lock()
	s.appendErrorLocked(message)
	s.mu.Unlock()
}

func (s *Service) appendErrorLocked(message string) {
	if len(s.status.Errors) >= maxReportedErrors {
		return
	}
	s.status.Errors = append(s.status.Errors, message)
}

func (s *Service) processItem(ctx context.Context, item BundleItem) {
	code := itemCode(Item{Code: item.Code, Title: item.Title, URL: item.URL})
	if code == "" || !codeid.Valid(code) {
		label := item.Title
		if label == "" {
			label = item.URL
		}
		s.recordFailure("无法识别番号：" + label)
		return
	}
	record, err := s.upsertMovie(ctx, code, Item{Code: code, Title: item.Title, URL: item.URL})
	if err != nil {
		s.recordFailure(code + "：" + errorMessage(err))
		return
	}
	s.mu.Lock()
	s.status.Imported++
	s.status.Current = code
	s.mu.Unlock()
	if item.Error != "" {
		s.addError(code + "：" + item.Error)
	}
	if record.StreamURL == "" {
		switch {
		case item.StreamURL != "":
			if err := s.db.Movie.UpdateOneID(record.ID).SetStreamURL(item.StreamURL).Exec(ctx); err != nil {
				s.addError(code + "：保存播放地址失败")
			}
		default:
			if stream, err := s.client.ResolveStream(ctx, item.URL); err == nil {
				if err := s.db.Movie.UpdateOneID(record.ID).SetStreamURL(stream).Exec(ctx); err != nil {
					s.addError(code + "：保存播放地址失败")
				}
			} else {
				s.addError(code + "：获取播放地址失败（" + errorMessage(err) + "）")
			}
		}
	}
	if record.ScrapeStatus == movie.ScrapeStatusDone && record.Metadata != nil {
		return
	}
	fallbackCover := item.Cover
	if len(fallbackCover) == 0 {
		if cover, err := s.client.FetchCover(ctx, item.CoverURL); err == nil {
			fallbackCover = cover
		}
	}
	if err := s.scraper.ScrapeOnlineMovie(ctx, record.ID, false, fallbackCover); err != nil {
		s.recordFailure(code + "：" + errorMessage(err))
		return
	}
	s.mu.Lock()
	s.status.Scraped++
	s.mu.Unlock()
}

func (s *Service) recordFailure(message string) {
	s.mu.Lock()
	s.status.Failed++
	s.appendErrorLocked(message)
	s.mu.Unlock()
}

func itemCode(item Item) string {
	if item.Code != "" && codeid.Valid(item.Code) {
		return codeid.Normalize(item.Code)
	}
	if code, ok := codeid.Parse(item.Title); ok {
		return code
	}
	parsed, err := url.Parse(item.URL)
	if err != nil {
		return ""
	}
	segment := strings.Trim(path.Base(strings.TrimRight(parsed.Path, "/")), " ")
	if segment == "" || segment == "." || segment == "/" {
		return ""
	}
	return strings.ToUpper(segment)
}

// upsertMovie finds an existing movie by code (or an equivalent catalogue
// spelling) and stores the online source without discarding scraped metadata.
func (s *Service) upsertMovie(ctx context.Context, code string, item Item) (*ent.Movie, error) {
	record, err := s.findMovie(ctx, code)
	if err == nil {
		update := s.db.Movie.UpdateOneID(record.ID).
			SetOnlineSource(Provider).SetOnlineURL(item.URL)
		if record.OnlineURL != item.URL {
			update.SetStreamURL("")
		}
		if record.Title == "" && item.Title != "" {
			update.SetTitle(item.Title)
		}
		updated, err := update.Save(ctx)
		if err != nil {
			return nil, err
		}
		return updated, nil
	}
	if !ent.IsNotFound(err) {
		return nil, err
	}
	create := s.db.Movie.Create().
		SetCode(code).SetOnlineSource(Provider).SetOnlineURL(item.URL).SetTitle(item.Title)
	created, err := create.Save(ctx)
	if err != nil {
		if ent.IsConstraintError(err) {
			if existing, findErr := s.findMovie(ctx, code); findErr == nil {
				update := s.db.Movie.UpdateOneID(existing.ID).
					SetOnlineSource(Provider).SetOnlineURL(item.URL)
				if existing.OnlineURL != item.URL {
					update.SetStreamURL("")
				}
				updated, updateErr := update.Save(ctx)
				if updateErr != nil {
					return nil, updateErr
				}
				return updated, nil
			}
		}
		return nil, err
	}
	return created, nil
}

func (s *Service) findMovie(ctx context.Context, code string) (*ent.Movie, error) {
	record, err := s.db.Movie.Query().Where(movie.CodeEQ(code)).Only(ctx)
	if err == nil || !ent.IsNotFound(err) {
		return record, err
	}
	key := codeid.MatchKey(code)
	if key == "" || key == code {
		return nil, err
	}
	records, queryErr := s.db.Movie.Query().Where(movie.CanonicalCodeEQ(key)).All(ctx)
	if queryErr != nil {
		return nil, queryErr
	}
	for _, candidate := range records {
		if codeid.IsEquivalent(candidate.Code, code) {
			return candidate, nil
		}
	}
	return nil, err
}

// AddOnlineMovie adds a catalogue movie to the library as a MissAV online
// movie and scrapes its metadata in the background.
func (s *Service) AddOnlineMovie(ctx context.Context, code, title string) (int, error) {
	normalized := codeid.Normalize(code)
	if !codeid.Valid(normalized) {
		return 0, domain.E(domain.KindInvalid, "番号无效", nil)
	}
	pageURL := s.client.Config().SiteURL + "/" + strings.ToLower(normalized)
	record, err := s.upsertMovie(ctx, normalized, Item{Code: normalized, Title: strings.TrimSpace(title), URL: pageURL})
	if err != nil {
		return 0, err
	}
	if record.ScrapeStatus != movie.ScrapeStatusDone || record.Metadata == nil {
		s.mu.Lock()
		if !s.closed {
			s.wg.Add(1)
			s.mu.Unlock()
			go func(id int) {
				defer s.wg.Done()
				_ = s.scraper.ScrapeOnlineMovie(context.Background(), id, false, nil)
				if s.notifier != nil {
					s.notifier.NotifyLibraryChanged()
				}
			}(record.ID)
		} else {
			s.mu.Unlock()
		}
	}
	if s.notifier != nil {
		s.notifier.NotifyLibraryChanged()
	}
	return record.ID, nil
}

// SaveStreamURL stores a stream URL extracted by a browser that cleared
// Cloudflare, matched to an existing movie by code.
func (s *Service) SaveStreamURL(ctx context.Context, code, streamURL string) (string, error) {
	normalized := codeid.Normalize(code)
	if !codeid.Valid(normalized) {
		return "", domain.E(domain.KindInvalid, "番号无效", nil)
	}
	parsed, err := url.Parse(strings.TrimSpace(streamURL))
	if err != nil || (parsed.Scheme != "http" && parsed.Scheme != "https") || parsed.Host == "" {
		return "", domain.E(domain.KindInvalid, "播放地址无效", nil)
	}
	record, err := s.findMovie(ctx, normalized)
	if err != nil {
		if ent.IsNotFound(err) {
			return "", domain.E(domain.KindNotFound, "影片库中未找到该番号", err)
		}
		return "", err
	}
	if err := s.db.Movie.UpdateOneID(record.ID).SetStreamURL(parsed.String()).Exec(ctx); err != nil {
		return "", err
	}
	return record.Code, nil
}

// ResolveStream extracts the HLS playlist URL from a MissAV video page.
func (s *Service) ResolveStream(ctx context.Context, pageURL string) (string, error) {
	return s.client.ResolveStream(ctx, pageURL)
}

// OpenMedia proxies MissAV and CDN media requests for playback.
func (s *Service) OpenMedia(ctx context.Context, method, address string, headers http.Header) (*http.Response, error) {
	return s.client.OpenMedia(ctx, method, address, headers)
}
