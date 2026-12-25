(() => {
  'use strict';
  if (window.__gbmpLoaded) return;
  window.__gbmpLoaded = true;

  const VIEW_PARAM = 'my-proofs';
  const HANDLE_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/;
  const PROOF_REPO = 'https://github.com/CGandGameEngineLearner/goldbach-proofs/blob/main/';
  const STORE_HANDLE = 'gbmp:handle';
  const STORE_TASKS = 'gbmp:tasks';
  const SUBS_TTL = 15000;

  const GRADES = {
    EX: ['Exceptional', '千禧年级突破'],
    UR: ['Ultra Rare', '世纪级突破'],
    SSR: ['Super Special Rare', '里程碑式突破'],
    SR: ['Super Rare', '顶尖研究成果'],
    R: ['Rare', '领域重大突破'],
    N: ['Normal', '重要研究进展'],
    C: ['Common', '研究进展'],
    '': ['Unrated', '暂未评级'],
  };
  const GRADE_KEYS = ['EX', 'UR', 'SSR', 'SR', 'R', 'N', 'C'];
  const GRADE_RANK = { EX: 0, UR: 1, SSR: 2, SR: 3, R: 4, N: 5, C: 6, '': 7 };

  const state = {
    handle: '',
    siteAccount: null,
    siteAccountAt: 0,
    data: null,
    filtered: [],
    grade: 'all',
    desk: 'all',
    query: '',
    sort: 'recent',
    loading: false,
    open: false,
    prevCurrent: [],
    prevScrollY: 0,
    accountTimer: null,
  };

  const $v = (id) => document.getElementById(id);

  /* ============================== storage ============================== */

  const hasChromeStorage = (() => {
    try { return typeof chrome !== 'undefined' && !!(chrome.storage && chrome.storage.local); } catch (_) { return false; }
  })();

  async function storageGet(key) {
    if (hasChromeStorage) {
      try {
        const obj = await chrome.storage.local.get(key);
        return obj ? obj[key] : undefined;
      } catch (_) { /* fall through */ }
    }
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : undefined;
    } catch (_) { return undefined; }
  }

  async function storageSet(key, value) {
    if (hasChromeStorage) {
      try { await chrome.storage.local.set({ [key]: value }); return; } catch (_) { /* fall through */ }
    }
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (_) { /* ignore quota */ }
  }

  async function storageRemove(key) {
    if (hasChromeStorage) {
      try { await chrome.storage.local.remove(key); return; } catch (_) { /* fall through */ }
    }
    try { localStorage.removeItem(key); } catch (_) { /* ignore */ }
  }

  /* ============================== helpers ============================== */

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[ch]));
  }

  function toInt(value, fallback) {
    const n = Number.parseInt(String(value), 10);
    return Number.isFinite(n) ? n : fallback;
  }

  function gradeInfo(grade) {
    const key = Object.prototype.hasOwnProperty.call(GRADES, grade) ? grade : '';
    const idx = GRADE_KEYS.indexOf(key);
    const level = idx === -1 ? 0 : 7 - idx;
    const pair = GRADES[key];
    return { grade: key, level, en: pair[0], zh: pair[1] };
  }

  function hashStr(text) {
    let h = 0;
    const s = String(text || '');
    for (let i = 0; i < s.length; i += 1) h = ((h * 31) + s.charCodeAt(i)) >>> 0;
    return h;
  }

  function pad2(n) { return String(n).padStart(2, '0'); }

  function fmtDate(ts) {
    if (!ts) return '';
    const d = new Date(ts * 1000);
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }

  function fmtDateTime(ts) {
    if (!ts) return '';
    const d = new Date(ts * 1000);
    return fmtDate(ts) + ' ' + pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  }

  function currentLang() {
    const lang = new URLSearchParams(location.search).get('lang');
    return lang === 'en' ? 'en' : 'zh';
  }

  /* Task metadata fields from the API are sometimes Python-repr strings. */
  function parsePyLiteral(value) {
    if (value && typeof value === 'object') return value;
    if (typeof value !== 'string') return null;
    const s = value.trim();
    if (!s || s === 'None') return null;
    let i = 0;

    function skipWs() { while (i < s.length && /\s/.test(s[i])) i += 1; }

    function parseString() {
      const q = s[i];
      i += 1;
      let out = '';
      while (i < s.length) {
        const c = s[i];
        i += 1;
        if (c === q) break;
        if (c === '\\') {
          const e = s[i];
          i += 1;
          if (e === 'n') out += '\n';
          else if (e === 't') out += '\t';
          else if (e === 'r') out += '\r';
          else if (e === 'u') { out += String.fromCharCode(parseInt(s.slice(i, i + 4), 16)); i += 4; }
          else if (e === 'x') { out += String.fromCharCode(parseInt(s.slice(i, i + 2), 16)); i += 2; }
          else if (e !== undefined) out += e;
        } else {
          out += c;
        }
      }
      return out;
    }

    function parseList(close) {
      i += 1;
      const arr = [];
      skipWs();
      if (s[i] === close) { i += 1; return arr; }
      while (i < s.length) {
        arr.push(parseValue());
        skipWs();
        if (s[i] === ',') { i += 1; continue; }
        if (s[i] === close) { i += 1; break; }
        i += 1;
      }
      return arr;
    }

    function parseDict() {
      i += 1;
      const obj = {};
      skipWs();
      if (s[i] === '}') { i += 1; return obj; }
      while (i < s.length) {
        skipWs();
        const key = parseValue();
        skipWs();
        if (s[i] === ':') i += 1;
        const val = parseValue();
        obj[String(key)] = val;
        skipWs();
        if (s[i] === ',') { i += 1; continue; }
        if (s[i] === '}') { i += 1; break; }
        i += 1;
      }
      return obj;
    }

    function parseValue() {
      skipWs();
      const ch = s[i];
      if (ch === '{') return parseDict();
      if (ch === '[') return parseList(']');
      if (ch === '(') return parseList(')');
      if (ch === "'" || ch === '"') return parseString();
      let j = i;
      while (j < s.length && /[A-Za-z0-9_.+\-]/.test(s[j])) j += 1;
      const tok = s.slice(i, j);
      i = j;
      if (tok === 'True') return true;
      if (tok === 'False') return false;
      if (tok === 'None') return null;
      if (tok !== '' && !Number.isNaN(Number(tok))) return Number(tok);
      return tok;
    }

    try { return parseValue(); } catch (_) { return null; }
  }

  /* ============================== data layer ============================== */

  async function apiFetch(path) {
    const res = await fetch(path, {
      headers: { Accept: 'application/json' },
      credentials: 'same-origin',
      cache: 'no-store',
    });
    if (!res.ok) {
      const err = new Error('HTTP ' + res.status);
      err.status = res.status;
      throw err;
    }
    return res.json();
  }

  async function fetchSubmissions(handle, refresh) {
    const cacheKey = 'gbmp:subs:' + handle;
    if (!refresh) {
      const cached = await storageGet(cacheKey);
      if (cached && cached.v && Date.now() - cached.t < SUBS_TTL) return cached.v;
    }
    const data = await apiFetch('/api/v1/submissions?handle=' + encodeURIComponent(handle) + '&limit=1000');
    const subs = Array.isArray(data && data.submissions) ? data.submissions : [];
    await storageSet(cacheKey, { t: Date.now(), v: subs });
    return subs;
  }

  let taskCachePromise = null;
  let taskCacheDirty = false;

  async function getTaskCache() {
    if (!taskCachePromise) {
      taskCachePromise = (async () => {
        const cached = await storageGet(STORE_TASKS);
        if (cached && typeof cached === 'object' && !Array.isArray(cached)) return cached;
        return {};
      })();
    }
    return taskCachePromise;
  }

  async function mapPool(list, limit, worker) {
    let next = 0;
    const runners = Array.from({ length: Math.min(limit, list.length) }, async () => {
      while (next < list.length) {
        const idx = next;
        next += 1;
        try { await worker(list[idx], idx); } catch (_) { /* keep going */ }
      }
    });
    await Promise.all(runners);
  }

  async function getTasks(ids) {
    const cache = await getTaskCache();
    const unique = Array.from(new Set(ids));
    const missing = unique.filter((id) => !cache[id]);
    if (missing.length) {
      await mapPool(missing, 6, async (id) => {
        try {
          const data = await apiFetch('/api/v1/tasks/' + encodeURIComponent(id));
          const task = data && data.task ? data.task : data;
          if (task && task.id === id) {
            cache[id] = task;
            taskCacheDirty = true;
          }
        } catch (_) { /* item can still be built from the submission alone */ }
      });
      if (taskCacheDirty) {
        const keys = Object.keys(cache);
        if (keys.length > 400) {
          for (const k of keys.slice(0, keys.length - 400)) delete cache[k];
        }
        await storageSet(STORE_TASKS, cache);
        taskCacheDirty = false;
      }
    }
    const out = {};
    for (const id of unique) if (cache[id]) out[id] = cache[id];
    return out;
  }

  function deskUrl(desk) {
    const site = location.origin;
    if (desk === 'goldbach') return site + '/?lang=' + currentLang();
    return site + '/problems/' + encodeURIComponent(desk) + '/?lang=' + currentLang();
  }

  function buildItem(sub, task, handle) {
    task = task || {};
    const rating = parsePyLiteral(task.battle_rating) || {};
    const plain = parsePyLiteral(task.plain_statement) || {};
    const brief = parsePyLiteral(task.brief) || {};
    let imports = parsePyLiteral(task.imports) || [];
    let depends = parsePyLiteral(task.depends_on) || [];
    if (typeof imports === 'string') imports = [imports];
    if (typeof depends === 'string') depends = [depends];
    const desk = sub.desk || task.desk || '';
    const powerRaw = rating.power;
    return {
      task_id: sub.task_id || task.id || '',
      desk,
      desk_url: deskUrl(desk),
      module: task.module || sub.module || '',
      file: task.file || '',
      points: toInt(task.points, 0),
      points_awarded: toInt(sub.points_awarded, 0),
      rarity: rating.rarity || rating.live_rarity || '',
      power: powerRaw != null ? toInt(powerRaw, null) : null,
      plain: { zh: plain.zh || '', en: plain.en || '' },
      brief: { zh: brief.zh || '', en: brief.en || '' },
      statement: task.statement || '',
      source: task.source || '',
      route_id: task.route_id || '',
      program: task.program || '',
      role: task.role || '',
      challenge_only: parsePyLiteral(task.challenge_only) === true,
      imports,
      depends_on: depends,
      author_handle: task.author_handle || '',
      handle,
      submission: {
        id: sub.id || '',
        kind: sub.kind || 'prove',
        model: sub.model || '',
        harness: sub.harness || '',
        harness_version: sub.harness_version || '',
        created_at: toInt(sub.created_at, 0),
        finished_at: toInt(sub.finished_at, 0),
        elapsed_ms: toInt(sub.elapsed_ms, 0),
        file_count: toInt(sub.file_count, 0),
        total_bytes: toInt(sub.total_bytes, 0),
      },
    };
  }

  /* ============================== card artwork ============================== */

  function chartSvg(level, variant) {
    const n = Array.from({ length: 12 }, (_, t) => [
      Math.round(Math.cos(t * Math.PI / 6) * 65),
      Math.round(Math.sin(t * Math.PI / 6) * 65),
    ]);
    const circles = [51, 56, 76, 84, 142, 174].map((r) => '<circle r="' + r + '"></circle>').join('');
    const lines = n.map(([x, y], r) => '<g><path d="M' + x + ' ' + y + 'L' + n[(r + 5) % 12].join(' ') + '"></path><circle cx="' + x + '" cy="' + y + '" r="2.5" fill="currentColor"></circle></g>').join('');
    const petals = [0, 90, 180, 270].map((deg) => '<g transform="rotate(' + deg + ')"><path d="M0 -54L10 -15L31 -31L15 -10L54 0L0 0Z" fill="currentColor" stroke-width="1"></path><path d="M0 -54L0 -12L10 -15Z M31 -31L9 -9L15 -10Z" fill="var(--sky)" stroke="none"></path></g>').join('');
    const emblem = '<g transform="rotate(' + ((variant % 4) * 11.25) + ')"><g class="paper-emblem">' + petals + '<path d="M0 -22L17 0L0 22L-17 0Z" fill="var(--sky)" stroke-width="2"></path><path d="M0 -14L10 0L0 14L-10 0Z" fill="white"></path></g></g>';
    const sparkCount = 24 + level * 6;
    const stars = Array.from({ length: sparkCount }, (_, t) => '<path transform="translate(' + ((t * 137) % 615 - 416) + ' ' + ((t * t * 17 + t * 7) % 127 - 63) + ') scale(' + (t % 5 === 0 ? 1.5 : 0.3 + (t % 4) * 0.15) + ')" fill="white" stroke="none" d="M0 -5L1 -1L4 0L1 1L0 5L-1 1L-4 0L-1 -1Z"></path>').join('');
    return '<svg class="paper-chart" viewBox="-420 -64 620 128" aria-hidden="true" fill="none" stroke="currentColor">'
      + '<g opacity=".65" stroke-width=".8">' + circles
      + '<circle r="70" stroke-width="5" stroke-dasharray="1 5.11"></circle>'
      + '<circle r="150" stroke-width="8" stroke-dasharray="1 6.85"></circle>'
      + lines
      + '<ellipse rx="274" ry="27" transform="rotate(-12)"></ellipse>'
      + '<ellipse rx="248" ry="54" transform="rotate(16)"></ellipse>'
      + '<path d="M-430 0H205 M-360 4H-90M90 -4H205"></path></g>'
      + emblem + stars + '</svg>';
  }

  function badgeHtml(grade, variant) {
    const info = gradeInfo(grade);
    if (!info.grade) return '<span class="paper-unrated">' + esc(info.zh) + '</span>';
    const stars = '★'.repeat(info.level);
    return '<div class="paper-badge" title="' + esc(info.en) + '">'
      + chartSvg(info.level, variant)
      + '<strong>' + esc(info.grade) + '</strong>'
      + '<span class="tier-caption"><span aria-hidden="true" class="tier-stars">' + stars + '</span>' + esc(info.zh) + '</span>'
      + '<span aria-hidden="true" class="tier-english">' + esc(info.en) + '</span>'
      + '</div>';
  }

  function cardHtml(item, idx) {
    const info = gradeInfo(item.rarity);
    const variant = hashStr(item.task_id);
    const title = item.plain.zh || item.plain.en || item.task_id;
    const excerpt = item.brief.zh || item.brief.en || item.plain.en || '';
    const date = fmtDate(item.submission.finished_at || item.submission.created_at);
    const model = item.submission.model ? ' · 模型 ' + item.submission.model : '';
    const proofHref = item.file ? PROOF_REPO + item.file.split('/').map(encodeURIComponent).join('/') : '';
    return '<article class="paper-entry" data-grade="' + esc(info.grade) + '" data-idx="' + idx + '">'
      + '<div class="paper-tools paper-head">' + badgeHtml(item.rarity, variant) + '</div>'
      + '<div class="paper-tools">'
      + '<span class="paper-label">' + esc(item.desk) + '</span>'
      + '<span class="paper-id" title="' + esc(item.task_id) + '">' + esc(item.task_id) + '</span>'
      + '<time>' + esc(date) + '</time>'
      + '</div>'
      + '<h2><a href="#" data-open="' + idx + '"><span class="mp-title">' + esc(title) + '</span></a></h2>'
      + '<p class="paper-authors">@' + esc(item.handle) + esc(model) + '</p>'
      + '<div class="paper-excerpt-slot"><p class="paper-excerpt">' + esc(excerpt) + '</p></div>'
      + '<button class="paper-expand" type="button" data-open="' + idx + '">展开详情</button>'
      + '<div class="paper-tools paper-links">'
      + '<a href="' + esc(item.desk_url) + '" target="_blank" rel="noreferrer">研究台 ↗</a>'
      + (proofHref ? '<a href="' + esc(proofHref) + '" target="_blank" rel="noreferrer">证明源码 ↗</a>' : '')
      + '<button type="button" data-copy="' + esc(item.module || item.task_id) + '">复制模块名</button>'
      + '</div>'
      + '</article>';
  }

  function metaBox(label, value) {
    if (!value) return '';
    return '<div><span>' + esc(label) + '</span><strong>' + esc(value) + '</strong></div>';
  }

  /* ============================== view markup ============================== */

  function viewHtml() {
    return `
      <div class="mp-hero">
        <div class="mp-hero-main">
          <p class="mp-eyebrow">GOLDBACH PROOFS · MY RECORD</p>
          <h1>我的证明成果</h1>
          <p class="mp-sub" id="gbmp-subtitle">正在读取当前 GitHub 账号在 Goldbach 平台上已通过权威 Lean 核验的题目…</p>
        </div>
        <div class="mp-hero-side">
          <span class="mp-chip" id="gbmp-account-chip">未登录</span>
          <span class="mp-chip" id="gbmp-site-chip">站点登录检测中…</span>
          <button class="mp-btn" type="button" id="gbmp-refresh-btn" title="重新读取最新通过的题目">刷新</button>
          <button class="mp-btn" type="button" id="gbmp-account-btn">账号</button>
        </div>
      </div>

      <section class="mp-panel mp-login" id="gbmp-login-panel" hidden>
        <h2>手动登录：输入 GitHub 用户名</h2>
        <p>输入提交证明时使用的 GitHub 账号。页面只读取该账号在 Goldbach 平台上公开的已通过题目，并把用户名保存在本机浏览器中，不保存任何凭据。</p>
        <p class="mp-hint" id="gbmp-login-site-line"></p>
        <form class="mp-handle-form" id="gbmp-login-form">
          <div class="mp-handle-row">
            <input id="gbmp-login-input" type="text" placeholder="GitHub 用户名" autocomplete="off" spellcheck="false">
            <button class="mp-btn mp-btn-primary" type="submit">登录并查看</button>
          </div>
        </form>
        <p class="mp-hint">登录后可以随时在右上角「账号」里更换或退出。站点明暗主题与站点登录状态会自动跟随 goldbach.tech 当前页面。</p>
      </section>

      <section class="mp-stats" id="gbmp-stats" hidden aria-label="统计"></section>

      <section id="gbmp-browser" hidden>
        <div class="tier-bar" id="gbmp-grade-bar" role="group" aria-label="按等级筛选"></div>
        <div class="paper-tools mp-tools">
          <input id="gbmp-search-input" type="search" placeholder="搜索题目、模块、题号或研究台" aria-label="搜索题目">
          <select id="gbmp-desk-select" aria-label="按研究台筛选"></select>
          <select id="gbmp-sort-select" aria-label="排序方式">
            <option value="recent">最新通过</option>
            <option value="grade">等级优先</option>
            <option value="power">难度值优先</option>
            <option value="alpha">题目名 A→Z</option>
          </select>
        </div>
        <p class="mp-count" id="gbmp-count-line"></p>
        <div class="paper-grid mp-grid" id="gbmp-grid"></div>
        <div class="mp-empty" id="gbmp-empty" hidden>
          <strong>没有符合条件的题目</strong>
          <span>试试清除搜索或切换筛选条件。</span>
        </div>
      </section>

      <div class="mp-loading" id="gbmp-loading" hidden>
        <span class="mp-spinner" aria-hidden="true"></span>
        正在拉取已通过的题目与题目详情…
      </div>
      <p class="mp-panel mp-error" id="gbmp-error" hidden></p>

      <dialog class="paper-detail mp-detail" id="gbmp-detail-dialog" aria-label="题目详情">
        <form method="dialog"><button>关闭 ×</button></form>
        <div id="gbmp-detail-body"></div>
      </dialog>

      <dialog class="paper-detail mp-detail mp-account-dialog" id="gbmp-account-dialog" aria-label="账号与登录">
        <form method="dialog"><button>关闭 ×</button></form>
        <h2>GitHub 账号</h2>
        <p id="gbmp-account-status">…</p>
        <p class="mp-hint" id="gbmp-account-site-status">…</p>
        <hr>
        <h3>更换 GitHub 用户名</h3>
        <form class="mp-handle-form" id="gbmp-account-form">
          <div class="mp-handle-row">
            <input id="gbmp-account-input" type="text" placeholder="GitHub 用户名" autocomplete="off" spellcheck="false">
            <button class="mp-btn mp-btn-primary" type="submit">保存并刷新</button>
          </div>
        </form>
        <div class="mp-panel-actions">
          <button class="mp-btn" type="button" id="gbmp-logout-btn">退出登录（清除保存的用户名）</button>
        </div>
        <p class="mp-hint">GitHub 用户名只保存在本机浏览器（chrome.storage.local）。明暗主题与站点账号显示自动跟随 goldbach.tech 页面。</p>
      </dialog>
    `;
  }

  /* ============================== site account ============================== */

  function siteAccountInfo() {
    const a = state.siteAccount;
    if (!a || typeof a !== 'object') return { known: a === null, loggedIn: false, name: '' };
    const label = typeof a.label === 'string' ? a.label : '';
    const url = typeof a.url === 'string' ? a.url : '';
    const name = typeof a.name === 'string' ? a.name : '';
    const loggedIn = Boolean(a.logged_in || name)
      || (label !== '' && label !== '知乎登录' && label !== 'Zhihu login')
      || (url !== '' && !/\/auth\/zhihu/.test(url));
    return { known: true, loggedIn: Boolean(loggedIn), name: name || (loggedIn ? label : '') };
  }

  function pickSiteHandle(account) {
    if (!account || typeof account !== 'object') return '';
    for (const key of ['handle', 'github_handle', 'github_login', 'github', 'login']) {
      const value = account[key];
      if (typeof value === 'string' && HANDLE_RE.test(value.trim())) return value.trim();
    }
    return '';
  }

  async function refreshSiteAccount(force) {
    const now = Date.now();
    if (!force && now - state.siteAccountAt < 15000) {
      renderAccountUi();
      return;
    }
    state.siteAccountAt = now;
    try {
      const data = await apiFetch('/api/frontend/account?lang=' + encodeURIComponent(currentLang()));
      state.siteAccount = data;
      const auto = pickSiteHandle(data);
      if (auto && !state.handle) {
        state.handle = auto;
        await storageSet(STORE_HANDLE, auto);
        if (state.open) loadProofs(false);
      }
    } catch (_) {
      state.siteAccount = null;
    }
    renderAccountUi();
  }

  function renderAccountUi() {
    const gh = state.handle;
    const site = siteAccountInfo();
    const chip = $v('gbmp-account-chip');
    if (chip) {
      if (gh) { chip.textContent = '@' + gh; chip.className = 'mp-chip'; }
      else { chip.textContent = 'GitHub 未登录'; chip.className = 'mp-chip is-guest'; }
    }
    const siteChip = $v('gbmp-site-chip');
    if (siteChip) {
      if (!site.known) { siteChip.textContent = '站点检测失败'; siteChip.className = 'mp-chip is-guest'; }
      else if (site.loggedIn) { siteChip.textContent = '站点已登录' + (site.name ? ' · ' + site.name : ''); siteChip.className = 'mp-chip'; }
      else { siteChip.textContent = '站点未登录'; siteChip.className = 'mp-chip is-guest'; }
    }
    const loginSiteLine = $v('gbmp-login-site-line');
    if (loginSiteLine) {
      if (!site.known) loginSiteLine.textContent = '未能读取 goldbach.tech 站点登录状态（仍可手动输入 GitHub 用户名）。';
      else if (site.loggedIn) loginSiteLine.textContent = 'goldbach.tech 站点登录状态：已登录' + (site.name ? '（' + site.name + '）' : '') + '。若站点账号已绑定 GitHub，可直接尝试；否则请手动填写 GitHub 用户名。';
      else loginSiteLine.textContent = 'goldbach.tech 站点登录状态：未登录（站点使用知乎账号，仍可手动输入 GitHub 用户名）。';
    }
    const accStatus = $v('gbmp-account-status');
    if (accStatus) {
      accStatus.textContent = gh ? '当前 GitHub 用户名：@' + gh : '尚未设置 GitHub 用户名。';
    }
    const accSite = $v('gbmp-account-site-status');
    if (accSite) {
      if (!site.known) accSite.textContent = '站点登录状态：未能读取。';
      else if (site.loggedIn) accSite.textContent = 'goldbach.tech 站点登录状态：已登录' + (site.name ? '（' + site.name + '）' : '') + '，明暗主题自动跟随站点。';
      else accSite.textContent = 'goldbach.tech 站点登录状态：未登录（站点使用知乎账号），明暗主题自动跟随站点。';
    }
    const loginPanel = $v('gbmp-login-panel');
    if (loginPanel) loginPanel.classList.toggle('is-viewing', false);
  }

  /* ============================== rendering ============================== */

  function showLoginPanel() {
    $v('gbmp-login-panel').hidden = false;
    $v('gbmp-browser').hidden = true;
    $v('gbmp-stats').hidden = true;
    $v('gbmp-loading').hidden = true;
    $v('gbmp-subtitle').textContent = '先手动登录 GitHub 用户名，即可看到已通过权威 Lean 核验的题目。';
    renderAccountUi();
  }

  function renderStats() {
    const d = state.data;
    const totalPoints = d.items.reduce((sum, it) => sum + (it.points_awarded || 0), 0);
    let top = '';
    for (const g of GRADE_KEYS) {
      if (d.grades[g]) { top = g; break; }
    }
    const info = gradeInfo(top);
    $v('gbmp-stats').innerHTML =
      '<div class="mp-stat"><b>' + d.accepted_count + '</b><span>已通过题目</span></div>'
      + '<div class="mp-stat"><b>' + Object.keys(d.desks).length + '</b><span>覆盖研究台</span></div>'
      + '<div class="mp-stat"><b>' + totalPoints + '</b><span>累计积分</span></div>'
      + '<div class="mp-stat"' + (info.grade ? ' data-grade="' + esc(info.grade) + '"' : '') + '><b>' + esc(info.grade || '—') + '</b><span>最高等级 · ' + esc(info.zh) + '</span></div>';
    $v('gbmp-stats').hidden = false;
  }

  function renderGradeBar() {
    const counts = state.data.grades || {};
    const btn = (grade, label, count) => '<button type="button" data-grade="' + esc(grade) + '" aria-pressed="' + (state.grade === grade) + '">' + esc(label) + ' <span class="mp-tb-count">' + count + '</span></button>';
    const parts = [btn('all', '全部', state.data.accepted_count)];
    for (const g of GRADE_KEYS) {
      if (counts[g]) parts.push(btn(g, g, counts[g]));
    }
    if (counts['']) parts.push(btn('', '暂未评级', counts['']));
    $v('gbmp-grade-bar').innerHTML = parts.join('');
  }

  function renderDeskSelect() {
    const desks = state.data.desks || {};
    const sel = $v('gbmp-desk-select');
    sel.innerHTML = '<option value="all">全部研究台（' + Object.keys(desks).length + '）</option>'
      + Object.keys(desks).sort().map((k) => '<option value="' + esc(k) + '">' + esc(k) + '（' + desks[k] + '）</option>').join('');
    if (!desks[state.desk]) state.desk = 'all';
    sel.value = state.desk;
  }

  function applyFilters() {
    const items = state.data ? state.data.items : [];
    const q = state.query.trim().toLowerCase();
    const list = items.filter((it) => {
      const g = it.rarity || '';
      if (state.grade !== 'all' && g !== state.grade) return false;
      if (state.desk !== 'all' && it.desk !== state.desk) return false;
      if (q) {
        const hay = [it.task_id, it.module, it.desk, it.plain.zh, it.plain.en, it.brief.zh, it.brief.en, it.statement].join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    const sorted = list.slice();
    const recent = (a, b) => (b.submission.finished_at || 0) - (a.submission.finished_at || 0);
    const rank = (it) => (Object.prototype.hasOwnProperty.call(GRADE_RANK, it.rarity) ? GRADE_RANK[it.rarity] : 7);
    if (state.sort === 'grade') sorted.sort((a, b) => rank(a) - rank(b) || (b.power || 0) - (a.power || 0) || recent(a, b));
    else if (state.sort === 'power') sorted.sort((a, b) => (b.power || 0) - (a.power || 0) || recent(a, b));
    else if (state.sort === 'alpha') sorted.sort((a, b) => (a.plain.zh || a.task_id).localeCompare(b.plain.zh || b.task_id, 'zh-Hans-CN'));
    else sorted.sort(recent);
    state.filtered = sorted;
    renderGrid();
  }

  function renderGrid() {
    const list = state.filtered;
    const grid = $v('gbmp-grid');
    grid.innerHTML = list.map((it, i) => cardHtml(it, i)).join('');
    grid.hidden = list.length === 0;
    $v('gbmp-empty').hidden = list.length !== 0;
    const total = state.data ? state.data.accepted_count : 0;
    $v('gbmp-count-line').textContent = list.length === total
      ? '共 ' + total + ' 道已通过题目'
      : '显示 ' + list.length + ' / ' + total + ' 道已通过题目';
  }

  function renderLoaded() {
    const d = state.data;
    $v('gbmp-subtitle').textContent = '@' + d.handle + ' 在 Goldbach 平台已通过 ' + d.accepted_count + ' 道题目（共 ' + d.total_submissions + ' 次提交，仅统计 state = accepted 的记录）。';
    renderStats();
    renderGradeBar();
    renderDeskSelect();
    $v('gbmp-browser').hidden = false;
    $v('gbmp-login-panel').hidden = true;
    applyFilters();
    renderAccountUi();
  }

  function openDetail(idx) {
    const it = state.filtered[idx];
    if (!it) return;
    const dlg = $v('gbmp-detail-dialog');
    const info = gradeInfo(it.rarity);
    dlg.dataset.grade = info.grade;
    const sub = it.submission;
    const date = fmtDateTime(sub.finished_at || sub.created_at);
    const meta = [
      metaBox('题号', it.task_id),
      metaBox('研究台', it.desk),
      metaBox('模块', it.module),
      metaBox('等级', info.grade ? info.grade + ' · ' + info.zh + (it.power != null ? ' · 力量 ' + it.power : '') : '暂未评级'),
      metaBox('点值', it.points ? String(it.points) : (it.points_awarded ? String(it.points_awarded) : '')),
      metaBox('提交模型', sub.model ? sub.model + (sub.harness ? ' / ' + sub.harness : '') : ''),
      metaBox('提交编号', sub.id),
      metaBox('通过时间', date),
      metaBox('路线 / 角色', [it.route_id, it.role].filter(Boolean).join(' / ')),
      metaBox('来源文件', it.file),
    ].filter(Boolean).join('');
    const sections = [];
    if (it.plain.zh) sections.push('<h3>中文命题</h3><p class="paper-summary">' + esc(it.plain.zh) + '</p>');
    if (it.plain.en) sections.push('<h3>ENGLISH STATEMENT</h3><p class="paper-summary">' + esc(it.plain.en) + '</p>');
    if (it.brief.zh || it.brief.en) {
      let b = '';
      if (it.brief.zh) b += '<p class="paper-summary">' + esc(it.brief.zh) + '</p>';
      if (it.brief.en && it.brief.en !== it.brief.zh) b += '<p class="paper-summary">' + esc(it.brief.en) + '</p>';
      sections.push('<h3>证明要点</h3>' + b);
    }
    if (it.source) sections.push('<h3>来源与许可</h3><p class="paper-summary">' + esc(it.source) + '</p>');
    if (it.statement) sections.push('<h3>LEAN 冻结命题</h3><pre class="mp-code">' + esc(it.statement) + '</pre>');
    const links = ['<a href="' + esc(it.desk_url) + '" target="_blank" rel="noreferrer">研究台 ↗</a>'];
    if (it.file) links.push('<a href="' + esc(PROOF_REPO + it.file.split('/').map(encodeURIComponent).join('/')) + '" target="_blank" rel="noreferrer">证明源码 ↗</a>');
    links.push('<button type="button" data-copy="' + esc(it.module || it.task_id) + '">复制模块名</button>');
    links.push('<button type="button" data-copy="' + esc(it.task_id) + '">复制题号</button>');
    $v('gbmp-detail-body').innerHTML =
      '<h2>' + esc(it.plain.zh || it.plain.en || it.task_id) + '</h2>'
      + '<p class="paper-authors">@' + esc(it.handle) + ' · ' + esc(it.desk) + '</p>'
      + '<div class="mp-detail-grid">' + meta + '</div>'
      + sections.join('')
      + '<div class="paper-tools paper-links">' + links.join('') + '</div>';
    dlg.showModal();
  }

  async function copyText(btn) {
    const text = btn.getAttribute('data-copy') || '';
    let done = false;
    try {
      await navigator.clipboard.writeText(text);
      done = true;
    } catch (_) {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      try { done = document.execCommand('copy'); } catch (_) { done = false; }
      ta.remove();
    }
    const old = btn.textContent;
    btn.textContent = done ? '已复制 ✓' : '复制失败';
    setTimeout(() => { btn.textContent = old; }, 1400);
  }

  /* ============================== loading ============================== */

  function showError(message) {
    state.data = null;
    $v('gbmp-browser').hidden = true;
    $v('gbmp-stats').hidden = true;
    $v('gbmp-subtitle').textContent = '暂时无法读取已通过题目。';
    $v('gbmp-error').textContent = message;
    $v('gbmp-error').hidden = false;
  }

  async function loadProofs(refresh) {
    if (state.loading) return;
    if (!state.handle) { showLoginPanel(); return; }
    state.loading = true;
    $v('gbmp-error').hidden = true;
    $v('gbmp-login-panel').hidden = true;
    $v('gbmp-loading').hidden = false;
    if (!state.data || state.data.handle !== state.handle) {
      $v('gbmp-browser').hidden = true;
      $v('gbmp-stats').hidden = true;
    }
    try {
      const handle = state.handle;
      const subs = await fetchSubmissions(handle, refresh);
      const accepted = subs.filter((s) => s && s.state === 'accepted' && s.task_id);
      accepted.sort((a, b) => (toInt(b.finished_at, 0) || toInt(b.created_at, 0)) - (toInt(a.finished_at, 0) || toInt(a.created_at, 0)));
      const tasks = await getTasks(accepted.map((s) => s.task_id));
      const items = accepted.map((sub) => buildItem(sub, tasks[sub.task_id] || null, handle));
      const desks = {};
      const grades = {};
      for (const it of items) {
        desks[it.desk] = (desks[it.desk] || 0) + 1;
        grades[it.rarity] = (grades[it.rarity] || 0) + 1;
      }
      state.data = {
        handle,
        fetched_at: Math.floor(Date.now() / 1000),
        total_submissions: subs.length,
        accepted_count: items.length,
        desks,
        grades,
        items,
      };
      renderLoaded();
    } catch (err) {
      const msg = err && err.message ? err.message : String(err);
      if (err && err.status === 404) {
        showError('没有找到该 GitHub 账号的提交记录（@' + state.handle + '）。请在「账号」里检查用户名拼写是否正确。');
      } else {
        showError('读取失败：' + msg + '。请确认当前页面可访问 goldbach.tech 接口，然后点击右上角「刷新」。');
      }
      renderAccountUi();
    } finally {
      state.loading = false;
      $v('gbmp-loading').hidden = true;
    }
  }

  async function resolveAndLoad(refresh) {
    await refreshSiteAccount(true);
    if (!state.handle) { showLoginPanel(); return; }
    await loadProofs(refresh);
  }

  /* ============================== view lifecycle ============================== */

  function urlHasView() {
    return new URLSearchParams(location.search).get('view') === VIEW_PARAM;
  }

  function viewUrl(open) {
    const url = new URL(location.href);
    if (open) url.searchParams.set('view', VIEW_PARAM);
    else url.searchParams.delete('view');
    return url.pathname + url.search + url.hash;
  }

  function viewHref() {
    return viewUrl(true);
  }

  function positionRunner(nav, target) {
    if (!nav || !target || !target.offsetWidth) return;
    const r = target.getBoundingClientRect();
    const n = nav.getBoundingClientRect();
    nav.style.setProperty('--runner', 'translate3d(' + (r.left - n.left) + 'px,' + (r.bottom - n.top - 2) + 'px,0) scaleX(' + r.width + ')');
    nav.dataset.line = '';
  }

  function markNavActive(active) {
    const nav = document.getElementById('site-nav') || document.querySelector('nav.workspace-primary');
    const link = document.getElementById('gbmp-nav-link');
    if (!nav || !link) return;
    if (active) {
      state.prevCurrent = Array.from(nav.querySelectorAll('[aria-current]')).filter((el) => el !== link);
      state.prevCurrent.forEach((el) => el.removeAttribute('aria-current'));
      link.setAttribute('aria-current', 'page');
      positionRunner(nav, link);
    } else {
      link.removeAttribute('aria-current');
      state.prevCurrent.forEach((el) => { try { if (el.isConnected) el.setAttribute('aria-current', 'page'); } catch (_) { /* ignore */ } });
      state.prevCurrent = [];
      const fallback = nav.querySelector(':scope > a[aria-current], :scope > a.is-current');
      if (fallback) positionRunner(nav, fallback);
    }
  }

  function ensureView() {
    let view = document.getElementById('gbmp-view');
    if (view) return view;
    view = document.createElement('main');
    view.id = 'gbmp-view';
    view.className = 'paper-library mp-library';
    view.hidden = true;
    view.innerHTML = viewHtml();
    const root = document.getElementById('root') || document.body;
    const header = root.querySelector(':scope > header');
    if (header) header.insertAdjacentElement('afterend', view);
    else root.appendChild(view);
    bindViewEvents(view);
    return view;
  }

  let rootObserver = null;

  function ensureViewPlaced(view) {
    const root = document.getElementById('root') || document.body;
    if (!view || !view.parentElement) return;
    const header = root.querySelector(':scope > header');
    if (header) {
      if (view.previousElementSibling !== header) header.insertAdjacentElement('afterend', view);
    } else if (view.parentElement !== root) {
      root.appendChild(view);
    }
  }

  function watchPlacement(view) {
    if (rootObserver) return;
    const root = document.getElementById('root') || document.body;
    rootObserver = new MutationObserver(() => {
      if (!state.open) return;
      ensureViewPlaced(view);
    });
    rootObserver.observe(root, { childList: true });
  }

  function openView(opts) {
    opts = opts || {};
    const view = ensureView();
    const root = document.getElementById('root') || document.body;
    ensureViewPlaced(view);
    watchPlacement(view);
    if (!state.open) state.prevScrollY = window.scrollY || 0;
    root.classList.add('gbmp-open');
    view.hidden = false;
    state.open = true;
    markNavActive(true);
    if (opts.push !== false && !urlHasView()) {
      try { history.pushState({ gbmp: true }, '', viewUrl(true)); } catch (_) { /* ignore */ }
    }
    window.scrollTo(0, 0);
    resolveAndLoad(!!opts.refresh);
  }

  function closeView(opts) {
    opts = opts || {};
    if (!state.open && !urlHasView()) return;
    const view = document.getElementById('gbmp-view');
    if (view) view.hidden = true;
    if (rootObserver) { rootObserver.disconnect(); rootObserver = null; }
    const root = document.getElementById('root') || document.body;
    root.classList.remove('gbmp-open');
    const wasOpen = state.open;
    state.open = false;
    markNavActive(false);
    if (opts.history === 'back' && history.state && history.state.gbmp) {
      history.back();
      return;
    }
    if (!opts.keepUrl && urlHasView()) {
      try { history.replaceState(null, '', viewUrl(false)); } catch (_) { /* ignore */ }
    }
    if (wasOpen) window.scrollTo(0, state.prevScrollY || 0);
  }

  /* ============================== events ============================== */

  function setHandleInputError(input, message) {
    input.setCustomValidity(message);
    input.reportValidity();
    input.setCustomValidity('');
  }

  function commitHandle(raw, input) {
    const value = String(raw || '').trim().replace(/^@/, '');
    if (!HANDLE_RE.test(value)) {
      setHandleInputError(input, '请输入合法的 GitHub 用户名（字母、数字、连字符，最长 39 位）。');
      return false;
    }
    const changed = value !== state.handle;
    state.handle = value;
    storageSet(STORE_HANDLE, value);
    if (changed) { state.data = null; state.grade = 'all'; state.desk = 'all'; state.query = ''; state.sort = 'recent'; }
    renderAccountUi();
    return true;
  }

  function openAccountDialog() {
    const input = $v('gbmp-account-input');
    input.value = state.handle || '';
    if (!state.handle) {
      const siteHandle = pickSiteHandle(state.siteAccount);
      if (siteHandle) input.value = siteHandle;
    }
    input.setCustomValidity('');
    renderAccountUi();
    $v('gbmp-account-dialog').showModal();
  }

  function bindViewEvents(view) {
    view.addEventListener('click', (e) => {
      const copyBtn = e.target.closest('[data-copy]');
      if (copyBtn) { copyText(copyBtn); return; }
      const opener = e.target.closest('[data-open]');
      if (opener) {
        e.preventDefault();
        openDetail(Number(opener.getAttribute('data-open')));
      }
    });

    $v('gbmp-refresh-btn').addEventListener('click', () => { resolveAndLoad(true); });
    $v('gbmp-account-btn').addEventListener('click', openAccountDialog);

    $v('gbmp-login-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = $v('gbmp-login-input');
      if (!commitHandle(input.value, input)) return;
      input.value = '';
      await loadProofs(true);
    });

    $v('gbmp-account-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const input = $v('gbmp-account-input');
      if (!commitHandle(input.value, input)) return;
      $v('gbmp-account-dialog').close();
      await loadProofs(true);
    });

    $v('gbmp-logout-btn').addEventListener('click', async () => {
      state.handle = '';
      state.data = null;
      await storageRemove(STORE_HANDLE);
      $v('gbmp-account-dialog').close();
      $v('gbmp-grid').innerHTML = '';
      state.filtered = [];
      renderAccountUi();
      showLoginPanel();
    });

    $v('gbmp-grade-bar').addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-grade]');
      if (!btn) return;
      state.grade = btn.dataset.grade;
      for (const other of $v('gbmp-grade-bar').querySelectorAll('button[data-grade]')) {
        other.setAttribute('aria-pressed', String(other === btn));
      }
      applyFilters();
    });
    $v('gbmp-desk-select').addEventListener('change', (e) => { state.desk = e.target.value; applyFilters(); });
    $v('gbmp-sort-select').addEventListener('change', (e) => { state.sort = e.target.value; applyFilters(); });
    $v('gbmp-search-input').addEventListener('input', (e) => { state.query = e.target.value; applyFilters(); });
  }

  /* ============================== nav injection ============================== */

  function injectNav() {
    const nav = document.getElementById('site-nav') || document.querySelector('header nav.workspace-primary');
    if (!nav) return false;
    let link = document.getElementById('gbmp-nav-link');
    if (link && link.isConnected) return true;
    link = document.createElement('a');
    link.id = 'gbmp-nav-link';
    link.href = viewHref();
    link.title = '查看我已通过核验的题目';
    link.textContent = '我的成果';
    link.addEventListener('click', (e) => {
      e.preventDefault();
      if (state.open) {
        if (history.state && history.state.gbmp) closeView({ history: 'back' });
        else closeView({});
      } else {
        openView({ push: true });
      }
    });
    const lastBtn = nav.querySelector(':scope > button:last-of-type');
    const lastLink = nav.querySelector(':scope > a:last-of-type');
    const before = lastBtn || lastLink;
    if (before) nav.insertBefore(link, before); else nav.appendChild(link);

    // Close our view when another site nav item is used; the site's own link takes over.
    nav.addEventListener('click', (e) => {
      const target = e.target.closest('a,button');
      if (target && target.id !== 'gbmp-nav-link' && state.open) closeView({});
    }, true);

    // The site repositions its nav runner on pointer events; keep ours after it.
    const keepRunner = () => {
      if (!state.open) return;
      const current = document.getElementById('gbmp-nav-link');
      positionRunner(nav, current);
    };
    nav.addEventListener('pointerleave', () => setTimeout(keepRunner, 0), false);
    nav.addEventListener('focusout', () => setTimeout(keepRunner, 0), false);
    window.addEventListener('resize', keepRunner);

    if (state.open) markNavActive(true);
    return true;
  }

  function watchNav() {
    if (injectNav()) return;
    const timer = setInterval(() => {
      if (injectNav()) {
        clearInterval(timer);
      }
    }, 300);
    setTimeout(() => clearInterval(timer), 20000);
  }

  /* ============================== boot ============================== */

  async function boot() {
    try {
      const saved = await storageGet(STORE_HANDLE);
      if (typeof saved === 'string' && HANDLE_RE.test(saved)) state.handle = saved;
    } catch (_) { /* ignore */ }

    watchNav();
    if (urlHasView()) openView({ push: false });

    window.addEventListener('popstate', () => {
      if (urlHasView()) openView({ push: false });
      else if (state.open) closeView({ keepUrl: true });
    });

    window.addEventListener('focus', () => {
      if (state.open) refreshSiteAccount(false);
    });

    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && state.open) refreshSiteAccount(false);
    });

    if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onMessage) {
      chrome.runtime.onMessage.addListener((msg) => {
        if (msg && msg.type === 'gbmp:open') openView({ push: true });
      });
    }

    // Follow the site's own account link when it changes (login / logout).
    const observeAccount = () => {
      const header = document.querySelector('header.masthead') || document.querySelector('header');
      if (!header || state.accountTimer) return;
      let lastSig = '';
      const sig = () => {
        const a = header.querySelector('.account-link');
        return a ? (a.textContent || '').trim() + '|' + (a.getAttribute('title') || '') + '|' + (a.getAttribute('href') || '') : '';
      };
      lastSig = sig();
      const mo = new MutationObserver(() => {
        const next = sig();
        if (next === lastSig) return;
        lastSig = next;
        if (!state.open) return;
        clearTimeout(state.accountTimer);
        state.accountTimer = setTimeout(() => {
          state.accountTimer = null;
          refreshSiteAccount(true);
        }, 400);
      });
      mo.observe(header, { childList: true, subtree: true, characterData: true });
    };
    observeAccount();
  }

  boot();
})();
