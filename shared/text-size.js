/* ==========================================================================
   eeunspeechLab · 글자 크기 옵션 (허브 + 19종 도구 공용)   v1.0 · 2026-12-31
   --------------------------------------------------------------------------
   사용법
     · 허브 (CSS 가 rem 기반)
         <script src="../shared/text-size.js" data-mode="rem" data-ui="bar"></script>
         → html{font-size} 를 100% / 115% / 130% 로 바꿔 페이지 전체 글자가 함께 커진다.
         → 화면 아래 고정 바 [글자 크기  A−  A  A+  기본]
     · 도구 (CSS 가 px 기반)
         <script src="../shared/text-size.js"></script>
         → html{zoom} 을 100% / 115% / 130% 로 바꿔 화면 전체를 그대로 키운다.
         → 화면 오른쪽 가운데 작은 [가] 버튼 → 누르면 3단계 선택 패널
   --------------------------------------------------------------------------
   - 선택값은 localStorage 'eeun_text_scale' 에 저장되어 허브·도구 페이지 사이에서도 그대로 유지된다.
   - 기존 페이지 CSS·기능·체험 잠금(trial-gate)은 건드리지 않는다.
     (버튼과 스타일은 이 스크립트가 자기 이름공간(eeun-ts-*)으로 직접 만든다.)
   - 130% 는 390px 폭에서 19종 도구 페이지 모두 가로 넘침 0 을 확인한 상한이다.
   ========================================================================== */
(function () {
  'use strict';
  if (window.__eeunTextSizeLoaded) return;
  window.__eeunTextSizeLoaded = true;

  var KEY = 'eeun_text_scale';
  var LEVELS = [100, 115, 130];
  var NAMES = { 100: '기본', 115: '크게', 130: '아주 크게' };

  var cs = document.currentScript;
  if (!cs) {
    var ss = document.getElementsByTagName('script');
    for (var i = ss.length - 1; i >= 0; i--) {
      if (/text-size\.js/.test(ss[i].src || '')) { cs = ss[i]; break; }
    }
  }
  var mode = (cs && cs.getAttribute('data-mode') === 'rem') ? 'rem' : 'zoom';
  var ui = (cs && cs.getAttribute('data-ui')) || (mode === 'rem' ? 'bar' : 'fab');

  var current = 100;
  var root = document.documentElement;

  function normalize(v) {
    var n = parseInt(v, 10);
    if (LEVELS.indexOf(n) < 0) n = 100;
    return n;
  }
  function readSaved() {
    try { return normalize(localStorage.getItem(KEY)); } catch (e) { return 100; }
  }
  function save(v) {
    try { localStorage.setItem(KEY, String(v)); } catch (e) {}
  }

  /* ---------- 스타일 (한 번만 주입) ---------- */
  var CSS = [
    '.eeun-ts{position:fixed; z-index:90; box-sizing:border-box; -webkit-tap-highlight-color:transparent;',
    ' font-family:"Pretendard Variable",Pretendard,-apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Noto Sans KR","Malgun Gothic",sans-serif;',
    ' color:#F8FAFC; text-align:left; line-height:1.2;}',
    '.eeun-ts *{box-sizing:border-box;}',
    /* 허브용 하단 바 */
    '.eeun-ts-bar{left:50%; bottom:max(10px, env(safe-area-inset-bottom)); transform:translateX(-50%);',
    ' display:flex; align-items:center; gap:6px; padding:6px 8px 6px 14px; border-radius:999px;',
    ' max-width:calc(100vw - 12px); background:rgba(6,16,20,.95); border:1px solid rgba(245,158,11,.6);',
    ' box-shadow:0 16px 36px -12px rgba(0,0,0,.92), inset 0 1px 0 rgba(255,255,255,.14);',
    ' -webkit-backdrop-filter:blur(14px) saturate(140%); backdrop-filter:blur(14px) saturate(140%);}',
    '.eeun-ts-label{font-size:15px; font-weight:800; color:#FCD34D; letter-spacing:-.02em; white-space:nowrap;}',
    '.eeun-ts-btn{appearance:none; -webkit-appearance:none; display:inline-flex; align-items:center; justify-content:center;',
    ' flex:0 0 auto; min-width:44px; height:44px; padding:0 8px; border-radius:999px; cursor:pointer; margin:0;',
    ' border:1px solid rgba(214,240,233,.24); background:rgba(255,255,255,.07); color:#F8FAFC;',
    ' font:800 17px/1 "Pretendard Variable",Pretendard,-apple-system,"Apple SD Gothic Neo","Noto Sans KR",sans-serif; letter-spacing:-.02em;',
    ' transition:background .15s, border-color .15s, transform .12s;}',
    '.eeun-ts-btn:hover{border-color:rgba(245,158,11,.75); background:rgba(245,158,11,.18);}',
    '.eeun-ts-btn:active{transform:scale(.94);}',
    '.eeun-ts-btn:focus-visible{outline:2px solid #FCD34D; outline-offset:2px;}',
    '.eeun-ts-btn[disabled]{opacity:.45; cursor:default; pointer-events:none;}',
    '.eeun-ts-state{min-width:58px; padding:0 2px; text-align:center; font-size:15px; font-weight:800; color:#F8FAFC; white-space:nowrap;}',
    /* 도구용 [가] 버튼 + 패널 */
    '.eeun-ts-fab{right:10px; top:50%; transform:translateY(-50%); width:44px; height:44px; padding:0; margin:0;',
    ' display:grid; place-items:center; border-radius:50%; cursor:pointer; appearance:none; -webkit-appearance:none;',
    ' background:rgba(6,16,20,.92); border:1px solid rgba(245,158,11,.6); color:#FCD34D;',
    ' font:800 16px/1 "Pretendard Variable",Pretendard,-apple-system,"Apple SD Gothic Neo","Noto Sans KR",sans-serif;',
    ' box-shadow:0 12px 28px -10px rgba(0,0,0,.88), inset 0 1px 0 rgba(255,255,255,.12);',
    ' -webkit-backdrop-filter:blur(12px); backdrop-filter:blur(12px);}',
    '.eeun-ts-fab:focus-visible{outline:2px solid #FCD34D; outline-offset:2px;}',
    '.eeun-ts-panel{right:10px; top:calc(50% + 32px); display:flex; flex-direction:column; gap:4px; padding:6px; border-radius:16px;',
    ' background:rgba(6,16,20,.97); border:1px solid rgba(245,158,11,.55);',
    ' box-shadow:0 18px 40px -14px rgba(0,0,0,.92), inset 0 1px 0 rgba(255,255,255,.12);}',
    '.eeun-ts-panel[hidden]{display:none !important;}',
    '.eeun-ts-opt{appearance:none; -webkit-appearance:none; display:block; width:100%; min-height:44px; padding:0 14px; border-radius:11px;',
    ' border:1px solid transparent; background:rgba(255,255,255,.05); color:#E2E8F0; cursor:pointer; white-space:nowrap; margin:0;',
    ' font:700 15px/1.2 "Pretendard Variable",Pretendard,-apple-system,"Apple SD Gothic Neo","Noto Sans KR",sans-serif; letter-spacing:-.02em;}',
    '.eeun-ts-opt:hover{border-color:rgba(245,158,11,.6);}',
    '.eeun-ts-opt:focus-visible{outline:2px solid #FCD34D; outline-offset:2px;}',
    '.eeun-ts-opt[aria-pressed="true"]{color:#1C1206; background:linear-gradient(180deg,#FCD34D,#F59E0B); font-weight:800;}'
  ].join('\n');

  function injectCss() {
    if (document.getElementById('eeunTextSizeCss')) return;
    var st = document.createElement('style');
    st.id = 'eeunTextSizeCss';
    st.textContent = CSS;
    (document.head || document.documentElement).appendChild(st);
  }

  /* ---------- 적용 ---------- */
  function apply(v, persist) {
    var level = normalize(v);
    current = level;
    if (mode === 'rem') {
      root.style.fontSize = level + '%';
    } else {
      root.style.zoom = String(level / 100);
    }
    root.setAttribute('data-text-scale', String(level));
    if (persist !== false) save(level);
    render();
  }

  /* ---------- UI ---------- */
  var els = { bar: null, state: null, down: null, reset: null, up: null, fab: null, panel: null, opts: [] };

  function mkBtn(label, aria, cls) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = cls;
    b.textContent = label;
    b.setAttribute('aria-label', aria);
    b.title = aria;
    return b;
  }

  function step(delta) {
    var i = LEVELS.indexOf(current) + delta;
    if (i < 0) i = 0;
    if (i >= LEVELS.length) i = LEVELS.length - 1;
    apply(LEVELS[i], true);
  }

  function closePanel() {
    if (!els.panel) return;
    els.panel.hidden = true;
    if (els.fab) els.fab.setAttribute('aria-expanded', 'false');
  }
  function togglePanel() {
    if (!els.panel) return;
    var open = els.panel.hidden;
    els.panel.hidden = !open;
    if (els.fab) els.fab.setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  function render() {
    if (els.state) els.state.textContent = NAMES[current] || '기본';
    if (els.down) els.down.disabled = current <= LEVELS[0];
    if (els.up) els.up.disabled = current >= LEVELS[LEVELS.length - 1];
    if (els.reset) els.reset.disabled = current === 100;
    for (var i = 0; i < els.opts.length; i++) {
      var lv = LEVELS[i];
      els.opts[i].setAttribute('aria-pressed', lv === current ? 'true' : 'false');
    }
    if (els.fab) els.fab.setAttribute('aria-label', '글자 크기 조절 · 지금 ' + (NAMES[current] || '기본'));
  }

  function buildBar() {
    var bar = document.createElement('div');
    bar.className = 'eeun-ts eeun-ts-bar';
    bar.id = 'eeunTextSizeBar';
    bar.setAttribute('role', 'group');
    bar.setAttribute('aria-label', '글자 크기 조절');

    var label = document.createElement('span');
    label.className = 'eeun-ts-label';
    label.textContent = '글자 크기';
    bar.appendChild(label);

    els.down = mkBtn('A\u2212', '글자 작게', 'eeun-ts-btn');
    els.reset = mkBtn('A', '글자 크기 기본(100%)으로', 'eeun-ts-btn');
    els.up = mkBtn('A+', '글자 크게', 'eeun-ts-btn');
    bar.appendChild(els.down);
    bar.appendChild(els.reset);
    bar.appendChild(els.up);

    els.state = document.createElement('span');
    els.state.className = 'eeun-ts-state';
    els.state.setAttribute('aria-live', 'polite');
    bar.appendChild(els.state);

    els.bar = bar;
    document.body.appendChild(bar);

    els.down.addEventListener('click', function () { step(-1); });
    els.up.addEventListener('click', function () { step(1); });
    els.reset.addEventListener('click', function () { apply(100, true); });
  }

  function buildFab() {
    var fab = document.createElement('button');
    fab.type = 'button';
    fab.id = 'eeunTextSizeFab';
    fab.className = 'eeun-ts eeun-ts-fab';
    fab.textContent = '가';
    fab.setAttribute('aria-haspopup', 'true');
    fab.setAttribute('aria-expanded', 'false');
    fab.setAttribute('aria-controls', 'eeunTextSizePanel');
    document.body.appendChild(fab);

    var panel = document.createElement('div');
    panel.id = 'eeunTextSizePanel';
    panel.className = 'eeun-ts eeun-ts-panel';
    panel.setAttribute('role', 'group');
    panel.setAttribute('aria-label', '글자 크기 선택');
    panel.hidden = true;
    for (var i = 0; i < LEVELS.length; i++) {
      (function (lv) {
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'eeun-ts-opt';
        b.textContent = NAMES[lv] + ' ' + lv + '%';
        b.setAttribute('aria-pressed', lv === current ? 'true' : 'false');
        b.addEventListener('click', function () { apply(lv, true); closePanel(); });
        panel.appendChild(b);
        els.opts.push(b);
      })(LEVELS[i]);
    }
    document.body.appendChild(panel);

    els.fab = fab;
    els.panel = panel;
    fab.addEventListener('click', function (ev) { ev.stopPropagation(); togglePanel(); });
    document.addEventListener('click', function (ev) {
      if (panel.hidden) return;
      if (ev.target === fab || fab.contains(ev.target) || panel.contains(ev.target)) return;
      closePanel();
    });
    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape' && !panel.hidden) { closePanel(); fab.focus(); }
    });
  }

  function build() {
    if (document.getElementById('eeunTextSizeBar') || document.getElementById('eeunTextSizeFab')) return;
    injectCss();
    if (ui === 'bar') buildBar(); else buildFab();
    render();
  }

  /* 다른 탭에서 바꾼 값도 따라간다 */
  window.addEventListener('storage', function (ev) {
    if (ev.key !== KEY) return;
    apply(readSaved(), false);
  });

  /* 초기 적용: FOUC 를 줄이려고 스크립트가 실행되는 즉시 적용 */
  current = readSaved();
  if (mode === 'rem') root.style.fontSize = current + '%';
  else root.style.zoom = String(current / 100);
  root.setAttribute('data-text-scale', String(current));

  if (document.body) build();
  else document.addEventListener('DOMContentLoaded', build);

  window.EeunTextSize = {
    levels: LEVELS.slice(),
    names: NAMES,
    mode: mode,
    get: function () { return current; },
    set: function (v) { apply(v, true); }
  };
})();
