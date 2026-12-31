import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test, vi } from 'vitest'

import { MovieDetailDialogContext } from '@/features/movie-detail/dialog-context'
import { actorKeys } from '@/api/keys'

type WorksPage = {
  total: number
  in_library_total?: number
  not_in_library_total?: number
  page: number
  limit: number
  syncing?: boolean
  sync_progress?: { done: number; total: number }
  works: Array<{
    code: string
    title: string
    cover?: string
    release_date?: string
    source_url?: string
    in_library?: boolean
    library_id?: number
  }>
}

type WorksState = {
  data?: { pages: WorksPage[] }
  isPending: boolean
  isError: boolean
  isFetching: boolean
  isFetchingNextPage: boolean
  hasNextPage: boolean
  isFetchNextPageError: boolean
  refetch: () => void
  fetchNextPage: () => void
  error?: unknown
}

const state = vi.hoisted(() => ({
  current: null as WorksState | null,
  calls: [] as Array<{ actorKey: string; filter: string }>
}))

vi.mock('@/api/actors', () => ({
  ACTOR_WORKS_PAGE_SIZE: 8,
  useInfiniteActorWorks: (actorKey: string, filter: string) => {
    state.calls.push({ actorKey, filter })
    return state.current
  }
}))

import { ActorWorksSection } from '@/features/actors/works-section'

function worksState(pages: WorksPage[]): WorksState {
  return {
    data: { pages },
    isPending: false,
    isError: false,
    isFetching: false,
    isFetchingNextPage: false,
    hasNextPage: false,
    isFetchNextPageError: false,
    refetch: vi.fn(),
    fetchNextPage: vi.fn()
  }
}

function renderSection(actorKey: string, filter?: 'all' | 'in_library' | 'not_in_library') {
  return renderToStaticMarkup(
    <MovieDetailDialogContext value={() => undefined}>
      <ActorWorksSection
        actorKey={actorKey}
        filter={filter ?? 'all'}
        onFilterChange={() => undefined}
      />
    </MovieDetailDialogContext>
  )
}

test('renders loaded works as in-app movie cards with the total count', () => {
  state.current = worksState([
    {
      total: 289,
      page: 1,
      limit: 8,
      works: Array.from({ length: 8 }, (_, index) => ({
        code: `OFJE-${String(index + 1).padStart(3, '0')}`,
        title: `Title ${index + 1}`,
        cover: `/api/image?t=cover${index}`,
        release_date: '2026-01-01',
        source_url: `https://avactress.net/work/videoa/test${index}/`,
        in_library: index === 0
      }))
    }
  ])
  const html = renderSection('7')
  expect(html).toContain('出演作品')
  expect(html).toContain('共 289 部')
  expect(html).toContain('Title 1')
  expect(html).toContain('2026-01-01')
  expect(html).toContain('已入库')
  expect((html.match(/role="button"/g) ?? []).length).toBe(8)
  expect(html).not.toContain('avactress.net')
  expect(html).not.toContain('target="_blank"')
})

test('shows a syncing skeleton instead of empty state while the filmography syncs', () => {
  state.current = worksState([{ total: 0, page: 1, limit: 8, syncing: true, works: [] }])
  const html = renderSection('7')
  expect(html).toContain('同步中')
  expect(html).not.toContain('暂无出演作品')
})

test('shows fetched and total counts while the filmography syncs', () => {
  state.current = worksState([
    {
      total: 0,
      page: 1,
      limit: 8,
      syncing: true,
      sync_progress: { done: 40, total: 289 },
      works: []
    }
  ])
  const html = renderSection('7')
  expect(html).toContain('同步中 40/289')
})

test('keeps showing the syncing skeleton until the requested filter page arrives', () => {
  state.current = worksState([{ total: 9, page: 1, limit: 8, syncing: true, works: [] }])
  const html = renderSection('7', 'not_in_library')
  expect(html).toContain('同步中')
  expect(html).not.toContain('暂无未入库作品')
})

test('filmography cache keys share the actor detail prefix', () => {
  const key = actorKeys.works('7', 2)
  expect(key.slice(0, actorKeys.details.length)).toEqual([...actorKeys.details])
  expect(actorKeys.works('7', 2, 'in_library')).toEqual([
    'actors',
    'detail',
    '7',
    'works',
    'in_library',
    2
  ])
})

test('wraps only in-library works with the library context menu trigger', () => {
  state.current = worksState([
    {
      total: 3,
      page: 1,
      limit: 8,
      works: [
        { code: 'IN-001', title: 'In Library', in_library: true, library_id: 11 },
        { code: 'IN-002', title: 'Missing ID', in_library: true },
        { code: 'OUT-001', title: 'Not In Library' }
      ]
    }
  ])
  const html = renderSection('7')
  expect((html.match(/data-slot="context-menu-trigger"/g) ?? []).length).toBe(1)
  expect(html).toContain('In Library')
  expect(html).toContain('Not In Library')
})

test('renders an inline empty state when the actor has no filmography', () => {
  state.current = worksState([{ total: 0, page: 1, limit: 8, works: [] }])
  const html = renderSection('7')
  expect(html).toContain('共 0 部')
  expect(html).toContain('暂无出演作品')
})

test('renders work filter tabs with library counts and sends the filter to the query', () => {
  const page = (title: string): WorksPage[] => [
    {
      total: 1,
      in_library_total: 1,
      not_in_library_total: 7,
      page: 1,
      limit: 8,
      works: [{ code: 'IN-001', title, in_library: title === 'Library Work' }]
    }
  ]

  state.current = worksState(page('Library Work'))
  const all = renderSection('7', 'all')
  expect(all).toContain('全部')
  expect(all).toContain('已入库')
  expect(all).toContain('未入库')
  expect(all).toMatch(/已入库<span[^>]*>1<\/span>/)
  expect(all).toMatch(/未入库<span[^>]*>7<\/span>/)
  expect(all).toContain('共 1 部')
  expect(all).toContain('Library Work')
  expect(state.calls.at(-1)).toEqual({ actorKey: '7', filter: 'all' })

  state.current = worksState(page('Library Work'))
  const inLibrary = renderSection('7', 'in_library')
  expect(state.calls.at(-1)).toEqual({ actorKey: '7', filter: 'in_library' })
  expect(inLibrary).toContain('Library Work')

  state.current = worksState(page('External Work'))
  const notInLibrary = renderSection('7', 'not_in_library')
  expect(state.calls.at(-1)).toEqual({ actorKey: '7', filter: 'not_in_library' })
  expect(notInLibrary).toContain('External Work')
})
