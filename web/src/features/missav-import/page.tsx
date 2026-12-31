import { Link } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'

import { apiPost, describeApiError } from '@/api/client'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'

type ImportState =
  | { status: 'running' }
  | { status: 'done'; code: string; savedStream: boolean }
  | { status: 'error'; message: string }

// Receives ?code=&title=&stream= from the MissAV userscript through a top-level
// navigation, so the import runs same-origin with the session cookie.
export function MissavImportPage() {
  const [state, setState] = useState<ImportState>({ status: 'running' })
  const started = useRef(false)

  useEffect(() => {
    if (started.current) return
    started.current = true
    const params = new URLSearchParams(window.location.search)
    const code = (params.get('code') || '').trim()
    const title = (params.get('title') || '').trim().slice(0, 500)
    const stream = (params.get('stream') || '').trim()
    if (!code) {
      setState({ status: 'error', message: '缺少番号参数' })
      return
    }
    void (async () => {
      try {
        await apiPost<{ library_id: number }>('/api/library/online-movies', { code, title })
        if (!stream) {
          setState({ status: 'done', code, savedStream: false })
          return
        }
        try {
          await apiPost<{ code: string }>('/api/missav/stream', { code, stream_url: stream })
          setState({ status: 'done', code, savedStream: true })
        } catch (error) {
          setState({
            status: 'error',
            message: `已入库 ${code}，但播放地址保存失败：${describeApiError(error)}`
          })
        }
      } catch (error) {
        setState({ status: 'error', message: describeApiError(error) })
      }
    })()
  }, [])

  return (
    <div className="mx-auto flex min-h-[60vh] max-w-md flex-col items-center justify-center gap-4 text-center">
      <h1 className="text-xl font-semibold">导入到 Miyabi</h1>
      {state.status === 'running' ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Spinner /> 正在导入…
        </p>
      ) : null}
      {state.status === 'done' ? (
        <p className="text-sm">
          已导入 {state.code}
          {state.savedStream ? '，播放地址已保存。' : '，但未提供播放地址。'}
        </p>
      ) : null}
      {state.status === 'error' ? (
        <p className="text-sm text-destructive">{state.message}</p>
      ) : null}
      {state.status !== 'running' ? (
        <Button variant="outline" size="sm" nativeButton={false} render={<Link to="/movies" />}>
          打开媒体库
        </Button>
      ) : null}
    </div>
  )
}
