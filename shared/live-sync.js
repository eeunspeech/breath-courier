/* ==========================================================================
   eeunspeechLab · LIVE SYNC (shared) — v1.0
   Dual transport adapter:
     1) LOCAL DEMO  — BroadcastChannel + localStorage(storage-event) bus.
        Works across tabs / windows on the SAME device with zero setup.
     2) FIREBASE LIVE — Realtime Database REST (PATCH/PUT/POST) + REST SSE
        streaming (EventSource, polling fallback). Config comes from the
        `?fb=` share param on a join URL, localStorage `eeunspeech_firebase_config`,
        or the built-in DEFAULT_FIREBASE_CONFIG (so `?room=XXXX` alone is enough
        for every phone to join the same real-time room).
   Strictly opt-in: tools activate only when the URL has `?room=XXXX`.
   ========================================================================== */
(function (global) {
  'use strict';

  var FIREBASE_KEY = 'eeunspeech_firebase_config';
  var FIREBASE_OFF_KEY = 'eeunspeech_firebase_off';
  var ROOM_RE = /^\d{4}$/;
  /* Built-in public Firebase Realtime Database (client config only — never a secret).
     Instructor control room and every ?room=XXXX phone connect here by default;
     `?fb=` on a join URL or a saved localStorage config still overrides it. */
  var DEFAULT_FIREBASE_CONFIG = {
    databaseURL: 'https://realtime-database-3f3ce-default-rtdb.asia-southeast1.firebasedatabase.app',
    projectId: 'realtime-database-3f3ce'
  };

  /* ---------- module registry (9 interactive tools) ---------- */
  /* label = 원제목(main) · sub = AI시대 부제 · short = 관제판 카드용 축약 태그 */
  var MODULES = [
    { slug: 'diction',       path: 'diction/',       short: '발음·명료도',     label: 'AI는 내 말을 잘 알아들을까?', sub: '음성인식 엔진이 정확히 받아 적는 발음·명료도 정밀 진단' },
    { slug: 'press-qa',      path: 'press-qa/',      short: '기자회견 Q&A',   label: '60초 기자회견 압박 Q&A',      sub: 'AI 헤드라인보다 빠른 60초 해명' },
    { slug: 'audit-defense', path: 'audit-defense/', short: '국정감사 디펜스', label: '국정감사 3문장 디펜스',        sub: '감정은 빼고, 데이터는 AI처럼' },
    { slug: 'policy-pitch',  path: 'policy-pitch/',  short: '정책 브리핑',     label: '한 줄 정책 브리핑',           sub: '사람도 AI도 10초 안에 이해하는 말' },
    { slug: 'crisis-radar',  path: 'crisis-radar/',  short: '위기 레이더',     label: '위기 대응 말실수 레이더',     sub: '알고리즘이 박제하기 전, 말실수 스캔' },
    { slug: 'anchor-match',  path: 'anchor-match/',  short: '앵커 파형',       label: 'AI 앵커 파형 매칭',           sub: 'AI 앵커를 이기는 사람의 호흡' },
    { slug: 'longtone',      path: 'longtone/',      short: '롱톤 타이머',     label: '롱톤 버티기 & 호흡 타이머',   sub: '끊기지 않는 말, 끊기지 않는 신뢰' },
    { slug: 'pace-meter',    path: 'pace-meter/',    short: '속말 온도계',     label: '속말·말투 온도계',            sub: 'AI가 못 따라오는 말속도, 놓치는 청중' },
    { slug: 'index',         path: '',               short: '숨결 배달부',     label: '숨결 배달부',                 sub: 'AI보다 먼저, 숨부터 고르자' }
  ];
  var MODULE_BY_SLUG = {};
  (function () { for (var i = 0; i < MODULES.length; i++) MODULE_BY_SLUG[MODULES[i].slug] = MODULES[i]; })();

  /* ---------- small utilities ---------- */
  function genId(prefix) {
    return (prefix || 'c') + '_' + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-4);
  }
  function getTabId() {
    try {
      var v = sessionStorage.getItem('eeunspeech_client_id');
      if (v) return v;
      v = genId('p');
      sessionStorage.setItem('eeunspeech_client_id', v);
      return v;
    } catch (e) { return genId('p'); }
  }
  function parseQuery(str) {
    var out = {};
    var q = String(str === undefined ? location.search : str).replace(/^\?/, '');
    if (!q) return out;
    q.split('&').forEach(function (kv) {
      if (!kv) return;
      var i = kv.indexOf('=');
      var k = i < 0 ? kv : kv.slice(0, i);
      var v = i < 0 ? '' : kv.slice(i + 1);
      try { out[decodeURIComponent(k)] = decodeURIComponent(v.replace(/\+/g, ' ')); } catch (e) {}
    });
    return out;
  }
  function parseRoom(v) { v = String(v || ''); return ROOM_RE.test(v) ? v : ''; }
  function parseNum(s) { var m = String(s || '').replace(/,/g, '').match(/-?\d+(?:\.\d+)?/); return m ? Number(m[0]) : null; }
  function parseTime(s) {
    var mm = String(s || '').match(/(\d{1,2}):(\d{2})/);
    if (mm) return Number(mm[1]) * 60 + Number(mm[2]);
    return parseNum(s);
  }
  function clip(s, n) { s = String(s || ''); return s.length > n ? s.slice(0, n - 1) + '…' : s; }
  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }
  function isRootIndexPage() {
    /* 숨결 배달부(01) lives at the suite root. On GitHub Pages that URL is /breath-courier/,
       so its last path segment is the repo name rather than a slug. */
    try { return !!(document.getElementById('game') && document.getElementById('startOverlay') && document.getElementById('playerName')); } catch (e) { return false; }
  }
  function moduleFromPath(pathname) {
    var p = String(pathname === undefined ? location.pathname : pathname).replace(/\/+$/, '');
    var seg = p.split('/').pop() || '';
    if (seg === 'index.html') seg = '';
    if (!seg) return 'index';
    if (MODULE_BY_SLUG[seg]) return seg;
    if (isRootIndexPage()) return 'index';
    return '';
  }
  function genRoom() { return String(1000 + Math.floor(Math.random() * 9000)); }

  /* ---------- Firebase config (public client config only — never a secret) ---------- */
  function normalizeDbUrl(u) {
    u = String(u || '').trim().replace(/\/+$/, '');
    if (!/^https?:\/\/[a-z0-9.-]+(:\d+)?$/i.test(u)) return '';
    if (!/(firebaseio\.com|firebasedatabase\.app)$/i.test(u)) return '';
    return u;
  }
  function cleanConfig(c) {
    if (!c || typeof c !== 'object') return null;
    var db = normalizeDbUrl(c.databaseURL || c.database_url || '');
    if (!db) return null;
    var out = { databaseURL: db };
    if (c.projectId) out.projectId = String(c.projectId).slice(0, 80);
    return out;
  }
  function getDefaultFirebaseConfig() {
    var c = cleanConfig(DEFAULT_FIREBASE_CONFIG);
    return c ? { databaseURL: c.databaseURL, projectId: c.projectId || DEFAULT_FIREBASE_CONFIG.projectId } : null;
  }
  function isDefaultConfig(cfg) {
    var c = cleanConfig(cfg);
    var d = getDefaultFirebaseConfig();
    return !!(c && d && c.databaseURL === d.databaseURL);
  }
  function isFirebaseOff() {
    try { return localStorage.getItem(FIREBASE_OFF_KEY) === '1'; } catch (e) { return false; }
  }
  function getFirebaseConfig() {
    try {
      if (isFirebaseOff()) return null;            /* instructor explicitly returned to LOCAL DEMO */
      var raw = localStorage.getItem(FIREBASE_KEY);
      if (raw) { var saved = cleanConfig(JSON.parse(raw)); if (saved) return saved; }
    } catch (e) {}
    return getDefaultFirebaseConfig();             /* zero-setup default: Firebase LIVE */
  }
  function saveFirebaseConfig(cfg) {
    var c = cleanConfig(cfg);
    if (!c) return null;
    try { localStorage.setItem(FIREBASE_KEY, JSON.stringify(c)); localStorage.removeItem(FIREBASE_OFF_KEY); } catch (e) {}
    return c;
  }
  function clearFirebaseConfig() {
    try { localStorage.removeItem(FIREBASE_KEY); localStorage.setItem(FIREBASE_OFF_KEY, '1'); } catch (e) {}
  }
  function b64urlEncode(str) {
    var b = btoa(unescape(encodeURIComponent(String(str))));
    return b.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function b64urlDecode(str) {
    var b = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
    while (b.length % 4) b += '=';
    return decodeURIComponent(escape(atob(b)));
  }
  function encodeConfig(cfg) {
    var c = cleanConfig(cfg);
    if (!c) return '';
    try { return b64urlEncode(JSON.stringify({ d: c.databaseURL, p: c.projectId || '' })); } catch (e) { return ''; }
  }
  function decodeConfig(str) {
    if (!str) return null;
    try {
      var o = JSON.parse(b64urlDecode(str));
      if (!o || !o.d) return null;
      return cleanConfig({ databaseURL: o.d, projectId: o.p || '' });
    } catch (e) { return null; }
  }
  function resolveConfig(q) {
    if (q && q.fb) { var fromUrl = decodeConfig(q.fb); if (fromUrl) return fromUrl; }
    return getFirebaseConfig();
  }
  function testFirebase(cfg, room) {
    var c = cleanConfig(cfg);
    if (!c) return Promise.resolve({ ok: false, msg: 'Realtime Database URL 형식이 아닙니다. 예: 내프로젝트-default-rtdb.firebaseio.com (https 주소)' });
    var url = c.databaseURL + '/rooms/' + encodeURIComponent(room || '0000') + '/_ping.json';
    return fetch(url, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ts: Date.now() }) })
      .then(function (r) {
        if (!r.ok) return r.text().then(function (t) { throw new Error('HTTP ' + r.status + (t ? ' · ' + t.slice(0, 120) : '')); });
        return { ok: true, msg: '연결 성공 — 이 방으로 실시간 동기화가 준비됐습니다.' };
      })
      .catch(function (e) { return { ok: false, msg: '연결 실패: ' + String((e && e.message) || e) }; });
  }

  /* ---------- URL helpers ---------- */
  function suiteRoot() {
    var segs = location.pathname.split('/').filter(Boolean);
    var known = { host: 1, spotlight: 1, hub: 1, review: 1, 'adlib-board': 1, roulette: 1 };
    for (var i = 0; i < MODULES.length; i++) known[MODULES[i].slug] = 1;
    for (var k = segs.length - 1; k >= 0; k--) {
      if (known[segs[k]]) {
        var prefix = segs.slice(0, k).join('/');
        return location.origin + '/' + (prefix ? prefix + '/' : '');
      }
    }
    /* suite root on GitHub Pages: /breath-courier/ (repo name, no known folder segment) */
    var dir = location.pathname.replace(/[^/]*$/, '');
    if (dir && dir !== '/') return location.origin + dir;
    return location.origin + '/';
  }
  function joinUrl(room, slug, cfg) {
    var info = MODULE_BY_SLUG[slug] || MODULE_BY_SLUG.index;
    var u = suiteRoot() + info.path + '?room=' + encodeURIComponent(room);
    if (cfg && !isDefaultConfig(cfg)) { var e = encodeConfig(cfg); if (e) u += '&fb=' + e; }
    return u;
  }
  function moduleRelHref(targetSlug, fromSlug, room, cfg) {
    var info = MODULE_BY_SLUG[targetSlug];
    if (!info) return '#';
    var pfx = fromSlug === 'index' ? './' : '../';
    var p = targetSlug === 'index' ? '' : info.path;
    var u = pfx + p + '?room=' + encodeURIComponent(room);
    if (cfg && !isDefaultConfig(cfg)) { var e = encodeConfig(cfg); if (e) u += '&fb=' + e; }
    return u;
  }

  /* ==========================================================================
     TRANSPORTS
     ========================================================================== */
  function createLocalTransport(room, selfId) {
    var ch = null, onmsg = null, seq = 0, seen = {}, seenCount = 0, closed = false;
    var chanName = 'eeunspeech_room_' + room;
    var busPrefix = 'eeunspeech_room_' + room + '_bus_';
    try { if (typeof BroadcastChannel !== 'undefined') { ch = new BroadcastChannel(chanName); ch.onmessage = function (ev) { deliver(ev.data); }; } } catch (e) { ch = null; }
    function deliver(msg) {
      if (closed || !msg || msg.room !== room) return;
      if (msg.from === selfId) return;
      if (msg.mid) {
        if (seen[msg.mid]) return;
        seen[msg.mid] = 1; seenCount++;
        if (seenCount > 600) { seen = {}; seenCount = 0; }
      }
      if (onmsg) onmsg(msg);
    }
    try {
      window.addEventListener('storage', function (ev) {
        if (!ev.key || ev.key.indexOf(busPrefix) !== 0) return;
        try { deliver(JSON.parse(ev.newValue)); } catch (e) {}
      });
    } catch (e) {}
    return {
      mode: 'local',
      start: function () {},
      on: function (fn) { onmsg = fn; },
      send: function (msg) {
        if (closed) return;
        msg.room = room;
        msg.from = msg.from || selfId;
        if (!msg.ts) msg.ts = Date.now();
        if (!msg.mid) msg.mid = selfId + '-' + room + '-' + (++seq) + '-' + Math.random().toString(36).slice(2, 6);
        try { if (ch) ch.postMessage(msg); } catch (e) {}
        try { localStorage.setItem(busPrefix + selfId, JSON.stringify(msg)); } catch (e) {}
      },
      close: function () { closed = true; try { if (ch) ch.close(); } catch (e) {} },
      connected: function () { return true; }
    };
  }

  function createFirebaseTransport(room, selfId, cfg) {
    var db = normalizeDbUrl(cfg && cfg.databaseURL);
    var root = db + '/rooms/' + encodeURIComponent(room);
    var onmsg = null, closed = false, es = null, pollTimer = null, connectedFlag = false;
    var seen = {}, seenCount = 0;
    /* Firebase REST streaming sends `patch` events with ONLY the changed fields
       (delta). Cache the latest full state of each participant and merge deltas
       so a name/score change never wipes the other fields. */
    var partCache = {};

    function url(sub) { return root + (sub ? '/' + sub : '') + '.json'; }
    function emit(msg) {
      if (!msg || msg.from === selfId) return;
      var key = msg.mid || '';
      if (key) {
        if (seen[key]) return;
        seen[key] = 1; seenCount++;
        if (seenCount > 900) { seen = {}; seenCount = 0; }
      }
      if (onmsg) onmsg(msg);
    }
    function applyOneParticipant(id, d, full) {
      if (!d || typeof d !== 'object') return;
      var merged = {}, k;
      if (!full && partCache[id]) { for (k in partCache[id]) merged[k] = partCache[id][k]; }
      for (k in d) merged[k] = d[k];
      partCache[id] = merged;
      emit({ kind: 'STATE', from: id, id: id, ts: merged.ts || 0, state: merged, mid: 'st-' + id + '-' + (merged.ts || 0) });
    }
    function applyOneCmd(key, d) {
      if (!d || typeof d !== 'object' || !d.cmd) return;
      emit({ kind: 'CMD', from: 'host', mid: 'cmd-' + key, ts: d.ts || 0, cmd: d.cmd, module: d.module || null, id: d.id || null });
    }
    function applyPath(path, data) {
      path = String(path || '/');
      if (path === '/' || path === '') {
        if (data && typeof data === 'object') {
          var ps = data.participants || {};
          for (var gone in partCache) { if (!ps[gone]) delete partCache[gone]; }
          for (var id in ps) applyOneParticipant(id, ps[id], true);
          if (data.spotlight) emit({ kind: 'SPOTLIGHT', from: 'host', id: data.spotlight.id || null, ts: data.spotlight.ts || 0, mid: 'sp-' + (data.spotlight.ts || 0) + '-' + (data.spotlight.id || 'none') });
          var cm = data.cmd || {};
          for (var k in cm) applyOneCmd(k, cm[k]);
          if (data.host) emit({ kind: 'HOST', from: 'host', ts: data.host.ts || 0, mid: 'host-' + (data.host.ts || 0) });
        }
        return;
      }
      var m = path.match(/^\/participants\/([^\/]+)$/);
      if (m) { applyOneParticipant(decodeURIComponent(m[1]), data, false); return; }
      if (/^\/participants\/[^\/]+\//.test(path)) {
        var pm = path.match(/^\/participants\/([^\/]+)\/([^\/]+)$/);
        if (pm) {
          var pid = decodeURIComponent(pm[1]);
          if (!partCache[pid]) partCache[pid] = {};
          partCache[pid][pm[2]] = data;
          applyOneParticipant(pid, {}, false);
        }
        return;
      }
      if (/^\/spotlight$/.test(path)) {
        if (data) emit({ kind: 'SPOTLIGHT', from: 'host', id: data.id || null, ts: data.ts || 0, mid: 'sp-' + (data.ts || 0) + '-' + (data.id || 'none') });
        else emit({ kind: 'SPOTLIGHT', from: 'host', id: null, ts: Date.now(), mid: 'sp-none-' + Date.now() });
        return;
      }
      var mc = path.match(/^\/cmd\/([^\/]+)$/);
      if (mc) { applyOneCmd(decodeURIComponent(mc[1]), data); return; }
      if (/^\/host$/.test(path)) { if (data) emit({ kind: 'HOST', from: 'host', ts: data.ts || 0, mid: 'host-' + (data.ts || 0) }); return; }
    }
    function handleSse(ev) {
      var d; try { d = JSON.parse(ev.data); } catch (e) { return; }
      if (!d) return;
      connectedFlag = true;
      applyPath(d.path || '/', d.data);
    }
    function startPoll() {
      if (pollTimer || closed) return;
      var pollOnce = function () {
        fetch(url(''), { cache: 'no-store' })
          .then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
          .then(function (data) { connectedFlag = true; applyPath('/', data); })
          .catch(function () { connectedFlag = false; });
      };
      pollOnce();
      pollTimer = setInterval(pollOnce, 1500);
    }
    function startSse() {
      if (typeof EventSource === 'undefined') { startPoll(); return; }
      try {
        es = new EventSource(url(''));
        es.addEventListener('put', handleSse);
        es.addEventListener('patch', handleSse);
        es.onopen = function () { connectedFlag = true; if (pollTimer) { clearInterval(pollTimer); pollTimer = null; } };
        es.onerror = function () { connectedFlag = false; if (!pollTimer) startPoll(); };
      } catch (e) { startPoll(); }
    }
    function sendJson(sub, method, body) {
      try {
        fetch(url(sub), { method: method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) })
          .then(function (r) { if (r.ok) connectedFlag = true; })
          .catch(function () { connectedFlag = false; });
      } catch (e) {}
    }
    return {
      mode: 'firebase',
      start: function () { if (db) startSse(); },
      on: function (fn) { onmsg = fn; },
      send: function (msg) {
        if (closed || !db || !msg) return;
        if (msg.kind === 'STATE') sendJson('participants/' + encodeURIComponent(selfId), 'PATCH', msg.state || {});
        else if (msg.kind === 'CMD') sendJson('cmd', 'POST', { cmd: msg.cmd, module: msg.module || null, id: msg.id || null, ts: msg.ts || Date.now() });
        else if (msg.kind === 'SPOTLIGHT') sendJson('spotlight', 'PUT', { id: msg.id || null, ts: msg.ts || Date.now() });
        else if (msg.kind === 'HOST') sendJson('host', 'PUT', { ts: msg.ts || Date.now() });
      },
      close: function () { closed = true; try { if (es) es.close(); } catch (e) {} if (pollTimer) { clearInterval(pollTimer); pollTimer = null; } },
      connected: function () { return connectedFlag; }
    };
  }

  function openRoom(room, opts) {
    opts = opts || {};
    var selfId = opts.selfId || getTabId();
    var cfg = opts.config ? cleanConfig(opts.config) : null;
    var t = cfg ? createFirebaseTransport(room, selfId, cfg) : createLocalTransport(room, selfId);
    var subs = [];
    t.on(function (msg) { for (var i = 0; i < subs.length; i++) { try { subs[i](msg); } catch (e) {} } });
    if (t.start) t.start();
    return {
      room: room, mode: t.mode, selfId: selfId, config: cfg,
      send: function (msg) { msg = msg || {}; msg.from = msg.from || selfId; t.send(msg); },
      on: function (fn) { subs.push(fn); },
      close: function () { try { t.close(); } catch (e) {} },
      connected: function () { return t.connected ? t.connected() : true; }
    };
  }

  /* ==========================================================================
     PARTICIPANT ADAPTERS (DOM-driven: works with every tool unmodified JS)
     ========================================================================== */
  function qs(sel) { try { return document.querySelector(sel); } catch (e) { return null; } }
  function elTxt(el) { return el ? String(el.textContent || '').replace(/\s+/g, ' ').trim() : ''; }
  function isShown(el) {
    if (!el) return false;
    if (el.hidden) return false;
    try { var cs = window.getComputedStyle(el); if (cs.display === 'none' || cs.visibility === 'hidden') return false; } catch (e) {}
    return true;
  }
  function clickSel(sel) {
    var el = typeof sel === 'string' ? qs(sel) : sel;
    if (!el || el.disabled) return false;
    try { el.click(); return true; } catch (e) { return false; }
  }
  function readTranscript() {
    var box = qs('#liveTranscript'); if (!box) return { f: '', i: '' };
    return { f: elTxt(box.querySelector('.lt-final')), i: elTxt(box.querySelector('.lt-interim')) };
  }
  function ltLive() { var b = qs('#liveTranscript'); return !!(b && b.classList.contains('is-live')); }
  function nextChip(containerSel, chipSel) {
    var c = qs(containerSel); if (!c) return false;
    var chips = c.querySelectorAll(chipSel || 'button');
    if (!chips.length) return false;
    var idx = 0;
    for (var i = 0; i < chips.length; i++) { if (chips[i].classList.contains('active') || chips[i].getAttribute('aria-pressed') === 'true') { idx = i; break; } }
    return clickSel(chips[(idx + 1) % chips.length]);
  }

  var ADAPTERS = {
    'press-qa': {
      question: function () { return clip(elTxt(qs('#qText')), 260); },
      status: function () {
        if (ltLive()) return 'live';
        if (elTxt(qs('#startBtnLabel')).indexOf('■') >= 0) return 'live';
        if (isShown(qs('#resultCard'))) return 'done';
        return 'waiting';
      },
      metrics: function () { return { timerSec: parseTime(elTxt(qs('#ringNum'))), score: parseNum(elTxt(qs('#liveScore'))) }; },
      exec: function (cmd) {
        if (cmd === 'START') { if (elTxt(qs('#startBtnLabel')).indexOf('■') < 0) return clickSel('#startBtn'); return false; }
        if (cmd === 'STOP') { if (elTxt(qs('#startBtnLabel')).indexOf('■') >= 0) return clickSel('#startBtn'); return false; }
        if (cmd === 'NEXT') return clickSel('#nextBtn');
        return false;
      }
    },
    'audit-defense': {
      question: function () { return clip(elTxt(qs('#roundQ')), 260); },
      status: function () {
        if (ltLive()) return 'live';
        if (elTxt(qs('#answerBtn')).indexOf('■') >= 0) return 'live';
        if (isShown(qs('#roundResultCard')) || isShown(qs('#finalCard'))) return 'done';
        return 'waiting';
      },
      metrics: function () { return { timerSec: parseTime(elTxt(qs('#hearingTime'))), score: parseNum(elTxt(qs('#roundScore'))) }; },
      exec: function (cmd) {
        if (cmd === 'START') {
          var sr = qs('#startRoundBtn'); if (isShown(sr)) return clickSel(sr);
          var ab = qs('#answerBtn'); if (isShown(ab) && elTxt(ab).indexOf('■') < 0) return clickSel(ab);
          return false;
        }
        if (cmd === 'STOP') {
          var ab2 = qs('#answerBtn'); if (isShown(ab2) && elTxt(ab2).indexOf('■') >= 0) return clickSel(ab2);
          var sb = qs('#submitBtn'); if (isShown(sb)) return clickSel(sb);
          return false;
        }
        if (cmd === 'NEXT') {
          var nr = qs('#nextRoundBtn'); if (isShown(nr)) return clickSel(nr);
          var sr2 = qs('#startRoundBtn'); if (isShown(sr2)) return clickSel(sr2);
          return nextChip('#scenarioGrid', 'button');
        }
        if (cmd === 'RESET') return nextChip('#scenarioGrid', 'button');
        return false;
      }
    },
    'policy-pitch': {
      question: function () { return clip(elTxt(qs('#denseText')), 260); },
      status: function () {
        if (ltLive()) return 'live';
        if (elTxt(qs('#pitchStartBtn')).indexOf('■') >= 0) return 'live';
        if (isShown(qs('#resultCard'))) return 'done';
        return 'waiting';
      },
      metrics: function () { return { timerSec: parseTime(elTxt(qs('#pitchTime'))), score: parseNum(elTxt(qs('#liveScore'))) }; },
      exec: function (cmd) {
        if (cmd === 'START') { if (elTxt(qs('#pitchStartBtn')).indexOf('■') < 0) return clickSel('#pitchStartBtn'); return false; }
        if (cmd === 'STOP') { if (elTxt(qs('#pitchStartBtn')).indexOf('■') >= 0) return clickSel('#pitchStartBtn'); return false; }
        if (cmd === 'NEXT') return nextChip('#policyChips', 'button');
        return false;
      }
    },
    'crisis-radar': {
      question: function () { return clip(elTxt(qs('#caseContext')), 260); },
      status: function () {
        if (ltLive()) return 'live';
        if (elTxt(qs('#talkBtn')).indexOf('■') >= 0) return 'live';
        if (isShown(qs('#resultCard'))) return 'done';
        return 'waiting';
      },
      metrics: function () { return { timerSec: parseTime(elTxt(qs('#radarTime'))), score: parseNum(elTxt(qs('#trustIndex'))) }; },
      exec: function (cmd) {
        if (cmd === 'START') { if (elTxt(qs('#talkBtn')).indexOf('■') < 0) return clickSel('#talkBtn'); return false; }
        if (cmd === 'STOP') { if (elTxt(qs('#talkBtn')).indexOf('■') >= 0) return clickSel('#talkBtn'); return clickSel('#scanBtn'); }
        if (cmd === 'NEXT') return nextChip('#caseGrid', 'button');
        if (cmd === 'RESET') return clickSel('#clearBtn');
        return false;
      }
    },
    'anchor-match': {
      question: function () { return clip(elTxt(qs('#passageText')), 260); },
      status: function () {
        if (elTxt(qs('#recBtnLabel')) === '낭독 끝내기') return 'live';
        if (isShown(qs('#resultCard'))) return 'done';
        return 'waiting';
      },
      metrics: function () { return { timerSec: parseTime(elTxt(qs('#recTime'))), score: parseNum(elTxt(qs('#matchScore'))) }; },
      exec: function (cmd) {
        if (cmd === 'START') { if (elTxt(qs('#recBtnLabel')) !== '낭독 끝내기') return clickSel('#recBtn'); return false; }
        if (cmd === 'STOP') { if (elTxt(qs('#recBtnLabel')) === '낭독 끝내기') return clickSel('#recBtn'); return false; }
        if (cmd === 'NEXT') return nextChip('#passageChips', 'button');
        if (cmd === 'RESET') return clickSel('#resetBtn');
        return false;
      }
    },
    'diction': {
      question: function () { return clip(elTxt(qs('#battleSentence')), 260); },
      status: function () {
        if (isShown(qs('#viewFinal')) || isShown(qs('#viewStageDone'))) return 'done';
        if (isShown(qs('#viewBattle'))) return isShown(qs('#feedback')) ? 'done' : 'live';
        return 'waiting';
      },
      metrics: function () {
        return { timerSec: parseTime(elTxt(qs('#stageTimer'))), score: isShown(qs('#viewFinal')) ? parseNum(elTxt(qs('#finalScore'))) : null };
      },
      exec: function (cmd) {
        if (cmd === 'START') {
          if (isShown(qs('#viewHome'))) return clickSel('#startBattleBtn');
          if (isShown(qs('#viewStageIntro'))) return clickSel('#stageGoBtn');
          return false;
        }
        if (cmd === 'STOP') { if (isShown(qs('#viewBattle')) && isShown(qs('#finishSentenceBtn'))) return clickSel('#finishSentenceBtn'); return false; }
        if (cmd === 'NEXT') {
          if (isShown(qs('#nextSentenceBtn'))) return clickSel('#nextSentenceBtn');
          if (isShown(qs('#stageNextBtn'))) return clickSel('#stageNextBtn');
          if (isShown(qs('#viewStageIntro'))) return clickSel('#stageGoBtn');
          return false;
        }
        return false;
      }
    },
    'longtone': {
      question: function () { return '롱톤 버티기 — 한 호흡을 최대한 길고 안정되게'; },
      status: function () {
        if (isShown(qs('#resultCard'))) return 'done';
        var mb = elTxt(qs('#mainBtn'));
        if (mb.indexOf('■') >= 0 || mb.indexOf('취소') >= 0) return 'live';
        return 'waiting';
      },
      metrics: function () { return { timerSec: parseTime(elTxt(qs('#timerDisplay'))), score: null }; },
      exec: function (cmd) {
        if (cmd === 'START') { var mb = elTxt(qs('#mainBtn')); if (mb.indexOf('■') < 0 && mb.indexOf('취소') < 0) return clickSel('#mainBtn'); return false; }
        if (cmd === 'STOP') { var mb2 = elTxt(qs('#mainBtn')); if (mb2.indexOf('■') >= 0 || mb2.indexOf('취소') >= 0) return clickSel('#mainBtn'); return false; }
        return false;
      }
    },
    'pace-meter': {
      question: function () { return clip(elTxt(qs('#scriptBox')), 260); },
      status: function () {
        if (isShown(qs('#resultCard'))) return 'done';
        if (elTxt(qs('#mainBtn')).indexOf('■') >= 0) return 'live';
        return 'waiting';
      },
      metrics: function () { return { timerSec: parseTime(elTxt(qs('#liveTime'))), score: null }; },
      exec: function (cmd) {
        if (cmd === 'START') { if (elTxt(qs('#mainBtn')).indexOf('■') < 0) return clickSel('#mainBtn'); return false; }
        if (cmd === 'STOP') { if (elTxt(qs('#mainBtn')).indexOf('■') >= 0) return clickSel('#mainBtn'); return false; }
        if (cmd === 'NEXT') return clickSel('#shuffleBtn');
        return false;
      }
    },
    'index': {
      question: function () {
        var pb = qs('#progressBar');
        var prog = pb ? parseFloat(pb.style.width) : NaN;
        var base = '숨결 배달부 — “후~” 불어 열기구를 띄우는 호흡 미로';
        if (isFinite(prog) && prog > 0) return '숨결 배달부 · 미로 진행 ' + Math.max(0, Math.min(100, Math.round(prog))) + '%';
        return base;
      },
      status: function () {
        var so = qs('#startOverlay'), ro = qs('#resultOverlay');
        if (ro && !ro.classList.contains('hidden')) return 'done';
        if (so && so.classList.contains('hidden')) return 'live';
        return 'waiting';
      },
      metrics: function () {
        var ro = qs('#resultOverlay'), hud = qs('#hud');
        var score = null;
        if (ro && !ro.classList.contains('hidden')) score = parseNum(elTxt(qs('#resultScore')));   /* 최종 안전도 % */
        else if (hud && !hud.classList.contains('hidden')) score = parseNum(elTxt(qs('#safetyVal'))); /* 실시간 안전도 % */
        return { timerSec: parseTime(elTxt(qs('#timeVal'))), score: score };
      },
      exec: function (cmd) {
        if (cmd === 'START') { var so = qs('#startOverlay'); if (so && !so.classList.contains('hidden')) return clickSel('#startBtn'); return false; }
        if (cmd === 'STOP') return clickSel('#quitBtn');
        return false;
      }
    }
  };

  function readState(slug) {
    var a = ADAPTERS[slug] || {};
    var tr = readTranscript();
    var m = a.metrics ? a.metrics() : {};
    var name = '';
    try { name = (localStorage.getItem('speech_player_name') || '').trim(); } catch (e) {}
    if (!name) { var pn = qs('#playerName'); if (pn && pn.value) name = String(pn.value).trim(); }
    return {
      module: slug,
      name: name || '연사',
      status: a.status ? a.status() : 'waiting',
      question: (function () { var q = a.question ? a.question() : ''; return (q && q.replace(/[.…·\s]/g, '').length > 1) ? q : ''; })(),
      transcriptFinal: tr.f,
      transcriptInterim: tr.i,
      score: m.score === undefined ? null : m.score,
      timerSec: m.timerSec === undefined ? null : m.timerSec
    };
  }

  /* ---------- mic RMS probe: real analyser on non-SR tools, activity energy on SR tools ---------- */
  function createRmsProbe() {
    var ac = null, an = null, buf = null, failed = false, srcStream = null;
    function ensure(s) {
      if (an && srcStream === s) {
        if (ac && ac.state === 'suspended') { try { ac.resume(); } catch (e) {} }
        return true;
      }
      if (failed) return false;
      try {
        var AC = global.AudioContext || global.webkitAudioContext;
        if (!AC) { failed = true; return false; }
        if (!ac) ac = new AC();
        if (ac.state === 'suspended') { try { ac.resume(); } catch (e) {} }
        var src = ac.createMediaStreamSource(s);
        an = ac.createAnalyser(); an.fftSize = 512;
        src.connect(an);
        buf = new Uint8Array(an.fftSize);
        srcStream = s;
        return true;
      } catch (e) { failed = true; an = null; buf = null; srcStream = null; return false; }
    }
    return function measure(live, sinceTextMs) {
      /* 1) The page's own meter (e.g. 숨결 배달부 #gaugeFill, MicLevel) already reads the one
         MediaStream source; Chromium feeds a stream track to a single analyser, so reuse it. */
      var gf = qs('#gaugeFill');
      if (gf && gf.style && gf.style.width && isShown(gf)) {
        var wv = parseFloat(gf.style.width);
        if (isFinite(wv)) return Math.max(0, Math.min(100, Math.round(wv)));
      }
      var ML = global.MicLevel;
      if (ML && typeof ML.level === 'function') {
        try { if (!ML.isActive || ML.isActive()) { var lv = Number(ML.level()) || 0; return Math.max(0, Math.min(100, Math.round(lv * 100 * 3.2))); } } catch (e) {}
      }
      /* 2) mic may be granted later (e.g. 숨결 배달부 grants it on Start) — wait for the stream instead of failing once */
      var stream = global.__sharedMicStream;
      if (stream && ensure(stream)) {
        try {
          an.getByteTimeDomainData(buf);
          var sum = 0;
          for (var i = 0; i < buf.length; i++) { var d = (buf[i] - 128) / 128; sum += d * d; }
          var rms = Math.sqrt(sum / buf.length);
          return Math.max(0, Math.min(100, Math.round(rms * 100 * 3.2)));
        } catch (e) { failed = true; an = null; buf = null; srcStream = null; }
      }
      if (!live) return 0;
      /* SR tools hold no gUM stream: derive a smooth activity level from recognition events */
      var decay = Math.max(0, 1 - sinceTextMs / 1300);
      var wob = 0.55 + 0.45 * Math.abs(Math.sin(Date.now() / 130));
      return Math.round(Math.max(6, Math.min(100, (28 + 62 * decay) * wob)));
    };
  }

  /* ---------- participant UI ---------- */
  function injectParticipantCss() {
    if (document.getElementById('lsCss')) return;
    var st = document.createElement('style');
    st.id = 'lsCss';
    st.textContent =
      '.ls-chip{display:inline-flex;align-items:center;gap:6px;min-height:30px;padding:0 10px;border-radius:999px;' +
      'font-family:"JetBrains Mono",ui-monospace,Menlo,Consolas,monospace;font-size:10.5px;font-weight:700;letter-spacing:.04em;' +
      'color:#E6CFA2;background:rgba(201,169,110,.13);border:1px solid rgba(201,169,110,.36);white-space:nowrap;box-sizing:border-box;' +
      'box-shadow:inset 0 1px 0 rgba(255,255,255,.08);}' +
      '.ls-chip i{width:6px;height:6px;border-radius:50%;background:#C9A96E;box-shadow:0 0 8px #C9A96E;flex:0 0 auto;}' +
      '.ls-chip.live{border-color:rgba(16,185,129,.5);color:#9df3d5;background:rgba(16,185,129,.14);}' +
      '.ls-chip.live i{background:#10B981;box-shadow:0 0 8px #10B981;animation:lsBlink 1.5s ease-in-out infinite;}' +
      '.ls-chip.onair{border-color:rgba(229,62,62,.6);color:#ffd7dc;background:rgba(229,62,62,.18);}' +
      '.ls-chip.onair i{background:#E53E3E;box-shadow:0 0 10px #E53E3E;animation:lsBlink .9s ease-in-out infinite;}' +
      '.ls-chip-fixed{position:fixed;left:50%;transform:translateX(-50%);bottom:max(12px,env(safe-area-inset-bottom));z-index:76;}' +
      /* 숨결 배달부: 하단 호흡 게이지가 떠 있는 동안에는 ROOM 칩과 겹치지 않게 게이지를 살짝 올림 */
      'body:has(#lsChip.ls-chip-fixed) #controlsBar{bottom:calc(max(12px, env(safe-area-inset-bottom)) + 38px) !important;}' +
      '@keyframes lsBlink{0%,100%{opacity:1}50%{opacity:.3}}' +
      '@media (max-width:540px){.ls-chip .ls-s{display:none}}' +
      '.ls-switch{position:fixed;left:50%;top:max(10px,env(safe-area-inset-top));transform:translateX(-50%);z-index:96;display:flex;align-items:center;gap:10px;' +
      'max-width:calc(100vw - 20px);padding:10px 12px 10px 16px;border-radius:16px;font-family:"Pretendard Variable",Pretendard,-apple-system,sans-serif;' +
      'font-size:13.5px;font-weight:800;color:#F3E5C8;background:linear-gradient(160deg,rgba(18,28,54,.97),rgba(8,13,27,.98));' +
      'border:1px solid rgba(201,169,110,.55);box-shadow:0 20px 44px -16px rgba(0,0,0,.9),inset 0 1px 0 rgba(255,255,255,.12);}' +
      '.ls-switch-t{min-width:0;line-height:1.35;word-break:keep-all;}' +
      '.ls-switch-go{flex:0 0 auto;display:inline-flex;align-items:center;min-height:38px;padding:0 14px;border-radius:999px;text-decoration:none;' +
      'color:#1d1304;font-weight:800;font-size:13px;background:linear-gradient(135deg,#E6CFA2,#C9A96E 58%,#A48449);}' +
      '.ls-switch-x{flex:0 0 auto;appearance:none;min-height:38px;padding:0 10px;border-radius:999px;border:1px solid rgba(220,225,238,.22);' +
      'background:rgba(255,255,255,.04);color:#B6C0D6;font-size:12px;font-weight:800;cursor:pointer;}';
    (document.head || document.documentElement).appendChild(st);
  }

  function bootParticipant() {
    var Q = parseQuery();
    var room = parseRoom(Q.room);
    if (!room) return;                       /* strictly opt-in: no ?room → zero activity */
    var slug = moduleFromPath();
    if (!slug || !ADAPTERS[slug]) return;    /* hub, review, host, spotlight … : ignore */
    if (global.__lsParticipantBooted) return;
    global.__lsParticipantBooted = true;

    var selfId = getTabId();
    var config = resolveConfig(Q);
    var roomObj = openRoom(room, { selfId: selfId, config: config });
    var bootTs = Date.now();
    var ad = ADAPTERS[slug];

    injectParticipantCss();
    var chip = document.createElement('span');
    chip.id = 'lsChip';
    chip.className = 'ls-chip';
    chip.setAttribute('data-mode', roomObj.mode);
    var chipDot = document.createElement('i');
    var chipT = document.createElement('span'); chipT.className = 'ls-t'; chipT.textContent = 'ROOM ' + room;
    var chipS = document.createElement('span'); chipS.className = 'ls-s'; chipS.textContent = ' · 연결됨';
    chip.appendChild(chipDot); chip.appendChild(chipT); chip.appendChild(chipS);
    var spotOn = false;
    function paintChip() {
      chip.classList.toggle('onair', spotOn);
      chipS.textContent = spotOn ? ' · 송출 중' : ' · 연결됨';
      chip.title = roomObj.mode === 'firebase' ? 'FIREBASE LIVE · 다중 기기 실시간' : 'LOCAL DEMO · 같은 기기 탭 동기화';
    }
    paintChip();
    var right = qs('.topbar-right');
    if (right && window.innerWidth >= 720) {
      right.insertBefore(chip, right.firstChild);
    } else {
      chip.classList.add('ls-chip-fixed');
      document.body.appendChild(chip);
    }

    function showSwitchBar(target) {
      if (!MODULE_BY_SLUG[target] || target === slug) return;
      var info = MODULE_BY_SLUG[target];
      var old = document.getElementById('lsSwitch'); if (old) old.parentNode.removeChild(old);
      var bar = document.createElement('div');
      bar.id = 'lsSwitch'; bar.className = 'ls-switch'; bar.setAttribute('role', 'status');
      var t = document.createElement('span'); t.className = 'ls-switch-t';
      t.textContent = '진행자가 다음 모듈로 이동했습니다 → ' + info.label;
      var link = document.createElement('a'); link.className = 'ls-switch-go'; link.id = 'lsSwitchGo';
      link.href = moduleRelHref(target, slug, room, config);
      link.textContent = '이동하기';
      var x = document.createElement('button'); x.type = 'button'; x.className = 'ls-switch-x'; x.textContent = '닫기';
      x.addEventListener('click', function () { if (bar.parentNode) bar.parentNode.removeChild(bar); });
      bar.appendChild(t); bar.appendChild(link); bar.appendChild(x);
      document.body.appendChild(bar);
    }

    var cmdsHandled = {};
    function handleCmd(msg) {
      var cmd = msg.cmd;
      if (!cmd) return;
      if (msg.ts && msg.ts < bootTs - 4000) return;      /* ignore replayed history (Firebase initial snapshot) */
      if (msg.mid) { if (cmdsHandled[msg.mid]) return; cmdsHandled[msg.mid] = 1; }
      if (cmd === 'SWITCH_MODULE') { if (msg.module) showSwitchBar(msg.module); return; }
      var handled = false;
      try { handled = ad.exec ? ad.exec(cmd, msg.module) : false; } catch (e) { handled = false; }
      if (!handled && cmd === 'RESET') { setTimeout(function () { try { location.reload(); } catch (e) {} }, 30); }
    }

    roomObj.on(function (msg) {
      if (!msg) return;
      if (msg.kind === 'CMD') handleCmd(msg);
      else if (msg.kind === 'SPOTLIGHT') { spotOn = !!(msg.id && msg.id === selfId); paintChip(); }
    });

    var rmsProbe = createRmsProbe();
    var lastSig = '', lastSentAt = 0, lastTextSig = '', lastTextChange = Date.now();
    var lastState = null;

    function tick() {
      var st = readState(slug);
      var now = Date.now();
      var tsig = st.transcriptFinal + '|' + st.transcriptInterim;
      if (tsig !== lastTextSig) { lastTextSig = tsig; lastTextChange = now; }
      st.rms = rmsProbe(st.status === 'live', now - lastTextChange);
      st.id = selfId; st.ts = now;
      lastState = st;
      var sig = [st.name, st.module, st.status, st.question, st.transcriptFinal, st.transcriptInterim, st.score, st.timerSec, Math.round(st.rms / 12)].join('\u0001');
      if (sig !== lastSig || now - lastSentAt > 2000) {
        lastSig = sig; lastSentAt = now;
        roomObj.send({ kind: 'STATE', state: st });
      }
    }
    tick();
    setInterval(tick, 250);

    global.LiveSync._participant = {
      room: room, id: selfId, module: slug, mode: roomObj.mode,
      get last() { return lastState; },
      showSwitch: showSwitchBar
    };
  }

  /* ---------- exports ---------- */
  global.LiveSync = {
    version: '1.0',
    MODULES: MODULES,
    MODULE_BY_SLUG: MODULE_BY_SLUG,
    ADAPTERS: ADAPTERS,
    genRoom: genRoom,
    genId: genId,
    getTabId: getTabId,
    parseQuery: parseQuery,
    parseRoom: parseRoom,
    parseNum: parseNum,
    parseTime: parseTime,
    clip: clip,
    esc: esc,
    moduleFromPath: moduleFromPath,
    DEFAULT_FIREBASE_CONFIG: DEFAULT_FIREBASE_CONFIG,
    normalizeDbUrl: normalizeDbUrl,
    cleanConfig: cleanConfig,
    getDefaultFirebaseConfig: getDefaultFirebaseConfig,
    isDefaultConfig: isDefaultConfig,
    getFirebaseConfig: getFirebaseConfig,
    saveFirebaseConfig: saveFirebaseConfig,
    clearFirebaseConfig: clearFirebaseConfig,
    encodeConfig: encodeConfig,
    decodeConfig: decodeConfig,
    resolveConfig: resolveConfig,
    testFirebase: testFirebase,
    suiteRoot: suiteRoot,
    joinUrl: joinUrl,
    moduleRelHref: moduleRelHref,
    openRoom: openRoom,
    readState: readState,
    _participant: null
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bootParticipant);
  else bootParticipant();
})(window);
