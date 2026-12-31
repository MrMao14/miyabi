import { useMemo } from 'react'

import type { BrowseMoviesParams } from '@/api/discover'
import { useInfiniteDiscoverMovies } from '@/api/discover'
import { describeApiError } from '@/api/client'
import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { InfiniteScrollFooter } from '@/components/infinite-scroll-footer'
import { MovieGridSkeleton } from '@/components/movie'
import { DISCOVER_PAGE_SIZE } from './constants'
import { MovieGrid } from './movie-card'

export function BrowseResults({ params }: { params: BrowseMoviesParams }) {
  const movies = useInfiniteDiscoverMovies(params)
  const items = useMemo(
    () => movies.data?.pages.flatMap(page => page.movies) ?? [],
    [movies.data]
  )
  if (movies.isError && items.length === 0) {
    return (
      <ErrorState
        message={describeApiError(movies.error)}
        onRetry={() => movies.refetch()}
        retrying={movies.isFetching}
      />
    )
  }
  if (movies.isPending) {
    return <MovieGridSkeleton count={DISCOVER_PAGE_SIZE} />
  }
  return (
    <div className="flex flex-1 flex-col gap-6">
      {items.length === 0 ? (
        <EmptyState title="暂无内容" />
      ) : (
        <>
          <MovieGrid movies={items} />
          <InfiniteScrollFooter
            hasMore={movies.hasNextPage}
            loading={movies.isFetchingNextPage}
            onLoadMore={() => void movies.fetchNextPage()}
            error={movies.isFetchNextPageError}
            errorMessage={movies.error ? describeApiError(movies.error) : undefined}
            onRetry={() => void movies.fetchNextPage()}
          />
        </>
      )}
    </div>
  )
}
