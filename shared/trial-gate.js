/* ==========================================================================
   eeunspeechLab · TRIAL GATE (shared) — v1.1
   강의 도구 무료 체험 횟수 제한 + 강사별 라이선스 키(기한부) 잠금 해제

   ▶ 무료 체험 횟수 바꾸는 곳 : FREE_TRIALS 숫자.
   ▶ 비상용 강사 코드 : INSTRUCTOR_CODE (이 기기 영구 해제 · 대표님 현장용)
   ▶ 라이선스 키 : 강사별로 발급하는 기한부 서명 키 (ESL1.<payload>.<서명>)
     — 검증에 쓰는 공개키는 아래 LICENSE_PUB_JWK (비밀값 아님).
     — 비밀키와 발급기는 work/breath-courier-license/issue_key.py (공개 저장소에 없음).

   · 도구 페이지(기본 consume 모드) — 페이지에 들어올 때마다 1회 차감.
     체험 횟수를 다 쓰면 다음 진입(=4번째)부터 잠금 화면을 띄우고 도구 사용을 막습니다.
   · 허브(hub/) — <script src="../shared/trial-gate.js" data-trial-mode="display">
     로 불러 남은 체험 횟수만 작게 보여 주고 차감하지 않습니다. (0이면 눌러서 코드 입력)
   · 강사용 host/ · spotlight/ 에는 이 스크립트를 넣지 않습니다.
   · 카운트 저장 : localStorage(eeun_trial_v1 · eeun_device_id) + Firebase Realtime Database
     `trial_gates/{기기ID}`. 네트워크·규칙에 막히면 localStorage만으로 동작합니다.
   ========================================================================== */
(function (global) {
  'use strict';

  /* ─── 설정 ────────────────────────────────────────────────────────────── */
  var INSTRUCTOR_CODE = 'VOICE777';   // ← 비상용 강사 코드 (이 기기 영구 해제 · 대소문자·공백·하이픈 무시)
  var FREE_TRIALS     = 3;            // ← 무료 체험 횟수
  var MAX_FAILS       = 5;            // 코드를 이만큼 틀리면 잠깐 대기
  var COOLDOWN_MS     = 30000;        // 대기 시간 (30초)

  /* ─── 라이선스 키 (강사별 기한부 · 오프라인 서명 검증) ──────────────────
     · 형식   : ESL1.<payload b64url>.<서명 b64url>
       payload = "1|<키ID>|<만료일 YYYYMMDD>"  — 만료일 당일 23:59:59(KST)까지 유효
     · 서명   : ECDSA P-256 / SHA-256 (WebCrypto). 여기 있는 건 공개키뿐입니다.
     · 발급   : python3 work/breath-courier-license/issue_key.py issue --name "강사명"
     · 저장   : localStorage eeun_license_v1 = { key, id, exp, expMs, ts }                */
  var LICENSE_PREFIX  = 'ESL1';
  var LICENSE_PUB_JWK = {
    kty: 'EC', crv: 'P-256',
    x: 'jw7yYcF5SKNr5SWHwW7we94XTTK6NrH143-XipldGCE',
    y: 'YbwAa4WFIT8uONQOcM0fK1yb1oT1um5CwCKa94CjI6A'
  };
  var K_LICENSE    = 'eeun_license_v1';
  var DB_LIC_NODE  = 'license_activations';   // {키ID}/{기기ID} = 인증 기록(선택)

  /* ─── 저장소 ──────────────────────────────────────────────────────────── */
  var DB_URL  = 'https://realtime-database-3f3ce-default-rtdb.asia-southeast1.firebasedatabase.app';
  var DB_NODE = 'trial_gates';
  var K_ID    = 'eeun_device_id';     // 기기 ID (무작위 UUID)
  var K_STATE = 'eeun_trial_v1';      // { used, unlocked, ts }
  var K_GUARD = 'eeun_trial_guard_v1'; // { fails, until }

  var NET_TIMEOUT_MS = 4000;

  /* ─── 작은 도우미 ─────────────────────────────────────────────────────── */
  function lsGet(k) { try { return global.localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { global.localStorage.setItem(k, v); return true; } catch (e) { return false; } }

  function hasStorage() {
    try {
      var t = '__eeun_tg_probe__';
      global.localStorage.setItem(t, '1');
      global.localStorage.removeItem(t);
      return true;
    } catch (e) { return false; }
  }

  function uuid() {
    try {
      if (global.crypto && typeof global.crypto.randomUUID === 'function') return global.crypto.randomUUID();
    } catch (e) {}
    var b = new Uint8Array(16);
    try {
      if (global.crypto && global.crypto.getRandomValues) global.crypto.getRandomValues(b);
      else for (var i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256);
    } catch (e2) { for (var j = 0; j < 16; j++) b[j] = Math.floor(Math.random() * 256); }
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    var h = [];
    for (var k = 0; k < 16; k++) h.push(('0' + b[k].toString(16)).slice(-2));
    return h.slice(0, 4).join('') + '-' + h.slice(4, 6).join('') + '-' + h.slice(6, 8).join('') +
           '-' + h.slice(8, 10).join('') + '-' + h.slice(10, 16).join('');
  }

  var STORAGE_OK = hasStorage();
  var MEM_DEVICE_ID = null;
  var MEM_STATE = null;   // 저장소를 못 쓸 때만 쓰는 메모리 사본

  function getDeviceId() {
    if (!STORAGE_OK) {
      if (!MEM_DEVICE_ID) MEM_DEVICE_ID = uuid();
      return MEM_DEVICE_ID;
    }
    var id = lsGet(K_ID);
    if (!id || !/^[A-Za-z0-9_-]{8,64}$/.test(id)) {
      id = uuid();
      lsSet(K_ID, id);
    }
    return id;
  }

  function loadState() {
    var s = null;
    if (STORAGE_OK) {
      try { s = JSON.parse(lsGet(K_STATE) || 'null'); } catch (e) { s = null; }
    } else if (MEM_STATE) {
      s = MEM_STATE;
    }
    if (!s || typeof s !== 'object') s = {};
    s.used = (typeof s.used === 'number' && s.used >= 0) ? Math.floor(s.used) : 0;
    s.unlocked = s.unlocked === true;
    s.id = getDeviceId();
    return s;
  }

  function saveState(s) {
    var data = { used: s.used, unlocked: s.unlocked === true, ts: Date.now() };
    if (STORAGE_OK) { lsSet(K_STATE, JSON.stringify(data)); }
    else { MEM_STATE = data; }
  }

  function loadGuard() {
    var g = null;
    try { g = JSON.parse(lsGet(K_GUARD) || 'null'); } catch (e) { g = null; }
    if (!g || typeof g !== 'object') g = {};
    g.fails = (typeof g.fails === 'number' && g.fails > 0) ? Math.floor(g.fails) : 0;
    g.until = (typeof g.until === 'number') ? g.until : 0;
    return g;
  }
  function saveGuard(g) { lsSet(K_GUARD, JSON.stringify(g)); }

  /* ─── Firebase Realtime Database (REST) ───────────────────────────────── */
  function remoteUrl(id) {
    return DB_URL + '/' + DB_NODE + '/' + encodeURIComponent(id) + '.json';
  }

  function fetchTimeout(url, opts, ms) {
    return new Promise(function (resolve, reject) {
      if (typeof global.fetch !== 'function') { reject(new Error('no fetch')); return; }
      var settled = false;
      var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      var timer = setTimeout(function () {
        if (settled) return;
        settled = true;
        try { if (ctrl) ctrl.abort(); } catch (e) {}
        reject(new Error('timeout'));
      }, ms);
      var o = opts || {};
      o.cache = 'no-store';
      if (ctrl) { try { o.signal = ctrl.signal; } catch (e) {} }
      global.fetch(url, o).then(function (r) {
        if (settled) return;
        settled = true; clearTimeout(timer); resolve(r);
      }, function (err) {
        if (settled) return;
        settled = true; clearTimeout(timer); reject(err);
      });
    });
  }

  function pullRemote(id) {
    return fetchTimeout(remoteUrl(id), { method: 'GET' }, NET_TIMEOUT_MS).then(function (r) {
      if (!r.ok) throw new Error('http ' + r.status);
      return r.json();
    }).then(function (d) {
      if (!d || typeof d !== 'object') return null;
      return {
        used: (typeof d.used === 'number' && d.used >= 0) ? Math.floor(d.used) : 0,
        unlocked: d.unlocked === true
      };
    });
  }

  function pushRemote(s) {
    var body = JSON.stringify({ used: s.used, unlocked: s.unlocked === true, ts: Date.now() });
    return fetchTimeout(remoteUrl(s.id), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: body
    }, NET_TIMEOUT_MS).then(function (r) { return r.ok; }).catch(function () { return false; });
  }

  /* ─── 코드 정규화 (대소문자·공백·하이픈 무시 + 헷갈리는 숫자/글자 보정) ── */
  function normalizeCode(v) {
    return String(v == null ? '' : v).toUpperCase().replace(/[\s\-.·_]/g, '');
  }
  function foldCode(v) {
    /* 0↔O, 1↔I, 2↔Z, 5↔S, 6↔G, 8↔B 정도의 오타는 봐준다 */
    return normalizeCode(v)
      .replace(/0/g, 'O').replace(/1/g, 'I').replace(/2/g, 'Z')
      .replace(/5/g, 'S').replace(/6/g, 'G').replace(/8/g, 'B');
  }
  var CODE_FOLD = foldCode(INSTRUCTOR_CODE);

  /* ─── 라이선스 키 검증·저장 ───────────────────────────────────────────── */
  function cleanKey(s) {
    /* 키 안의 공백·줄바꿈·보이지 않는 문자만 제거 (base64url 은 대소문자를 구분하므로 건드리지 않음) */
    return String(s == null ? '' : s).replace(/[\s\u200b-\u200f\ufeff]/g, '');
  }
  function fmtYmd(s) {
    s = String(s || '');
    return s.length === 8 ? (s.slice(0, 4) + '.' + s.slice(4, 6) + '.' + s.slice(6, 8)) : s;
  }
  function b64uToBytes(str) {
    var t = String(str).replace(/-/g, '+').replace(/_/g, '/');
    while (t.length % 4) t += '=';
    var bin = global.atob(t);
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function expToMs(yyyymmdd) {
    var y = +yyyymmdd.slice(0, 4), m = +yyyymmdd.slice(4, 6), d = +yyyymmdd.slice(6, 8);
    if (!(y >= 2020 && y <= 2100) || !(m >= 1 && m <= 12) || !(d >= 1 && d <= 31)) return NaN;
    /* 만료일 당일 23:59:59 (KST = UTC+9) 까지 유효 */
    return Date.UTC(y, m - 1, d, 14, 59, 59);
  }
  function utf8Decode(bytes) {
    try { if (typeof TextDecoder !== 'undefined') return new TextDecoder('utf-8').decode(bytes); } catch (e) {}
    var s = '';
    for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return s;
  }

  function verifyLicense(rawKey) {
    var key = cleanKey(rawKey);
    if (!key) return Promise.resolve({ ok: false, reason: 'empty' });
    var parts = key.split('.');
    if (parts.length !== 3 || parts[0].toUpperCase() !== LICENSE_PREFIX) return Promise.resolve({ ok: false, reason: 'format' });
    var pbytes, sig;
    try { pbytes = b64uToBytes(parts[1]); sig = b64uToBytes(parts[2]); }
    catch (e) { return Promise.resolve({ ok: false, reason: 'format' }); }
    if (!pbytes.length || sig.length !== 64) return Promise.resolve({ ok: false, reason: 'format' });
    if (typeof global.crypto === 'undefined' || !global.crypto.subtle) return Promise.resolve({ ok: false, reason: 'nocrypto' });
    return global.crypto.subtle.importKey('jwk', LICENSE_PUB_JWK, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify'])
      .then(function (k) {
        return global.crypto.subtle.verify({ name: 'ECDSA', hash: { name: 'SHA-256' } }, k, sig, pbytes);
      })
      .then(function (ok) {
        if (!ok) return { ok: false, reason: 'signature' };
        var p = utf8Decode(pbytes).split('|');
        if (p.length !== 3 || p[0] !== '1' || !/^[A-Z0-9]{4,12}$/.test(p[1]) || !/^\d{8}$/.test(p[2])) return { ok: false, reason: 'format' };
        var expMs = expToMs(p[2]);
        if (!(expMs > 0)) return { ok: false, reason: 'format' };
        if (Date.now() > expMs) return { ok: false, reason: 'expired', id: p[1], exp: p[2], expMs: expMs, key: key };
        return { ok: true, id: p[1], exp: p[2], expMs: expMs, key: key };
      })
      .catch(function () { return { ok: false, reason: 'nocrypto' }; });
  }

  function loadLic() {
    var o = null;
    try { o = JSON.parse(lsGet(K_LICENSE) || 'null'); } catch (e) { o = null; }
    if (!o || typeof o !== 'object' || !o.key) return null;
    return o;
  }
  function saveLic(r) {
    lsSet(K_LICENSE, JSON.stringify({ key: r.key, id: r.id, exp: r.exp, expMs: r.expMs, ts: Date.now() }));
  }
  function clearLic() { try { global.localStorage.removeItem(K_LICENSE); } catch (e) {} }
  function licActive() {
    var l = loadLic();
    return (l && typeof l.expMs === 'number' && l.expMs > Date.now()) ? l : null;
  }
  function recordLicenseActivation(r, state) {
    /* 어느 키가 어느 기기에서 언제 인증됐는지만 Firebase에 남긴다(실패해도 조용히 무시) */
    if (!global.fetch) return;
    var dev = (state && state.id) ? state.id : 'unknown';
    var url = DB_URL + '/' + DB_LIC_NODE + '/' + encodeURIComponent(r.id) + '/' + encodeURIComponent(dev) + '.json';
    var body = JSON.stringify({ keyId: r.id, exp: r.exp, device: dev, ts: Date.now() });
    try {
      fetchTimeout(url, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: body }, NET_TIMEOUT_MS)
        .catch(function () {});
    } catch (e) {}
  }

  /* ─── 잠금 화면 스타일 (한 번만 주입) ─────────────────────────────────── */
  var STYLE_ID = 'tgStyle';
  var LOCK_CSS = [
    '#tgRoot{position:fixed; inset:0; z-index:2147483600; display:flex; align-items:center; justify-content:center;',
    '  padding:max(20px, env(safe-area-inset-top)) 18px max(20px, env(safe-area-inset-bottom)); overflow-y:auto; -webkit-overflow-scrolling:touch;',
    '  background:',
    '    radial-gradient(ellipse 85% 55% at 50% -8%, rgba(8,120,92,.34), transparent 70%),',
    '    radial-gradient(ellipse 55% 45% at 88% 102%, rgba(245,158,11,.11), transparent 65%),',
    '    radial-gradient(ellipse 55% 45% at 8% 94%, rgba(6,95,70,.20), transparent 70%),',
    '    linear-gradient(180deg,#040B0E 0%,#061017 55%,#040B0E 100%);',
    '  color:#F8FAFC; opacity:1; transition:opacity .28s ease;',
    '  font-family:"Pretendard Variable", Pretendard, -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Noto Sans KR", "Malgun Gothic", sans-serif;',
    '  font-size:16px; line-height:1.5; letter-spacing:-.01em; text-align:center; -webkit-font-smoothing:antialiased; -webkit-text-size-adjust:100%;}',
    '#tgRoot.tg-fade{opacity:0; pointer-events:none;}',
    '#tgRoot::before{content:""; position:absolute; inset:0; pointer-events:none;',
    '  background-image:linear-gradient(rgba(214,240,233,.03) 1px, transparent 1px), linear-gradient(90deg, rgba(214,240,233,.03) 1px, transparent 1px);',
    '  background-size:48px 48px;}',
    '#tgRoot *{box-sizing:border-box; margin:0; padding:0; text-align:inherit; text-transform:none; float:none;}',
    '#tgRoot .tg-card{position:relative; width:min(420px, 100%); margin:auto; text-align:center;',
    '  padding:clamp(30px, 7vw, 42px) clamp(20px, 5.4vw, 30px) 22px;',
    '  background:linear-gradient(165deg, rgba(11,25,29,.88), rgba(5,12,15,.95));',
    '  border:1px solid rgba(214,240,233,.12); border-radius:26px;',
    '  box-shadow:0 30px 80px -28px rgba(0,0,0,.9), inset 0 1px 0 rgba(255,255,255,.07);}',
    '#tgRoot .tg-card::after{content:""; position:absolute; left:12%; right:12%; top:0; height:1px;',
    '  background:linear-gradient(90deg, transparent, rgba(245,158,11,.6), rgba(16,185,129,.45), transparent);}',
    '#tgRoot .tg-kicker{font-family:"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;',
    '  font-size:10px; font-weight:700; letter-spacing:.26em; text-transform:uppercase; color:#FCD34D; opacity:.92;}',
    '#tgRoot .tg-seal{width:46px; height:46px; margin:22px auto 18px; display:grid; place-items:center; border-radius:50%;',
    '  border:1px solid rgba(245,158,11,.36); color:#FCD34D;',
    '  background:radial-gradient(circle at 32% 26%, rgba(255,255,255,.10), rgba(8,26,30,.92) 66%);',
    '  box-shadow:0 12px 30px -12px rgba(245,158,11,.42), inset 0 1px 0 rgba(255,255,255,.16);}',
    '#tgRoot .tg-seal svg{width:20px; height:20px; display:block; margin:0 auto;}',
    '#tgRoot .tg-title{margin:0 0 12px; font-size:clamp(22px, 6.2vw, 27px); font-weight:800; line-height:1.4; letter-spacing:-.035em;',
    '  color:#F8FAFC; word-break:keep-all;}',
    '#tgRoot .tg-sub{margin:0 auto 24px; max-width:300px; font-size:15px; font-weight:500; line-height:1.68; color:#B9CDD0; word-break:keep-all;}',
    '#tgRoot .tg-form{margin:0;}',
    '#tgRoot .tg-sr{position:absolute; width:1px; height:1px; margin:-1px; padding:0; overflow:hidden; clip:rect(0 0 0 0); white-space:nowrap; border:0;}',
    '#tgRoot .tg-input{display:block; width:100%; height:54px; padding:0 14px; border-radius:14px;',
    '  border:1px solid rgba(214,240,233,.18); background:rgba(255,255,255,.045); color:#F8FAFC;',
    '  font-family:"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;',
    '  font-size:16px; font-weight:600; letter-spacing:.1em; text-align:center;',
    '  outline:none; -webkit-appearance:none; appearance:none; caret-color:#FCD34D;',
    '  transition:border-color .2s, box-shadow .2s, background .2s;}',
    '#tgRoot .tg-input::placeholder{color:rgba(185,205,208,.45); letter-spacing:.06em; font-weight:500; text-transform:none;}',
    '#tgRoot .tg-input:focus{border-color:rgba(245,158,11,.85); background:rgba(255,255,255,.06); box-shadow:0 0 0 3px rgba(245,158,11,.16);}',
    '#tgRoot .tg-btn{display:block; width:100%; height:54px; margin-top:12px; border:0; border-radius:14px; cursor:pointer;',
    '  font-family:inherit; font-size:16px; font-weight:800; letter-spacing:.01em; color:#1A1205;',
    '  background:linear-gradient(160deg, #FCD34D 0%, #F59E0B 52%, #D97706 100%);',
    '  box-shadow:0 14px 30px -14px rgba(245,158,11,.75), inset 0 1px 0 rgba(255,255,255,.55);',
    '  transition:transform .15s ease, filter .2s ease, opacity .2s ease; -webkit-tap-highlight-color:transparent;}',
    '#tgRoot .tg-btn:active{transform:scale(.985);}',
    '#tgRoot .tg-btn:disabled{cursor:default; opacity:.42; filter:grayscale(.35);}',
    '#tgRoot .tg-msg{min-height:20px; margin-top:12px; font-size:13.5px; font-weight:600; line-height:1.5; color:#FB7185; word-break:keep-all;}',
    '#tgRoot .tg-msg.tg-ok{color:#34D399;}',
    '#tgRoot .tg-msg.tg-note{color:#FCD34D;}',
    '#tgRoot .tg-foot{margin-top:20px; padding-top:16px; border-top:1px solid rgba(214,240,233,.08);',
    '  font-family:"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;',
    '  font-size:9.5px; font-weight:600; letter-spacing:.22em; text-transform:uppercase; color:rgba(126,149,154,.72);}',
    '#tgRoot .tg-shake{animation:tgShake .32s ease;}',
    '@keyframes tgShake{0%,100%{transform:translateX(0)} 20%{transform:translateX(-6px)} 40%{transform:translateX(5px)} 60%{transform:translateX(-4px)} 80%{transform:translateX(3px)}}',
    '@media (prefers-reduced-motion: reduce){#tgRoot,#tgRoot .tg-btn{transition:none;} #tgRoot .tg-shake{animation:none;}}'
  ].join('\n');

  function injectStyle() {
    if (document.getElementById(STYLE_ID)) return;
    var st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent = LOCK_CSS;
    (document.head || document.documentElement).appendChild(st);
  }

  function lockMarkup(mode) {
    var title = mode === 'license' ? '라이선스 인증' : ('무료 체험 ' + FREE_TRIALS + '회를 모두 사용했어요.');
    return [
      '<div class="tg-card" role="document">',
      '  <div class="tg-kicker">Speech Studio · Free Trial</div>',
      '  <div class="tg-seal" aria-hidden="true">',
      '    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">',
      '      <rect x="5" y="10.5" width="14" height="9.5" rx="2.4"/>',
      '      <path d="M8.2 10.5V7.8a3.8 3.8 0 0 1 7.6 0v2.7"/>',
      '      <circle cx="12" cy="15.1" r="1.15" fill="currentColor" stroke="none"/>',
      '      <path d="M12 15.1v2.4"/>',
      '    </svg>',
      '  </div>',
      '  <div class="tg-title" id="tgTitle" role="heading" aria-level="1">' + title + '</div>',
      '  <p class="tg-sub" id="tgSub">강의에서 안내받은 라이선스 키를 입력해 주세요.</p>',
      '  <form class="tg-form" id="tgForm" novalidate autocomplete="off">',
      '    <label class="tg-sr" for="tgCode">라이선스 키 또는 강사 코드</label>',
      '    <input class="tg-input" id="tgCode" name="tg-code" type="text" inputmode="text"',
      '      autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false"',
      '      maxlength="400" placeholder="라이선스 키 입력" aria-describedby="tgSub" />',
      '    <button class="tg-btn" id="tgSubmit" type="submit">확인</button>',
      '    <div class="tg-msg" id="tgMsg" role="alert" aria-live="polite"></div>',
      '  </form>',
      '  <div class="tg-foot">eeunspeechLab · Speech Studio</div>',
      '</div>'
    ].join('\n');
  }

  /* ─── 잠금 화면 상태 ──────────────────────────────────────────────────── */
  var lockEl = null;
  var lockState = null;      // 잠금 화면이 떠 있는 동안의 state 참조
  var lockOpen = false;
  var prevHtmlOverflow = '';
  var inerted = [];
  var cooldownTimer = null;
  var onUnlockedCb = null;

  function blockKeys(e) {
    if (!lockEl) return;
    if (e.target && lockEl.contains(e.target)) return;
    try { e.stopPropagation(); } catch (err) {}
    try { e.preventDefault(); } catch (err2) {}
  }

  function setInert(on) {
    var kids = document.body ? document.body.children : [];
    if (on) {
      inerted = [];
      for (var i = 0; i < kids.length; i++) {
        var el = kids[i];
        if (el === lockEl || el === lockElWrap()) continue;
        if (el.tagName === 'SCRIPT' || el.tagName === 'STYLE') continue;
        try { el.inert = true; } catch (e) {}
        inerted.push(el);
      }
    } else {
      for (var j = 0; j < inerted.length; j++) {
        try { inerted[j].inert = false; } catch (e2) {}
      }
      inerted = [];
    }
  }
  function lockElWrap() { return document.getElementById('tgStyle'); }

  function setMsg(text, kind) {
    var m = document.getElementById('tgMsg');
    if (!m) return;
    m.textContent = text || '';
    m.className = 'tg-msg' + (kind === true || kind === 'ok' ? ' tg-ok' : kind === 'note' ? ' tg-note' : '');
  }

  function openLock(state, opts) {
    if (lockOpen) return;
    lockState = state;
    if (opts && typeof opts.onUnlocked === 'function') onUnlockedCb = opts.onUnlocked;
    lockOpen = true;
    injectStyle();

    lockEl = document.createElement('div');
    lockEl.id = 'tgRoot';
    lockEl.setAttribute('role', 'dialog');
    lockEl.setAttribute('aria-modal', 'true');
    lockEl.setAttribute('aria-labelledby', 'tgTitle');
    lockEl.setAttribute('aria-describedby', 'tgSub');
    lockEl.innerHTML = lockMarkup(opts && opts.mode);
    document.body.appendChild(lockEl);

    prevHtmlOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    try { document.body.style.overflow = 'hidden'; } catch (e) {}
    setInert(true);

    global.addEventListener('keydown', blockKeys, true);
    global.addEventListener('keyup', blockKeys, true);
    global.addEventListener('keypress', blockKeys, true);

    var form = document.getElementById('tgForm');
    var input = document.getElementById('tgCode');
    form.addEventListener('submit', function (ev) {
      ev.preventDefault();
      trySubmit();
    });
    input.addEventListener('input', function () {
      if (input.classList.contains('tg-shake')) input.classList.remove('tg-shake');
    });

    if (opts && opts.note) setMsg(opts.note, 'note');

    /* 이미 대기 중이면 바로 대기 화면 */
    var g = loadGuard();
    if (g.until > Date.now()) startCooldown(g.until);

    setTimeout(function () {
      try { if (input && lockEl) input.focus({ preventScroll: true }); } catch (e2) {}
    }, 80);
  }

  function startCooldown(until) {
    if (cooldownTimer) { clearTimeout(cooldownTimer); cooldownTimer = null; }
    var tick = function () {
      if (!lockOpen) return;
      var left = Math.ceil((until - Date.now()) / 1000);
      var btn = document.getElementById('tgSubmit');
      if (left > 0) {
        if (btn) btn.disabled = true;
        setMsg('여러 번 잘못 입력했어요. ' + left + '초 후에 다시 시도해 주세요.');
        cooldownTimer = setTimeout(tick, 250);
      } else {
        if (btn) btn.disabled = false;
        cooldownTimer = null;
        setMsg('다시 시도해 주세요.');
      }
    };
    if (!lockOpen) return;
    var current = Math.ceil((until - Date.now()) / 1000);
    if (current <= 0) { var b0 = document.getElementById('tgSubmit'); if (b0) b0.disabled = false; return; }
    tick();
  }

  function wrongAttempt(msg) {
    var input = document.getElementById('tgCode');
    var g = loadGuard();
    var now = Date.now();
    g.fails = g.fails + 1;
    if (g.fails >= MAX_FAILS) {
      g.fails = 0;
      g.until = now + COOLDOWN_MS;
      saveGuard(g);
      startCooldown(g.until);
    } else {
      saveGuard(g);
      setMsg(msg || '코드나 라이선스 키가 맞지 않아요. 다시 확인해 주세요.');
      if (input) {
        input.classList.remove('tg-shake');
        /* reflow 후 다시 추가해 애니메이션 재생 */
        void input.offsetWidth;
        input.classList.add('tg-shake');
        try { input.select(); } catch (e) {}
      }
    }
  }

  function trySubmit() {
    if (!lockOpen || !lockState) return;
    var btn = document.getElementById('tgSubmit');
    var input = document.getElementById('tgCode');
    var g = loadGuard();
    var now = Date.now();

    if (g.until > now) { startCooldown(g.until); return; }
    if (g.until && g.until <= now) { g.until = 0; g.fails = 0; saveGuard(g); }

    var typed = input ? input.value : '';
    var key = cleanKey(typed);
    if (!key) { setMsg('키를 입력해 주세요.'); return; }

    /* 1) 라이선스 키 (ESL1.… ) — 서명 검증 + 기한 확인 → 만료일까지 전체 도구 열림 */
    if (key.slice(0, 5).toUpperCase() === LICENSE_PREFIX + '.') {
      if (typeof global.crypto === 'undefined' || !global.crypto.subtle) {
        setMsg('이 브라우저에서는 라이선스 키를 확인할 수 없어요. 크롬·사파리의 HTTPS 주소로 열어 주세요.');
        return;
      }
      if (btn) btn.disabled = true;
      verifyLicense(key).then(function (r) {
        if (!lockOpen || !lockState) return;
        var btn2 = document.getElementById('tgSubmit');
        var inp = document.getElementById('tgCode');
        if (r.ok) {
          saveLic(r);
          recordLicenseActivation(r, lockState);
          saveGuard({ fails: 0, until: 0 });
          if (btn2) btn2.disabled = true;
          setMsg('라이선스가 인증되었어요. ' + fmtYmd(r.exp) + '까지 이용할 수 있어요.', true);
          setTimeout(function () { closeLock(true); }, 750);
        } else if (r.reason === 'expired') {
          if (btn2) btn2.disabled = false;
          setMsg('만료된 라이선스예요 (' + fmtYmd(r.exp) + '). 새 키를 입력해 주세요.');
          if (inp) { inp.classList.remove('tg-shake'); void inp.offsetWidth; inp.classList.add('tg-shake'); }
        } else if (r.reason === 'nocrypto') {
          if (btn2) btn2.disabled = false;
          setMsg('이 브라우저에서는 라이선스 키를 확인할 수 없어요. 크롬·사파리의 HTTPS 주소로 열어 주세요.');
        } else {
          if (btn2) btn2.disabled = false;
          wrongAttempt(null);
        }
      });
      return;
    }

    /* 2) 비상용 강사 코드 — 이 기기 영구 해제 (대표님 현장용) */
    if (foldCode(typed) === CODE_FOLD) {
      lockState.unlocked = true;
      saveState(lockState);
      saveGuard({ fails: 0, until: 0 });
      pushRemote(lockState);
      if (btn) btn.disabled = true;
      setMsg('잠금이 해제되었어요.', true);
      setTimeout(function () { closeLock(true); }, 480);
      return;
    }

    wrongAttempt(null);
  }

  function closeLock(unlocked) {
    if (!lockEl) return;
    var el = lockEl;
    lockEl = null;
    lockOpen = false;
    if (cooldownTimer) { clearTimeout(cooldownTimer); cooldownTimer = null; }
    global.removeEventListener('keydown', blockKeys, true);
    global.removeEventListener('keyup', blockKeys, true);
    global.removeEventListener('keypress', blockKeys, true);
    setInert(false);
    document.documentElement.style.overflow = prevHtmlOverflow;
    try { document.body.style.overflow = ''; } catch (e) {}
    el.classList.add('tg-fade');
    setTimeout(function () {
      if (el && el.parentNode) el.parentNode.removeChild(el);
    }, 320);
    var cb = onUnlockedCb; onUnlockedCb = null;
    if (cb && unlocked) { try { cb(); } catch (e2) {} }
    lockState = null;
  }

  /* ─── 모드별 진입 ─────────────────────────────────────────────────────── */
  function expiredNote(exp) {
    return '라이선스가 만료되었어요 (' + fmtYmd(exp) + '). 갱신 키를 입력해 주세요.';
  }

  function decide(state, expiredExp) {
    /* 라이선스가 없는(또는 만료된) 기기 — 체험 횟수 게이트 */
    if (state.unlocked) return;
    var lockOpts = expiredExp ? { note: expiredNote(expiredExp) } : null;

    if (state.used >= FREE_TRIALS) {
      /* 이미 체험 끝 → 4번째 진입부터 잠금 화면 */
      openLock(state, lockOpts);
      /* 혹시 원격에 해제 기록이 있으면 조용히 닫는다 */
      pullRemote(state.id).then(function (r) {
        if (r && r.unlocked) {
          state.unlocked = true;
          saveState(state);
          closeLock(false);
        }
      }).catch(function () {});
      return;
    }

    /* 이번 진입 = 체험 1회 소모 */
    state.used += 1;
    saveState(state);

    /* 원격 기록과 대조(로컬 저장만 지운 경우 대비) 후 기록 */
    pullRemote(state.id).then(function (r) {
      if (!r) { pushRemote(state); return; }
      if (r.unlocked) { state.unlocked = true; saveState(state); return; }
      if (r.used > state.used) {
        state.used = r.used;
        saveState(state);
        if (state.used >= FREE_TRIALS) { openLock(state, lockOpts); return; }
      }
      pushRemote(state);
    }).catch(function () { pushRemote(state); });
  }

  function initConsume() {
    var state = loadState();
    if (state.unlocked) return;                      // 강사 코드 인증 기기 — 무제한

    var lic = loadLic();
    if (lic) {
      if (typeof lic.expMs === 'number' && lic.expMs > Date.now()) {
        /* 유효해 보이는 라이선스 — 먼저 통과시키고, 서명은 뒤에서 다시 확인 */
        verifyLicense(lic.key).then(function (r) {
          if (r.ok) {
            if (r.expMs !== lic.expMs || r.id !== lic.id) saveLic(r);
          } else if (r.reason === 'expired') {
            clearLic();
            decide(loadState(), r.exp);
          } else if (r.reason !== 'nocrypto') {
            clearLic();
            decide(loadState(), null);
          }
        });
        return;
      }
      /* 저장된 라이선스가 이미 만료 → 다시 체험/잠금 상태로 + 만료 안내 */
      var exp = lic.exp;
      clearLic();
      decide(state, exp);
      return;
    }
    decide(state, null);
  }

  function refreshHubBadge(state, lic) {
    var meta = document.getElementById('tgHubMeta');
    if (state.unlocked) {
      if (meta) meta.style.display = 'none';
      return;
    }
    var hero = document.querySelector('.hero');
    if (!hero) hero = document.querySelector('main') || document.body;
    if (!meta) {
      meta = document.createElement('div');
      meta.className = 'hero-meta tg-hub-meta';
      meta.id = 'tgHubMeta';
      var chip = document.createElement('span');
      chip.id = 'tgHubMetaChip';
      meta.appendChild(chip);
      hero.appendChild(meta);
    }
    var chipEl = document.getElementById('tgHubMetaChip');
    chipEl.style.gap = '0px';   /* 허브 .hero-meta span 의 flex gap 이 글자 사이를 벌리지 않게 */
    meta.style.display = '';
    if (lic && typeof lic.expMs === 'number' && lic.expMs > Date.now()) {
      chipEl.innerHTML = '라이선스 인증 · <b>' + fmtYmd(lic.exp) + '</b>까지';
      chipEl.removeAttribute('role');
      chipEl.removeAttribute('tabindex');
      chipEl.style.cursor = 'default';
      return;
    }
    var remaining = Math.max(0, FREE_TRIALS - state.used);
    if (remaining > 0) {
      chipEl.innerHTML = '남은 체험 <b>' + remaining + '</b>회 · 라이선스 인증';
    } else {
      chipEl.innerHTML = '체험 ' + FREE_TRIALS + '회 사용 완료 · <b>라이선스 인증</b>';
    }
    chipEl.setAttribute('role', 'button');
    chipEl.setAttribute('tabindex', '0');
    chipEl.style.cursor = 'pointer';
  }

  var hubExpiredHint = '';

  function syncHub() {
    var state = loadState();
    var lic = loadLic();
    if (!state.unlocked && lic) {
      if (typeof lic.expMs === 'number' && lic.expMs > Date.now()) {
        refreshHubBadge(state, lic);
        verifyLicense(lic.key).then(function (r) {
          if (r.ok) {
            if (r.expMs !== lic.expMs || r.id !== lic.id) saveLic(r);
          } else if (r.reason !== 'nocrypto') {
            if (r.reason === 'expired') hubExpiredHint = r.exp;
            clearLic();
            syncHub();
          }
        });
        return;
      }
      hubExpiredHint = lic.exp;
      clearLic();
    }
    refreshHubBadge(state, null);
  }

  function initDisplay() {
    syncHub();
    var chip = document.getElementById('tgHubMetaChip');
    if (!chip) return;
    var openFromBadge = function () {
      if (lockOpen) return;
      var s = loadState();
      if (s.unlocked || licActive()) { syncHub(); return; }
      var exhausted = Math.max(0, FREE_TRIALS - s.used) === 0;
      openLock(s, {
        mode: exhausted ? '' : 'license',
        note: hubExpiredHint ? expiredNote(hubExpiredHint) : '',
        onUnlocked: function () { hubExpiredHint = ''; syncHub(); }
      });
    };
    chip.addEventListener('click', openFromBadge);
    chip.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); openFromBadge(); }
    });
  }

  function init() {
    var cs = document.currentScript || (function () {
      var ss = document.getElementsByTagName('script');
      for (var i = ss.length - 1; i >= 0; i--) {
        if (/trial-gate\.js/.test(ss[i].src || '')) return ss[i];
      }
      return null;
    })();
    var mode = (cs && cs.getAttribute('data-trial-mode')) || 'consume';
    try {
      if (mode === 'display') initDisplay();
      else initConsume();
    } catch (e) {
      /* 잠금 스크립트 오류로 도구가 멈추지 않게 */
    }
  }

  /* 바깥에서 쓸 수 있는 최소한의 API (허브 배지·검증용) */
  global.TrialGate = {
    version: '1.1',
    freeTrials: FREE_TRIALS,
    remaining: function () {
      var s = loadState();
      if (s.unlocked || licActive()) return Infinity;
      return Math.max(0, FREE_TRIALS - s.used);
    },
    isUnlocked: function () { return loadState().unlocked === true; },
    license: function () {
      var l = licActive();
      return l ? { id: l.id, exp: l.exp, expMs: l.expMs } : null;
    },
    verifyLicense: verifyLicense,
    state: function () { var s = loadState(); return { used: s.used, unlocked: s.unlocked }; }
  };

  if (document.body) init();
  else document.addEventListener('DOMContentLoaded', init);
})(window);
