import { useEffect, useEffectEvent, useRef } from 'react'

import { InlineError } from '@/components/error-state'
import { Spinner } from '@/components/ui/spinner'

// InfiniteScrollFooter observes a sentinel at the end of a list and calls
// onLoadMore when it approaches the viewport. A failed page shows a retry
// instead of looping requests.
export function InfiniteScrollFooter({
  hasMore,
  loading,
  onLoadMore,
  error,
  errorMessage,
  onRetry
}: {
  hasMore: boolean
  loading: boolean
  onLoadMore: () => void
  error?: boolean
  errorMessage?: string
  onRetry?: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const load = useEffectEvent(onLoadMore)

  useEffect(() => {
    const node = ref.current
    if (!node || !hasMore || loading || error) return
    const observer = new IntersectionObserver(
      entries => {
        if (entries.some(entry => entry.isIntersecting)) load()
      },
      { rootMargin: '400px 0px' }
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [hasMore, loading, error])

  if (error) {
    return (
      <div className="flex justify-center py-4">
        <InlineError onRetry={onRetry} retrying={loading}>
          {errorMessage || '加载失败'}
        </InlineError>
      </div>
    )
  }
  return (
    <div ref={ref} className="flex justify-center py-4">
      {loading ? <Spinner className="size-5 text-muted-foreground" /> : null}
    </div>
  )
}
