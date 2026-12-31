// ==UserScript==
// @name         MissAV → Miyabi 导入
// @namespace    miyabi-missav-import
// @version      1.1.0
// @description  在 MissAV 视频页一键将当前视频导入 Miyabi（入库并保存播放地址）
// @match        https://missav.ai/*
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @connect      miyabi.mrmao.life
// @connect      *
// @run-at       document-idle
// @noframes
// ==/UserScript==

(function () {
  'use strict'

  const DEFAULT_BASE = 'https://miyabi.mrmao.life'
  const RESERVED = new Set([
    'tags', 'genres', 'actresses', 'actors', 'makers', 'series', 'labels', 'search', 'saved',
    'login', 'register', 'signup', 'signin', 'logout', 'users', 'user', 'account', 'settings',
    'history', 'watch-later', 'favorites', 'about', 'contact', 'uncensored', 'censored',
    'latest', 'new', 'trending', 'random', 'playlists', 'channels', 'videos', 'movies',
    'actress', 'tag', 'genre', 'maker', 'label', 'page', 'pages'
  ])

  const baseURL = () => String(GM_getValue('miyabi_base', DEFAULT_BASE)).trim().replace(/\/+$/, '')
  const directEnabled = () => GM_getValue('miyabi_direct', true) !== false

  if (typeof GM_registerMenuCommand === 'function') {
    GM_registerMenuCommand('设置 Miyabi 地址', () => {
      const next = prompt('Miyabi 后端地址（例如 https://miyabi.mrmao.life）', baseURL())
      if (next && next.trim()) GM_setValue('miyabi_base', next.trim().replace(/\/+$/, ''))
    })
    GM_registerMenuCommand('切换导入方式（直连 / 跳转）', () => {
      const next = !directEnabled()
      GM_setValue('miyabi_direct', next)
      alert('导入方式已切换为：' + (next ? '直连 API' : '跳转中转页'))
    })
  }

  function detectCode() {
    const segment = location.pathname.split('/').filter(Boolean).pop() || ''
    if (!/^[a-z0-9][a-z0-9_-]{1,79}$/i.test(segment)) return ''
    if (!/\d/.test(segment) || RESERVED.has(segment.toLowerCase())) return ''
    return segment.toUpperCase()
  }

  function detectTitle() {
    const raw = document.querySelector('h1')?.textContent || document.title || ''
    return raw.replace(/\s+/g, ' ').trim().slice(0, 500)
  }

  function streamFromHtml(html) {
    const packed = html.match(/'m3u8([\s\S]*?)video/)
    if (packed) {
      const parts = packed[1].split('|').reverse()
      if (parts.length >= 9) {
        const url = `${parts[1]}://${parts[2]}.${parts[3]}/${parts.slice(4, 9).join('-')}/playlist.m3u8`
        if (/^https?:\/\/\S+$/i.test(url)) return url
      }
    }
    const text = html.replace(/\\u002F/gi, '/').replace(/\\\//g, '/').replace(/&amp;/g, '&')
    const direct = text.match(/https?:\/\/[^\s"'<>\\]+\.m3u8(?:\?[^\s"'<>\\]*)?/)
    if (direct) return direct[0]
    const surrit = html.match(/https?:[\\/]+surrit\.com[\\/]+([a-f0-9-]+)[\\/]+/)
    if (surrit) return `https://surrit.com/${surrit[1]}/playlist.m3u8`
    return ''
  }

  function extractStream() {
    const fromHtml = streamFromHtml(document.documentElement.outerHTML)
    if (fromHtml) return fromHtml
    const loaded = performance.getEntriesByType('resource')
      .map(entry => entry.name)
      .find(name => /\.m3u8($|\?)/i.test(name))
    return loaded || ''
  }

  function jumpToImport(code) {
    const params = new URLSearchParams({ code })
    const title = detectTitle()
    if (title) params.set('title', title)
    const stream = extractStream()
    if (stream) params.set('stream', stream)
    location.href = baseURL() + '/import?' + params.toString()
  }

  function makeError(message, network, status) {
    const err = new Error(message)
    err.network = Boolean(network)
    err.status = status || 0
    return err
  }

  function api(method, path, body) {
    return new Promise((resolve, reject) => {
      try {
        GM_xmlhttpRequest({
          method,
          url: baseURL() + path,
          headers: body ? { 'Content-Type': 'application/json' } : {},
          data: body ? JSON.stringify(body) : undefined,
          timeout: 20000,
          onload: res => {
            let payload = null
            try { payload = res.responseText ? JSON.parse(res.responseText) : null } catch (_) {}
            if (res.status >= 200 && res.status < 300) return resolve(payload)
            reject(makeError(payload && payload.error ? payload.error : `请求失败（HTTP ${res.status}）`, false, res.status))
          },
          onerror: res =>
            reject(makeError('无法连接 Miyabi：' + (res && (res.error || res.statusText) || '网络错误'), true)),
          ontimeout: () => reject(makeError('请求 Miyabi 超时', true)),
          onabort: () => reject(makeError('请求被脚本管理器中止', true))
        })
      } catch (err) {
        reject(makeError('当前浏览器不支持 GM_xmlhttpRequest：' + err.message, true))
      }
    })
  }

  function mount() {
    const code = detectCode()
    if (!code || document.getElementById('miyabi-import-box')) return

    const box = document.createElement('div')
    box.id = 'miyabi-import-box'
    box.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647;display:flex;flex-direction:column;align-items:flex-end;gap:6px;font-family:system-ui,sans-serif'

    const btn = document.createElement('button')
    btn.id = 'miyabi-import-btn'
    btn.type = 'button'
    btn.textContent = '导入到 Miyabi（' + code + '）'
    btn.style.cssText = 'padding:10px 16px;border:0;border-radius:999px;background:#e11d48;color:#fff;font-size:14px;font-weight:600;cursor:pointer;box-shadow:0 4px 12px rgba(0,0,0,.35)'

    const status = document.createElement('div')
    status.style.cssText = 'display:none;max-width:280px;padding:6px 10px;border-radius:8px;background:rgba(0,0,0,.82);color:#fff;font-size:12px;line-height:1.5;word-break:break-all'

    const setStatus = (text, isError) => {
      status.textContent = text
      status.style.display = text ? 'block' : 'none'
      status.style.background = isError ? 'rgba(185,28,28,.92)' : 'rgba(0,0,0,.82)'
    }
    const setBusy = busy => {
      btn.disabled = busy
      btn.style.opacity = busy ? '0.6' : '1'
      btn.style.cursor = busy ? 'default' : 'pointer'
    }

    btn.addEventListener('click', async () => {
      if (!directEnabled() || typeof GM_xmlhttpRequest !== 'function') {
        jumpToImport(code)
        return
      }
      setBusy(true)
      setStatus('正在导入 ' + code + '…')
      try {
        await api('POST', '/api/library/online-movies', { code, title: detectTitle() })
        const stream = extractStream()
        if (!stream) {
          setStatus('已入库 ' + code + '，但未提取到播放地址（可等视频开始播放后再点一次）')
          return
        }
        try {
          await api('POST', '/api/missav/stream', { code, stream_url: stream })
          setStatus('已导入 ' + code + '，播放地址已保存')
        } catch (err) {
          setStatus('已入库 ' + code + '，但播放地址保存失败：' + err.message, true)
        }
      } catch (err) {
        if (err.network || err.status === 401) {
          if (err.network) GM_setValue('miyabi_direct', false)
          jumpToImport(code)
          return
        }
        setStatus('导入失败：' + err.message, true)
      } finally {
        setBusy(false)
      }
    })

    box.append(btn, status)
    document.body.appendChild(box)
  }

  mount()
})()
