import { useMemo, useState } from 'react'

import { describeApiError } from '@/api/client'
import { HISTORY_PAGE_SIZE, useClearHistory, useDeleteHistory, useInfiniteHistory } from '@/api/history'
import { AppPage } from '@/components/app-page'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { InfiniteScrollFooter } from '@/components/infinite-scroll-footer'
import { MovieGridLayout } from '@/components/movie/movie-grid-layout'
import { MovieGridSkeleton } from '@/components/movie/movie-grid-skeleton'
import { PageHeader } from '@/components/page-header'
import { Button } from '@/components/ui/button'
import { historyToCard } from '@/features/library/history-card'
import { LibraryMovieCard } from '@/features/library/movie-card'
import { usePlayMovie } from '@/features/library/player-dialog-lazy'
import { TrashIcon } from 'lucide-react'

export function HistoryPage() {
  const history = useInfiniteHistory()
  const clear = useClearHistory()
  const removeHistory = useDeleteHistory()
  const [confirming, setConfirming] = useState(false)
  const playMovie = usePlayMovie()
  const items = useMemo(
    () => history.data?.pages.flatMap(page => page.items) ?? [],
    [history.data]
  )
  const cards = useMemo(
    () =>
      items.map(item => ({
        key: item.movie_id,
        ...historyToCard(item)
      })),
    [items]
  )
  const total = history.data?.pages[0]?.total ?? 0

  return (
    <AppPage>
      <PageHeader title="观看历史" description="继续观看与最近播放" inlineActions>
        {total > 0 ? (
          <Button type="button" variant="destructive" onClick={() => setConfirming(true)}>
            <TrashIcon data-icon="inline-start" />
            清空历史
          </Button>
        ) : null}
      </PageHeader>

      {history.isPending ? (
        <MovieGridSkeleton count={HISTORY_PAGE_SIZE} />
      ) : history.isError && items.length === 0 ? (
        <ErrorState
          message={describeApiError(history.error)}
          onRetry={() => void history.refetch()}
          retrying={history.isFetching}
        />
      ) : items.length === 0 ? (
        <EmptyState title="还没有观看记录" />
      ) : (
        <>
          <MovieGridLayout>
            {cards.map(card => (
              <LibraryMovieCard
                key={card.key}
                movie={card.movie}
                progress={card.progress}
                onPlay={playMovie}
                onRemoveHistory={removeHistory.mutate}
              />
            ))}
          </MovieGridLayout>
          <InfiniteScrollFooter
            hasMore={history.hasNextPage}
            loading={history.isFetchingNextPage}
            onLoadMore={() => void history.fetchNextPage()}
            error={history.isFetchNextPageError}
            errorMessage={history.error ? describeApiError(history.error) : undefined}
            onRetry={() => void history.fetchNextPage()}
          />
        </>
      )}

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="清空观看历史"
        description="将删除所有影片的续播进度，无法撤销。"
        confirmLabel="清空"
        pending={clear.isPending}
        onConfirm={() =>
          clear.mutate(undefined, {
            onSuccess: () => setConfirming(false)
          })
        }
      />
    </AppPage>
  )
}
