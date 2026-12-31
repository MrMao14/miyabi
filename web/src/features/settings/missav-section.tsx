import { useRef, useState } from 'react'
import type { ChangeEvent } from 'react'
import { BookmarkIcon } from 'lucide-react'
import { toast } from 'sonner'

import { describeApiError } from '@/api/client'
import {
  type MissavConfig,
  type MissavImportStatus,
  useImportMissavBundle,
  useImportMissavCodes,
  useMissavConfig,
  useMissavImportStatus,
  useStartMissavImport,
  useUpdateMissavConfig
} from '@/api/missav'
import { ConfirmDialog } from '@/components/confirm-dialog'
import { InlineError } from '@/components/error-state'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Progress } from '@/components/ui/progress'
import { Spinner } from '@/components/ui/spinner'
import { Textarea } from '@/components/ui/textarea'
import { SettingRow, SettingsActions, SettingsLoading, SettingsSection } from './shared'

export function MissavSection() {
  const query = useMissavConfig()

  return (
    <SettingsSection
      icon={<BookmarkIcon />}
      title="MissAV"
      description="导入 MissAV 登录账号收藏的影片到本地影片库，并用其他平台刮削封面等数据"
    >
      {query.isError ? (
        <InlineError onRetry={() => void query.refetch()} retrying={query.isFetching}>
          后端服务暂不可用，无法读取 MissAV 配置。
        </InlineError>
      ) : null}
      {query.isPending ? <SettingsLoading rows={4} /> : null}
      {query.data ? <MissavForm config={query.data} /> : null}
    </SettingsSection>
  )
}

function MissavForm({ config }: { config: MissavConfig }) {
  const updateConfig = useUpdateMissavConfig()
  const startImport = useStartMissavImport()
  const importBundle = useImportMissavBundle()
  const importCodes = useImportMissavCodes()
  const importStatus = useMissavImportStatus()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [siteURL, setSiteURL] = useState(config.site_url)
  const [savedPath, setSavedPath] = useState(config.saved_path)
  const [userAgent, setUserAgent] = useState(config.user_agent)
  const [backupURL, setBackupURL] = useState(config.backup_url)
  const [cookie, setCookie] = useState('')
  const [codes, setCodes] = useState('')
  const [confirmClear, setConfirmClear] = useState(false)
  const status = importStatus.data
  const running = status?.running === true
  const busy =
    updateConfig.isPending ||
    startImport.isPending ||
    importBundle.isPending ||
    importCodes.isPending ||
    running

  function handleSave() {
    updateConfig.mutate(
      {
        site_url: siteURL,
        saved_path: savedPath,
        user_agent: userAgent,
        backup_url: backupURL,
        cookie
      },
      {
        onSuccess: next => {
          setSiteURL(next.site_url)
          setSavedPath(next.saved_path)
          setUserAgent(next.user_agent)
          setBackupURL(next.backup_url)
          setCookie('')
          toast.success('已保存 MissAV 配置')
        }
      }
    )
  }

  function handleClearCookie() {
    updateConfig.mutate(
      {
        site_url: siteURL,
        saved_path: savedPath,
        user_agent: userAgent,
        backup_url: backupURL,
        cookie: '',
        clear_cookie: true
      },
      {
        onSuccess: () => {
          setConfirmClear(false)
          setCookie('')
          toast.success('已清除 MissAV Cookie')
        }
      }
    )
  }

  function handleImport() {
    startImport.mutate(undefined, {
      onSuccess: () => toast.success('已开始导入 MissAV 收藏'),
      onError: error => toast.error(describeApiError(error))
    })
  }

  function handleBundleFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    file
      .text()
      .then(text => JSON.parse(text) as unknown)
      .then(bundle => {
        importBundle.mutate(bundle, {
          onSuccess: () => toast.success('已开始导入本地收藏文件'),
          onError: error => toast.error(describeApiError(error))
        })
      })
      .catch(() => toast.error('导入文件不是有效的 JSON'))
  }

  function handleCodeImport() {
    importCodes.mutate(codes, {
      onSuccess: () => {
        setCodes('')
        toast.success('已开始导入番号')
      },
      onError: error => toast.error(describeApiError(error))
    })
  }

  return (
    <>
      <form
        className="space-y-5"
        onSubmit={event => {
          event.preventDefault()
          handleSave()
        }}
      >
        <SettingRow title="站点地址" description="MissAV 当前可访问的站点地址">
          <Input
            value={siteURL}
            placeholder="https://missav.ai"
            disabled={busy}
            onChange={event => setSiteURL(event.target.value)}
          />
        </SettingRow>

        <SettingRow title="收藏页路径" description="登录后收藏列表的路径或完整地址，默认 /saved">
          <Input
            value={savedPath}
            placeholder="/saved"
            disabled={busy}
            onChange={event => setSavedPath(event.target.value)}
          />
        </SettingRow>

        <SettingRow
          title="User-Agent"
          description="建议填写导出 Cookie 时浏览器的 User-Agent，需与 cf_clearance 绑定一致"
        >
          <Input
            value={userAgent}
            placeholder="浏览器 User-Agent"
            disabled={busy}
            onChange={event => setUserAgent(event.target.value)}
          />
        </SettingRow>

        <SettingRow
          title="备用播放节点"
          description="播放解析失败时的跳转地址模板，{code} 会替换为小写番号，如 https://jable.tv/videos/{code}/"
        >
          <Input
            value={backupURL}
            placeholder="https://jable.tv/videos/{code}/"
            disabled={busy}
            onChange={event => setBackupURL(event.target.value)}
          />
        </SettingRow>

        <SettingRow
          title="Cookie"
          description={
            config.cookie_set
              ? '已保存登录 Cookie，留空则保持不变；重新粘贴可更新'
              : '粘贴浏览器登录 MissAV 后的完整 Cookie（需包含 cf_clearance 与登录会话）'
          }
        >
          <Textarea
            className="min-h-24 min-w-[18rem] sm:min-w-[24rem]"
            value={cookie}
            placeholder={config.cookie_set ? '已保存，留空保持不变' : '粘贴 Cookie'}
            disabled={busy}
            autoComplete="off"
            onChange={event => setCookie(event.target.value)}
          />
        </SettingRow>

        <SettingsActions>
          {config.cookie_set ? (
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => setConfirmClear(true)}
            >
              清除 Cookie
            </Button>
          ) : null}
          <Button type="submit" disabled={busy}>
            {updateConfig.isPending ? <Spinner data-icon="inline-start" /> : null}
            保存配置
          </Button>
        </SettingsActions>
      </form>

      <div className="space-y-3 border-t pt-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <h3 className="text-sm font-medium">导入收藏</h3>
            <p className="text-sm text-muted-foreground">
              将收藏页中的影片保存到本地影片库，保存在线播放地址，并自动用其他平台刮削元数据与封面。
            </p>
          </div>
          <Button
            type="button"
            disabled={busy || !config.cookie_set}
            onClick={handleImport}
          >
            {startImport.isPending || running ? <Spinner data-icon="inline-start" /> : null}
            {running ? '导入中' : '开始导入'}
          </Button>
        </div>
        {!config.cookie_set ? (
          <p className="text-sm text-muted-foreground">请先保存 MissAV Cookie 后再导入。</p>
        ) : null}
        {status ? <ImportStatusView status={status} /> : null}
      </div>

      <div className="space-y-3 border-t pt-5">
        <div className="space-y-1">
          <h3 className="text-sm font-medium">手动输入番号导入</h3>
          <p className="text-sm text-muted-foreground">
            每行一个番号（也可用逗号分隔），按站点地址生成播放页并自动刮削元数据与封面。
          </p>
        </div>
        <Textarea
          className="min-h-24"
          placeholder={'SSIS-123\nMIDE-456'}
          disabled={busy}
          value={codes}
          onChange={event => setCodes(event.target.value)}
        />
        <SettingsActions>
          <Button type="button" disabled={busy || codes.trim() === ''} onClick={handleCodeImport}>
            {importCodes.isPending ? <Spinner data-icon="inline-start" /> : null}
            导入番号
          </Button>
        </SettingsActions>
      </div>

      <div className="space-y-3 border-t pt-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <h3 className="text-sm font-medium">导入本地收藏文件</h3>
            <p className="text-sm text-muted-foreground">
              服务器无法访问 MissAV 时，先在可访问的电脑上运行 missav-export 导出 JSON，再在此上传导入（包含播放地址与封面）。
            </p>
          </div>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={handleBundleFile}
          />
          <Button
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => fileInputRef.current?.click()}
          >
            {importBundle.isPending ? <Spinner data-icon="inline-start" /> : null}
            选择导入文件
          </Button>
        </div>
      </div>

      <ConfirmDialog
        open={confirmClear}
        onOpenChange={setConfirmClear}
        title="清除 MissAV Cookie"
        description="清除后需要重新粘贴 Cookie 才能导入收藏。"
        confirmLabel="清除 Cookie"
        pending={updateConfig.isPending}
        onConfirm={handleClearCookie}
      />
    </>
  )
}

function ImportStatusView({ status }: { status: MissavImportStatus }) {
  const percent = status.total > 0 ? Math.round((status.processed / status.total) * 100) : null
  return (
    <div className="space-y-2 rounded-lg border p-3 text-sm">
      {status.running ? (
        <>
          <div className="flex items-center justify-between gap-3">
            <span>
              正在导入 {status.processed} / {status.total || '?'}
              {status.current ? `（${status.current}）` : ''}
            </span>
            {percent !== null ? <span className="text-muted-foreground">{percent}%</span> : null}
          </div>
          <Progress value={percent ?? null} />
        </>
      ) : (
        <div className="text-muted-foreground">
          最近一次导入：导入 {status.imported} 部，刮削 {status.scraped} 部，失败 {status.failed} 部
        </div>
      )}
      {status.error ? <p className="text-destructive">{status.error}</p> : null}
      {status.errors && status.errors.length > 0 ? (
        <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground">
          {status.errors.slice(0, 8).map((message, index) => (
            <li key={`${index}-${message}`}>{message}</li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
