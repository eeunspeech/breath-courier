/* ==========================================================================
   eeunspeechLab · 안드로이드 인앱 브라우저 → 크롬(Chrome) 강제 열기 (공용)
   v1.0 · 2026-12-31

   마이크를 쓰는 모든 도구 페이지에 한 줄만 넣으면 된다.
     루트        <script src="./shared/chrome-redirect.js"></script>
     하위 폴더   <script src="../shared/chrome-redirect.js"></script>

   ── 동작 ────────────────────────────────────────────────────────────────
   1) 대상: Android 이면서 «인앱 브라우저 / WebView» 일 때만.
        카카오톡(KAKAOTALK) · 네이버 인앱(NAVER(inapp…) · 인스타그램(Instagram)
        · 페이스북(FBAN/FBAV/FB_IAB/FB4A) · 라인(Line/x.y) · 밴드(Band/)
        · 틱톡(TikTok/BytedanceWebview/musical_ly) · 다음(DaumApps/)
        · 에브리타임(EverytimeApp) · 텔레그램(Telegram-Android) · WebView(; wv)
   2) 제외: 일반 Android 크롬(‘Chrome/’ 이 있고 위 인앱 표식이 없음),
        Android 크롬 커스텀 탭 · 삼성 인터넷 · 웨일 · 파이어폭스 · Edge,
        iOS(사파리 정책상 intent:// 불가), 데스크톱.
        → 이 경우 DOM·스크롤·레이아웃 변경 0, 자동 이동 0.
   3) 대상이면:
        · 상단 고정 안내 바(남색·금색, 높이 작음, 닫기 가능)
            “마이크 인식을 위해 크롬에서 열어 주세요”  [크롬으로 열기]  [닫기]
        · [크롬으로 열기] = Android 표준 intent:// 링크
            intent://<host><path><search>#Intent;scheme=https;package=com.android.chrome;
            S.browser_fallback_url=<encoded 현재 주소>;end
          → 크롬 앱이 있으면 크롬으로, 없으면 기본 브라우저로 연다.
        · 같은 세션·같은 경로에서 1회 자동 이동 시도(setTimeout 250ms).
          URL 에 ?open_chrome=1 이 있거나 이 경로를 이미 시도했으면 자동 이동 없음
          (안내 바는 그대로 보여서 손으로 누를 수 있다).
        · 카카오톡이면 1.4초 뒤에도 페이지가 아직 보이고 있을 때(= intent 가 막힌 경우)
          한 번 더 kakaotalk://web/openExternal?url=<encoded> 로 외부 브라우저 열기를 시도한다.
          intent 로 크롬이 열렸으면 페이지가 hidden 이 되어 두 번째 시도는 하지 않는다.
   4) 무한 루프 방지:
        · sessionStorage 'eeun_chrome_redirect_v1:<pathname>' = '1'
          (크롬으로 열면 UA 가 일반 크롬이라 애초에 다시 켜지지 않는다)
        · 주소에 이미 크롬으로 열린 경우는 대상 감지에서 제외(UA 기준)
        · ?open_chrome=1 플래그가 있으면 자동 이동 금지
   5) 페이지가 자체 카카오톡 탈출 오버레이를 이미 가진 경우(허브의
      #kakaotalkEscapeOverlay): 카카오톡에서는 그쪽에 맡기고 이 스크립트는
      아무것도 하지 않는다(중복·충돌 0). 다른 인앱에서는 이 안내 바가 뜬다.

   ── 검증용 공개 상태 (window.__eeunChromeRedirect) ──────────────────────
     { active, inApp, inAppName, isAndroid, isIOS, intentUrl, tried, flag, auto, fallbackTried }
     window.__eeunChromeRedirect.close()  → 안내 바 닫기
   ========================================================================== */
(function () {
  'use strict';
  if (window.__eeunChromeRedirectLoaded) return;
  window.__eeunChromeRedirectLoaded = true;

  var UA = String((navigator && navigator.userAgent) || '');
  var isAndroid = /Android/i.test(UA);
  var isIOS = /iPhone|iPad|iPod/i.test(UA);

  /* 인앱 브라우저 / WebView 표식 — 위에서부터 먼저 맞는 것 */
  var IN_APP_RULES = [
    { id: 'kakaotalk',  name: '카카오톡',   re: /KAKAOTALK/i },
    { id: 'naver',      name: '네이버',     re: /NAVER\s*\(inapp|NAVER\s*\(/i },
    { id: 'instagram',  name: '인스타그램', re: /Instagram/i },
    { id: 'facebook',   name: '페이스북',   re: /FBAN|FBAV|FB_IAB|FB4A/i },
    { id: 'line',       name: '라인',       re: /\bLine\/\d/i },
    { id: 'band',       name: '밴드',       re: /\bBand\/\d/i },
    { id: 'tiktok',     name: '틱톡',       re: /TikTok|musical_ly|BytedanceWebview|Bytedance/i },
    { id: 'daum',       name: '다음',       re: /DaumApps\//i },
    { id: 'everytime',  name: '에브리타임', re: /EverytimeApp/i },
    { id: 'telegram',   name: '텔레그램',   re: /Telegram-Android/i },
    { id: 'webview',    name: '앱 내 브라우저', re: /;\s*wv\)|\bwv\)/i }
  ];

  function detectInApp(ua) {
    for (var i = 0; i < IN_APP_RULES.length; i++) {
      if (IN_APP_RULES[i].re.test(ua)) return IN_APP_RULES[i];
    }
    return null;
  }

  var inApp = detectInApp(UA);

  /* 이미 페이지가 자기 카카오톡 탈출 오버레이를 가진 경우(허브) → 카톡은 그쪽에 맡김 */
  var ownKakaoOverlay = false;
  try { ownKakaoOverlay = !!document.getElementById('kakaotalkEscapeOverlay'); } catch (e) {}

  var active = !!(isAndroid && !isIOS && inApp && !(inApp.id === 'kakaotalk' && ownKakaoOverlay));
  var skipReason = '';
  if (!active) {
    if (isIOS) skipReason = 'ios';
    else if (!isAndroid) skipReason = 'not-android';
    else if (!inApp) skipReason = 'not-in-app';
    else if (inApp.id === 'kakaotalk' && ownKakaoOverlay) skipReason = 'page-own-overlay';
  }

  var BAR_ID = 'eeun-chrome-redirect';
  var FLAG_RE = /[?&]open_chrome=1(?:&|$)/;
  var SESSION_PREFIX = 'eeun_chrome_redirect_v1:';

  var state = {
    active: active,
    inApp: inApp ? inApp.id : '',
    inAppName: inApp ? inApp.name : '',
    isAndroid: isAndroid,
    isIOS: isIOS,
    intentUrl: '',
    tried: false,
    flag: false,
    auto: false,
    fallbackTried: false,
    skipReason: skipReason,
    closed: false,
    close: function () {}
  };
  window.__eeunChromeRedirect = state;

  if (!active) return;

  function buildIntentUrl() {
    var scheme = String(location.protocol || 'https:').replace(/:$/, '') || 'https';
    /* 해시(#...)는 intent 스킴의 #Intent 앞에서 문법을 깨므로 뺀다 */
    var target = String(location.host || '') + String(location.pathname || '/') + String(location.search || '');
    var fallback = encodeURIComponent(location.href);
    return 'intent://' + target +
      '#Intent;scheme=' + scheme +
      ';package=com.android.chrome' +
      ';S.browser_fallback_url=' + fallback +
      ';end';
  }

  var intentUrl = buildIntentUrl();
  state.intentUrl = intentUrl;

  /* 카카오톡 2차 폴백: intent 가 막혀 페이지가 그대로 보일 때만 외부 브라우저 열기 스킴 */
  var kakaoExternalUrl = 'kakaotalk://web/openExternal?url=' + encodeURIComponent(location.href);

  /* 루프 방지: URL 플래그 + 경로별 세션 1회 */
  var flagged = FLAG_RE.test(String(location.search || ''));
  state.flag = flagged;

  var seenKey = SESSION_PREFIX + String(location.pathname || '/');
  var tried = false;
  if (!flagged) {
    try { tried = sessionStorage.getItem(seenKey) === '1'; } catch (e) {}
  }
  state.tried = tried;

  var CSS =
    '#' + BAR_ID + '{position:fixed;top:0;left:0;right:0;z-index:2147483000;display:flex;flex-wrap:wrap;align-items:center;gap:6px 8px;' +
      'padding:calc(7px + env(safe-area-inset-top,0px)) 10px 7px;box-sizing:border-box;' +
      'background:linear-gradient(180deg,#182040 0%,#111830 100%);border-bottom:1px solid #d9c27a;' +
      'box-shadow:0 10px 26px -14px rgba(0,0,0,.85);color:#fffaf0;text-align:left;letter-spacing:-.01em;' +
      'font-family:"Pretendard Variable",Pretendard,-apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Noto Sans KR","Malgun Gothic",sans-serif;' +
      'font-size:13px;line-height:1.35;-webkit-text-size-adjust:100%;' +
      'animation:eeunCrSlide .22s ease-out;}' +
    '@keyframes eeunCrSlide{from{transform:translateY(-100%);opacity:.4}to{transform:none;opacity:1}}' +
    '#' + BAR_ID + ' *{box-sizing:border-box;}' +
    '#' + BAR_ID + ' .eeun-cr-ic{display:inline-flex;align-items:center;justify-content:center;flex:0 0 auto;width:26px;height:26px;border-radius:8px;' +
      'color:#efe2b6;background:rgba(217,194,122,.14);border:1px solid rgba(217,194,122,.42);}' +
    '#' + BAR_ID + ' .eeun-cr-ic svg{display:block;width:15px;height:15px;}' +
    '#' + BAR_ID + ' .eeun-cr-msg{flex:1 1 140px;min-width:0;font-weight:600;color:#fffaf0;word-break:keep-all;}' +
    '#' + BAR_ID + ' .eeun-cr-msg b{color:#efe2b6;font-weight:800;}' +
    '#' + BAR_ID + ' a.eeun-cr-go{flex:0 0 auto;display:inline-flex;align-items:center;justify-content:center;height:34px;padding:0 13px;border-radius:10px;' +
      'background:linear-gradient(180deg,#FCD34D 0%,#F59E0B 55%,#D97706 100%);color:#1C1206;font-weight:800;font-size:13px;letter-spacing:-.02em;' +
      'text-decoration:none;white-space:nowrap;border:0;box-shadow:0 8px 18px -10px rgba(245,158,11,.6),inset 0 1px 0 rgba(255,255,255,.55);}' +
    '#' + BAR_ID + ' a.eeun-cr-go:active{filter:brightness(.95);}' +
    '#' + BAR_ID + ' button.eeun-cr-close{flex:0 0 auto;height:34px;padding:0 10px;border-radius:10px;background:transparent;border:1px solid rgba(246,242,232,.28);' +
      'color:#c3cbec;font-family:inherit;font-size:12px;font-weight:700;line-height:1;cursor:pointer;white-space:nowrap;}' +
    '#' + BAR_ID + ' button.eeun-cr-close:active{color:#fffaf0;}';

  function injectCss() {
    if (document.getElementById(BAR_ID + '-css')) return;
    var st = document.createElement('style');
    st.id = BAR_ID + '-css';
    st.textContent = CSS;
    (document.head || document.documentElement).appendChild(st);
  }

  function mountBar() {
    if (document.getElementById(BAR_ID)) return document.getElementById(BAR_ID);
    injectCss();
    var bar = document.createElement('div');
    bar.id = BAR_ID;
    bar.setAttribute('role', 'region');
    bar.setAttribute('aria-label', '크롬에서 열기 안내');
    bar.setAttribute('data-inapp', inApp.id);
    bar.innerHTML =
      '<span class="eeun-cr-ic" aria-hidden="true">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">' +
          '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0"/><line x1="12" y1="18" x2="12" y2="21"/>' +
        '</svg>' +
      '</span>' +
      '<span class="eeun-cr-msg">마이크 인식을 위해 <b>크롬</b>에서 열어 주세요</span>' +
      '<a class="eeun-cr-go" id="eeun-cr-go" href="' + intentUrl.replace(/&/g, '&amp;').replace(/"/g, '&quot;') + '" rel="noopener">크롬으로 열기</a>' +
      '<button type="button" class="eeun-cr-close" id="eeun-cr-close" aria-label="안내 닫기">닫기</button>';
    (document.body || document.documentElement).appendChild(bar);

    var closeBtn = bar.querySelector('#eeun-cr-close');
    if (closeBtn) {
      closeBtn.addEventListener('click', function (ev) {
        ev.preventDefault();
        state.closed = true;
        try { bar.parentNode && bar.parentNode.removeChild(bar); } catch (e) { try { bar.style.display = 'none'; } catch (e2) {} }
      });
    }
    var goBtn = bar.querySelector('#eeun-cr-go');
    if (goBtn) {
      goBtn.addEventListener('click', function () {
        state.auto = true;
        state.tried = true;
        try { sessionStorage.setItem(seenKey, '1'); } catch (e) {}
      });
    }
    return bar;
  }

  state.close = function () {
    state.closed = true;
    var b = document.getElementById(BAR_ID);
    if (b && b.parentNode) b.parentNode.removeChild(b);
  };

  function start() {
    /* 안내 바 */
    mountBar();

    /* 자동 이동 1회 (루프 방지) */
    if (flagged || tried) return;
    try { sessionStorage.setItem(seenKey, '1'); } catch (e) {}
    state.tried = true;
    state.auto = true;
    setTimeout(function () {
      if (state.closed) return;
      try { window.location.href = intentUrl; } catch (e) {}
    }, 250);

    if (inApp.id === 'kakaotalk') {
      setTimeout(function () {
        if (state.closed) return;
        var vis = 'visible';
        try { vis = document.visibilityState || 'visible'; } catch (e) {}
        if (vis === 'hidden') return; /* intent 로 크롬이 열림 → 중복 시도 금지 */
        state.fallbackTried = true;
        try { window.location.href = kakaoExternalUrl; } catch (e) {}
      }, 1400);
    }
  }

  if (document.body) start();
  else document.addEventListener('DOMContentLoaded', start);
})();
