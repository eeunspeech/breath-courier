/* ==========================================================================
   이은스피치랩 · 책 부록 「신입사원 말하기 도구 허브」 정적 호스팅 어댑터
   v1.0 · 2026-12-31
   --------------------------------------------------------------------------
   이 페이지의 원본은 muse.ai 공유 space(리액트 앱 번들)이며, 화면 데이터는 Muse
   백엔드 `./actions`(POST)가 처리한다. GitHub Pages에는 그 백엔드가 없으므로,
   앱 번들보다 먼저 실행되는 이 스크립트가 POST `.../actions`를 가로채
   브라우저 localStorage로 답한다. 원본 앱 번들·CSS는 한 바이트도 바꾸지 않았다.

   대체하는 actions
     getState             → { isOwner:false, progress:{…}, applications:[] } (localStorage 값)
     saveProgress         → 진단 결과·AI 검증 체크·12주 챌린지·목소리 체크를 localStorage 에 저장
     submitApplication    → 자동 접수 불가. pendingApplication 으로 저장하고
                            contact@eeunspeechlab.com 앞 mailto 안내를 띄운다(거짓 성공 없음)
     coach                → 원래 Muse 서버의 AI 코칭. 쓸 수 없다는 안내 창을 띄우고 503
     updateApplicationStatus → 강사 계정 전용(403)
   저장 데이터에는 localOnly: true 를 붙인다. 기기(브라우저)마다 따로 저장된다.
   ========================================================================== */
(function () {
  'use strict';
  if (window.__eeunMuseActionsShim) return;
  window.__eeunMuseActionsShim = true;

  var APP = 'newbie-speaking-hub';
  var CONTACT = 'contact@eeunspeechlab.com';
  var PAGE_NAME = '신입사원 말하기 도구 허브';
  var STORE_KEY = 'eeun_muse_actions_' + APP + '_v1';

  function load() {
    try {
      var v = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
      return (v && typeof v === 'object') ? v : {};
    } catch (e) { return {}; }
  }
  function persist(st) {
    st.localOnly = true;
    try { localStorage.setItem(STORE_KEY, JSON.stringify(st)); } catch (e) {}
  }
  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function nowIso() { return new Date().toISOString(); }
  function jsonResponse(status, obj) {
    return new Response(JSON.stringify(obj), { status: status, headers: { 'content-type': 'application/json; charset=utf-8' } });
  }
  function ok(data) { return jsonResponse(200, { data: data, version: 1 }); }
  function fail(status, message) { return jsonResponse(status, { error: { message: message || 'unavailable' }, version: 1 }); }

  /* ---------- 안내 창 (Muse 오류 화면 대신 shim 이 직접 띄운다) ---------- */
  var CSS = [
    '#eeunMaNotice{position:fixed; inset:0; z-index:9999; display:flex; align-items:center; justify-content:center;',
    ' padding:18px; background:rgba(6,14,26,.62); -webkit-backdrop-filter:blur(3px); backdrop-filter:blur(3px); box-sizing:border-box;}',
    '#eeunMaNotice *{box-sizing:border-box;}',
    '#eeunMaNotice .ma-card{width:100%; max-width:420px; background:#fbf6ea; color:#172235; border:1px solid #c9a227;',
    ' border-radius:18px; padding:22px 20px 18px; box-shadow:0 24px 60px -18px rgba(0,0,0,.65);',
    ' font-family:"Noto Sans KR","Pretendard Variable",Pretendard,-apple-system,"Apple SD Gothic Neo","Malgun Gothic",sans-serif; text-align:left;}',
    '#eeunMaNotice .ma-kicker{margin:0 0 6px; font-size:11px; font-weight:800; letter-spacing:.22em; color:#8a6d12;}',
    '#eeunMaNotice .ma-title{margin:0; font-family:"Noto Serif KR","Noto Sans KR",serif; font-size:21px; font-weight:800; line-height:1.35; color:#14233b;}',
    '#eeunMaNotice .ma-body{margin:10px 0 0; font-size:15px; line-height:1.7; color:#2b3a4f; word-break:keep-all;}',
    '#eeunMaNotice .ma-mail{margin:8px 0 0; font-size:15px; font-weight:700; color:#14233b;}',
    '#eeunMaNotice .ma-actions{display:flex; flex-direction:column; gap:8px; margin-top:16px;}',
    '#eeunMaNotice .ma-btn{display:flex; align-items:center; justify-content:center; width:100%; min-height:48px; padding:10px 16px;',
    ' border-radius:999px; font-size:15px; font-weight:800; text-decoration:none; cursor:pointer; font-family:inherit;}',
    '#eeunMaNotice .ma-btn-primary{background:#14233b; color:#f6dc8a; border:1px solid #14233b;}',
    '#eeunMaNotice .ma-btn-ghost{background:transparent; color:#14233b; border:1px solid #c9a227;}',
    '#eeunMaNotice .ma-btn:focus-visible{outline:2px solid #c9a227; outline-offset:2px;}'
  ].join('');
  function injectCss() {
    if (document.getElementById('eeunMaCss')) return;
    var st = document.createElement('style');
    st.id = 'eeunMaCss'; st.textContent = CSS;
    (document.head || document.documentElement).appendChild(st);
  }
  function closeNotice() {
    var el = document.getElementById('eeunMaNotice');
    if (el && el.parentNode) el.parentNode.removeChild(el);
  }
  function showNotice(opts) {
    injectCss();
    closeNotice();
    var ov = document.createElement('div');
    ov.id = 'eeunMaNotice';
    ov.setAttribute('role', 'dialog'); ov.setAttribute('aria-modal', 'true');
    var card = document.createElement('div'); card.className = 'ma-card';
    var k = document.createElement('p'); k.className = 'ma-kicker'; k.textContent = opts.kicker || '이은스피치랩';
    var h = document.createElement('h2'); h.className = 'ma-title'; h.textContent = opts.title || '';
    card.appendChild(k); card.appendChild(h);
    (opts.bodies || []).forEach(function (t) { var p = document.createElement('p'); p.className = 'ma-body'; p.textContent = t; card.appendChild(p); });
    if (opts.mailLine) { var m = document.createElement('p'); m.className = 'ma-mail'; m.textContent = opts.mailLine; card.appendChild(m); }
    var acts = document.createElement('div'); acts.className = 'ma-actions';
    if (opts.mailtoHref) {
      var a = document.createElement('a'); a.className = 'ma-btn ma-btn-primary'; a.href = opts.mailtoHref; a.textContent = opts.mailtoLabel || '메일 보내기';
      acts.appendChild(a);
    }
    var b = document.createElement('button'); b.type = 'button'; b.className = 'ma-btn ma-btn-ghost'; b.textContent = opts.closeLabel || '닫기';
    b.addEventListener('click', closeNotice); acts.appendChild(b);
    card.appendChild(acts); ov.appendChild(card);
    ov.addEventListener('click', function (e) { if (e.target === ov) closeNotice(); });
    document.addEventListener('keydown', function esc(e) { if (e.key === 'Escape') { closeNotice(); document.removeEventListener('keydown', esc); } });
    document.body.appendChild(ov);
    b.focus();
  }

  /* ---------- 신청 폼 → 메일 안내 ---------- */
  var APPLY_FIELDS = [
    ['kind', '신청 종류'], ['name', '이름'], ['org', '소속'], ['contact', '연락처'], ['people', '인원'], ['message', '메시지']
  ];
  function handleApplication(args, st) {
    var fields = {};
    APPLY_FIELDS.forEach(function (f) { var v = args && args[f[0]]; if (v != null && String(v).trim() !== '') fields[f[1]] = String(v); });
    st.pendingApplication = { app: APP, savedAt: nowIso(), fields: fields };
    persist(st);
    var name = fields['이름'] || '';
    var kind = fields['신청 종류'] || '강의 신청';
    var subject = '[이은스피치랩] ' + kind + ' 신청' + (name ? ' — ' + name : '');
    var lines = ['안녕하세요, 아래와 같이 신청합니다.', '', '신청 페이지: ' + PAGE_NAME + ' (' + location.href.split('#')[0] + ')'];
    APPLY_FIELDS.forEach(function (f) { if (fields[f[1]] != null) lines.push(f[1] + ': ' + fields[f[1]]); });
    lines.push('', '보내는 곳: ' + CONTACT);
    var href = 'mailto:' + CONTACT + '?subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(lines.join('\n'));
    showNotice({
      kicker: '이은스피치랩 · 신청 안내',
      title: '자동 접수는 연결되지 않았어요',
      bodies: [
        '입력하신 신청 내용은 이 브라우저에만 임시로 남았고, 강사에게 자동으로 전달되지 않았습니다.',
        '아래 메일로 신청 내용을 보내 주세요 — ' + CONTACT
      ],
      mailLine: '메일 앱이 열리면 적힌 내용을 확인한 뒤 그대로 전송해 주세요.',
      mailtoHref: href,
      mailtoLabel: '신청 내용이 채워진 메일 보내기',
      closeLabel: '닫기'
    });
  }

  var handlers = {
    getState: function (args, st) {
      if (!st.progress || typeof st.progress !== 'object') st.progress = {};
      if (!Array.isArray(st.applications)) st.applications = [];
      return ok({ isOwner: false, progress: st.progress, applications: st.applications });
    },
    saveProgress: function (args, st) {
      if (!st.progress || typeof st.progress !== 'object') st.progress = {};
      var key = args && args.key;
      if (typeof key !== 'string' || !key) return fail(400, 'invalid args');
      st.progress[key] = (args && args.value != null) ? args.value : '';
      persist(st);
      return ok({ key: key });
    },
    coach: function (args) {
      showNotice({
        kicker: '이은스피치랩 · AI 코칭 안내',
        title: '이 기능은 원래 Muse 서버 연결이 필요해요',
        bodies: [
          '‘코치에게 다듬기’ 같은 AI 코칭은 Muse 서버의 AI가 답을 만들던 기능입니다. 이 사본에는 그 서버가 연결되어 있지 않아 지금은 쓸 수 없습니다.',
          '타이머·유형 진단·체크리스트·12주 챌린지·목소리 훈련처럼 브라우저에서 도는 기능은 그대로 쓸 수 있고, 진행 상태는 이 기기에 저장됩니다.'
        ],
        closeLabel: '알겠어요'
      });
      return fail(503, 'AI coaching needs the original Muse server.');
    },
    submitApplication: function (args, st) {
      handleApplication(args, st);
      return fail(503, 'Automatic application delivery is not connected on this static copy.');
    },
    updateApplicationStatus: function () { return fail(403, 'Instructor only.'); }
  };

  var nativeFetch = window.fetch ? window.fetch.bind(window) : null;
  if (!nativeFetch) return;
  window.fetch = function (input, init) {
    var url = '';
    try { url = (typeof input === 'string') ? input : (input && input.url) || String(input); } catch (e) { url = ''; }
    var method = ((init && init.method) || (input && input.method) || 'GET').toUpperCase();
    var isActions = false;
    try {
      var u = new URL(url, location.href);
      isActions = u.origin === location.origin && /\/actions$/.test(u.pathname);
    } catch (e) { isActions = /(^|\/)actions(\?|$)/.test(url); }
    if (isActions && method === 'POST') {
      var payload = null;
      try { payload = JSON.parse((init && init.body) || '{}'); } catch (e) { payload = null; }
      var action = payload && payload.action;
      var args = (payload && payload.args) || {};
      var fn = (typeof action === 'string' && Object.prototype.hasOwnProperty.call(handlers, action)) ? handlers[action] : null;
      if (!fn) return Promise.resolve(fail(404, 'Unknown action: ' + String(action)));
      var st = load();
      var res;
      try { res = fn(args, st); } catch (e) { res = fail(500, String((e && e.message) || e)); }
      return Promise.resolve(res);
    }
    return nativeFetch(input, init);
  };
})();
