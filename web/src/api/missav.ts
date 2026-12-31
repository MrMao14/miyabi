import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { apiGet, apiPost, apiPut } from '@/api/client'
import { libraryKeys, movieStateKeys, settingsKeys } from '@/api/keys'

export type MissavConfig = {
  site_url: string
  saved_path: string
  user_agent: string
  cookie_set: boolean
  backup_url: string
}

export type MissavConfigInput = {
  site_url: string
  saved_path: string
  user_agent: string
  cookie: string
  backup_url: string
  clear_cookie?: boolean
}

export type MissavImportStatus = {
  running: boolean
  total: number
  processed: number
  imported: number
  scraped: number
  failed: number
  current?: string
  error?: string
  errors?: string[]
  started_at?: string
  finished_at?: string
}

export function useMissavConfig() {
  return useQuery({
    queryKey: settingsKeys.missav,
    queryFn: ({ signal }) => apiGet<MissavConfig>('/api/settings/missav', undefined, signal),
    staleTime: 15_000
  })
}

export function useMissavImportStatus(enabled = true) {
  return useQuery({
    queryKey: settingsKeys.missavImport,
    queryFn: ({ signal }) =>
      apiGet<MissavImportStatus>('/api/settings/missav/import', undefined, signal),
    enabled,
    staleTime: 0,
    refetchInterval: query => (query.state.data?.running ? 1000 : false)
  })
}

export function useUpdateMissavConfig() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: MissavConfigInput) =>
      apiPut<MissavConfig>('/api/settings/missav', input),
    meta: { errorTitle: '保存 MissAV 配置失败' },
    onSuccess: next => {
      queryClient.setQueryData(settingsKeys.missav, next)
    }
  })
}

export function useStartMissavImport() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => apiPost<MissavImportStatus>('/api/settings/missav/import'),
    meta: { errorTitle: '启动 MissAV 导入失败' },
    onSuccess: status => {
      queryClient.setQueryData(settingsKeys.missavImport, status)
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: settingsKeys.missavImport })
      void queryClient.invalidateQueries({ queryKey: libraryKeys.all })
    }
  })
}

export function useImportMissavBundle() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (bundle: unknown) =>
      apiPost<MissavImportStatus>('/api/settings/missav/import-file', bundle),
    meta: { errorTitle: '导入 MissAV 收藏文件失败' },
    onSuccess: status => {
      queryClient.setQueryData(settingsKeys.missavImport, status)
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: settingsKeys.missavImport })
      void queryClient.invalidateQueries({ queryKey: libraryKeys.all })
    }
  })
}

export function useAddOnlineMovie() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (input: { code: string; title?: string }) =>
      apiPost<{ library_id: number }>('/api/library/online-movies', input),
    meta: { errorTitle: '添加入库失败' },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: movieStateKeys.all })
      void queryClient.invalidateQueries({ queryKey: libraryKeys.all })
    }
  })
}

export function useImportMissavCodes() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: (text: string) =>
      apiPost<MissavImportStatus>('/api/settings/missav/import-codes', { text }),
    meta: { errorTitle: '导入番号失败' },
    onSuccess: status => {
      queryClient.setQueryData(settingsKeys.missavImport, status)
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: settingsKeys.missavImport })
      void queryClient.invalidateQueries({ queryKey: libraryKeys.all })
    }
  })
}
