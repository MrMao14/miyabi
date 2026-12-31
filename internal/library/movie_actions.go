package library

import (
	"context"
	"fmt"
	"math/rand/v2"

	"github.com/ppxb/miyabi/internal/codeid"
	"github.com/ppxb/miyabi/internal/domain"
	"github.com/ppxb/miyabi/internal/ent"
	"github.com/ppxb/miyabi/internal/ent/file"
	"github.com/ppxb/miyabi/internal/ent/movie"
	"github.com/ppxb/miyabi/internal/ent/predicate"
	"github.com/ppxb/miyabi/internal/ent/task"
	"github.com/ppxb/miyabi/internal/library/scan"
	"github.com/ppxb/miyabi/internal/nfo"
	"github.com/ppxb/miyabi/internal/tasks"
)

// RemoveOnlineMovie removes an online-only movie from the library. When the
// movie also has indexed files, only its online playback source is cleared.
func (s *Service) RemoveOnlineMovie(ctx context.Context, id int) error {
	scope, err := s.scope(ctx)
	if err != nil {
		return err
	}
	if _, err := s.database.Movie.Query().
		Where(movie.IDEQ(id), movie.Or(movie.HasFilesWith(scope), movie.OnlineURLNEQ(""))).
		Select(movie.FieldID).Only(ctx); err != nil {
		if ent.IsNotFound(err) {
			return domain.E(domain.KindNotFound, "影片不存在", err)
		}
		return err
	}
	hasFiles, err := s.database.File.Query().Where(file.MovieIDEQ(id)).Exist(ctx)
	if err != nil {
		return err
	}
	if hasFiles {
		err = s.database.Movie.UpdateOneID(id).
			SetOnlineSource("").SetOnlineURL("").SetStreamURL("").Exec(ctx)
	} else {
		err = s.database.Movie.DeleteOneID(id).Exec(ctx)
	}
	if err != nil {
		return err
	}
	if s.tasks != nil {
		s.tasks.NotifyLibraryChanged()
	}
	return nil
}

// RandomMovie returns a random visible library movie id, optionally excluding
// one id so a re-roll does not repeat the current movie.
func (s *Service) RandomMovie(ctx context.Context, excludeID int) (int, error) {
	sources, err := s.enabledSources(ctx)
	if err != nil {
		return 0, err
	}
	base := movie.Or(movie.HasFilesWith(sources.fileScope("")), movie.OnlineURLNEQ(""))
	where := base
	if excludeID > 0 {
		where = movie.And(base, movie.IDNEQ(excludeID))
	}
	total, err := s.database.Movie.Query().Where(where).Count(ctx)
	if err != nil {
		return 0, err
	}
	if total == 0 && excludeID > 0 {
		where = base
		total, err = s.database.Movie.Query().Where(where).Count(ctx)
		if err != nil {
			return 0, err
		}
	}
	if total == 0 {
		return 0, domain.E(domain.KindNotFound, "媒体库中暂无影片", nil)
	}
	ids, err := s.database.Movie.Query().Where(where).Order(movie.ByID()).Offset(rand.IntN(total)).Limit(1).IDs(ctx)
	if err != nil {
		return 0, err
	}
	if len(ids) == 0 {
		return 0, domain.E(domain.KindNotFound, "媒体库中暂无影片", nil)
	}
	return ids[0], nil
}

// SetMovieFavorite marks or unmarks a library movie as favorite. Favorites are
// listed separately and sorted first in followed actor feeds.
func (s *Service) SetMovieFavorite(ctx context.Context, id int, favorite bool) (bool, error) {
	if err := s.database.Movie.UpdateOneID(id).SetFavorite(favorite).Exec(ctx); err != nil {
		if ent.IsNotFound(err) {
			return false, domain.E(domain.KindNotFound, "影片不存在", err)
		}
		return false, fmt.Errorf("update movie favorite: %w", err)
	}
	if s.tasks != nil {
		s.tasks.NotifyLibraryChanged()
	}
	return favorite, nil
}

func (s *Service) RescrapeMovie(ctx context.Context, id int, code string) (domain.TaskInfo, error) {
	sources, err := s.enabledSources(ctx)
	if err != nil {
		return domain.TaskInfo{}, err
	}
	files, err := s.database.File.Query().Where(file.MovieIDEQ(id), sources.fileScope("")).
		Select(file.FieldAccountID, file.FieldRootID).Order(file.ByID()).All(ctx)
	if err != nil {
		return domain.TaskInfo{}, err
	}
	if len(files) == 0 {
		record, getErr := s.database.Movie.Query().Where(movie.IDEQ(id)).
			Select(movie.FieldID, movie.FieldCode, movie.FieldOnlineURL).Only(ctx)
		if getErr == nil && record.OnlineURL != "" {
			return s.rescrapeOnlineMovie(ctx, record.ID, record.Code, code)
		}
		if getErr != nil && !ent.IsNotFound(getErr) {
			return domain.TaskInfo{}, getErr
		}
	}
	source, ok := sources.rescrapeSource(files)
	if !ok {
		return domain.TaskInfo{}, domain.E(domain.KindNotFound, "当前启用的源中未找到可重刮削的媒体文件", nil)
	}
	parent, err := s.scanner.RescrapeMovie(ctx, id, code, source)
	if err != nil {
		return domain.TaskInfo{}, err
	}
	infos, err := s.Workflows(ctx, []*ent.Task{parent})
	if err != nil {
		return domain.TaskInfo{}, err
	}
	return infos[0], nil
}

// rescrapeFailedBatchSize bounds one failed-movie page so a whole-library retry
// does not block task claiming or the database writer for long.
const rescrapeFailedBatchSize = 500

// RescrapeFailed queues a fresh metadata workflow for every failed movie that
// maps to an enabled source. Retries are rebuild jobs so they bypass cached
// negative lookups from earlier attempts. Queued movies are reported separately
// and moved to pending; movies whose files no longer belong to a current source
// are skipped.
func (s *Service) RescrapeFailed(ctx context.Context) (created, reused, skipped int, err error) {
	sources, err := s.enabledSources(ctx)
	if err != nil {
		return 0, 0, 0, err
	}
	parents := make(map[string]int)
	for after := 0; ; {
		next, pageCreated, pageReused, pageSkipped, err := s.rescrapeFailedPage(ctx, after, sources, parents)
		if err != nil {
			return 0, 0, 0, err
		}
		created += pageCreated
		reused += pageReused
		skipped += pageSkipped
		if next == 0 {
			break
		}
		after = next
	}
	if created+reused > 0 {
		s.tasks.NotifyLibraryChanged()
		s.tasks.WakePool(tasks.KindScrape)
	}
	return created, reused, skipped, nil
}

// FailedRescrapeCount reports how many failed movies RescrapeFailed would
// process now, using the same source resolution as the action itself.
func (s *Service) FailedRescrapeCount(ctx context.Context) (int, error) {
	sources, err := s.enabledSources(ctx)
	if err != nil {
		return 0, err
	}
	var eligible librarySources
	for _, source := range sources.scrapable {
		eligible.all = append(eligible.all, source)
	}
	return s.database.Movie.Query().Where(movie.ScrapeStatusEQ(movie.ScrapeStatusFailed),
		movie.HasFilesWith(eligible.fileScope(""))).Count(ctx)
}

// rescrapeFailedPage enqueues one bounded page under the queue lock, then
// releases it before the next page so workers and writers can make progress.
func (s *Service) rescrapeFailedPage(ctx context.Context, after int, sources librarySources, parents map[string]int) (next, created, reused, skipped int, err error) {
	if err := s.tasks.Queue().Lock(ctx); err != nil {
		return 0, 0, 0, 0, err
	}
	defer s.tasks.Queue().Unlock()
	pageParents := make(map[string]int)
	err = ent.WithTx(ctx, s.database, func(tx *ent.Tx) error {
		records, err := queryFailedMovies(ctx, tx.Movie.Query(), after, sources.fileScope(""))
		if err != nil {
			return fmt.Errorf("load failed movies: %w", err)
		}
		if len(records) == 0 {
			return nil
		}
		next = records[len(records)-1].ID
		jobs, pageSkipped := rescrapeJobs(records, sources)
		skipped = pageSkipped
		if len(jobs) == 0 {
			return nil
		}
		plan, err := scan.PlanScrapes(ctx, tx, jobs, scan.ScanScrapePolicy)
		if err != nil {
			return err
		}
		if len(plan.Create) > 0 {
			// One workflow per source: a job's parent must describe the account or
			// directory the job actually rescrapes.
			for i := range plan.Create {
				job := &plan.Create[i]
				key := rescrapeWorkflowKey(job.Source)
				parentID, ok := parents[key]
				if !ok {
					parentID, ok = pageParents[key]
				}
				if !ok {
					parent, err := createRescrapeWorkflow(ctx, tx, job.Source)
					if err != nil {
						return err
					}
					parentID = parent.ID
					pageParents[key] = parentID
				}
				job.ScanTaskID = parentID
			}
		}
		if err := scan.CreateScrapeTasks(ctx, tx, plan.Create); err != nil {
			return err
		}
		pending := make([]int, 0, len(plan.Create)+len(plan.Reused))
		for _, job := range plan.Create {
			pending = append(pending, job.MovieID)
		}
		for id := range plan.Reused {
			pending = append(pending, id)
		}
		if len(pending) > 0 {
			if err := tx.Movie.Update().
				Where(movie.IDIn(pending...), movie.ScrapeStatusEQ(movie.ScrapeStatusFailed)).
				SetScrapeStatus(movie.ScrapeStatusPending).Exec(ctx); err != nil {
				return err
			}
		}
		created = len(plan.Create)
		reused = len(plan.Reused)
		return nil
	})
	if err == nil {
		for key, id := range pageParents {
			parents[key] = id
		}
	}
	return next, created, reused, skipped, err
}

// rescrapeWorkflowKey identifies the source a bulk rescrape workflow belongs to.
func rescrapeWorkflowKey(source domain.LibrarySource) string {
	return source.AccountID + "\x00" + source.Directory.ID
}

// queryFailedMovies loads one page of failed movies with the files needed to
// resolve their source.
func queryFailedMovies(ctx context.Context, query *ent.MovieQuery, after int, scope predicate.File) ([]*ent.Movie, error) {
	return query.
		Where(movie.IDGT(after), movie.ScrapeStatusEQ(movie.ScrapeStatusFailed), movie.HasFilesWith(scope)).
		WithFiles(func(q *ent.FileQuery) {
			q.Where(scope).Select(file.FieldAccountID, file.FieldRootID).Order(file.ByID())
		}).
		Select(movie.FieldID, movie.FieldCode, movie.FieldManualCode).
		Order(movie.ByID()).Limit(rescrapeFailedBatchSize).
		All(ctx)
}

// rescrapeJobs maps failed movies to scrape jobs and counts the movies that
// cannot be mapped to a current source.
func rescrapeJobs(records []*ent.Movie, sources librarySources) ([]scan.ScrapeJob, int) {
	jobs := make([]scan.ScrapeJob, 0, len(records))
	skipped := 0
	for _, record := range records {
		source, ok := sources.rescrapeSource(record.Edges.Files)
		if !ok {
			skipped++
			continue
		}
		jobs = append(jobs, scan.ScrapeJob{
			MovieID: record.ID, Code: record.Code, ManualCode: record.ManualCode, Rebuild: true, Source: source,
		})
	}
	return jobs, skipped
}

// createRescrapeWorkflow creates the parent scan task that makes the queued
// scrape jobs visible, cancellable and retryable in the task list.
func createRescrapeWorkflow(ctx context.Context, tx *ent.Tx, source domain.LibrarySource) (*ent.Task, error) {
	body, err := tasks.EncodePayload(domain.ScanPayload{
		BulkRescrape: true,
		Source:       source,
		Scan:         domain.ScanProgress{Stage: "done", CurrentPath: source.Directory.Path},
	})
	if err != nil {
		return nil, err
	}
	parent, err := tx.Task.Create().SetType(tasks.KindScan.String()).SetStatus(task.StatusDone).SetPayload(body).Save(ctx)
	if err != nil {
		return nil, fmt.Errorf("create bulk rescrape workflow: %w", err)
	}
	return parent, nil
}

// rescrapeOnlineMovie refreshes an online-only movie synchronously and records
// the outcome as a completed scan task so the task list and toasts show it.
// A non-empty requested code corrects the movie number first, matching the
// file-backed correction flow.
func (s *Service) rescrapeOnlineMovie(ctx context.Context, id int, currentCode, requested string) (domain.TaskInfo, error) {
	if s.onlineScraper == nil {
		return domain.TaskInfo{}, domain.E(domain.KindInvalid, "在线影片刮削服务未配置", nil)
	}
	if requested != "" && !codeid.Valid(requested) {
		return domain.TaskInfo{}, domain.E(domain.KindInvalid, "请输入有效的影片番号", nil)
	}
	requested = codeid.Normalize(requested)
	if requested != "" && requested != currentCode {
		duplicate, err := s.database.Movie.Query().Where(movie.CodeEQ(requested), movie.IDNEQ(id)).Exist(ctx)
		if err != nil {
			return domain.TaskInfo{}, err
		}
		if duplicate {
			return domain.TaskInfo{}, domain.E(domain.KindConflict, "该番号已存在于媒体库，请检查后重试", nil)
		}
		if err := ent.WithTx(ctx, s.database, func(tx *ent.Tx) error {
			return tx.Movie.UpdateOneID(id).
				SetCode(requested).SetManualCode(requested).SetMetadata(&nfo.Movie{Code: requested}).
				SetScrapeStatus(movie.ScrapeStatusPending).
				ClearActors().ClearTags().ClearCover().ClearPoster().SetFanarts([]string{}).
				ClearReleaseDate().ClearDuration().ClearRating().
				ClearDirectorID().ClearDirectorName().ClearMakerID().ClearMakerName().
				ClearSeriesID().ClearSeriesName().Exec(ctx)
		}); err != nil {
			return domain.TaskInfo{}, err
		}
		currentCode = requested
	}
	status := task.StatusDone
	var taskError *string
	if err := s.onlineScraper.ScrapeOnlineMovie(ctx, id, true, nil); err != nil {
		status = task.StatusFailed
		message := domain.PublicMessage(err)
		if message == "" || message == "内部服务错误" {
			message = err.Error()
		}
		taskError = &message
	}
	payload, err := tasks.EncodePayload(domain.ScanPayload{
		MovieID: id, Code: currentCode, Scan: domain.ScanProgress{Stage: "done"},
	})
	if err != nil {
		return domain.TaskInfo{}, err
	}
	create := s.database.Task.Create().SetType(tasks.KindScan.String()).SetStatus(status).SetPayload(payload)
	if status == task.StatusDone {
		create.SetProgress(100)
	}
	if taskError != nil {
		create.SetError(*taskError)
	}
	record, err := create.Save(ctx)
	if err != nil {
		return domain.TaskInfo{}, fmt.Errorf("record online rescrape task: %w", err)
	}
	infos, err := s.Workflows(ctx, []*ent.Task{record})
	if err != nil {
		return domain.TaskInfo{}, err
	}
	s.tasks.NotifyLibraryChanged()
	return infos[0], nil
}

func (sources librarySources) rescrapeSource(files []*ent.File) (domain.LibrarySource, bool) {
	var local domain.LibrarySource
	for _, entry := range files {
		source, ok := sources.scrapable[[2]string{entry.AccountID, entry.RootID}]
		if !ok {
			continue
		}
		if source.AccountID != domain.LocalAccountID {
			return source, true
		}
		if local.AccountID == "" {
			local = source
		}
	}
	return local, local.AccountID != ""
}
