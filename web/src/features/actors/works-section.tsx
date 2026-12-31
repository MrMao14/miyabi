import { useMemo, useState } from 'react'

import {
  ACTOR_WORKS_PAGE_SIZE,
  useInfiniteActorWorks,
  type ActorWork,
  type ActorWorksFilter
} from '@/api/actors'
import { describeApiError } from '@/api/client'
import { EmptyState } from '@/components/empty-state'
import { InlineError } from '@/components/error-state'
import { InfiniteScrollFooter } from '@/components/infinite-scroll-footer'
import {
  MovieCard,
  MovieCoverCaption,
  MovieGridLayout,
  MovieGridSkeleton
} from '@/components/movie'
import { FavoriteBadge, MovieAdmissionBadge } from '@/components/movie/movie-badges'
import { Badge } from '@/components/ui/badge'
import { ContextMenu, ContextMenuTrigger } from '@/components/ui/context-menu'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { LibraryMovieActions } from '@/features/library/movie-actions'
import { MovieDetailTrigger } from '@/features/movie-detail/detail-trigger'

const WORK_FILTERS: Array<{
  value: ActorWorksFilter
  label: string
  countKey?: 'in_library_total' | 'not_in_library_total'
}> = [
  { value: 'all', label: '全部作品' },
  { value: 'in_library', label: '已入库', countKey: 'in_library_total' },
  { value: 'not_in_library', label: '未入库', countKey: 'not_in_library_total' }
]

const EMPTY_TITLES: Record<ActorWorksFilter, string> = {
  all: '暂无出演作品',
  in_library: '暂无已入库作品',
  not_in_library: '暂无未入库作品'
}

function parseFilter(value: string): ActorWorksFilter {
  return value === 'in_library' || value === 'not_in_library' ? value : 'all'
}

export function ActorWorksSection({
  actorKey,
  filter,
  onFilterChange
}: {
  actorKey: string
  filter?: ActorWorksFilter
  onFilterChange?: (filter: ActorWorksFilter) => void
}) {
  const [localFilter, setLocalFilter] = useState<ActorWorksFilter>('all')
  const controlled = onFilterChange !== undefined
  const activeFilter = controlled ? (filter ?? 'all') : localFilter
  const works = useInfiniteActorWorks(actorKey, activeFilter)
  const items = useMemo(
    () => works.data?.pages.flatMap(page => page.works) ?? [],
    [works.data]
  )
  const lastPage = works.data?.pages.at(-1)
  const waitingForPage = lastPage?.syncing && items.length === 0

  const changeFilter = (value: string) => {
    const next = parseFilter(value)
    if (next === activeFilter) return
    if (controlled) {
      onFilterChange(next)
    } else {
      setLocalFilter(next)
    }
  }

  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-xl font-semibold">出演作品</h2>
          {lastPage ? (
            <Badge variant="secondary" className="tabular-nums">
              共 {lastPage.total} 部
            </Badge>
          ) : null}
          {lastPage?.syncing ? (
            <span className="text-sm text-muted-foreground tabular-nums">
              同步中
              {lastPage.sync_progress
                ? ` ${lastPage.sync_progress.done}/${lastPage.sync_progress.total}`
                : null}
            </span>
          ) : null}
        </div>
        <Tabs value={activeFilter} onValueChange={changeFilter}>
          <TabsList aria-label="出演作品筛选">
            {WORK_FILTERS.map(item => {
              const count =
                item.countKey && lastPage ? (lastPage[item.countKey] ?? 0) : undefined
              return (
                <TabsTrigger key={item.value} value={item.value}>
                  {item.label}
                  {count !== undefined ? (
                    <span className="tabular-nums opacity-70">{count}</span>
                  ) : null}
                </TabsTrigger>
              )
            })}
          </TabsList>
        </Tabs>
      </div>

      {works.isError && items.length === 0 ? (
        <InlineError onRetry={() => void works.refetch()} retrying={works.isFetching}>
          {describeApiError(works.error)}
        </InlineError>
      ) : works.isPending || waitingForPage ? (
        <MovieGridSkeleton count={ACTOR_WORKS_PAGE_SIZE} />
      ) : items.length === 0 && lastPage?.total === 0 ? (
        <EmptyState variant="inline" title={EMPTY_TITLES[activeFilter]} />
      ) : (
        <>
          {items.length > 0 ? (
            <MovieGridLayout>
              {items.map(work => (
                <ActorWorkCard key={`${work.code}:${work.source_url ?? ''}`} work={work} />
              ))}
            </MovieGridLayout>
          ) : null}
          {lastPage && lastPage.total > 0 ? (
            <InfiniteScrollFooter
              hasMore={works.hasNextPage}
              loading={works.isFetchingNextPage}
              onLoadMore={() => void works.fetchNextPage()}
              error={works.isFetchNextPageError}
              errorMessage={works.error ? describeApiError(works.error) : undefined}
              onRetry={() => void works.fetchNextPage()}
            />
          ) : null}
        </>
      )}
    </section>
  )
}

function ActorWorkCard({ work }: { work: ActorWork }) {
  const [menu, setMenu] = useState<'open' | 'closed' | null>(null)
  const title = work.title || work.code
  const card = (
    <MovieDetailTrigger
      movie={{ code: work.code }}
      className="block h-full min-w-0 rounded-2xl outline-ring"
    >
      <MovieCard
        movie={{ code: work.code, cover: work.cover }}
        state={
          work.in_library ? (
            <>
              <MovieAdmissionBadge state="in_library" />
              {work.favorite ? <FavoriteBadge /> : null}
            </>
          ) : undefined
        }
        coverOverlay={<MovieCoverCaption title={title} subtitle={work.release_date} />}
      />
    </MovieDetailTrigger>
  )
  if (!work.in_library || !work.library_id) return card
  const libraryMovie = { id: work.library_id, code: work.code, favorite: work.favorite }
  return (
    <ContextMenu
      onOpenChange={open => {
        if (open) setMenu('open')
      }}
      onOpenChangeComplete={open => {
        if (!open) setMenu('closed')
      }}
    >
      <ContextMenuTrigger className="block h-full min-w-0">{card}</ContextMenuTrigger>
      {menu && (
        <LibraryMovieActions
          key={libraryMovie.id}
          movie={libraryMovie}
          menuOpen={menu === 'open'}
          onIdle={() => setMenu(null)}
        />
      )}
    </ContextMenu>
  )
}
