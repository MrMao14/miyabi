import { Link } from '@tanstack/react-router'
import { InfoIcon, PlayIcon, ShuffleIcon } from 'lucide-react'
import { useCallback, useContext, useState } from 'react'
import { toast } from 'sonner'

import { describeApiError } from '@/api/client'
import {
  fetchRandomLibraryMovie,
  useLibraryMovie,
  useRecentMovies,
  useTopRatedMovies
} from '@/api/library'
import { isTaskActive, useTasks, type LibrarySource } from '@/api/tasks'
import { AppPage } from '@/components/app-page'
import { EmptyState } from '@/components/empty-state'
import { ErrorState, InlineError } from '@/components/error-state'
import { MovieCover } from '@/components/movie/movie-cover'
import { PageHeader } from '@/components/page-header'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import { ContinueWatching } from '@/features/library/continue-watching'
import { EMPTY_MOVIES } from '@/features/library/movie-card'
import { MovieShelfSection } from '@/features/library/movie-shelf-section'
import { usePlayMovie } from '@/features/library/player-dialog-lazy'
import { MovieDetailDialogContext } from '@/features/movie-detail/dialog-context'
import { useTaskConnection } from '@/features/tasks/task-events'
import { useActiveScan } from '@/features/tasks/use-active-scan'

export function LibraryPage() {
  const recent = useRecentMovies()
  const topRated = useTopRatedMovies()
  const playMovie = usePlayMovie()
  const [randomPending, setRandomPending] = useState(false)
  const [randomID, setRandomID] = useState<number | null>(null)
  const randomMovie = useLibraryMovie(randomID)
  const openMovieDetail = useContext(MovieDetailDialogContext)
  const { refetch: refetchTopRated } = topRated
  const retryTopRated = useCallback(() => void refetchTopRated(), [refetchTopRated])

  function handleOpenDetail() {
    const movie = randomMovie.data
    if (!movie || !openMovieDetail) return
    setRandomID(null)
    openMovieDetail({ libraryId: movie.library_id, code: movie.code })
  }

  async function handleRandom(exclude?: number) {
    if (randomPending) return
    setRandomPending(true)
    try {
      const { library_id } = await fetchRandomLibraryMovie(exclude)
      setRandomID(library_id)
    } catch (error) {
      toast.error(describeApiError(error))
    } finally {
      setRandomPending(false)
    }
  }

  return (
    <AppPage>
      <PageHeader title="媒体库" description="最近加入、正在观看与高分影片" inlineActions>
        <Button variant="outline" size="sm" disabled={randomPending} onClick={() => void handleRandom()}>
          {randomPending ? <Spinner data-icon="inline-start" /> : <ShuffleIcon />}
          随机抽取
        </Button>
      </PageHeader>

      <Dialog
        open={randomID !== null}
        onOpenChange={open => {
          if (!open) setRandomID(null)
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>随机抽取</DialogTitle>
            <DialogDescription>为你抽到一部影片</DialogDescription>
          </DialogHeader>
          {randomMovie.isPending || randomMovie.isFetching ? (
            <div className="flex items-center justify-center py-10">
              <Spinner className="size-5 text-muted-foreground" />
            </div>
          ) : randomMovie.isError ? (
            <InlineError onRetry={() => void randomMovie.refetch()} retrying={randomMovie.isFetching}>
              {describeApiError(randomMovie.error)}
            </InlineError>
          ) : randomMovie.data ? (
            <div className="flex flex-col gap-4 sm:flex-row">
              <div className="aspect-3/2 w-full shrink-0 overflow-hidden rounded-lg bg-muted sm:w-44">
                <MovieCover source={randomMovie.data.cover ?? ''} width={480} loading="eager" />
              </div>
              <div className="min-w-0 flex-1 space-y-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge variant="outline">{randomMovie.data.code}</Badge>
                  {randomMovie.data.rating > 0 ? (
                    <Badge variant="outline">★ {randomMovie.data.rating.toFixed(1)}</Badge>
                  ) : null}
                  {randomMovie.data.online_url ? <Badge variant="outline">在线播放</Badge> : null}
                </div>
                <div className="flex items-start justify-between gap-2">
                  <h3 className="line-clamp-2 min-w-0 text-base font-semibold">
                    {randomMovie.data.title || randomMovie.data.code}
                  </h3>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="shrink-0"
                    onClick={handleOpenDetail}
                  >
                    <InfoIcon />
                    详情
                  </Button>
                </div>
                {randomMovie.data.release_date ? (
                  <p className="text-sm text-muted-foreground">{randomMovie.data.release_date}</p>
                ) : null}
                {randomMovie.data.actors && randomMovie.data.actors.length > 0 ? (
                  <p className="line-clamp-2 text-sm text-muted-foreground">
                    {randomMovie.data.actors.map(actor => actor.name).filter(Boolean).join(' / ')}
                  </p>
                ) : null}
              </div>
            </div>
          ) : null}
          <DialogFooter className="flex-row justify-end">
            <Button
              type="button"
              variant="outline"
              className="flex-1 sm:flex-none"
              disabled={randomPending}
              onClick={() => void handleRandom(randomID ?? undefined)}
            >
              {randomPending ? <Spinner data-icon="inline-start" /> : <ShuffleIcon />}
              再抽一次
            </Button>
            <Button
              type="button"
              className="flex-1 sm:flex-none"
              disabled={!randomID || randomMovie.isPending}
              onClick={() => {
                const id = randomID
                setRandomID(null)
                if (id) playMovie(id)
              }}
            >
              <PlayIcon />
              播放
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {recent.isError ? null : <LibraryTaskError />}

      {recent.isError ? (
        <ErrorState
          message={describeApiError(recent.error)}
          onRetry={() => void recent.refetch()}
          retrying={recent.isFetching}
        />
      ) : recent.isPending ? (
        <div className="flex flex-1 items-center justify-center py-16">
          <Spinner className="size-5 text-muted-foreground" />
        </div>
      ) : recent.data.total === 0 ? (
        <LibraryEmptyState source={recent.data.source} />
      ) : (
        <>
          <ContinueWatching onPlay={playMovie} />
          <MovieShelfSection
            title="最近加入"
            movies={recent.data.movies}
            error={recent.error}
            onPlay={playMovie}
          />
          <MovieShelfSection
            title="高分影片"
            movies={topRated.data ?? EMPTY_MOVIES}
            isPending={topRated.isPending}
            error={topRated.error}
            onRetry={retryTopRated}
            retrying={topRated.isFetching}
            onPlay={playMovie}
          />
        </>
      )}
    </AppPage>
  )
}

// Task state lives in these small components so the page and its movie cards
// do not re-render on every 300ms task snapshot during a scan.
function LibraryTaskError() {
  const tasks = useTasks()

  if (!tasks.isError) return null
  return <InlineError>暂时无法获取任务状态，{describeApiError(tasks.error)}</InlineError>
}

function LibraryEmptyState({ source }: { source?: LibrarySource }) {
  const { scans } = useActiveScan()
  const connection = useTaskConnection()
  const latestScan = scans?.find(task => !task.movie_id && !task.offline_task_id)
  const scanning = latestScan !== undefined && isTaskActive(latestScan)

  return (
    <EmptyState
      title={
        !source
          ? '在设置 → 存储源中添加并登录存储源后，扫描入库'
          : scanning
            ? connection.status === 'connected'
              ? `${latestScan?.rebuild ? '正在重建' : '正在同步'}，识别到的影片会陆续显示`
              : '连接中，等待更新媒体库进度'
            : '未识别到影片'
      }
      actions={
        !source ? (
          <Button
            variant="outline"
            size="sm"
            nativeButton={false}
            render={<Link to="/settings/sources" />}
          >
            去存储源
          </Button>
        ) : undefined
      }
    />
  )
}
