// ==UserScript==
// @name         MissAV 收藏夹导出 (Miyabi 导入包)
// @namespace    miyabi
// @version      1.1.0
// @description  抓取 MissAV 收藏夹、在线播放地址与封面，导出 Miyabi 服务器可导入的 JSON
// @match        https://missav.ai/*
// @match        https://missav.ws/*
// @match        https://missav.live/*
// @grant        GM_xmlhttpRequest
// @grant        GM_registerMenuCommand
// @connect      *
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  const CONCURRENCY = 4;
  const COVER_WIDTH = 800;
  const PAGE_DELAY = 800;
  const MAX_PAGES = 1000;

  const RESERVED = new Set(('tags,genres,actresses,actors,makers,series,labels,search,saved,login,register,signup,signin,logout,' +
    'users,user,account,settings,history,watch-later,favorites,about,dmca,terms,privacy,contact,uncensored,censored,' +
    'latest,new,trending,random,playlists,channels,videos,movies,actress,tag,genre,maker,label,page,pages').split(','));
  const LANG_PREFIXES = new Set(('en,ja,zh,cn,tw,ko,th,vi,id,es,de,fr,ru,pt,ar').split(','));
  const VIDEO_SEGMENT = /^[A-Za-z0-9][A-Za-z0-9_-]{1,79}$/;

  const sleep = ms => new Promise(r => setTimeout(r, ms));

  function listPath(pathname) {
    const cleaned = pathname.replace(/\/+$/, '').replace(/\/page\/\d+$/i, '');
    const segments = cleaned.replace(/^\/+|\/+$/g, '').split('/').filter(Boolean);
    if (segments.length > 1 && LANG_PREFIXES.has(segments[0].toLowerCase())) segments.shift();
    return '/' + segments.join('/');
  }

  function sameHost(a, b) {
    const strip = host => host.toLowerCase().replace(/^www\./, '');
    return strip(a.host) === strip(b.host);
  }

  function pageNumber(url) {
    const query = parseInt(url.searchParams.get('page') || '', 10);
    if (query > 0) return query;
    const match = url.pathname.match(/\/page\/(\d+)\/?$/i);
    return match ? parseInt(match[1], 10) : 0;
  }

  function pageKey(url) {
    const copy = new URL(url.href);
    copy.hash = '';
    copy.pathname = copy.pathname.replace(/\/+$/, '') || '/';
    return copy.href;
  }

  function buildPageURL(baseURL, pageNo, pathStyle) {
    const url = new URL(baseURL);
    if (pathStyle) {
      const cleaned = url.pathname.replace(/\/page\/\d+\/?$/i, '').replace(/\/+$/, '');
      url.pathname = `${cleaned}/page/${pageNo}`;
      url.searchParams.delete('page');
    } else {
      url.searchParams.set('page', pageNo);
    }
    url.hash = '';
    return url.href;
  }

  function videoSegment(pathname) {
    let segments = pathname.replace(/^\/+|\/+$/g, '').split('/').filter(Boolean);
    if (segments.length === 2 && LANG_PREFIXES.has(segments[0].toLowerCase())) segments = [segments[1]];
    if (segments.length !== 1) return '';
    const seg = segments[0];
    const lower = seg.toLowerCase();
    if (RESERVED.has(lower) || LANG_PREFIXES.has(lower)) return '';
    if (!VIDEO_SEGMENT.test(seg) || !/[0-9]/.test(seg)) return '';
    return seg;
  }

  function imageSource(img) {
    for (const key of ['data-src', 'data-original', 'data-lazy-src', 'src']) {
      const value = (img.getAttribute(key) || '').trim();
      if (value && !value.startsWith('data:')) return value;
    }
    const srcset = (img.getAttribute('srcset') || '').trim();
    if (srcset) {
      const first = srcset.split(',')[0].trim().split(/\s+/)[0];
      if (first && !first.startsWith('data:')) return first;
    }
    return '';
  }

  function parsePager(doc, base) {
    const baseListPath = listPath(base.pathname);
    const baseKey = pageKey(base).split('#')[0];
    const current = pageNumber(base) || 1;
    const pageLinks = new Map();
    let next = '';
    let maxPage = current;
    let pathStyle = /\/page\/\d+\/?$/i.test(base.pathname);

    for (const a of doc.querySelectorAll('a[href]')) {
      let abs;
      try { abs = new URL(a.getAttribute('href'), base); } catch { continue; }
      if (abs.protocol !== 'http:' && abs.protocol !== 'https:') continue;
      if (!sameHost(abs, base) || listPath(abs.pathname) !== baseListPath) continue;
      const num = pageNumber(abs);
      const href = abs.href.split('#')[0];
      if (num > 0) {
        if (num > maxPage) maxPage = num;
        if (!pageLinks.has(num)) pageLinks.set(num, href);
        if (/\/page\/\d+\/?$/i.test(abs.pathname)) pathStyle = true;
      }
      const rel = (a.getAttribute('rel') || '').toLowerCase().split(/\s+/);
      const cls = ' ' + (a.getAttribute('class') || '').toLowerCase() + ' ';
      const isNext = rel.includes('next') || cls.includes(' next ') || cls.includes('next-page');
      if (!isNext) continue;
      if (num === 0 && href === baseKey) continue;
      if (num !== 0 && num !== current + 1) continue;
      if (!next) next = href;
    }
    if (!next) next = pageLinks.get(current + 1) || '';
    return { current, next, maxPage, pageLinks, pathStyle };
  }

  function parseSaved(html, baseURL) {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const base = new URL(baseURL);
    const anchors = [];
    const anchorInfo = new Map();
    for (const a of doc.querySelectorAll('a[href]')) {
      let abs;
      try { abs = new URL(a.getAttribute('href'), base); } catch { continue; }
      if (!sameHost(abs, base)) continue;
      if (abs.protocol !== 'http:' && abs.protocol !== 'https:') continue;
      const seg = videoSegment(abs.pathname);
      if (!seg) continue;
      const href = abs.href.split('#')[0];
      anchors.push(a);
      anchorInfo.set(a, {
        seg,
        url: href,
        title: (a.getAttribute('title') || a.textContent || '').replace(/\s+/g, ' ').trim()
      });
    }

    const countAnchors = node => {
      let count = 0;
      const walk = n => {
        if (count > 1) return;
        if (anchorInfo.has(n)) count++;
        for (let c = n.firstChild; c; c = c.nextSibling) walk(c);
      };
      walk(node);
      return count;
    };

    const seen = new Map();
    const items = [];
    for (const a of anchors) {
      const info = anchorInfo.get(a);
      let container = a;
      for (let depth = 0; depth < 3 && container.parentElement; depth++) {
        const parent = container.parentElement;
        if (parent.tagName === 'BODY' || parent.tagName === 'HTML') break;
        if (countAnchors(parent) > 1) break;
        container = parent;
      }
      let title = '', cover = '';
      for (const img of container.querySelectorAll('img')) {
        if (!cover) cover = imageSource(img);
        if (!title) title = (img.getAttribute('alt') || '').replace(/\s+/g, ' ').trim();
        if (cover && title) break;
      }
      const item = {
        code: info.seg,
        title: info.title || title,
        url: info.url,
        cover_url: cover ? new URL(cover, base).href : ''
      };
      const key = info.seg.toUpperCase();
      if (seen.has(key)) {
        const existing = seen.get(key);
        if (!existing.title && item.title) existing.title = item.title;
        if (!existing.cover_url && item.cover_url) existing.cover_url = item.cover_url;
        continue;
      }
      seen.set(key, item);
      items.push(item);
    }

    return { items, pager: parsePager(doc, base) };
  }

  function cleanStreamURL(raw) {
    let value = String(raw || '').trim().replace(/^["']+|["']+$/g, '');
    value = value.replace(/\\u002F/g, '/').replace(/\\\//g, '/');
    if (value.startsWith('//')) value = 'https:' + value;
    try {
      const u = new URL(value);
      if ((u.protocol === 'http:' || u.protocol === 'https:') && u.host) return u.href;
    } catch { /* ignore */ }
    return '';
  }

  function parseStream(html) {
    const packed = html.match(/'m3u8(.*?)video/s);
    if (packed) {
      const parts = packed[1].split('|').reverse();
      if (parts.length >= 9) {
        const candidate = parts[1] + '://' + parts[2] + '.' + parts[3] + '/' +
          [parts[4], parts[5], parts[6], parts[7], parts[8]].join('-') + '/playlist.m3u8';
        const cleaned = cleanStreamURL(candidate);
        if (cleaned) return cleaned;
      }
    }
    let unescaped = html.replace(/\\\//g, '/')
      .replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
      .replace(/&lt;/g, '<').replace(/&gt;/g, '>');
    const direct = unescaped.match(/https?:\/\/[^\s"'<>\\]+\.m3u8(?:\?[^\s"'<>\\]*)?/);
    if (direct) {
      const cleaned = cleanStreamURL(direct[0]);
      if (cleaned) return cleaned;
    }
    const surrit = html.match(/https?:[\\/]+surrit\.com[\\/]+([a-f0-9-]+)[\\/]+/);
    if (surrit) {
      const cleaned = cleanStreamURL('https://surrit.com/' + surrit[1] + '/playlist.m3u8');
      if (cleaned) return cleaned;
    }
    return '';
  }

  function looksLikeChallenge(text) {
    return /<title>\s*(?:Just a moment|Attention Required|Access denied)/i.test(text) ||
      /id="challenge-(?:stage|error-text)"/i.test(text) ||
      /name="cf-chl"/i.test(text);
  }

  async function fetchText(url) {
    let lastError;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        const res = await fetch(url, { credentials: 'include', redirect: 'follow', cache: 'no-store' });
        if (!res.ok) {
          const err = new Error('HTTP ' + res.status);
          err.retryable = res.status === 403 || res.status === 408 || res.status === 429 || res.status >= 500;
          throw err;
        }
        const text = await res.text();
        const finalURL = res.url || url;
        const finalPath = new URL(finalURL).pathname.toLowerCase();
        if (/\/(login|signin|sign-in|register)(\/|$)/.test(finalPath)) {
          const err = new Error('未登录或登录已失效');
          err.retryable = false;
          throw err;
        }
        if (looksLikeChallenge(text)) {
          const err = new Error('触发站点验证');
          err.retryable = true;
          throw err;
        }
        return { text, url: finalURL };
      } catch (e) {
        lastError = e;
        if (e.retryable === false || attempt === 3) throw e;
        await sleep(1500 * attempt);
      }
    }
    throw lastError;
  }

  function gmFetchBytes(url) {
    return new Promise((resolve, reject) => {
      GM_xmlhttpRequest({
        method: 'GET',
        url,
        responseType: 'arraybuffer',
        onload: res => {
          if (res.status >= 200 && res.status < 300) resolve(res.response);
          else reject(new Error('HTTP ' + res.status));
        },
        onerror: () => reject(new Error('下载失败')),
        ontimeout: () => reject(new Error('下载超时')),
        timeout: 30000
      });
    });
  }

  async function coverBase64(buffer) {
    const blob = new Blob([buffer]);
    let outBlob = blob;
    try {
      const bitmap = await createImageBitmap(blob);
      if (bitmap.width > COVER_WIDTH) {
        const height = Math.round(bitmap.height * COVER_WIDTH / bitmap.width);
        const canvas = document.createElement('canvas');
        canvas.width = COVER_WIDTH;
        canvas.height = height;
        canvas.getContext('2d').drawImage(bitmap, 0, 0, COVER_WIDTH, height);
        outBlob = await new Promise((resolve, reject) =>
          canvas.toBlob(b => b ? resolve(b) : reject(new Error('封面编码失败')), 'image/jpeg', 0.85));
      }
      bitmap.close?.();
    } catch { /* 保留原图 */ }
    const bytes = new Uint8Array(await outBlob.arrayBuffer());
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }

  async function exportItem(item) {
    const out = { code: item.code, title: item.title, url: item.url, cover_url: item.cover_url };
    const problems = [];
    try {
      const { text } = await fetchText(item.url);
      const stream = parseStream(text);
      if (stream) out.stream_url = stream;
      else problems.push('播放地址：未找到在线播放地址');
    } catch (e) {
      problems.push('播放地址：' + e.message);
    }
    if (item.cover_url) {
      try {
        out.cover = await coverBase64(await gmFetchBytes(item.cover_url));
      } catch (e) {
        problems.push('封面：' + e.message);
      }
    }
    if (problems.length) out.error = problems.join('；');
    return out;
  }

  async function runExport(statusEl) {
    const startURL = new URL(location.href);
    if (!listPath(startURL.pathname).toLowerCase().includes('saved')) startURL.pathname = '/saved';
    startURL.search = '';
    startURL.hash = '';

    const items = [];
    const seenKeys = new Set();
    const seenPages = new Set();
    let target = startURL.href;
    let pageNo = 0;
    let expectedMax = 0;

    while (target && pageNo < MAX_PAGES) {
      const targetKey = pageKey(new URL(target));
      if (seenPages.has(targetKey)) break;
      seenPages.add(targetKey);
      pageNo++;
      statusEl.textContent = `读取收藏页 ${pageNo}${expectedMax > pageNo ? '/' + expectedMax : ''}：${target}`;
      const { text, url } = await fetchText(target);
      const page = parseSaved(text, url);
      if (page.pager.maxPage > expectedMax) expectedMax = page.pager.maxPage;

      let added = 0;
      for (const item of page.items) {
        const key = item.code.toUpperCase();
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);
        items.push(item);
        added++;
      }

      if (page.items.length === 0) {
        if (page.pager.next || expectedMax > pageNo) {
          throw new Error(`收藏页第 ${pageNo} 页未解析到影片（可能触发站点验证或页面结构变化）`);
        }
        break;
      }
      if (added === 0) {
        throw new Error(`收藏页第 ${pageNo} 页与已读取内容完全重复，已停止（疑似分页未生效）`);
      }

      let next = page.pager.next || page.pager.pageLinks.get(pageNo + 1) || '';
      if (!next && expectedMax > pageNo) next = buildPageURL(new URL(url), pageNo + 1, page.pager.pathStyle);
      target = next;
      if (target) await sleep(PAGE_DELAY);
    }

    if (expectedMax > 0 && pageNo < expectedMax) {
      throw new Error(`分页显示共 ${expectedMax} 页，实际只读取到第 ${pageNo} 页`);
    }
    if (items.length === 0) {
      throw new Error('收藏页未解析到影片，请确认已登录且收藏页地址正确');
    }

    const results = new Array(items.length);
    let cursor = 0;
    let done = 0;
    const worker = async () => {
      while (true) {
        const index = cursor++;
        if (index >= items.length) return;
        results[index] = await exportItem(items[index]);
        done++;
        statusEl.textContent = `解析中 ${done}/${items.length}：${items[index].code}`;
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));

    const bundle = {
      version: 1,
      site_url: location.origin,
      exported_at: new Date().toISOString(),
      items: results
    };
    const blob = new Blob([JSON.stringify(bundle)], { type: 'application/json' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = 'missav-favorites.json';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);

    const failed = results.filter(r => r.error).length;
    statusEl.textContent = `完成：读取 ${pageNo} 页，共 ${results.length} 部，失败项 ${failed} 部，已下载 missav-favorites.json`;
  }

  const statusEl = document.createElement('div');
  statusEl.id = 'miyabi-export-status';
  Object.assign(statusEl.style, {
    position: 'fixed', right: '16px', bottom: '62px', zIndex: '2147483647',
    maxWidth: '360px', padding: '6px 10px', background: 'rgba(0,0,0,.75)', color: '#fff',
    borderRadius: '6px', fontSize: '12px', display: 'none'
  });
  document.body.appendChild(statusEl);

  const button = document.createElement('button');
  button.id = 'miyabi-export-btn';
  button.textContent = '导出收藏夹 JSON';
  Object.assign(button.style, {
    position: 'fixed', right: '16px', bottom: '16px', zIndex: '2147483647',
    padding: '8px 14px', background: '#2563eb', color: '#fff', border: 'none',
    borderRadius: '8px', cursor: 'pointer', fontSize: '13px', boxShadow: '0 2px 8px rgba(0,0,0,.3)'
  });
  button.addEventListener('click', async () => {
    if (button.disabled) return;
    button.disabled = true;
    button.style.opacity = '0.6';
    statusEl.style.display = 'block';
    try {
      await runExport(statusEl);
    } catch (e) {
      statusEl.textContent = '导出失败：' + e.message;
      alert('导出失败：' + e.message);
    } finally {
      button.disabled = false;
      button.style.opacity = '1';
    }
  });
  document.body.appendChild(button);

  if (typeof GM_registerMenuCommand === 'function') {
    GM_registerMenuCommand('导出收藏夹 JSON', () => button.click());
  }
})();
