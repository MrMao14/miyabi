package playback

import (
	"context"
	"net/http"
	"testing"
	"time"

	"github.com/ppxb/miyabi/internal/database"
	"github.com/ppxb/miyabi/internal/drive"
)

type stubOnlineMedia struct {
	pageURL string
}

func (s *stubOnlineMedia) ResolveStream(_ context.Context, pageURL string) (string, error) {
	s.pageURL = pageURL
	return "https://cdn.example/playlist.m3u8", nil
}

func (s *stubOnlineMedia) OpenMedia(_ context.Context, _, _ string, _ http.Header) (*http.Response, error) {
	return nil, nil
}

func TestStartOnlineMovieAndSaveProgress(t *testing.T) {
	ctx := context.Background()
	store, err := database.Open(ctx, t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = store.Close() })
	film := store.Client.Movie.Create().SetCode("SSIS-888").
		SetOnlineSource("missav").SetOnlineURL("https://missav.ai/cn/SSIS-888").SaveX(ctx)
	d, err := drive.NewWithClient(ctx, nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	service := New(store.Client, d, time.Minute, nil)
	online := &stubOnlineMedia{}
	service.SetOnlineMedia(online)
	t.Cleanup(service.Close)

	result, err := service.StartMovie(ctx, film.ID, "")
	if err != nil {
		t.Fatal(err)
	}
	if online.pageURL != film.OnlineURL {
		t.Fatalf("resolved page = %q", online.pageURL)
	}
	if result.FileID != OnlineFileID(film.ID) || result.Source.Provider != OnlineProvider {
		t.Fatalf("unexpected playback: %+v", result)
	}
	if len(result.Sources) != 1 || result.Sources[0].Type != "application/x-mpegurl" {
		t.Fatalf("unexpected sources: %+v", result.Sources)
	}
	if err := service.SaveProgress(ctx, film.ID, result.FileID, 10, 100, nil); err != nil {
		t.Fatalf("save progress: %v", err)
	}
	resume, err := service.Resume(ctx, film.ID)
	if err != nil || resume == nil || resume.FileID != result.FileID || resume.Position != 10 {
		t.Fatalf("resume = %+v, %v", resume, err)
	}
	history, err := service.History(ctx, 1)
	if err != nil || history.Total != 1 {
		t.Fatalf("history = %+v, %v", history, err)
	}
}
