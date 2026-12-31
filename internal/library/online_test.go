package library

import (
	"context"
	"testing"

	"github.com/ppxb/miyabi/internal/ent/movie"
)

type stubOnlineScraper struct {
	calls int
}

func (s *stubOnlineScraper) ScrapeOnlineMovie(_ context.Context, _ int, _ bool, _ []byte) error {
	s.calls++
	return nil
}

func TestOnlineMovieBrowseDetailAndRescrape(t *testing.T) {
	lib, _, _ := libraryFixture(t)
	ctx := t.Context()
	film := lib.database.Movie.Create().SetCode("SSIS-777").SetTitle("Online Title").
		SetOnlineSource("missav").SetOnlineURL("https://missav.ai/cn/SSIS-777").
		SetStreamURL("https://cdn.example/playlist.m3u8").
		SetScrapeStatus(movie.ScrapeStatusPending).SaveX(ctx)

	page, err := lib.BrowseMovies(ctx, BrowseFilter{})
	if err != nil {
		t.Fatal(err)
	}
	if page.Total != 1 || len(page.Movies) != 1 {
		t.Fatalf("expected online movie in browse, got %+v", page)
	}
	item := page.Movies[0]
	if item.ID != film.ID || item.OnlineURL != film.OnlineURL || item.OnlineSource != "missav" {
		t.Fatalf("unexpected browse item: %+v", item)
	}

	detail, err := lib.Movie(ctx, film.ID)
	if err != nil {
		t.Fatal(err)
	}
	if detail.OnlineURL != film.OnlineURL || detail.Title != "Online Title" {
		t.Fatalf("unexpected detail: %+v", detail)
	}

	missavPage, err := lib.BrowseMovies(ctx, BrowseFilter{Source: "missav"})
	if err != nil || missavPage.Total != 1 {
		t.Fatalf("missav filter = %+v, %v", missavPage, err)
	}
	cloudPage, err := lib.BrowseMovies(ctx, BrowseFilter{Source: "115"})
	if err != nil || cloudPage.Total != 0 {
		t.Fatalf("115 filter = %+v, %v", cloudPage, err)
	}

	scraper := &stubOnlineScraper{}
	lib.SetOnlineScraper(scraper)
	info, err := lib.RescrapeMovie(ctx, film.ID, "")
	if err != nil {
		t.Fatal(err)
	}
	if scraper.calls != 1 || info.Status != "done" || info.MovieID != film.ID {
		t.Fatalf("online rescrape = calls %d, info %+v", scraper.calls, info)
	}
}
