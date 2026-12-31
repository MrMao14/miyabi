package scrape

import (
	"context"
	"fmt"
	"log/slog"

	"github.com/ppxb/miyabi/internal/codeid"
	"github.com/ppxb/miyabi/internal/domain"
	"github.com/ppxb/miyabi/internal/ent"
	"github.com/ppxb/miyabi/internal/ent/movie"
	mediaimage "github.com/ppxb/miyabi/internal/image"
	"github.com/ppxb/miyabi/internal/nfo"
)

// ScrapeOnlineMovie resolves metadata and artwork for a movie without indexed
// files (for example a MissAV favorite). fallbackCover is optional image bytes
// saved when no metadata source provides a usable cover. A metadata failure is
// returned after any fallback artwork and the failed status are stored.
func (service *Service) ScrapeOnlineMovie(ctx context.Context, movieID int, refresh bool, fallbackCover []byte) error {
	record, err := service.db.Movie.Query().
		Where(movie.IDEQ(movieID)).
		Select(movie.FieldID, movie.FieldCode, movie.FieldCover, movie.FieldPoster).
		Only(ctx)
	if err != nil {
		return fmt.Errorf("load online movie: %w", err)
	}
	code := codeid.Normalize(record.Code)
	if !codeid.Valid(code) {
		return domain.E(domain.KindInvalid, "影片番号无效，无法刮削", nil)
	}
	result, resolveErr := service.metadata.Resolve(ctx, domain.MovieRef{Code: code, Refresh: refresh})
	var (
		doc      nfo.Movie
		artwork  *mediaimage.Artwork
		femaleCast []string
	)
	if resolveErr == nil {
		doc = DetailNFO(result.Detail)
		doc.Code = record.Code
		doc.Images = result.Images
		femaleCast = result.FemaleCast
		if cover, selected, coverErr := service.selectCover(ctx, doc.Images, doc.Zone); coverErr == nil {
			generated, buildErr := service.onlineArtwork(cover, selected, doc.Zone)
			if buildErr != nil {
				slog.WarnContext(ctx, "build online movie artwork", "movie_id", movieID, "error", buildErr)
			} else {
				artwork = &generated
				doc.SelectedImage = selected
				if doc.FieldSources == nil {
					doc.FieldSources = make(map[string]string)
				}
				doc.FieldSources["cover"] = selected.Provider
			}
		} else {
			slog.WarnContext(ctx, "select online movie cover", "movie_id", movieID, "error", coverErr)
		}
	}
	if artwork == nil && len(fallbackCover) > 0 {
		generated, buildErr := service.images.FromCover(fallbackCover, domain.CoverSingle)
		if buildErr != nil {
			slog.WarnContext(ctx, "build fallback online artwork", "movie_id", movieID, "error", buildErr)
		} else {
			artwork = &generated
		}
	}
	if resolveErr != nil {
		if artwork != nil && record.Cover == nil && record.Poster == nil {
			if err := service.db.Movie.UpdateOneID(movieID).
				SetCover(artwork.Thumbnail).SetPoster(artwork.Poster).SetFanarts([]string{artwork.Fanart}).
				SetScrapeStatus(movie.ScrapeStatusFailed).Exec(ctx); err != nil {
				return fmt.Errorf("save online movie fallback artwork: %w", err)
			}
		} else if err := service.db.Movie.UpdateOneID(movieID).SetScrapeStatus(movie.ScrapeStatusFailed).Exec(ctx); err != nil {
			return fmt.Errorf("mark online movie scrape failed: %w", err)
		}
		return resolveErr
	}
	err = ent.WithTx(ctx, service.db, func(tx *ent.Tx) error {
		if err := SaveMovieMetadata(ctx, tx, movieID, doc); err != nil {
			return err
		}
		update := tx.Movie.UpdateOneID(movieID).SetScrapeStatus(movie.ScrapeStatusDone)
		if artwork != nil {
			update.SetCover(artwork.Thumbnail).SetPoster(artwork.Poster).SetFanarts([]string{artwork.Fanart})
		}
		return update.Exec(ctx)
	})
	if err != nil {
		return fmt.Errorf("save online movie metadata: %w", err)
	}
	if service.merger != nil {
		if _, err := service.merger.MergeMovieCrossLanguage(ctx, movieID, femaleCast); err != nil {
			slog.WarnContext(ctx, "merge cross-language actors failed", "movie_id", movieID, "error", err)
		}
	}
	return nil
}

func (service *Service) onlineArtwork(cover *coverSource, selected domain.ImageCandidate, zone domain.Zone) (mediaimage.Artwork, error) {
	if selected.Role == "poster" {
		return service.images.FromDecodedPoster(cover.decoded, cover.body)
	}
	return service.images.FromDecodedCover(cover.decoded, coverLayout(selected, zone))
}
