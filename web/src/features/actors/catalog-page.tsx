import { useMemo } from 'react'

import {
  ACTOR_PAGE_SIZE,
  useInfiniteActorCatalog,
  type ActorFollowFilter,
  type ActorSort
} from '@/api/actors'
import { describeApiError } from '@/api/client'
import { AppPage } from '@/components/app-page'
import { EmptyState } from '@/components/empty-state'
import { ErrorState } from '@/components/error-state'
import { InfiniteScrollFooter } from '@/components/infinite-scroll-footer'
import { OptionSelect } from '@/components/option-select'
import { PageHeader } from '@/components/page-header'
import { Input } from '@/components/ui/input'
import { useDebouncedSearch } from '@/hooks/use-debounced-search'
import { ActorCard, ActorGridLayout } from './actor-card'
import { ActorGridSkeleton } from './actor-grid-skeleton'
import type { ActorsSearch } from './search'

const FOLLOW_OPTIONS = [
  { value: 'all', label: '全部状态' },
  { value: 'followed', label: '已关注' },
  { value: 'unfollowed', label: '未关注' }
] as const

const SORT_OPTIONS = [
  { value: 'name', label: '默认排序' },
  { value: 'movie_count', label: '库内作品数' }
] as const

export function ActorsCatalogPage({
  q,
  follow,
  sort,
  onSearchChange
}: {
  q?: string
  follow?: ActorFollowFilter
  sort?: Exclude<ActorSort, 'name'>
  onSearchChange: (next: ActorsSearch, options?: { replace?: boolean }) => void
}) {
  const [query, setQuery] = useDebouncedSearch(q, next =>
    onSearchChange({ q: next, follow, sort }, { replace: true })
  )

  const catalog = useInfiniteActorCatalog({ q: q ?? '', follow, sort })
  const items = useMemo(
    () => catalog.data?.pages.flatMap(page => page.actors) ?? [],
    [catalog.data]
  )

  return (
    <AppPage>
      <PageHeader title="演员" description="浏览演员详细信息" />
      <div className="flex flex-wrap items-center gap-2">
        <Input
          aria-label="搜索演员名称"
          className="w-full sm:w-60"
          placeholder="搜索演员名称"
          value={query}
          onChange={event => setQuery(event.target.value)}
        />
        <OptionSelect
          className="w-36"
          align="start"
          value={follow ?? 'all'}
          options={FOLLOW_OPTIONS}
          onChange={next =>
            onSearchChange({
              q,
              follow: next === 'all' ? undefined : next,
              sort,
              page: undefined
            })
          }
        />
        <OptionSelect
          className="w-36"
          align="start"
          value={sort ?? 'name'}
          options={SORT_OPTIONS}
          onChange={next =>
            onSearchChange({
              q,
              follow,
              sort: next === 'movie_count' ? next : undefined,
              page: undefined
            })
          }
        />
      </div>
      {catalog.isPending ? (
        <ActorGridSkeleton count={ACTOR_PAGE_SIZE} />
      ) : catalog.isError && items.length === 0 ? (
        <ErrorState
          message={describeApiError(catalog.error)}
          onRetry={() => void catalog.refetch()}
          retrying={catalog.isFetching}
        />
      ) : items.length === 0 ? (
        <EmptyState title="没有匹配的演员" />
      ) : (
        <>
          <ActorGridLayout>
            {items.map(actor => (
              <ActorCard key={actor.key} actor={actor} />
            ))}
          </ActorGridLayout>
          <InfiniteScrollFooter
            hasMore={catalog.hasNextPage}
            loading={catalog.isFetchingNextPage}
            onLoadMore={() => void catalog.fetchNextPage()}
            error={catalog.isFetchNextPageError}
            errorMessage={catalog.error ? describeApiError(catalog.error) : undefined}
            onRetry={() => void catalog.fetchNextPage()}
          />
        </>
      )}
    </AppPage>
  )
}
