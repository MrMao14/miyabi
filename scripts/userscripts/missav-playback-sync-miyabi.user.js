// ==UserScript==
// @name         MissAV 播放地址同步到 Miyabi
// @namespace    miyabi
// @version      1.0.0
// @description  在当前已通过 CF 的 MissAV 影片页解析 HLS 播放地址并回填到 Miyabi 服务器
// @match        https://missav.ai/*
// @match        https://missav.ws/*
// @match        https://missav.live/*
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_registerMenuCommand
// @connect      *
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  const RESERVED = new Set(('tags,genres,actresses,actors,makers,series,labels,search,saved,login,register,signup,signin,logout,' +
    'users,user,account,settings,history,watch-later,favorites,about,dmca,terms,privacy,contact,uncensored,censored,' +
    'latest,new,trending,random,playlists,channels,videos,movies,actress,tag,genre,maker,label,page,pages').split(','));
  const LANG_PREFIXES = new Set(('en,ja,zh,cn,tw,ko,th,vi,id,es,de,fr,ru,pt,ar').split(','));
  const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9_-]{1,79}$/;

  function currentCode() {
    const segments = location.pathname.replace(/^\/+|\/+$/g, '').split('/').filter(Boolean);
    if (segments.length === 2 && LANG_PREFIXES.has(segments[0].toLowerCase())) segments.shift();
    if (segments.length !== 1) return '';
    const seg = segments[0];
    const lower = seg.toLowerCase();
    if (RESERVED.has(lower) || LANG_PREFIXES.has(lower)) return '';
    if (!SEGMENT.test(seg) || !/[0-9]/.test(seg)) return '';
    return seg;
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
    const unescaped = html.replace(/\\\//g, '/')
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

  function askServer() {
    const input = prompt('请输入 Miyabi 服务器地址，例如 http://1.2.3.4:8080', GM_getValue('miyabiServer', 'http://'));
    if (!input) return '';
    const server = input.trim().replace(/\/+$/, '');
    if (server) GM_setValue('miyabiServer', server);
    return server;
  }

  function sync() {
    const code = currentCode();
    if (!code) {
      alert('当前页不是 MissAV 影片页');
      return;
    }
    const stream = parseStream(document.documentElement.innerHTML);
    if (!stream) {
      alert('未在页面中找到播放地址，请等待页面完全加载（播放器出现）后重试');
      return;
    }
    let server = GM_getValue('miyabiServer', '');
    if (!server) server = askServer();
    if (!server) return;

    GM_xmlhttpRequest({
      method: 'POST',
      url: server + '/api/missav/stream',
      headers: { 'Content-Type': 'application/json' },
      data: JSON.stringify({ code, stream_url: stream }),
      onload: res => {
        if (res.status >= 200 && res.status < 300) {
          alert('已同步播放地址：' + code + '\n' + stream);
        } else if (res.status === 401) {
          alert('Miyabi 未登录：请先在浏览器登录 Miyabi 后再试');
        } else if (res.status === 404) {
          alert('Miyabi 影片库中没有找到番号 ' + code + '，请先导入该影片');
        } else {
          alert('同步失败：HTTP ' + res.status + '\n' + res.responseText);
        }
      },
      onerror: () => alert('无法连接 Miyabi 服务器：' + server)
    });
  }

  const button = document.createElement('button');
  button.textContent = '同步播放地址到 Miyabi';
  Object.assign(button.style, {
    position: 'fixed', right: '16px', bottom: '104px', zIndex: '2147483647',
    padding: '8px 14px', background: '#059669', color: '#fff', border: 'none',
    borderRadius: '8px', cursor: 'pointer', fontSize: '13px', boxShadow: '0 2px 8px rgba(0,0,0,.3)'
  });
  button.addEventListener('click', sync);
  document.body.appendChild(button);

  if (typeof GM_registerMenuCommand === 'function') {
    GM_registerMenuCommand('设置 Miyabi 服务器地址', askServer);
    GM_registerMenuCommand('同步当前页播放地址', sync);
  }
})();
