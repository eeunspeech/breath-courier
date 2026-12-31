/* ==========================================================================
   이은스피치랩 · 책 부록 「리더의 미디어 스피치 강의 도구」 정적 호스팅 어댑터
   v1.0 · 2026-12-31
   --------------------------------------------------------------------------
   이 페이지의 원본은 muse.ai 공유 space(리액트 앱 번들)이며, 화면 데이터는 Muse
   백엔드 `./actions`(POST)가 처리한다. GitHub Pages에는 그 백엔드가 없으므로,
   앱 번들보다 먼저 실행되는 이 스크립트가 POST `.../actions`를 가로채
   브라우저 localStorage로 답한다. 원본 앱 번들·CSS는 한 바이트도 바꾸지 않았다.

   대체하는 actions
     getViewer            → { isOwner: false }  (Muse 공유 익명 열람과 같은 값)
     submitPractice       → 이 브라우저 localStorage 에 저장
     submitDiagnostic     → 이 브라우저 localStorage 에 저장(점수 합계 포함)
     submitApplication    → 자동 접수 불가. pendingApplication 으로 저장하고
                            contact@eeunspeechlab.com 앞 mailto 안내를 띄운다(거짓 성공 없음)
     instructorData, setProgress, resetProgress, updateApplicationStatus
                          → 강사 계정 전용(403). Muse 공유 익명 열람과 같이 막힌다.
   저장 데이터에는 localOnly: true 를 붙인다. 기기(브라우저)마다 따로 저장된다.
   ========================================================================== */
(function () {
  'use strict';
  if (window.__eeunMuseActionsShim) return;
  window.__eeunMuseActionsShim = true;

  var APP = 'leader-media-hub';
  var CONTACT = 'contact@eeunspeechlab.com';
  var PAGE_NAME = '리더의 미디어 스피치 강의 도구';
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
    ['type', '신청 구분'], ['name', '이름'], ['affiliation', '소속'], ['contact', '연락처'], ['preferred', '희망 일정'], ['message', '메시지']
  ];
  function handleApplication(args, st) {
    var fields = {};
    APPLY_FIELDS.forEach(function (f) { var v = args && args[f[0]]; if (v != null && String(v).trim() !== '') fields[f[1]] = String(v); });
    st.pendingApplication = { app: APP, savedAt: nowIso(), fields: fields };
    persist(st);
    var name = fields['이름'] || '';
    var kind = fields['신청 구분'] || '강의 신청';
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
    getViewer: function () { return ok({ isOwner: false }); },
    submitPractice: function (args, st) {
      if (!Array.isArray(st.practice)) st.practice = [];
      var item = {
        id: uid(), kind: (args && args.kind) || '', name: (args && args.name) || '',
        title: (args && args.title) || '', body: (args && args.body) || '', createdAt: nowIso()
      };
      st.practice.push(item); persist(st);
      return ok(item);
    },
    submitDiagnostic: function (args, st) {
      if (!Array.isArray(st.diagnostics)) st.diagnostics = [];
      var scores = (args && Array.isArray(args.scores)) ? args.scores : [];
      var total = 0;
      for (var i = 0; i < scores.length; i++) total += Number(scores[i]) || 0;
      var item = {
        id: uid(), name: (args && args.name) || '', affiliation: (args && args.affiliation) || '',
        scores: scores, total: total, createdAt: nowIso()
      };
      st.diagnostics.push(item); persist(st);
      return ok(item);
    },
    submitApplication: function (args, st) {
      handleApplication(args, st);
      return fail(503, 'Automatic application delivery is not connected on this static copy.');
    },
    instructorData: function () { return fail(403, 'Instructor only.'); },
    setProgress: function () { return fail(403, 'Instructor only.'); },
    resetProgress: function () { return fail(403, 'Instructor only.'); },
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
