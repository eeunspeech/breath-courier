/* ==========================================================================
   eeunspeechLab · 예시 문장 글자 크기 (스피치 도구 공용)   v1.0 · 2026-12-31
   --------------------------------------------------------------------------
   사용법 (페이지 본문 끝, 다른 shared 스크립트 옆에 한 줄)
     <script src="../shared/sample-font.js" data-tool="roulette"></script>

   표식
     · <div data-sample-text>…</div>
         → 그 요소의 글자 크기를 조절하고, 바로 뒤에 컨트롤 바를 붙인다.
     · <div data-sample-box data-sample-target="#innerText">…</div>
         → 안쪽 대상(셀렉터)의 글자 크기를 조절하고, 바는 이 틀 바로 뒤에 붙인다.

   - 4단계(기본 100% · 115% · 130% · 150%), 선택값은 localStorage
     'eeun_sample_font_<tool>' 에 저장되어 새로고침 후에도 유지된다.
   - 글자 크기는 대상 요소의 inline font-size(px)로 적용하므로, html zoom 을 쓰는
     shared/text-size.js(100/115/130%)와 겹쳐도 함께 커진다.
   - 스타일은 이 스크립트가 직접 주입한다(19번 script-edit 남색·금색 토큰).
   ========================================================================== */
(function () {
  'use strict';
  if (window.__eeunSampleFontLoaded) return;
  window.__eeunSampleFontLoaded = true;

  var LEVELS = [1, 1.15, 1.3, 1.5];
  var NAMES = ['기본', '크게', '더 크게', '가장 크게'];

  var cs = document.currentScript;
  function detectTool() {
    if (cs && cs.getAttribute('data-tool')) return cs.getAttribute('data-tool');
    var p = location.pathname.replace(/\/index\.html?$/i, '/').replace(/\/+$/, '');
    var seg = p.split('/').filter(Boolean).pop() || 'breath';
    return seg;
  }
  var TOOL = detectTool();
  var KEY = 'eeun_sample_font_' + TOOL;

  var CSS = [
    '.eeun-sf{display:flex; align-items:center; gap:6px; flex-wrap:nowrap; width:100%; box-sizing:border-box;',
    ' margin:10px 0 2px; padding:5px 6px 5px 12px; border-radius:14px;',
    ' background:#0c173f; border:1px solid #2c3763; color:#fffaf0;',
    ' font-family:"Pretendard Variable",Pretendard,-apple-system,"Apple SD Gothic Neo","Noto Sans KR","Malgun Gothic",sans-serif;',
    ' line-height:1.2; -webkit-tap-highlight-color:transparent;}',
    '.eeun-sf *{box-sizing:border-box;}',
    '.eeun-sf-lab{font-size:13px; font-weight:800; color:#e3cf8f; letter-spacing:-.01em; white-space:nowrap; margin-right:auto;}',
    '.eeun-sf-lab small{display:block; font-size:11px; font-weight:700; color:#8b96c4; letter-spacing:0; margin-top:1px;}',
    '.eeun-sf-btn{appearance:none; -webkit-appearance:none; display:inline-flex; align-items:center; justify-content:center;',
    ' flex:0 0 auto; min-width:44px; height:44px; padding:0 8px; margin:0; border-radius:11px; cursor:pointer;',
    ' border:1px solid #2c3763; background:#151d3d; color:#fffaf0;',
    ' font:800 15px/1 "Pretendard Variable",Pretendard,-apple-system,"Apple SD Gothic Neo","Noto Sans KR",sans-serif;',
    ' transition:background .15s, border-color .15s, transform .1s;}',
    '.eeun-sf-btn:hover{border-color:#d9c27a; background:rgba(217,194,122,.16);}',
    '.eeun-sf-btn:active{transform:scale(.95);}',
    '.eeun-sf-btn:focus-visible{outline:2px solid #e3cf8f; outline-offset:2px;}',
    '.eeun-sf-btn:disabled{opacity:.38; cursor:default; pointer-events:none;}',
    '.eeun-sf-val{flex:0 0 auto; min-width:48px; text-align:center; font-size:14px; font-weight:800; color:#fffaf0;',
    ' font-variant-numeric:tabular-nums; white-space:nowrap;}',
    '.eeun-sf-reset{padding:0 12px; font-size:13px; font-weight:800; color:#e3cf8f; border-color:rgba(217,194,122,.5); background:transparent;}',
    '.eeun-sf-reset:hover{background:rgba(217,194,122,.14);}',
    '@media(max-width:360px){.eeun-sf{gap:4px; padding-left:9px;} .eeun-sf-lab small{display:none;} .eeun-sf-reset{padding:0 8px;}}'
  ].join('\n');

  function injectCss() {
    if (document.getElementById('eeunSampleFontCss')) return;
    var st = document.createElement('style');
    st.id = 'eeunSampleFontCss';
    st.textContent = CSS;
    (document.head || document.documentElement).appendChild(st);
  }

  function readSaved() {
    var n = parseInt(localStorage.getItem(KEY), 10);
    if (isNaN(n) || n < 0 || n >= LEVELS.length) n = 0;
    return n;
  }
  function writeSaved(n) {
    try { localStorage.setItem(KEY, String(n)); } catch (e) {}
  }

  var items = [];   // {el, bar, down, up, val, reset, base}
  var current = readSaved();

  function measureBase(el) {
    var fs = parseFloat(getComputedStyle(el).fontSize);
    if (!fs || isNaN(fs)) {
      var p = el.parentElement;
      fs = p ? parseFloat(getComputedStyle(p).fontSize) : 16;
      if (!fs || isNaN(fs)) fs = 16;
    }
    return fs;
  }

  function applyTo(item) {
    var px = Math.round(item.base * LEVELS[current] * 10) / 10;
    if (current === 0) item.el.style.removeProperty('font-size');
    else item.el.style.setProperty('font-size', px + 'px', 'important');
    item.val.textContent = Math.round(px) + 'px';
    item.down.disabled = current <= 0;
    item.up.disabled = current >= LEVELS.length - 1;
    item.reset.disabled = current === 0;
    item.bar.setAttribute('data-level', String(current));
  }

  function applyAll(save) {
    for (var i = 0; i < items.length; i++) applyTo(items[i]);
    if (save) writeSaved(current);
    root.setAttribute('data-sample-font-level', String(current));
  }

  function buildBar(item) {
    var bar = document.createElement('div');
    bar.className = 'eeun-sf';
    bar.setAttribute('role', 'group');
    bar.setAttribute('aria-label', '예시 문장 글자 크기 조절');

    var lab = document.createElement('span');
    lab.className = 'eeun-sf-lab';
    lab.textContent = '글자 크기';
    var sub = document.createElement('small');
    sub.textContent = '예시 문장';
    lab.appendChild(sub);
    bar.appendChild(lab);

    var down = document.createElement('button');
    down.type = 'button'; down.className = 'eeun-sf-btn'; down.textContent = 'A\u2212';
    down.setAttribute('aria-label', '예시 문장 글자 작게');
    down.addEventListener('click', function () { if (current > 0) { current--; applyAll(true); } });

    var val = document.createElement('span');
    val.className = 'eeun-sf-val';
    val.setAttribute('aria-live', 'polite');
    val.title = NAMES[current] + ' ' + Math.round(LEVELS[current] * 100) + '%';

    var up = document.createElement('button');
    up.type = 'button'; up.className = 'eeun-sf-btn'; up.textContent = 'A+';
    up.setAttribute('aria-label', '예시 문장 글자 크게');
    up.addEventListener('click', function () { if (current < LEVELS.length - 1) { current++; applyAll(true); } });

    var reset = document.createElement('button');
    reset.type = 'button'; reset.className = 'eeun-sf-btn eeun-sf-reset'; reset.textContent = '기본';
    reset.setAttribute('aria-label', '예시 문장 글자 크기 기본으로');
    reset.addEventListener('click', function () { current = 0; applyAll(true); });

    bar.appendChild(down); bar.appendChild(val); bar.appendChild(up); bar.appendChild(reset);

    item.bar = bar; item.down = down; item.up = up; item.val = val; item.reset = reset;
    item.val.title = NAMES[current] + ' ' + Math.round(LEVELS[current] * 100) + '%';
  }

  function init() {
    if (!document.body) return;
    var boxes = document.querySelectorAll('[data-sample-text], [data-sample-box]');
    if (!boxes.length) return;
    injectCss();
    for (var i = 0; i < boxes.length; i++) {
      var box = boxes[i];
      var target = box;
      if (box.hasAttribute('data-sample-box')) {
        var sel = box.getAttribute('data-sample-target');
        var inner = sel ? box.querySelector(sel) : null;
        if (!inner) continue;
        target = inner;
      }
      var item = { el: target, base: measureBase(target) };
      buildBar(item);
      if (box.parentNode) box.parentNode.insertBefore(item.bar, box.nextSibling);
      items.push(item);
    }
    if (!items.length) return;
    applyAll(false);
  }

  var root = document.documentElement;
  root.setAttribute('data-sample-font-level', String(current));

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  window.EeunSampleFont = {
    tool: TOOL, key: KEY, levels: LEVELS.slice(), names: NAMES.slice(),
    get: function () { return current; },
    set: function (n) {
      n = parseInt(n, 10);
      if (isNaN(n) || n < 0 || n >= LEVELS.length) n = 0;
      current = n; applyAll(true);
      for (var i = 0; i < items.length; i++) items[i].val.title = NAMES[current] + ' ' + Math.round(LEVELS[current] * 100) + '%';
    },
    targets: function () { return items.map(function (it) { return it.el; }); }
  };
})();
