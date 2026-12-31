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

  /* ---------- module registry — the full 16-tool suite, hub number order (01~16) ---------- */
  /* label = 허브 카드 제목 · sub = 허브 카드 설명 · short = 관제판 칩용 축약 태그
     scoreLabel/suffix = 관제판 카드의 점수 표기(0~100 %인지, 점인지, dB인지, 초인지) */
  var MODULES = [
    { no: 1,  slug: 'index',         path: '',               short: '숨결 배달부',       label: '숨결 배달부',                 sub: '마이크에 “후~” 불어 열기구를 띄우는 정밀 호흡 제어 미로 트레이너', scoreLabel: '안전도', suffix: '%' },
    { no: 2,  slug: 'longtone',      path: 'longtone/',      short: '롱톤 타이머',       label: '롱톤 버티기 & 호흡 타이머',     sub: '‘아~’·‘스~’ 한 호흡의 유지 시간과 안정도를 정밀 측정', scoreLabel: '유지 시간', suffix: '초' },
    { no: 3,  slug: 'pace-meter',    path: 'pace-meter/',    short: '속말 온도계',       label: '속말·말투 온도계',             sub: '1분에 몇 글자로 말하는지, 끊김·생동감까지 아날로그 콘솔로 체크', scoreLabel: '황금속도', suffix: '점' },
    { no: 4,  slug: 'roulette',      path: 'roulette/',      short: '스피치 룰렛',       label: '1분 스피치 룰렛',               sub: '주제를 뽑아 30·60·90초 타이머로 바로 말하기 · 구조 힌트 포함', scoreLabel: '기록', suffix: '' },
    { no: 5,  slug: 'diction',       path: 'diction/',       short: '발음·명료도',       label: 'AI는 내 말을 잘 알아들을까?',   sub: '문장을 읽으면 자동 음성 채점(초록 패스·빨간 감점) · 표준 발음 힌트 · 기관별 문장 편집 포함', scoreLabel: '발음 점수', suffix: '점' },
    { no: 6,  slug: 'adlib-board',   path: 'adlib-board/',   short: '애드리브 보드',     label: '애드리브 보드',                 sub: '감정·상황·사물·반전 조건 키워드 뽑기 + 10초 즉흥 연결 타이머', scoreLabel: '기록', suffix: '' },
    { no: 7,  slug: 'review',        path: 'review/',        short: '복습 치트키',       label: '복습 1장 치트키',               sub: '3분 호흡 풀기 루틴 · 첫 5초 오프닝 체크리스트 · A4 한 장 인쇄', scoreLabel: '진행', suffix: '%' },
    { no: 8,  slug: 'press-qa',      path: 'press-qa/',      short: '기자회견 Q&A',      label: '60초 기자회견 압박 Q&A',        sub: '22개 날카로운 기자 질문 · 60초 방송 링 타이머 · 회피 표현까지 잡아내는 PREP 답변 분석', scoreLabel: '답변 점수', suffix: '점' },
    { no: 9,  slug: 'audit-defense', path: 'audit-defense/', short: '국정감사 디펜스',   label: '국정감사 3문장 디펜스',         sub: '4개 시나리오 × 3라운드 청문석 · 냉정도 온도계로 3문장 방어(인정→원인·수치→기한·책임) 완성', scoreLabel: '냉정도', suffix: '점' },
    { no: 10, slug: 'policy-pitch',  path: 'policy-pitch/',  short: '정책 브리핑',       label: '한 줄 정책 브리핑',             sub: '관청어 정책 원문을 15초 엘리베이터 피치 한 줄로 · 평이성 점수와 모범 리라이팅 2안 비교', scoreLabel: '평이성', suffix: '점' },
    { no: 11, slug: 'crisis-radar',  path: 'crisis-radar/',  short: '위기 레이더',       label: '위기 대응 말실수 레이더',       sub: '회전 스위프 5축 레이더로 책임 회피·감정 자극·수치 누락 포착 · 신뢰도 지수와 교체 문장', scoreLabel: '신뢰도', suffix: '점' },
    { no: 12, slug: 'anchor-match',  path: 'anchor-match/',  short: '앵커 파형',         label: 'AI 앵커 파형 매칭',             sub: 'AI 앵커 목표 파형 vs 내 목소리 실시간 파형 · 쉼 타이밍·강세 다이내믹·발화 시간 3지표', scoreLabel: '매칭', suffix: '점' },
    { no: 13, slug: 'hunter',        path: 'hunter/',        short: '원브레스 헌터',     label: '독침 쏘기 · 원브레스 헌터',     sub: '스마트폰 마이크에 “훗!” 불어 독침을 쏘아 표적을 맞히는 원브레스 호흡 게임', scoreLabel: '헌터 점수', suffix: '점' },
    { no: 14, slug: 'sail',          path: 'sail/',          short: '토끼와 거북이',     label: '토끼와 거북이',                 sub: '허밍 음높이로 토끼처럼 질주·거북이처럼 걷는 6레인 달리기 레이스 — 빨간·파란·노란 토끼와 거북이 6팀 · AI 대결·릴레이', scoreLabel: '진행', suffix: '%' },
    { no: 15, slug: 'db-call',       path: 'db-call/',       short: '보이스 dB',         label: '보이스 dB 스포트라이트',        sub: '실시간 dB 미터 창·3D 스포트라이트로 발성 세기를 측정 · 최고 피크 라운드 배틀', scoreLabel: '최고 dB', suffix: 'dB' },
    { no: 16, slug: 'puppy-call',    path: 'puppy-call/',    short: '유리창 깨기',       label: '유리창 깨기',                   sub: '원형 경기장에서 dB 70·80·90·100·120·150을 넘을 때마다 유리창 6장이 한 장씩 깨지는 게임 · 방 QR 실시간 멀티플레이', scoreLabel: '최고 dB', suffix: 'dB' }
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
          if (data.result && typeof data.result === 'object') emit({ kind: 'RESULT', from: 'host', ts: data.result.ts || 0, mid: 'res-' + (data.result.ts || 0) + '-' + (data.result.cleared ? 'clr' : ((data.result.winner && data.result.winner.id) || 'none')), result: data.result });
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
      if (/^\/result$/.test(path)) {
        if (data && typeof data === 'object') emit({ kind: 'RESULT', from: 'host', ts: data.ts || 0, mid: 'res-' + (data.ts || 0) + '-' + (data.cleared ? 'clr' : ((data.winner && data.winner.id) || 'none')), result: data });
        else emit({ kind: 'RESULT', from: 'host', ts: Date.now(), mid: 'res-clear-' + Date.now(), result: { cleared: true } });
        return;
      }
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
        fetch(url(sub), { method: method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body === undefined ? {} : body) })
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
        else if (msg.kind === 'RESULT') sendJson('result', 'PUT', msg.result ? msg.result : null);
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
      question: function () {
        var els = document.querySelectorAll('#teleprompterWords .eojeol-item > span:first-child');
        if (els && els.length) {
          var out = [];
          for (var i = 0; i < els.length; i++) out.push(String(els[i].textContent || '').trim());
          return clip(out.join(' '), 260);
        }
        return clip(elTxt(qs('#teleprompterWords')), 260);
      },
      status: function () {
        if (isShown(qs('#listenInd'))) return 'live';
        if (isShown(qs('#reportSection'))) return 'done';
        return 'waiting';
      },
      metrics: function () {
        var done = isShown(qs('#reportSection'));
        return { timerSec: parseTime(elTxt(qs('#timerReadout'))), score: done ? parseNum(elTxt(qs('#scoreValue'))) : null };
      },
      exec: function (cmd) {
        var mb = qs('#measureBtn');
        if (cmd === 'START') {
          if (isShown(qs('#listenInd'))) return false;
          if (mb && !mb.disabled && isShown(mb)) return clickSel(mb);
          return false;
        }
        if (cmd === 'STOP') {
          if (isShown(qs('#listenInd')) && mb) return clickSel(mb);
          if (mb && !mb.disabled && isShown(mb) && elTxt(mb).indexOf('수동 통과로 채점') >= 0) return clickSel(mb);
          return false;
        }
        if (cmd === 'NEXT') {
          if (isShown(qs('#postBtns')) && isShown(qs('#ctaNextBtn'))) return clickSel('#ctaNextBtn');
          if (isShown(qs('#nextFromReportBtn'))) return clickSel('#nextFromReportBtn');
          var nb = qs('#nextBtn');
          if (nb && !nb.disabled && isShown(nb)) return clickSel(nb);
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
      metrics: function () {
        var mb = elTxt(qs('#mainBtn'));
        var live = mb.indexOf('■') >= 0 || mb.indexOf('취소') >= 0;
        var done = isShown(qs('#resultCard'));
        var t = parseTime(elTxt(qs('#timerDisplay')));
        var score = done ? parseTime(elTxt(qs('#resDur'))) : (live ? t : null);
        return { timerSec: t, score: score };
      },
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
      metrics: function () {
        /* 속도 점수: 분당 290~350자(황금 속도) = 100점, 벗어난 정도 × 0.8점씩 감점(최저 0) */
        var done = isShown(qs('#resultCard'));
        var cpm = done ? parseNum(elTxt(qs('#resCpm'))) : null;
        var score = null;
        if (cpm !== null) {
          if (cpm >= 290 && cpm <= 350) score = 100;
          else score = Math.max(0, Math.round(100 - (cpm < 290 ? 290 - cpm : cpm - 350) * 0.8));
        }
        return { timerSec: parseTime(elTxt(qs('#liveTime'))), score: score };
      },
      detail: function () {
        if (!isShown(qs('#resultCard'))) return '';
        var v = elTxt(qs('#lightVerdict'));
        return v ? clip(v, 80) : '';
      },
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
    },
    /* ---- 04 1분 스피치 룰렛 — 주제 뽑기 + 30·60·90초 타이머 ---- */
    'roulette': {
      question: function () {
        var t = qs('#topicText');
        if (!t || !t.classList.contains('has')) return '';
        var box = qs('#topicBox');
        if (box && box.classList.contains('spinning')) return '';
        return clip(elTxt(t), 260);
      },
      status: function () {
        if (isShown(qs('#resultCard'))) return 'done';
        var t = elTxt(qs('#timerBtn'));
        if (t.indexOf('일시정지') >= 0) return 'live';
        if (t.indexOf('이어서') >= 0) return 'paused';
        return 'waiting';
      },
      metrics: function () { return { timerSec: parseNum(elTxt(qs('#timerDisplay'))), score: null }; },
      detail: function () {
        var c = qs('#topicCat');
        if (!c) return '';
        var s = elTxt(c);
        if (!s || s.indexOf('카테고리') >= 0 || s.indexOf('…') >= 0) return '';
        var box = qs('#topicBox');
        if (box && box.classList.contains('spinning')) return '';
        return '주제 분야 · ' + s;
      },
      exec: function (cmd) {
        var t = elTxt(qs('#timerBtn'));
        var box = qs('#topicBox');
        var spinning = !!(box && box.classList.contains('spinning'));
        var drawn = !!(qs('#topicText') && qs('#topicText').classList.contains('has')) && !spinning;
        if (cmd === 'START') {
          if (spinning) return false;
          if (!drawn) return clickSel('#drawBtn');                       /* 주제 먼저 뽑기 */
          if (t.indexOf('타이머 시작') >= 0 || t.indexOf('이어서') >= 0 || t.indexOf('다시 하기') >= 0) return clickSel('#timerBtn');
          return false;
        }
        if (cmd === 'STOP') {
          if (t.indexOf('일시정지') >= 0) return clickSel('#timerBtn');
          return false;
        }
        if (cmd === 'NEXT') return spinning ? false : clickSel('#drawBtn');  /* 다른 주제 뽑기 */
        if (cmd === 'RESET') return clickSel('#timerReset');
        return false;
      }
    },
    /* ---- 06 애드리브 보드 — 키워드 뽑기 + 10·30초 즉흥 말하기 타이머 ---- */
    'adlib-board': {
      question: function () {
        var kw = qs('#kwText');
        if (!kw || !kw.classList.contains('has')) return '';
        var st = qs('#kwStage');
        if (st && st.classList.contains('spinning')) return '';
        return clip(elTxt(kw), 260);
      },
      status: function () {
        if (isShown(qs('#resultCard'))) return 'done';
        if (elTxt(qs('#tmBtn')).indexOf('끝내기') >= 0) return 'live';
        return 'waiting';
      },
      metrics: function () { return { timerSec: parseNum(elTxt(qs('#tmDisplay'))), score: null }; },
      detail: function () {
        var kw = qs('#kwText');
        if (!kw || !kw.classList.contains('has')) return '';
        var st = qs('#kwStage');
        if (st && st.classList.contains('spinning')) return '';
        var c = elTxt(qs('#kwCat'));
        return (c && c.indexOf('…') < 0) ? ('키워드 분야 · ' + c) : '';
      },
      exec: function (cmd) {
        var bt = elTxt(qs('#tmBtn'));
        var kw = qs('#kwText');
        var stage = qs('#kwStage');
        var spinning = !!(stage && stage.classList.contains('spinning'));
        var drawn = !!(kw && kw.classList.contains('has')) && !spinning;
        var timerShown = isShown(qs('#panelTimer'));
        if (cmd === 'START') {
          if (spinning) return false;
          if (!drawn) return clickSel(timerShown ? '#tmDrawBtn' : '#drawBtn');     /* 키워드 먼저 뽑기 */
          if (bt.indexOf('시작') >= 0) {
            if (!timerShown) clickSel('#tabTimer');
            return clickSel('#tmBtn');
          }
          return false;
        }
        if (cmd === 'STOP') {
          if (bt.indexOf('끝내기') >= 0) return clickSel('#tmBtn');
          return false;
        }
        if (cmd === 'NEXT') return clickSel(timerShown ? '#tmDrawBtn' : '#drawBtn');
        if (cmd === 'RESET') return clickSel('#tmReset');
        return false;
      }
    },
    /* ---- 07 복습 1장 치트키 — 5항목 오프닝 체크리스트 진행률 ---- */
    'review': {
      question: function () { return '복습 1장 치트키 — ' + (elTxt(qs('#ringTitle')) || '오프닝 체크리스트'); },
      status: function () {
        var n = parseNum(elTxt(qs('#ringNow')));
        if (n === null) return 'waiting';
        if (n >= 5) return 'done';
        return n > 0 ? 'live' : 'waiting';
      },
      metrics: function () {
        var n = parseNum(elTxt(qs('#ringNow')));
        return { timerSec: null, score: n === null ? null : Math.round(Math.max(0, Math.min(5, n)) / 5 * 100) };
      },
      detail: function () { var n = parseNum(elTxt(qs('#ringNow'))); return n === null ? '' : (n + ' / 5 항목 체크'); },
      exec: function (cmd) {
        if (cmd === 'RESET') return clickSel('#resetChecks');
        return false;
      }
    },
    /* ---- 13 원브레스 헌터 — 60초 헌팅 점수·최고 연타 ---- */
    'hunter': {
      question: function () {
        var st = hunterState();
        var m = st ? st.mode : 'onebreath';
        if (m === 'hunt60') return '원브레스 헌터 · 60초 헌팅 — 콤보 배율로 최고 점수 도전';
        if (m === 'practice') return '원브레스 헌터 · 자유 호흡연습 — 초당 훗(PPS) 리듬';
        return '원브레스 헌터 · 한 호흡 10연타 챌린지';
      },
      status: function () {
        var sm = qs('#start-modal'), sum = qs('#summary-modal');
        if (sm && !sm.classList.contains('hidden')) return 'waiting';
        if (sum && !sum.classList.contains('hidden')) return 'done';
        var st = hunterState();
        if (st && st.started) return 'live';
        return (sm === null && st && st.started) ? 'live' : 'waiting';
      },
      metrics: function () {
        var st = hunterState();
        var timerSec = null;
        if (st && st.mode === 'hunt60' && st.started) timerSec = parseNum(elTxt(qs('#left-val')));
        return { timerSec: timerSec, score: (st && st.started) ? Math.round(Number(st.score) || 0) : null };
      },
      detail: function () {
        var st = hunterState();
        if (!st || !st.started) return '';
        return '처치 ' + (st.totalKills || 0) + ' · 최고 연타 ' + (st.bestPuffStreak || 0);
      },
      exec: function (cmd) {
        var sm = qs('#start-modal'), sum = qs('#summary-modal');
        if (cmd === 'START') {
          if (sum && !sum.classList.contains('hidden')) return clickSel('#btn-retry-60');
          if (sm && !sm.classList.contains('hidden')) return clickSel('#btn-start-mic');
          return false;
        }
        if (cmd === 'RESET') return clickSel('#btn-reset');
        return false;
      }
    },
    /* ---- 14 토끼와 거북이 — 진행률(%) · 6레인 순위 · 남은 시간 ---- */
    'sail': {
      question: function () {
        var st = sailState();
        if (!st) return '토끼와 거북이';
        if (st.mode === 'relay') return '토끼와 거북이 릴레이 — ' + (st.relay.activeIndex + 1) + ' / ' + st.relay.count + '번째 주자';
        return '토끼와 거북이 — ' + st.goal + 'm · ' + st.timeLimit + '초 제한 (6레인 · AI 5팀 대결)';
      },
      status: function () {
        var st = sailState();
        if (!st) return 'waiting';
        if (st.phase === 'finished') return 'done';
        if (st.phase === 'racing' || st.phase === 'countdown' || st.phase === 'requesting') return 'live';
        return 'waiting';
      },
      metrics: function () {
        var st = sailState();
        if (!st) return { timerSec: null, score: null };
        var active = (st.phase === 'racing' || st.phase === 'finished');
        var p = st.player;
        return {
          timerSec: st.phase === 'racing' ? Math.max(0, Math.round((st.timeLimit - st.raceTime) * 10) / 10) : null,
          score: (active && p) ? Math.round(Math.max(0, Math.min(100, p.prog / st.goal * 100))) : null
        };
      },
      detail: function () {
        var st = sailState();
        if (!st || !st.player) return '';
        if (st.phase !== 'racing' && st.phase !== 'finished') return '';
        var boats = (st.boats || []).slice().sort(function (a, b) {
          var af = !!(a.finished && a.finishTime != null), bf = !!(b.finished && b.finishTime != null);
          if (af && bf) return a.finishTime - b.finishTime;
          if (af !== bf) return af ? -1 : 1;
          return b.prog - a.prog;
        });
        var rank = 1;
        for (var i = 0; i < boats.length; i++) { if (boats[i].isPlayer) { rank = i + 1; break; } }
        var p = st.player;
        return rank + '위 · ' + Math.round(p.prog) + 'm' + (p.finished && p.finishTime != null ? (' · ' + Number(p.finishTime).toFixed(1) + 's') : '');
      },
      exec: function (cmd) {
        var st = sailState();
        if (!st) return false;
        if (cmd === 'START') {
          if (st.phase === 'idle') return clickSel('#btn-start');
          if (st.phase === 'finished') { var ag = qs('#btn-again'); if (ag && !ag.hidden) return clickSel(ag); }
          return false;
        }
        if (cmd === 'NEXT') { var ag2 = qs('#btn-again'); if (ag2 && !ag2.hidden) return clickSel(ag2); return false; }
        if (cmd === 'RESET') return clickSel('#btn-reset');
        return false;
      }
    },
    /* ---- 15 보이스 dB 스포트라이트 — 실시간 dB · 최고 피크 ---- */
    'db-call': {
      question: function () {
        var st = dbCallState();
        if (st && st.mode === 'battle') return '보이스 dB 스포트라이트 — 3초 콜 라운드 배틀';
        return '보이스 dB 스포트라이트 — 최고 피크 도전';
      },
      status: function () {
        var st = dbCallState();
        if (!st) return 'waiting';
        if (st.running) return 'live';
        if (isShown(qs('#resultCard'))) return 'done';
        if (st.mode === 'battle' && (st.players || []).some(function (p) { return p.peak !== null && p.peak !== undefined; })) return 'done';
        return 'waiting';
      },
      metrics: function () {
        var st = dbCallState();
        if (!st) return { timerSec: null, score: null };
        var score = null;
        if (st.running) score = Math.round((Number(st.peak) || 0) * 10) / 10;
        else if (st.lastResult && isShown(qs('#resultCard'))) score = Math.round(Number(st.lastResult.peak) * 10) / 10;
        else if (st.mode === 'battle') {
          var best = null;
          for (var i = 0; i < (st.players || []).length; i++) {
            var pl = st.players[i];
            if (pl.peak === null || pl.peak === undefined) continue;
            if (!best || (pl.ts || 0) >= (best.ts || 0)) best = pl;
          }
          if (best) score = Math.round(Number(best.peak) * 10) / 10;
        }
        return { timerSec: st.running ? parseNum(elTxt(qs('#stateChip'))) : null, score: score };
      },
      detail: function () {
        var st = dbCallState();
        if (!st) return '';
        var held = null;
        if (st.running) held = st.held3;
        else if (st.lastResult) held = st.lastResult.held;
        return (held !== null && held !== undefined && held > 0) ? ('3초 유지 평균 ' + (Math.round(held * 10) / 10) + ' dB') : '';
      },
      exec: function (cmd) {
        var st = dbCallState();
        if (cmd === 'START') {
          var mb = qs('#mainBtn');
          if (st && !st.running && mb && !mb.disabled && isShown(mb)) return clickSel(mb);
          return false;
        }
        if (cmd === 'STOP') {
          if (st && st.running) {
            if (!st.timed) { var mb2 = qs('#mainBtn'); return (mb2 && !mb2.disabled) ? clickSel(mb2) : false; }
            try { if (global.__dbGame && global.__dbGame.endNow) { global.__dbGame.endNow(); return true; } } catch (e) {}
          }
          return false;
        }
        return false;
      }
    },
    /* ---- 16 유리창 깨기 — 최고 dB·유리창 6장(70·80·90·100·120·150 dB)·현재 선두·3·2·1 당첨 (자체 방 /puppy_rooms/는 그대로, 관제판 rooms/에도 보고) ---- */
    'puppy-call': {
      name: function () {
        var st = babyState();
        var nm = st && st.myName ? String(st.myName).trim() : '';
        return (nm && nm !== '참가자') ? clip(nm, 24) : '';
      },
      question: function () {
        var st = babyState();
        var c = (st && st.callText) ? st.callText : '아기야';
        return '유리창 깨기 — “' + c + '” dB 70·80·90·100·120·150을 넘을 때마다 유리창 6장이 한 장씩';
      },
      status: function () {
        var st = babyState();
        if (!st) return 'waiting';
        if (st.phase === 'winner') return 'done';
        if (st.phase === 'live' || st.phase === 'countdown') return 'live';
        return 'waiting';
      },
      metrics: function () {
        var st = babyState();
        if (!st) return { timerSec: null, score: null };
        var sc = (st.myPeak && st.myPeak > 0) ? Math.round(st.myPeak * 10) / 10 : null;
        return { timerSec: (st.phase === 'countdown' && st.countdown !== null && st.countdown !== undefined) ? st.countdown : null, score: sc };
      },
      detail: function () {
        var st = babyState();
        if (!st) return '';
        var gl = st.glass || null;
        var gtxt = gl ? ('유리창 ' + gl.broken + '/6' + (gl.allBroken ? ' 완파' : '')) : '';
        if (st.phase === 'winner' && st.round) {
          return '당첨 · ' + (st.round.winnerName || '') + ' ' + (Math.round((Number(st.round.winnerPeak) || 0) * 10) / 10) + ' dB' + (gtxt ? ' · ' + gtxt : '');
        }
        if (st.leaderName) return '현재 선두 · ' + st.leaderName + ' ' + (st.leaderDb !== null && st.leaderDb !== undefined ? (Math.round(Number(st.leaderDb) * 10) / 10) + ' dB' : '') + (gtxt ? ' · ' + gtxt : '');
        return gtxt;
      },
      exec: function (cmd) {
        var st = babyState();
        if (!st) return false;
        var mb = qs('#mainBtn');
        if (cmd === 'START') {
          if (st.phase === 'winner') return clickSel('#announceBtn');       /* 새 라운드 */
          if (st.phase === 'ready' && mb && !mb.hidden && !mb.disabled) return clickSel(mb);
          return false;
        }
        if (cmd === 'STOP') {
          if (st.phase === 'live' && mb && !mb.hidden && !mb.disabled) return clickSel(mb);
          return false;
        }
        if (cmd === 'NEXT') {
          if (st.phase === 'winner') return clickSel('#announceBtn');
          return false;
        }
        if (cmd === 'RESET') {
          try { if (global.__baby && global.__baby.resetRound) { global.__baby.resetRound(); return true; } } catch (e) {}
          return false;
        }
        return false;
      }
    }
  };

  function hunterState() { try { return (global.__hunter && global.__hunter.state) ? global.__hunter.state() : null; } catch (e) { return null; } }
  function sailState() { try { return (global.__sail && global.__sail.state) ? global.__sail.state() : null; } catch (e) { return null; } }
  function dbCallState() { try { return (global.__dbGame && global.__dbGame.state) ? global.__dbGame.state() : null; } catch (e) { return null; } }
  function babyState() { try { return (global.__baby && global.__baby.state) ? global.__baby.state() : null; } catch (e) { return null; } }

  function anonName() {
    /* 이 페이지들에 이름을 저장하는 공용 키(speech_player_name)가 없거나 비어 있을 때만 쓰는 익명 이름 */
    try {
      var k = 'eeunspeech_anon_name';
      var v = localStorage.getItem(k);
      if (v) return v;
      v = '연사 ' + String(10 + Math.floor(Math.random() * 90));
      localStorage.setItem(k, v);
      return v;
    } catch (e) { return '연사'; }
  }
  function readState(slug) {
    var a = ADAPTERS[slug] || {};
    var tr = readTranscript();
    var m = a.metrics ? a.metrics() : {};
    var name = '';
    try { name = (localStorage.getItem('speech_player_name') || '').trim(); } catch (e) {}
    if (!name) { var pn = qs('#playerName'); if (pn && pn.value) name = String(pn.value).trim(); }
    if (!name) { var ni = qs('#nameInput'); if (ni && ni.value && isShown(qs('#nameModal'))) name = String(ni.value).trim(); }
    if (a.name) { var an = a.name(); if (an) name = String(an).trim(); }
    if (!name) name = anonName();
    var score = (m.score === undefined || m.score === null) ? null : Number(m.score);
    if (score !== null && !isFinite(score)) score = null;
    if (score !== null) score = Math.round(score * 10) / 10;
    return {
      module: slug,
      name: clip(name, 24),
      status: a.status ? a.status() : 'waiting',
      question: (function () { var q = a.question ? a.question() : ''; return (q && q.replace(/[.…·\s]/g, '').length > 1) ? q : ''; })(),
      detail: (function () { var d = a.detail ? a.detail() : ''; return d ? clip(String(d), 80) : ''; })(),
      transcriptFinal: tr.f,
      transcriptInterim: tr.i,
      score: score,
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
      'box-shadow:inset 0 1px 0 rgba(255,255,255,.08);pointer-events:none;}' +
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
      'background:rgba(255,255,255,.04);color:#B6C0D6;font-size:12px;font-weight:800;cursor:pointer;}' +
      /* 라운드 종료 결과 배너 — 폰 화면에도 “1등 ○○○” 안내 */
      '.ls-result{position:fixed;left:50%;bottom:calc(max(12px, env(safe-area-inset-bottom)) + 44px);transform:translateX(-50%);z-index:94;display:none;align-items:center;gap:8px;' +
      'max-width:calc(100vw - 20px);padding:11px 18px;border-radius:999px;font-family:"Pretendard Variable",Pretendard,-apple-system,sans-serif;' +
      'font-size:14px;font-weight:800;color:#1d1304;background:linear-gradient(135deg,#F3E5C8 0%,#E6CFA2 45%,#C9A96E 100%);' +
      'border:1px solid rgba(255,243,214,.8);box-shadow:0 18px 40px -14px rgba(0,0,0,.85),0 0 0 1px rgba(201,169,110,.35),inset 0 1px 0 rgba(255,255,255,.6);' +
      'white-space:nowrap;}' +
      '.ls-result.show{display:inline-flex;animation:lsResIn .35s cubic-bezier(.34,1.56,.64,1);}' +
      '.ls-result.me{color:#06211c;background:linear-gradient(135deg,#d9ffef 0%,#5eead4 55%,#14b8a6 100%);border-color:rgba(220,255,246,.85);}' +
      '.ls-result b{font-weight:900;font-size:15px;max-width:42vw;overflow:hidden;text-overflow:ellipsis;}' +
      '.ls-result .lsr-s{font-family:"JetBrains Mono",ui-monospace,Menlo,monospace;font-size:12.5px;font-weight:800;}' +
      '@keyframes lsResIn{from{opacity:0;transform:translate(-50%,10px) scale(.92)}to{opacity:1;transform:translate(-50%,0) scale(1)}}';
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
    var resultBar = document.createElement('div');
    resultBar.id = 'lsResult';
    resultBar.className = 'ls-result';
    resultBar.setAttribute('role', 'status');
    resultBar.setAttribute('aria-live', 'polite');
    document.body.appendChild(resultBar);
    var resultShown = null;
    function hideResult() { resultShown = null; resultBar.className = 'ls-result'; resultBar.textContent = ''; }
    function paintResult(res) {
      if (!res || res.cleared || !res.winner) { hideResult(); return; }
      if (res.module && res.module !== slug) { hideResult(); return; }
      if (res.ts && Date.now() - Number(res.ts) > 20 * 60 * 1000) { hideResult(); return; }
      var w = res.winner;
      var key = String(res.ts || 0) + '|' + (w.id || '') + '|' + (w.name || '') + '|' + (w.score === undefined ? '' : w.score);
      if (resultShown === key) return;
      resultShown = key;
      var mine = (w.id && w.id === selfId);
      resultBar.textContent = '';
      resultBar.className = 'ls-result show' + (mine ? ' me' : '');
      var crown = document.createElement('span'); crown.textContent = mine ? '🎉' : '🏆';
      var t = document.createElement('span'); t.textContent = mine ? '내가 1등!' : '1등';
      var b = document.createElement('b'); b.textContent = String(w.name || '연사');
      var sc = document.createElement('span'); sc.className = 'lsr-s';
      sc.textContent = (w.score === null || w.score === undefined) ? '' : (String(w.score) + (w.suffix || ''));
      resultBar.appendChild(crown); resultBar.appendChild(t); resultBar.appendChild(b); resultBar.appendChild(sc);
    }

    function handleCmd(msg) {
      var cmd = msg.cmd;
      if (!cmd) return;
      if (msg.ts && msg.ts < bootTs - 4000) return;      /* ignore replayed history (Firebase initial snapshot) */
      if (msg.mid) { if (cmdsHandled[msg.mid]) return; cmdsHandled[msg.mid] = 1; }
      if (cmd === 'SWITCH_MODULE') { hideResult(); if (msg.module) showSwitchBar(msg.module); return; }
      if (cmd === 'RESET') hideResult();
      var handled = false;
      try { handled = ad.exec ? ad.exec(cmd, msg.module) : false; } catch (e) { handled = false; }
      if (!handled && cmd === 'RESET') { setTimeout(function () { try { location.reload(); } catch (e) {} }, 30); }
    }

    roomObj.on(function (msg) {
      if (!msg) return;
      if (msg.kind === 'CMD') handleCmd(msg);
      else if (msg.kind === 'SPOTLIGHT') { spotOn = !!(msg.id && msg.id === selfId); paintChip(); }
      else if (msg.kind === 'RESULT') paintResult(msg.result || msg);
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
      var sig = [st.name, st.module, st.status, st.question, st.detail, st.transcriptFinal, st.transcriptInterim, st.score, st.timerSec, Math.round(st.rms / 12)].join('\u0001');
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
