import assert from 'node:assert/strict'
import { renderToStaticMarkup } from 'react-dom/server'
import { test, vi } from 'vitest'

import { HistoryPage } from '@/features/history/page'
import { LibraryPlayerDialogProvider } from '@/features/library/player-dialog-lazy'

const state = vi.hoisted(() => ({
  confirm: undefined as { onConfirm: () => void } | undefined,
  cleared: false
}))

vi.mock('@/api/history', () => ({
  HISTORY_PAGE_SIZE: 20,
  useInfiniteHistory: () => ({
    isPending: false,
    isError: false,
    isFetching: false,
    isFetchingNextPage: false,
    hasNextPage: false,
    isFetchNextPageError: false,
    fetchNextPage: vi.fn(),
    refetch: vi.fn(),
    data: { pages: [{ items: [], total: 0, page: 1, limit: 20 }] }
  }),
  useClearHistory: () => ({
    isPending: false,
    mutate: (_input: unknown, options?: { onSuccess?: () => void }) => {
      state.cleared = true
      options?.onSuccess?.()
    }
  }),
  useDeleteHistory: () => ({ mutate: vi.fn() })
}))

vi.mock('@/components/confirm-dialog', () => ({
  ConfirmDialog: (props: { onConfirm: () => void }) => {
    state.confirm = props
    return null
  }
}))

test('clears history only after the confirmation dialog is accepted', () => {
  state.cleared = false
  renderToStaticMarkup(
    <LibraryPlayerDialogProvider>
      <HistoryPage />
    </LibraryPlayerDialogProvider>
  )
  assert.ok(state.confirm)
  assert.equal(state.cleared, false)
  state.confirm.onConfirm()
  assert.equal(state.cleared, true)
})
