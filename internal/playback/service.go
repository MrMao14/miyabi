package playback

import (
	"context"
	"net/http"
	"strconv"
	"sync"
	"time"

	"github.com/ppxb/miyabi/internal/domain"
	"github.com/ppxb/miyabi/internal/drive"
	"github.com/ppxb/miyabi/internal/ent"
	"github.com/ppxb/miyabi/internal/ent/predicate"
)

const (
	// OnlineProvider identifies playback sessions backed by an external site.
	OnlineProvider  = "missav"
	onlineAccountID = "missav"
	onlineFilePrefix = "online:"
)

// OnlineFileID is the progress reference for an online-only movie.
func OnlineFileID(movieID int) string {
	return onlineFilePrefix + strconv.Itoa(movieID)
}

// OnlineMedia resolves and proxies streams for online-only movies.
type OnlineMedia interface {
	ResolveStream(ctx context.Context, pageURL string) (string, error)
	OpenMedia(ctx context.Context, method, address string, headers http.Header) (*http.Response, error)
}

type MediaSource struct {
	Src   string `json:"src"`
	Type  string `json:"type"`
	Label string `json:"label"`
}

type Playback struct {
	ProgressGeneration string               `json:"progress_generation,omitempty"`
	ID                 string               `json:"id"`
	FileID             string               `json:"file_id"`
	Sources            []MediaSource        `json:"sources"`
	Source             domain.LibrarySource `json:"source"`
	Resume             *domain.WatchResume  `json:"resume,omitempty"`
}

// Service manages playback sessions and stream proxying.
type Service struct {
	database *ent.Client
	drive    *drive.Drive
	mu       sync.Mutex
	sessions map[string]*playSession
	// sessionTTL releases sessions abandoned by a closed tab.
	sessionTTL time.Duration
	// localRoots lists the configured local source directories, used to turn an
	// indexed relative path back into an absolute path for local playback.
	localRoots func(context.Context) ([]string, error)
	// fileScope restricts watch history to movies in the visible library sources.
	fileScope func(context.Context) (predicate.File, error)
	// online resolves and proxies streams for movies without indexed files.
	online OnlineMedia
}

// SetOnlineMedia installs the external-site stream proxy used by online-only
// movies. It is set once during startup.
func (service *Service) SetOnlineMedia(online OnlineMedia) {
	service.online = online
}

func New(database *ent.Client, d *drive.Drive, sessionTTL time.Duration, localRoots func(context.Context) ([]string, error)) *Service {
	return &Service{
		database:   database,
		drive:      d,
		sessions:   make(map[string]*playSession),
		sessionTTL: sessionTTL,
		localRoots: localRoots,
	}
}

// SetFileScope binds the library file scope so watch history hides movies from
// sources that are currently unavailable. Call during startup; nil disables
// scoping.
func (service *Service) SetFileScope(scope func(context.Context) (predicate.File, error)) {
	service.fileScope = scope
}

func (service *Service) Close() {
	service.mu.Lock()
	defer service.mu.Unlock()
	for id, session := range service.sessions {
		session.timer.Stop()
		session.cancel()
		delete(service.sessions, id)
	}
}
