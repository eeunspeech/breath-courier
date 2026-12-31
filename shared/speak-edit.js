/* ==========================================================================
   eeunspeechLab · 말로 첨삭 + 프롬프터 (공용)   v2.0 · 2026-12-31
   --------------------------------------------------------------------------
   말로 답하는(스피치 훈련) 8종 도구에 공용으로 붙는 「첨삭」 동그란 버튼.
     · 화면 맨 아래 오른쪽, 공용 하단 모서리 도크(#eeunCornerDock) 안에서
       shared/text-size.js 의 돋보기 버튼과 나란히(간격 8px) 선다.
     ① 말하기  Web Speech API(ko-KR, 연속 인식) 받아쓰기 — 중간 결과 회색, 확정문 누적
     ② 첨삭    도구별 한도 — 기본 400자 · 무료 3회(localStorage eeun_speak_edit_quota),
               18번 스피치 진단(diagnose)은 200자 · 무료 1회(eeun_speak_edit_quota_diagnose)
     ③ 결과    워커 POST /api/edit {text, tone, tier:"basic", stage:1}
               → 실전 리딩 마킹본(구간 헤더 · 지시 박스 · ∨ · / · 곡선 · 장음 · 강조 · 음영)
               → 연필 첨삭 양식: 강조어는 연한 회색 반투명 연필 동그라미(fill:none, 글자 뒤),
                  곡선·∨·/·장음은 연필 회색, 음영은 옅은 형광펜 — 본문 가독성 최우선
     ④ 프롬프터 전체화면 다크 스테이지 · 자동 스크롤(0.5~3.0×, 기본 0.8×) · 글자 크기 · ESC
   - AI 실패(429·502·네트워크) 시 서버 문구 + 받아쓴 원문 .txt 다운로드
   - 색·글꼴은 19번 아나운서 대본 첨삭(script-edit) 토큰 그대로
   - 기존 페이지 CSS·기능·시험(trial-gate)·라이선스는 건드리지 않는다(이름공간 eeun-se-*)
   사용법: 페이지 끝에 <script src="../shared/speak-edit.js"></script> 한 줄
   ========================================================================== */
(function () {
  'use strict';
  if (window.__eeunSpeakEditLoaded) return;
  window.__eeunSpeakEditLoaded = true;

  /* ─── 설정 ─────────────────────────────────────────────────────────── */
  var API_BASE = window.__API_BASE__ || 'https://eeun-script-edit-api.eeunspeech.workers.dev';
  /* 도구별 무료 체험 한도 — 기본 400자·3회, 18번 스피치 진단(diagnose)은 200자·1회(별도 저장 키) */
  var LIMITS_DEFAULT = { maxChars: 400, maxFree: 3, quotaKey: 'eeun_speak_edit_quota' };
  var LIMITS_BY_TOOL = {
    'diagnose': { maxChars: 200, maxFree: 1, quotaKey: 'eeun_speak_edit_quota_diagnose' }
  };
  var UNLOCK_KEY = 'eeun_speak_edit_unlock';
  var API_TIMEOUT_MS = 45000;
  var TONES = ['뉴스', '발표·강의', '설명', '유튜브·쇼츠', '행사 사회'];
  var TONE_BY_TOOL = {
    'roulette': '발표·강의',
    'adlib-board': '행사 사회',
    'press-qa': '뉴스',
    'audit-defense': '뉴스',
    'policy-pitch': '뉴스',
    'crisis-radar': '뉴스',
    'score-sim': '발표·강의',
    'diagnose': '발표·강의'
  };
  var PROMPTER_BASE = 0.36;        /* 기준선 비율 — CSS --rd-base:36% 와 같은 값 */
  var PROMPTER_BASE_SPEED = 34;    /* 1.0× 일 때 초당 픽셀 */
  var PROMPTER_DEFAULT_SPEED = 0.8;
  var PROMPTER_DEFAULT_FONT = 38;
  var PROMPTER_FONT_MIN = 24, PROMPTER_FONT_MAX = 60;

  function detectTool() {
    var segs = (location.pathname || '').split('/').filter(Boolean);
    for (var i = segs.length - 1; i >= 0; i--) {
      if (Object.prototype.hasOwnProperty.call(TONE_BY_TOOL, segs[i])) return segs[i];
    }
    return '';
  }
  var TOOL = detectTool();
  var DEFAULT_TONE = TONE_BY_TOOL[TOOL] || '뉴스';
  var LIMITS = LIMITS_BY_TOOL[TOOL] || LIMITS_DEFAULT;
  var MAX_CHARS = LIMITS.maxChars;
  var FREE_TRIALS = LIMITS.maxFree;
  var QUOTA_KEY = LIMITS.quotaKey;
  function volumeBase() {
    if (MAX_CHARS === 400) return '약 400자 · A4 반 장 · 약 1분 분량';
    return '약 ' + MAX_CHARS + '자 · ' + (MAX_CHARS <= 200 ? 'A4 1/4장' : 'A4 ' + Math.ceil(MAX_CHARS / 400 * 2) + '/4장') +
      ' · 약 ' + fmtDur(readingSeconds(MAX_CHARS)) + ' 분량';
  }

  /* ─── 작은 도우미 ─────────────────────────────────────────────────── */
  function byId(id) { return document.getElementById(id); }
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }
  /* 주의: 작은따옴표(')는 이스케이프하지 않는다 — 장음 '' 표시(글자'')가 마킹 문자라서 */
  function escMark(s) {
    return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c];
    });
  }

  /* ==========================================================================
     1) 실전 리딩 마킹본 렌더러 — script-edit의 파서·곡선 장식을 최소 이식
        [구간 헤더] · [감정어 / 어조 / 템포] · **강조** · ==음영== · 글자'' 장음 ·
        ∨ 쉬어가기 · / 끊어읽기 · ↗ 상승 / ↘ 하강 곡선 · 남: / 여: 화자 · <지시문>
     ========================================================================== */
  function decorateArrows(root) {
    var arrowRe = /[↗↘]/;
    var guard = 0;
    while (guard++ < 200) {
      var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null);
      var nodes = [];
      var arrowNode = null, off = -1;
      while (walker.nextNode()) {
        var n = walker.currentNode;
        nodes.push(n);
        if (off < 0 && arrowRe.test(n.nodeValue)) { off = n.nodeValue.search(arrowRe); arrowNode = n; }
      }
      if (!arrowNode) break;
      var arrow = arrowNode.nodeValue[off];
      var rec = [];
      var ni = nodes.indexOf(arrowNode), j = off - 1, count = 0;
      while (count < 14) {
        if (j < 0) {
          ni--;
          while (ni >= 0 && nodes[ni].nodeValue.length === 0) ni--;
          if (ni < 0) break;
          j = nodes[ni].nodeValue.length - 1;
          continue;
        }
        var ch = nodes[ni].nodeValue[j];
        if (!/[가-힣0-9 ,]/.test(ch)) break;
        if (ch === ' ' && !(rec.length && rec[0].node.nodeValue[rec[0].idx] === ',')) break;
        rec.unshift({ node: nodes[ni], idx: j });
        count++; j--;
      }
      while (rec.length && rec[0].node.nodeValue[rec[0].idx] === ' ') rec.shift();
      var av = arrowNode.nodeValue;
      arrowNode.nodeValue = av.slice(0, off) + av.slice(off + 1);
      if (rec.length < 2) continue;
      try {
        var first = rec[0];
        var range = document.createRange();
        range.setStart(first.node, first.idx);
        range.setEnd(arrowNode, off);
        var frag = range.extractContents();
        var span = document.createElement('span');
        span.className = 'swoosh';
        span.appendChild(frag);
        var svgNS = 'http://www.w3.org/2000/svg';
        var svg = document.createElementNS(svgNS, 'svg');
        svg.setAttribute('viewBox', '0 0 100 40');
        svg.setAttribute('preserveAspectRatio', 'none');
        svg.setAttribute('aria-hidden', 'true');
        var path = document.createElementNS(svgNS, 'path');
        path.setAttribute('d', arrow === '↗' ? 'M2,36 C30,32 68,20 98,4' : 'M2,4 C30,8 68,20 98,36');
        svg.appendChild(path);
        span.appendChild(svg);
        range.insertNode(span);
        var pv = span.previousSibling;
        while (pv && pv.nodeType === 1 && !pv.textContent && !pv.children.length) {
          var nx = pv.previousSibling; pv.remove(); pv = nx;
        }
      } catch (e) { /* 곡선을 못 그려도 화살표는 지워진 상태 */ }
    }
  }

  function renderEdited(text) {
    var box = document.createElement('div');
    var lines = String(text == null ? '' : text).split(/\n+/).map(function (s) { return s.trim(); }).filter(Boolean);
    var html = [];
    for (var li = 0; li < lines.length; li++) {
      var line = lines[li];
      if (/^\[[^\]]+\]$/.test(line) && line.indexOf('/') < 0) { html.push('<div class="sec">' + esc(line) + '</div>'); continue; }
      var gm = /^\[([^\]]+?)\/([^\]]+)\]$/.exec(line);
      if (gm) {
        html.push('<div class="guide">[<span class="kw">' + esc(gm[1].trim()) + '</span> / ' + esc(gm[2].trim()) + ']</div>');
        continue;
      }
      if (/^<[^>]{1,80}>$/.test(line)) { html.push('<div class="cue">' + esc(line) + '</div>'); continue; }
      var s = escMark(line);
      s = s.replace(/\//g, '\u0001').replace(/∨/g, '\u0002');
      s = s.replace(/^(남|여|남자|여자|남녀|남\s*[,·]\s*[녀여]|사회자|진행자|아나운서|해설자?|패널\s*\d?|발표자|강사|연사|리포터|기자|진행|MC)(\s*:\s*)/, '<span class="speaker">$1$2</span>');
      s = s.replace(/==(.+?)==/g, '<span class="shade">$1</span>');
      s = s.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');
      s = s.replace(/([가-힣])''/g, '<span class="longv">$1</span>');
      s = s.replace(/\u0001/g, '<span class="breath">/</span>').replace(/\u0002/g, '<span class="pause">∨</span>');
      html.push('<p>' + s + '</p>');
    }
    box.innerHTML = html.join('');
    decorateArrows(box);
    return box.innerHTML;
  }

  /* ==========================================================================
     2) 무료 체험 카운터 (400자 · 3회) · 강사 코드 해제
     ========================================================================== */
  function readUsed() {
    var raw = lsGet(QUOTA_KEY);
    if (!raw) return 0;
    try {
      var o = JSON.parse(raw);
      var n = (typeof o === 'number') ? o : (o && +o.used);
      n = Math.floor(n || 0);
      return n < 0 ? 0 : n;
    } catch (e) { return 0; }
  }
  function writeUsed(n) { lsSet(QUOTA_KEY, JSON.stringify({ used: n, ts: Date.now() })); }
  function readUnlock() {
    var raw = lsGet(UNLOCK_KEY);
    if (!raw) return null;
    try {
      var o = JSON.parse(raw);
      if (!o || typeof o !== 'object') return null;
      if (o.exp && /^\d{8}$/.test(o.exp)) {
        var y = +o.exp.slice(0, 4), m = +o.exp.slice(4, 6), d = +o.exp.slice(6, 8);
        var end = Date.UTC(y, m - 1, d, 14, 59, 59);   /* 만료일 당일 23:59:59 KST */
        if (Date.now() > end) return null;
      }
      return o;
    } catch (e) { return null; }
  }
  function isUnlocked() { return !!readUnlock(); }
  function remaining() { return Math.max(0, FREE_TRIALS - readUsed()); }
  function canEdit() { return isUnlocked() || remaining() > 0; }

  function readingSeconds(n) { return Math.max(1, Math.round(n / 5.5)); }  /* 한국어 낭독 약 초당 5.5자 */
  function fmtDur(sec) { return sec >= 60 ? Math.floor(sec / 60) + '분 ' + (sec % 60) + '초' : sec + '초'; }

  /* ==========================================================================
     3) 스타일 (한 번만 주입) — script-edit 토큰 그대로
        --navy #111830 · 카드 #151d3d · 선 #2c3763 · 금색 #d9c27a · 크림 #fffaf0
        · 종이 #fdf8ec · 잉크 #1c1e33
     ========================================================================== */
  var CSS = `
.eeun-corner{position:fixed; right:12px; bottom:calc(16px + env(safe-area-inset-bottom,0px) + var(--eeun-corner-lift,0px)); z-index:45; display:flex; align-items:center; gap:8px; pointer-events:none; box-sizing:border-box;}
.eeun-corner>*{pointer-events:auto;}
.eeun-se-fab{position:relative; width:54px; height:54px; min-height:54px; padding:0; margin:0; display:inline-flex; flex-direction:column; align-items:center; justify-content:center; gap:1px; border-radius:50%; cursor:pointer; -webkit-appearance:none; appearance:none; background:linear-gradient(180deg, rgba(27,37,80,.98), rgba(17,24,48,.98)); border:1.5px solid rgba(217,194,122,.9); color:#e3cf8f; font:800 13.5px/1 "Pretendard Variable",Pretendard,-apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Noto Sans KR","Malgun Gothic",sans-serif; letter-spacing:-.02em; white-space:nowrap; box-shadow:0 12px 26px -10px rgba(0,0,0,.85), inset 0 1px 0 rgba(255,255,255,.10); -webkit-backdrop-filter:blur(12px); backdrop-filter:blur(12px); -webkit-tap-highlight-color:transparent; transition:transform .12s ease, border-color .15s ease;}
.eeun-se-fab svg{display:block; width:15px; height:15px; pointer-events:none;}
.eeun-se-fab .eeun-se-fab-tx{display:block; font-size:13.5px; font-weight:800; line-height:1; letter-spacing:-.02em;}
.eeun-se-fab:hover{border-color:#e3cf8f;}
.eeun-se-fab:active{transform:scale(.95);}
.eeun-se-fab:focus-visible{outline:2px solid #d9c27a; outline-offset:2px;}
.eeun-se-fab[hidden]{display:none !important;}

#eeunSeRoot{position:fixed; inset:0; z-index:1200; display:flex; align-items:center; justify-content:center; padding:max(14px, env(safe-area-inset-top)) 12px max(14px, env(safe-area-inset-bottom)); background:rgba(4,8,20,.80); -webkit-backdrop-filter:blur(8px); backdrop-filter:blur(8px); font-family:"Pretendard Variable",Pretendard,-apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Noto Sans KR","Malgun Gothic",sans-serif; color:#fff; text-align:left; line-height:1.5; letter-spacing:-.01em; -webkit-font-smoothing:antialiased; -webkit-text-size-adjust:100%;}
#eeunSeRoot[hidden]{display:none !important;}
#eeunSeRoot *,.eeun-se-prompter *{box-sizing:border-box;}
#eeunSeRoot [hidden],.eeun-se-prompter [hidden]{display:none !important;}
#eeunSeRoot .eeun-se-card{width:100%; max-width:440px; max-height:min(92vh,900px); display:flex; flex-direction:column; background:linear-gradient(170deg,#182040 0%,#151d3d 34%,#111830 100%); border:1px solid #2c3763; border-radius:22px; box-shadow:0 30px 80px -24px rgba(0,0,0,.92), inset 0 1px 0 rgba(255,255,255,.07); overflow:hidden; outline:none; animation:eeunSePop .26s cubic-bezier(.2,.9,.25,1);}
@keyframes eeunSePop{from{opacity:0; transform:translateY(12px) scale(.97);}}
#eeunSeRoot .eeun-se-head{flex:none; display:flex; align-items:flex-start; justify-content:space-between; gap:10px; padding:15px 16px 12px 18px; border-bottom:1px solid #2c3763; background:linear-gradient(180deg, rgba(217,194,122,.07), rgba(217,194,122,0));}
#eeunSeRoot .eeun-se-eyebrow{font-size:10px; font-weight:800; letter-spacing:.26em; color:#d9c27a; opacity:.92;}
#eeunSeRoot h2#eeunSeTitle{margin:4px 0 0; font-family:'Noto Serif KR',"Noto Serif KR",serif; font-size:22px; font-weight:900; line-height:1.3; letter-spacing:-.02em; color:#fffaf0;}
#eeunSeRoot .eeun-se-x{flex:none; width:38px; height:38px; min-height:38px; padding:0; margin:0; display:grid; place-items:center; border-radius:50%; border:1px solid #2c3763; background:rgba(255,255,255,.04); color:#e3cf8f; font:800 15px/1 "Pretendard Variable",Pretendard,sans-serif; cursor:pointer; -webkit-appearance:none; appearance:none;}
#eeunSeRoot .eeun-se-x:focus-visible{outline:2px solid #d9c27a; outline-offset:2px;}
#eeunSeRoot .eeun-se-body{flex:1; min-height:0; overflow-y:auto; -webkit-overflow-scrolling:touch; padding:14px 16px calc(16px + env(safe-area-inset-bottom,0px));}
#eeunSeRoot .eeun-se-microw{display:flex; align-items:center; gap:10px;}
#eeunSeRoot .eeun-se-micstate{font-size:12.5px; font-weight:700; color:#a9b3dd;}
#eeunSeRoot .eeun-se-btn{display:inline-flex; align-items:center; justify-content:center; gap:6px; min-height:46px; padding:0 16px; margin:0; border-radius:12px; border:1.5px solid #d9c27a; background:transparent; color:#d9c27a; font:800 15px/1.2 "Pretendard Variable",Pretendard,-apple-system,"Apple SD Gothic Neo","Noto Sans KR",sans-serif; letter-spacing:-.01em; cursor:pointer; text-decoration:none; -webkit-appearance:none; appearance:none; transition:background .15s, border-color .15s, opacity .15s, transform .12s; white-space:nowrap;}
#eeunSeRoot .eeun-se-btn:active{transform:scale(.98);}
#eeunSeRoot .eeun-se-btn:focus-visible{outline:2px solid #e3cf8f; outline-offset:2px;}
#eeunSeRoot .eeun-se-btn:disabled{opacity:.42; cursor:default; pointer-events:none;}
#eeunSeRoot .eeun-se-btn.mic{min-width:128px; background:linear-gradient(180deg, rgba(217,194,122,.14), rgba(217,194,122,.04));}
#eeunSeRoot .eeun-se-btn.mic.listening{background:rgba(251,113,133,.16); border-color:#fb7185; color:#fecdd3;}
#eeunSeRoot .eeun-se-btn.primary{display:flex; width:100%; min-height:52px; margin-top:12px; background:linear-gradient(180deg,#e3cf8f 0%,#d9c27a 60%,#c9b065 100%); border-color:#d9c27a; color:#231a00; font-size:16px; font-weight:900; box-shadow:0 12px 26px -14px rgba(217,194,122,.65), inset 0 1px 0 rgba(255,255,255,.45);}
#eeunSeRoot .eeun-se-btn.sm{min-height:42px; padding:0 12px; font-size:13.5px;}
#eeunSeRoot .eeun-se-btn.link{display:flex; width:100%; margin-top:10px; text-align:center; white-space:normal;}
#eeunSeRoot textarea.eeun-se-ta{display:block; width:100%; min-height:150px; margin:10px 0 0; padding:13px 14px; border-radius:12px; border:1px solid #2c3763; background:#0c173f; color:#fff; font:500 16px/1.7 "Pretendard Variable",Pretendard,-apple-system,"Apple SD Gothic Neo","Noto Sans KR",sans-serif; resize:vertical; outline:none; -webkit-appearance:none; appearance:none;}
#eeunSeRoot textarea.eeun-se-ta::placeholder{color:#5f6ca3;}
#eeunSeRoot textarea.eeun-se-ta:focus{border-color:#d9c27a; box-shadow:0 0 0 3px rgba(217,194,122,.16);}
#eeunSeRoot .eeun-se-interim{display:none; margin-top:8px; font-size:14px; line-height:1.5; color:#9aa3b8; font-style:italic; word-break:keep-all;}
#eeunSeRoot .eeun-se-interim.on{display:block;}
#eeunSeRoot .eeun-se-note{margin-top:10px; padding:10px 12px; border-radius:10px; font-size:13px; font-weight:600; line-height:1.55; color:#fde68a; background:rgba(217,194,122,.10); border:1px solid rgba(217,194,122,.30); word-break:keep-all; white-space:pre-line;}
#eeunSeRoot .eeun-se-note.err{color:#fecdd3; background:rgba(251,113,133,.10); border-color:rgba(251,113,133,.35);}
#eeunSeRoot .eeun-se-note.ok{color:#a7f3d0; background:rgba(16,185,129,.12); border-color:rgba(16,185,129,.35);}
#eeunSeRoot .eeun-se-meta{display:flex; justify-content:space-between; align-items:baseline; gap:4px 10px; flex-wrap:wrap; margin-top:8px; font-size:12.5px; color:#a9b3dd; font-weight:600; line-height:1.5;}
#eeunSeRoot #eeunSeCount{color:#fffaf0; font-weight:800; font-variant-numeric:tabular-nums;}
#eeunSeRoot #eeunSeCount.full{color:#fcd34d;}
#eeunSeRoot .eeun-se-quota{margin-top:10px; font-size:12.5px; font-weight:700; color:#d9c27a;}
#eeunSeRoot .eeun-se-tone-row{display:flex; align-items:center; gap:10px; margin-top:10px;}
#eeunSeRoot .eeun-se-tone-row label{margin:0; font-size:12.5px; font-weight:800; color:#e3cf8f; white-space:nowrap;}
#eeunSeRoot select#eeunSeTone{flex:1; min-width:0; height:42px; padding:0 10px; margin:0; border-radius:10px; border:1px solid #2c3763; background:#0c173f; color:#fff; font:700 14px/1 "Pretendard Variable",Pretendard,-apple-system,"Apple SD Gothic Neo","Noto Sans KR",sans-serif; outline:none;}
#eeunSeRoot select#eeunSeTone:focus{border-color:#d9c27a;}
#eeunSeRoot .eeun-se-lock{padding:14px 14px 16px; border-radius:16px; border:1px solid #2c3763; background:rgba(12,23,63,.55); text-align:center;}
#eeunSeRoot .eeun-se-lock-ic{font-size:24px; line-height:1;}
#eeunSeRoot .eeun-se-lock-title{margin:8px 0 4px; font-size:17px; font-weight:800; color:#fffaf0; letter-spacing:-.02em; word-break:keep-all;}
#eeunSeRoot .eeun-se-lock-sub{margin:0; font-size:13.5px; color:#a9b3dd; line-height:1.55; word-break:keep-all;}
#eeunSeRoot .eeun-se-code{margin-top:12px; text-align:left;}
#eeunSeRoot .eeun-se-code summary{cursor:pointer; font-size:12.5px; font-weight:700; color:#e3cf8f; list-style:none; text-align:center;}
#eeunSeRoot .eeun-se-code summary::-webkit-details-marker{display:none;}
#eeunSeRoot .eeun-se-code-row{display:flex; gap:8px; margin-top:10px;}
#eeunSeRoot input#eeunSeCode{flex:1; min-width:0; height:42px; padding:0 12px; margin:0; border-radius:10px; border:1px solid #2c3763; background:#0c173f; color:#fff; font:600 14px/1 "Pretendard Variable",Pretendard,sans-serif; outline:none; -webkit-appearance:none; appearance:none;}
#eeunSeRoot input#eeunSeCode:focus{border-color:#d9c27a;}
#eeunSeRoot .eeun-se-actions{display:flex; gap:8px; margin-top:12px;}
#eeunSeRoot .eeun-se-actions .eeun-se-btn{flex:1; min-width:0; padding:0 8px;}
#eeunSeRoot .eeun-se-dl{margin-top:10px;}
#eeunSeRoot .eeun-se-dl .eeun-se-btn{width:100%; white-space:normal;}
#eeunSeRoot .eeun-se-loading{margin-top:4px; padding:30px 10px; text-align:center; font-size:14.5px; font-weight:700; color:#e3cf8f;}

/* ── 첨삭 결과: 종이색 카드 · 잉크색 글자 (script-edit .paper 이식) ── */
#eeunSeRoot .eeun-se-paper{margin-top:2px; background:#fdf8ec; color:#1c1e33; border-radius:16px; padding:18px 16px 20px; font-family:'Noto Serif KR',"Noto Serif KR",serif; font-size:16.5px; line-height:2.05; word-break:keep-all; box-shadow:0 16px 38px rgba(0,0,0,.35);}
#eeunSeRoot .eeun-se-paper .sec{font-family:"Pretendard Variable",Pretendard,-apple-system,"Apple SD Gothic Neo","Noto Sans KR",sans-serif; font-weight:800; font-size:.92em; margin:24px 0 8px; color:#1c1e33;}
#eeunSeRoot .eeun-se-paper .sec:first-child{margin-top:0;}
#eeunSeRoot .eeun-se-paper .guide{font-family:"Pretendard Variable",Pretendard,-apple-system,"Apple SD Gothic Neo","Noto Sans KR",sans-serif; font-size:.72em; color:#7a7f8c; border:1px solid #e6dfca; border-radius:10px; padding:7px 13px; margin:0 0 14px; line-height:1.65; background:rgba(255,255,255,.45);}
#eeunSeRoot .eeun-se-paper .guide .kw{color:#9a63b8; background:rgba(154,99,184,.14); border-radius:5px; padding:1px 7px; font-weight:800;}
#eeunSeRoot .eeun-se-paper .cue{font-family:"Pretendard Variable",Pretendard,-apple-system,"Apple SD Gothic Neo","Noto Sans KR",sans-serif; font-size:.72em; color:#8a8f9c; border:1px dashed #cfc7ad; border-radius:8px; padding:4px 11px; margin:0 0 10px; display:inline-block; line-height:1.5;}
#eeunSeRoot .eeun-se-paper p{margin:0 0 8px;}
#eeunSeRoot .eeun-se-paper p:last-child{margin-bottom:0;}
#eeunSeRoot .eeun-se-paper strong{font-weight:900; position:relative; z-index:0; display:inline-block; line-height:1.22; padding:0 .04em; margin:0 .04em; isolation:isolate; text-decoration:none;}
#eeunSeRoot .eeun-se-paper strong::before{content:""; position:absolute; z-index:-1; left:-.26em; right:-.26em; top:-.24em; bottom:-.22em; pointer-events:none; background:url("data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 120 44' preserveAspectRatio='none'><ellipse cx='60' cy='22' rx='55' ry='19.5' fill='none' stroke='%23545A68' stroke-opacity='.38' stroke-width='2.4' stroke-linecap='round' transform='rotate(-2.5 60 22)' stroke-dasharray='230 16' stroke-dashoffset='-30'/></svg>") center/100% 100% no-repeat;}
#eeunSeRoot .eeun-se-paper .shade{background:rgba(255,214,102,.26); border-radius:8px; padding:2px 6px; -webkit-box-decoration-break:clone; box-decoration-break:clone;}
#eeunSeRoot .eeun-se-paper .breath{color:rgba(84,90,104,.55); font-weight:700;}
#eeunSeRoot .eeun-se-paper .pause{display:inline-block; position:relative; top:-1.02em; color:rgba(84,90,104,.55); font-size:.68em; line-height:1; font-weight:900; margin:0 .1em;}
#eeunSeRoot .eeun-se-paper .longv{position:relative;}
#eeunSeRoot .eeun-se-paper .longv::after{content:"''"; position:absolute; top:-.78em; left:50%; transform:translateX(-50%); font-size:.6em; color:rgba(84,90,104,.55); font-weight:900; letter-spacing:-2px; font-family:"Pretendard Variable",sans-serif;}
#eeunSeRoot .eeun-se-paper .longv:empty::after{content:none;}
#eeunSeRoot .eeun-se-paper .swoosh{position:relative; white-space:nowrap;}
#eeunSeRoot .eeun-se-paper .swoosh svg{position:absolute; left:-2%; top:8%; width:104%; height:96%; overflow:visible; pointer-events:none;}
#eeunSeRoot .eeun-se-paper .swoosh path{fill:none; stroke:rgba(84,90,104,.42); stroke-width:2.2; stroke-linecap:round; opacity:1;}
#eeunSeRoot .eeun-se-paper .speaker{font-weight:900;}

/* ── 전체화면 프롬프터 (script-edit .prompter 이식) ── */
.eeun-se-prompter{--gold:#d9c27a; --gold2:#e3cf8f; --muted:#a9b3dd; position:fixed; inset:0; background:#070d28; z-index:1300; display:flex; flex-direction:column; --rd-line:78px; --rd-base:36%; font-family:"Pretendard Variable",Pretendard,-apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Noto Sans KR","Malgun Gothic",sans-serif;}
.eeun-se-prompter[hidden]{display:none !important;}
.eeun-se-prompter .stage{flex:1; min-height:0; overflow:hidden; position:relative; touch-action:none;}
.eeun-se-prompter .scroll{position:absolute; left:0; right:0; top:0; padding:36vh 8vw 44vh; font-family:'Noto Serif KR',"Noto Serif KR",serif; line-height:2.05; color:#fff; word-break:keep-all; will-change:transform; font-size:38px;}
.eeun-se-prompter .bar2{flex:none; display:flex; flex-direction:column; gap:8px; padding:10px 12px calc(10px + env(safe-area-inset-bottom,0px)); background:rgba(7,13,40,.97); border-top:1px solid rgba(217,194,122,.24); box-shadow:0 -10px 26px rgba(0,0,0,.4); z-index:2;}
.eeun-se-prompter .bar2 .prow{display:flex; gap:8px; align-items:center; justify-content:center; flex-wrap:nowrap; width:100%; max-width:620px; margin:0 auto;}
.eeun-se-prompter .bar2 button{display:inline-flex; align-items:center; justify-content:center; margin:0; padding:11px 12px; min-height:44px; border-radius:12px; border:1.5px solid #d9c27a; background:transparent; color:#d9c27a; font:800 14px/1.1 "Pretendard Variable",Pretendard,-apple-system,"Apple SD Gothic Neo","Noto Sans KR",sans-serif; white-space:nowrap; cursor:pointer; -webkit-appearance:none; appearance:none;}
.eeun-se-prompter .bar2 .pplay{min-width:104px; background:#d9c27a; color:#231a00; border-color:#d9c27a; font-weight:900;}
.eeun-se-prompter .bar2 .pnav{flex:1; min-width:0;}
.eeun-se-prompter .bar2 label.plabel{margin:0; color:#a9b3dd; font-size:12px; font-weight:700; display:flex; align-items:center; gap:6px; flex:1; min-width:0;}
.eeun-se-prompter .bar2 input[type=range]{width:100%; min-width:0; flex:1; padding:0; margin:0; accent-color:#d9c27a; height:28px;}
.eeun-se-prompter .bar2 b{color:#e3cf8f; font-size:12.5px; font-weight:800; font-variant-numeric:tabular-nums; min-width:34px; text-align:right;}
.eeun-se-prompter .bar2 .pfont{flex:0 0 auto;}
.eeun-se-prompter .bar2 .pfont button{min-height:36px; padding:0 10px; font-size:12.5px; border-radius:9px;}
.eeun-se-prompter .bar2 .pfont b{min-width:24px; text-align:center;}
.eeun-se-prompter .bar2 .psep{width:1px; height:22px; background:rgba(217,194,122,.25); flex:none;}
@media(max-width:420px){.eeun-se-prompter .bar2{padding:8px 8px calc(8px + env(safe-area-inset-bottom,0px)); gap:6px;} .eeun-se-prompter .bar2 button{padding:10px 8px; font-size:13px;} .eeun-se-prompter .bar2 .pplay{min-width:88px;} .eeun-se-prompter .bar2 label.plabel{font-size:11.5px; gap:4px;}}
.eeun-se-prompter .scroll .sec{margin-top:26px; font-weight:800; font-family:"Pretendard Variable",Pretendard,sans-serif;}
.eeun-se-prompter .scroll>:first-child{margin-top:0;}
.eeun-se-prompter .scroll .guide{display:none;}
.eeun-se-prompter .scroll .cue{display:none;}
.eeun-se-prompter .scroll p{margin:0;}
.eeun-se-prompter .scroll .shade{background:rgba(255,214,102,.22); border-radius:8px; padding:2px 6px;}
.eeun-se-prompter .scroll strong{font-weight:900; position:relative; z-index:0; display:inline-block; line-height:1.22; padding:0 .04em; margin:0 .04em; isolation:isolate; text-decoration:none;}
.eeun-se-prompter .scroll strong::before{content:""; position:absolute; z-index:-1; left:-.26em; right:-.26em; top:-.24em; bottom:-.22em; pointer-events:none; background:url("data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 120 44' preserveAspectRatio='none'><ellipse cx='60' cy='22' rx='55' ry='19.5' fill='none' stroke='%23ffffff' stroke-opacity='.34' stroke-width='2.4' stroke-linecap='round' transform='rotate(-2.5 60 22)' stroke-dasharray='230 16' stroke-dashoffset='-30'/></svg>") center/100% 100% no-repeat;}
.eeun-se-prompter .scroll .breath{color:var(--gold); font-weight:700;}
.eeun-se-prompter .scroll .pause{color:var(--gold); font-size:.68em; font-weight:900; display:inline-block; position:relative; top:-1.02em; line-height:1; margin:0 .1em;}
.eeun-se-prompter .scroll .longv{position:relative;}
.eeun-se-prompter .scroll .longv::after{content:"''"; position:absolute; top:-.78em; left:50%; transform:translateX(-50%); font-size:.6em; color:var(--gold); font-weight:900;}
.eeun-se-prompter .scroll .longv:empty::after{content:none;}
.eeun-se-prompter .scroll .swoosh{position:relative; white-space:nowrap;}
.eeun-se-prompter .scroll .swoosh svg{position:absolute; left:-2%; top:8%; width:104%; height:96%; overflow:visible; pointer-events:none;}
.eeun-se-prompter .scroll .swoosh path{fill:none; stroke:var(--gold); stroke-width:2.6; stroke-linecap:round; opacity:.85;}
.eeun-se-prompter .guide-line{position:absolute; left:0; right:0; top:var(--rd-base); height:1px; background:rgba(245,211,78,.35);}
.eeun-se-prompter .read-veil{position:absolute; left:0; right:0; top:0; height:calc(var(--rd-base) - var(--rd-line)/2); pointer-events:none; background:linear-gradient(180deg,rgba(7,13,40,.97) 0%,rgba(7,13,40,.90) 42%,rgba(7,13,40,.74) 76%,rgba(7,13,40,.52) 100%);}
.eeun-se-prompter .read-band{position:absolute; left:5vw; right:5vw; top:calc(var(--rd-base) - var(--rd-line)/2); height:var(--rd-line); pointer-events:none; border-radius:18px; mix-blend-mode:screen; background:linear-gradient(90deg,rgba(217,194,122,0) 0%,rgba(217,194,122,.17) 9%,rgba(217,194,122,.17) 91%,rgba(217,194,122,0) 100%); box-shadow:0 0 28px rgba(217,194,122,.10),inset 0 1px 0 rgba(255,244,210,.10),inset 0 -1px 0 rgba(255,244,210,.06);}
`;

  function injectCss() {
    if (byId('eeunSpeakEditCss')) return;
    var st = document.createElement('style');
    st.id = 'eeunSpeakEditCss';
    st.textContent = CSS;
    (document.head || document.documentElement).appendChild(st);
  }

  /* ─── 마크업 ──────────────────────────────────────────────────────────── */
  function buildHtml() {
    return '' +
    '<button class="eeun-se-fab" id="eeunSpeakEditFab" type="button" aria-haspopup="dialog" aria-controls="eeunSeRoot" aria-label="말로 첨삭" title="말로 첨삭">' +
      '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' +
        '<rect x="9" y="2.5" width="6" height="11" rx="3"></rect><path d="M5.5 11a6.5 6.5 0 0 0 13 0"></path><line x1="12" y1="17.5" x2="12" y2="21"></line></svg>' +
      '<span class="eeun-se-fab-tx">첨삭</span></button>' +
    '<div class="eeun-se-overlay" id="eeunSeRoot" hidden role="dialog" aria-modal="true" aria-labelledby="eeunSeTitle">' +
      '<div class="eeun-se-card" id="eeunSeCard" tabindex="-1">' +
        '<div class="eeun-se-head">' +
          '<div class="eeun-se-head-txt">' +
            '<div class="eeun-se-eyebrow">SPEAK · EDIT · PROMPT</div>' +
            '<h2 id="eeunSeTitle">🎤 말로 첨삭</h2>' +
          '</div>' +
          '<button class="eeun-se-x" id="eeunSeClose" type="button" aria-label="닫기">✕</button>' +
        '</div>' +
        '<div class="eeun-se-body" id="eeunSeBody">' +
          '<section class="eeun-se-input" id="eeunSeInput">' +
            '<div id="eeunSeInputCtl">' +
              '<div class="eeun-se-microw">' +
                '<button class="eeun-se-btn mic" id="eeunSeMic" type="button" aria-pressed="false">🎤 말 시작</button>' +
                '<span class="eeun-se-micstate" id="eeunSeMicState" aria-live="polite">대기</span>' +
              '</div>' +
              '<div class="eeun-se-note" id="eeunSeMicNote" hidden></div>' +
              '<div class="eeun-se-interim" id="eeunSeInterim" aria-hidden="true"></div>' +
              '<textarea class="eeun-se-ta" id="eeunSeText" maxlength="' + MAX_CHARS + '" rows="5" placeholder="🎤 말 시작을 누르고 말하면 여기에 받아써집니다. 직접 입력해도 돼요." aria-label="받아쓴 원고 (편집 가능)"></textarea>' +
              '<div class="eeun-se-meta">' +
                '<span id="eeunSeCount">0 / ' + MAX_CHARS + '자</span>' +
                '<span id="eeunSeVolume">' + volumeBase() + '</span>' +
              '</div>' +
              '<div class="eeun-se-quota" id="eeunSeQuota">무료 체험 남은 ' + FREE_TRIALS + '회 · ' + MAX_CHARS + '자까지</div>' +
              '<div class="eeun-se-tone-row">' +
                '<label for="eeunSeTone">톤</label>' +
                '<select id="eeunSeTone" aria-label="첨삭 톤"></select>' +
              '</div>' +
              '<button class="eeun-se-btn primary" id="eeunSeRun" type="button">아나운서 대본으로 첨삭하기</button>' +
              '<div class="eeun-se-note err" id="eeunSeInputErr" hidden></div>' +
            '</div>' +
            '<div class="eeun-se-lock" id="eeunSeLock" hidden>' +
              '<div class="eeun-se-lock-ic" aria-hidden="true">🔒</div>' +
              '<p class="eeun-se-lock-title">무료 체험 ' + FREE_TRIALS + '회를 모두 사용했어요.</p>' +
              '<p class="eeun-se-lock-sub">더 길게 쓰려면 대본 첨삭 도구를 이용해 주세요.</p>' +
              '<a class="eeun-se-btn link" id="eeunSeScriptLink" href="../script-edit/">아나운서 대본 첨삭으로 가기 →</a>' +
              '<details class="eeun-se-code">' +
                '<summary>강사 코드가 있어요</summary>' +
                '<div class="eeun-se-code-row">' +
                  '<input id="eeunSeCode" type="text" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="강사 코드 또는 라이선스 키" aria-label="강사 코드">' +
                  '<button class="eeun-se-btn sm" id="eeunSeCodeBtn" type="button">확인</button>' +
                '</div>' +
                '<div class="eeun-se-note" id="eeunSeCodeMsg" hidden></div>' +
              '</details>' +
            '</div>' +
          '</section>' +
          '<section class="eeun-se-result" id="eeunSeResult" hidden>' +
            '<div class="eeun-se-note err" id="eeunSeErr" hidden></div>' +
            '<div class="eeun-se-loading" id="eeunSeLoading" hidden>아나운서 대본으로 첨삭하는 중…</div>' +
            '<div class="eeun-se-paper" id="eeunSePaper" hidden></div>' +
            '<div class="eeun-se-dl" id="eeunSeDlWrap" hidden>' +
              '<button class="eeun-se-btn" id="eeunSeDownload" type="button">⬇ 텍스트 다운로드(.txt)</button>' +
            '</div>' +
            '<div class="eeun-se-actions" id="eeunSeActions" hidden>' +
              '<button class="eeun-se-btn" id="eeunSeCopyOrig" type="button">원문 복사</button>' +
              '<button class="eeun-se-btn" id="eeunSeAgain" type="button">다시 첨삭</button>' +
            '</div>' +
            '<button class="eeun-se-btn primary" id="eeunSePrompt" type="button" hidden>▶ 프롬프터로 읽기</button>' +
          '</section>' +
        '</div>' +
      '</div>' +
    '</div>' +
    '<div class="eeun-se-prompter" id="eeunSePrompter" hidden role="dialog" aria-modal="true" aria-label="프롬프터">' +
      '<div class="stage" id="eeunSeStage">' +
        '<div class="guide-line"></div>' +
        '<div class="scroll" id="eeunSeScroll"></div>' +
        '<div class="read-veil" aria-hidden="true"></div>' +
        '<div class="read-band" aria-hidden="true"></div>' +
      '</div>' +
      '<div class="bar2" id="eeunSeBar">' +
        '<div class="prow">' +
          '<button class="pplay" id="eeunSePPlay" type="button">⏸ 일시정지</button>' +
          '<button class="pnav" id="eeunSePReset" type="button">⟲ 처음으로</button>' +
          '<button class="pnav" id="eeunSePClose" type="button">닫기 ✕</button>' +
        '</div>' +
        '<div class="prow prow2">' +
          '<label class="plabel">속도 <input type="range" id="eeunSePSpeed" min="0.5" max="3" step="0.1" value="0.8" aria-label="자동 스크롤 속도 (배속)"><b id="eeunSePSpeedVal">0.8×</b></label>' +
          '<span class="psep" aria-hidden="true"></span>' +
          '<label class="plabel pfont">글자 <button type="button" id="eeunSePFontDown" aria-label="글자 작게">A−</button><b id="eeunSePFontVal">38</b><button type="button" id="eeunSePFontUp" aria-label="글자 크게">A+</button></label>' +
        '</div>' +
      '</div>' +
    '</div>';
  }

  /* ==========================================================================
     4) 상태
     ========================================================================== */
  var els = {};
  var state = {
    listening: false, rec: null, restartTimer: null, busy: false,
    lastEdited: '', lastOriginal: '', view: 'input',
    modalOpen: false, prevOverflow: null
  };
  var SR = window.SpeechRecognition || window.webkitSpeechRecognition || null;

  var pr = { timer: null, y: 0, dragging: null, fs: PROMPTER_DEFAULT_FONT, speed: PROMPTER_DEFAULT_SPEED, open: false };

  function cacheEls() {
    ['eeunSpeakEditFab', 'eeunSeRoot', 'eeunSeCard', 'eeunSeClose', 'eeunSeBody', 'eeunSeInput', 'eeunSeInputCtl',
     'eeunSeMic', 'eeunSeMicState', 'eeunSeMicNote', 'eeunSeInterim', 'eeunSeText', 'eeunSeCount', 'eeunSeVolume',
     'eeunSeQuota', 'eeunSeTone', 'eeunSeRun', 'eeunSeInputErr', 'eeunSeLock', 'eeunSeCode', 'eeunSeCodeBtn',
     'eeunSeCodeMsg', 'eeunSeResult', 'eeunSeErr', 'eeunSeLoading', 'eeunSePaper', 'eeunSeDlWrap', 'eeunSeDownload',
     'eeunSeActions', 'eeunSeCopyOrig', 'eeunSeAgain', 'eeunSePrompt', 'eeunSePrompter', 'eeunSeStage',
     'eeunSeScroll', 'eeunSePPlay', 'eeunSePReset', 'eeunSePClose', 'eeunSePSpeed', 'eeunSePSpeedVal',
     'eeunSePFontDown', 'eeunSePFontVal', 'eeunSePFontUp'
    ].forEach(function (id) { els[id] = byId(id); });
    els.fab = els.eeunSpeakEditFab; els.root = els.eeunSeRoot; els.card = els.eeunSeCard;
    els.input = els.eeunSeInput; els.result = els.eeunSeResult; els.ta = els.eeunSeText;
    els.mic = els.eeunSeMic; els.micState = els.eeunSeMicState; els.micNote = els.eeunSeMicNote;
    els.interim = els.eeunSeInterim; els.count = els.eeunSeCount; els.volume = els.eeunSeVolume;
    els.quota = els.eeunSeQuota; els.tone = els.eeunSeTone; els.run = els.eeunSeRun;
    els.inputCtl = els.eeunSeInputCtl; els.inputErr = els.eeunSeInputErr; els.lock = els.eeunSeLock;
    els.err = els.eeunSeErr; els.loading = els.eeunSeLoading; els.paper = els.eeunSePaper;
    els.dlWrap = els.eeunSeDlWrap; els.download = els.eeunSeDownload; els.actions = els.eeunSeActions;
    els.promptBtn = els.eeunSePrompt; els.prompter = els.eeunSePrompter; els.stage = els.eeunSeStage;
    els.scroll = els.eeunSeScroll; els.pPlay = els.eeunSePPlay; els.pReset = els.eeunSePReset;
    els.pClose = els.eeunSePClose; els.pSpeed = els.eeunSePSpeed; els.pSpeedVal = els.eeunSePSpeedVal;
    els.pFontDown = els.eeunSePFontDown; els.pFontVal = els.eeunSePFontVal; els.pFontUp = els.eeunSePFontUp;
  }

  /* ==========================================================================
     5) 무료 체험 UI
     ========================================================================== */
  function refreshQuotaUI() {
    var unlocked = isUnlocked();
    var rem = remaining();
    els.quota.textContent = unlocked ? '강사 코드 인증 · 횟수 제한 없음 · ' + MAX_CHARS + '자까지'
      : ('무료 체험 남은 ' + rem + '회 · ' + MAX_CHARS + '자까지');
    var locked = !canEdit();
    els.inputCtl.hidden = locked;
    els.lock.hidden = !locked;
    if (locked) { showCodeMsg(''); els.eeunSeCodeMsg.hidden = true; }
  }

  function updateCount() {
    var v = els.ta.value;
    var n = v.length;
    els.count.textContent = n + ' / ' + MAX_CHARS + '자';
    els.count.classList.toggle('full', n >= MAX_CHARS);
    els.volume.textContent = volumeBase() + (n ? ' · 지금 약 ' + fmtDur(readingSeconds(n)) + ' 분량' : '');
  }

  function showInputErr(msg) { els.inputErr.textContent = msg || ''; els.inputErr.hidden = !msg; }
  function hideInputErr() { els.inputErr.hidden = true; els.inputErr.textContent = ''; }
  function showMicNote(msg) { els.micNote.textContent = msg || ''; els.micNote.hidden = !msg; }
  function hideMicNote() { els.micNote.hidden = true; els.micNote.textContent = ''; }
  function showCodeMsg(msg, ok) {
    var box = els.eeunSeCodeMsg;
    if (!msg) { box.hidden = true; box.textContent = ''; box.className = 'eeun-se-note'; return; }
    box.textContent = msg;
    box.className = 'eeun-se-note' + (ok ? ' ok' : '');
    box.hidden = false;
  }

  /* ==========================================================================
     6) 받아쓰기 (Web Speech API · ko-KR 연속 인식)
     ========================================================================== */
  function setInterim(t) {
    els.interim.textContent = t ? ('… ' + t) : '';
    els.interim.classList.toggle('on', !!t);
  }
  function setMicUI(on) {
    els.mic.classList.toggle('listening', on);
    els.mic.textContent = on ? '■ 멈춤' : '🎤 말 시작';
    els.mic.setAttribute('aria-pressed', on ? 'true' : 'false');
    els.micState.textContent = on ? '듣는 중… 말해 주세요' : '대기';
  }
  function appendDictation(txt) {
    var add = String(txt || '').trim();
    if (!add) return;
    var cur = els.ta.value;
    var sep = (cur && !/\s$/.test(cur)) ? ' ' : '';
    var next = cur + sep + add;
    if (next.length > MAX_CHARS) {
      next = next.slice(0, MAX_CHARS);
      showMicNote(MAX_CHARS + '자까지 받아쓸 수 있어요. ' + MAX_CHARS + '자에서 받아쓰기를 멈췄어요.');
      stopListening();
    }
    els.ta.value = next;
    updateCount();
  }
  function stopListening() {
    state.listening = false;
    if (state.restartTimer) { clearTimeout(state.restartTimer); state.restartTimer = null; }
    if (state.rec) {
      var r = state.rec; state.rec = null;
      try { r.onend = null; r.onresult = null; r.onerror = null; r.stop(); } catch (e) {}
    }
    setInterim('');
    setMicUI(false);
  }
  function startListening() {
    if (!SR) { showMicNote('이 브라우저는 음성 인식을 지원하지 않아요. 직접 입력해 주세요.'); return; }
    if (state.listening) { stopListening(); return; }
    hideMicNote();
    var rec;
    try { rec = new SR(); } catch (e) { showMicNote('이 브라우저는 음성 인식을 지원하지 않아요. 직접 입력해 주세요.'); return; }
    state.rec = rec;
    rec.lang = 'ko-KR';
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    rec.onresult = function (ev) {
      var interim = '';
      try {
        for (var i = ev.resultIndex; i < ev.results.length; i++) {
          var res = ev.results[i];
          var tr = (res[0] && res[0].transcript) || '';
          if (res.isFinal) appendDictation(tr); else interim += tr;
        }
      } catch (e) {}
      setInterim(interim);
    };
    rec.onerror = function (ev) {
      var err = ev && ev.error;
      if (err === 'no-speech' || err === 'aborted') return;
      if (err === 'not-allowed' || err === 'service-not-allowed') {
        state.listening = false; setMicUI(false); setInterim('');
        showMicNote('마이크 권한을 허용해 주세요. 직접 입력해도 돼요.');
      } else if (err === 'network') {
        state.listening = false; setMicUI(false); setInterim('');
        showMicNote('음성 인식 네트워크에 연결하지 못했어요. 직접 입력해 주세요.');
      } else {
        showMicNote('음성 인식을 잠시 멈췄어요. 다시 눌러 주세요.');
      }
    };
    rec.onend = function () {
      if (!state.listening) { setMicUI(false); return; }
      state.restartTimer = setTimeout(function () {
        if (!state.listening || !state.rec) return;
        try { state.rec.start(); } catch (e) {}
      }, 200);
    };
    state.listening = true;
    setMicUI(true);
    try { rec.start(); } catch (e) {
      state.listening = false; setMicUI(false);
      showMicNote('음성 인식을 시작하지 못했어요. 다시 눌러 주세요.');
    }
  }

  /* ==========================================================================
     7) 첨삭 요청·결과
     ========================================================================== */
  function callEdit(body) {
    return new Promise(function (resolve, reject) {
      if (typeof fetch !== 'function') {
        reject(new Error('이 브라우저에서는 AI 첨삭을 쓸 수 없어요.'));
        return;
      }
      var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      var timer = setTimeout(function () { if (ctrl) { try { ctrl.abort(); } catch (e) {} } }, API_TIMEOUT_MS);
      fetch(API_BASE + '/api/edit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: ctrl ? ctrl.signal : undefined
      }).then(function (r) {
        clearTimeout(timer);
        return r.json().catch(function () { return null; }).then(function (d) { return { r: r, d: d }; });
      }).then(function (x) {
        var r = x.r, d = x.d;
        if (r.ok && d && typeof d.editedText === 'string') { resolve(d); return; }
        var status = r.status;
        var msg;
        if (status === 429) msg = (d && d.message) || '오늘 무료 AI 한도를 넘었습니다. 무료 한도는 매일 오전 9시(한국 시간)에 다시 채워집니다.';
        else if (status === 502 || status === 503 || status === 504) msg = (d && d.message) || 'AI 첨삭 서버가 응답하지 않았습니다. 잠시 후 다시 시도해 주세요.';
        else if (status === 400 || status === 413) msg = (d && d.message) || '원고를 확인해 주세요.';
        else msg = (d && d.message) || '첨삭에 실패했습니다. 잠시 후 다시 시도해 주세요.';
        var err = new Error(msg); err.status = status; reject(err);
      }).catch(function (e) {
        clearTimeout(timer);
        if (e && e.status) { reject(e); return; }
        if (e && e.name === 'AbortError') { reject(new Error('응답 시간이 초과되었습니다. 잠시 후 다시 시도해 주세요.')); return; }
        reject(new Error('AI 첨삭 서버에 연결하지 못했습니다. 인터넷 연결을 확인해 주세요.'));
      });
    });
  }

  function showResultView() { state.view = 'result'; els.input.hidden = true; els.result.hidden = false; els.eeunSeBody.scrollTop = 0; }
  function showInputView() {
    state.view = 'input';
    els.result.hidden = true; els.input.hidden = false;
    refreshQuotaUI(); updateCount();
    els.eeunSeBody.scrollTop = 0;
  }

  function runEdit() {
    if (state.busy) return;
    if (!canEdit()) { refreshQuotaUI(); return; }
    var text = els.ta.value.trim();
    if (!text) { showInputErr('원고를 입력해 주세요. 말하기를 눌러 받아쓰거나 직접 입력해 주세요.'); return; }
    if (text.length > MAX_CHARS) { showInputErr(MAX_CHARS + '자를 넘었어요. ' + MAX_CHARS + '자까지 첨삭할 수 있어요.'); return; }
    hideInputErr();
    if (state.listening) stopListening();
    state.busy = true;
    state.lastOriginal = text;
    state.lastEdited = '';
    els.run.disabled = true;
    els.run.textContent = '첨삭 중입니다…';
    showResultView();
    els.err.hidden = true; els.err.textContent = '';
    els.paper.hidden = true; els.paper.innerHTML = '';
    els.loading.hidden = false;
    els.actions.hidden = true; els.promptBtn.hidden = true; els.dlWrap.hidden = true;
    callEdit({ text: text, tone: els.tone.value || DEFAULT_TONE, tier: 'basic', stage: 1 }).then(function (d) {
      state.lastEdited = d.editedText;
      els.paper.innerHTML = renderEdited(d.editedText);
      els.paper.hidden = false;
      els.actions.hidden = false; els.promptBtn.hidden = false;
      if (!isUnlocked()) writeUsed(readUsed() + 1);
      refreshQuotaUI();
    }).catch(function (err) {
      els.paper.hidden = true; els.promptBtn.hidden = true;
      els.actions.hidden = false;
      els.dlWrap.hidden = false;
      var msg = (err && err.message) ? err.message : '첨삭에 실패했습니다. 잠시 후 다시 시도해 주세요.';
      els.err.textContent = msg + '\n받아쓴 원문은 그대로 「텍스트 다운로드(.txt)」로 내려받을 수 있어요.';
      els.err.hidden = false;
    }).then(function () {
      els.loading.hidden = true;
      state.busy = false;
      els.run.disabled = false;
      els.run.textContent = '아나운서 대본으로 첨삭하기';
    });
  }

  function copyText(str, btn) {
    var done = function () {
      var old = btn.dataset.label || btn.textContent;
      btn.dataset.label = old;
      btn.textContent = '복사됨 ✓';
      setTimeout(function () { btn.textContent = btn.dataset.label; }, 1400);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(str).then(done, function () { fallbackCopy(str, done); });
    } else fallbackCopy(str, done);
  }
  function fallbackCopy(str, done) {
    try {
      var t = document.createElement('textarea');
      t.value = str; t.setAttribute('readonly', '');
      t.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
      document.body.appendChild(t); t.select();
      document.execCommand('copy');
      t.parentNode.removeChild(t); done();
    } catch (e) {}
  }

  function downloadTxt() {
    var text = state.lastOriginal || els.ta.value.trim();
    try {
      var a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
      a.download = '받아쓴원고.txt';
      document.body.appendChild(a);
      a.click();
      a.parentNode.removeChild(a);
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
    } catch (e) {}
  }

  /* ==========================================================================
     8) 강사 코드 확인 (워커 /api/verify-code)
     ========================================================================== */
  function verifyCode() {
    var code = (els.eeunSeCode.value || '').trim();
    if (!code) { showCodeMsg('강사 코드를 입력해 주세요.'); return; }
    els.eeunSeCodeBtn.disabled = true;
    showCodeMsg('확인 중…', false);
    fetch(API_BASE + '/api/verify-code', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: code })
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) { return { ok: r.ok, d: d }; });
    }).then(function (x) {
      if (x.ok && x.d && x.d.ok) {
        lsSet(UNLOCK_KEY, JSON.stringify({ code: code, type: x.d.type || 'code', id: x.d.id || '', exp: x.d.exp || '', ts: Date.now() }));
        showCodeMsg('강사 코드가 확인되었어요. 이 기기에서 횟수 제한 없이 쓸 수 있어요.', true);
        els.eeunSeCode.value = '';
        refreshQuotaUI();
      } else {
        showCodeMsg((x.d && x.d.message) || '코드가 올바르지 않습니다.', false);
      }
    }).catch(function () {
      showCodeMsg('코드를 확인하지 못했어요. 인터넷 연결을 확인해 주세요.', false);
    }).then(function () {
      els.eeunSeCodeBtn.disabled = false;
    });
  }

  /* ==========================================================================
     9) 프롬프터 — 전체화면 다크 스테이지 · 자동 스크롤 · 속도 0.5~3.0× · 글자 크기
     ========================================================================== */
  function pMaxOffset() {
    if (!els.scroll || !els.stage) return 0;
    return Math.max(0, els.scroll.scrollHeight - els.stage.clientHeight);
  }
  function pPaint() {
    var max = pMaxOffset();
    if (pr.y > 0) pr.y = 0;
    if (pr.y < -max) pr.y = -max;
    els.scroll.style.transform = 'translateY(' + pr.y + 'px)';
  }
  function pStop() {
    if (pr.timer) { cancelAnimationFrame(pr.timer); pr.timer = null; }
    els.pPlay.textContent = '▶ 재생';
  }
  function pStart() {
    if (pr.timer) return;
    els.pPlay.textContent = '⏸ 일시정지';
    var last = performance.now();
    var step = function (now) {
      var dt = (now - last) / 1000; last = now;
      if (dt > 0.25) dt = 0.25;
      pr.y -= PROMPTER_BASE_SPEED * pr.speed * dt;
      var limit = pMaxOffset();
      if (-pr.y >= limit) { pr.y = -limit; pPaint(); pStop(); return; }
      pPaint();
      pr.timer = requestAnimationFrame(step);
    };
    pr.timer = requestAnimationFrame(step);
  }
  function pMetrics() {
    if (!els.scroll || !els.stage) return;
    var lineH = pr.fs * 2.05;
    els.prompter.style.setProperty('--rd-line', lineH.toFixed(1) + 'px');
    var padTop = Math.max(0, els.stage.clientHeight * PROMPTER_BASE - lineH / 2);
    var padBottom = Math.max(24, els.stage.clientHeight * (1 - PROMPTER_BASE) - lineH / 2);
    els.scroll.style.paddingTop = padTop.toFixed(1) + 'px';
    els.scroll.style.paddingBottom = padBottom.toFixed(1) + 'px';
    pPaint();
  }
  function pApplyFont() {
    els.scroll.style.fontSize = pr.fs + 'px';
    els.pFontVal.textContent = String(pr.fs);
    els.pFontDown.disabled = pr.fs <= PROMPTER_FONT_MIN;
    els.pFontUp.disabled = pr.fs >= PROMPTER_FONT_MAX;
    pMetrics();
  }
  function openPrompter() {
    if (!state.lastEdited) return;
    pStop();
    els.scroll.innerHTML = renderEdited(state.lastEdited);
    pr.y = 0;
    els.scroll.style.transform = 'translateY(0)';
    els.prompter.hidden = false;
    pr.open = true;
    var prevBody = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';
    els.prompter.dataset.prevBody = prevBody;
    pApplyFont();
    pStart();   /* 자동 스크롤 시작 */
  }
  function closePrompter() {
    if (!pr.open) return;
    pStop();
    pr.open = false;
    els.prompter.hidden = true;
    if (state.modalOpen) {
      document.body.style.overflow = 'hidden';
      document.documentElement.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = state.prevOverflow ? state.prevOverflow.body : '';
      document.documentElement.style.overflow = state.prevOverflow ? state.prevOverflow.html : '';
    }
  }

  /* ==========================================================================
     10) 모달 열기·닫기
     ========================================================================== */
  function openModal() {
    if (state.modalOpen) return;
    state.modalOpen = true;
    state.prevOverflow = { html: document.documentElement.style.overflow, body: document.body.style.overflow };
    document.documentElement.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';
    els.root.hidden = false;
    refreshQuotaUI();
    updateCount();
    if (state.view === 'result' && (state.lastEdited || state.lastOriginal)) {
      els.input.hidden = true; els.result.hidden = false;
    } else {
      showInputView();
    }
    setTimeout(function () { try { els.card.focus({ preventScroll: true }); } catch (e) {} }, 30);
  }
  function closeModal() {
    if (!state.modalOpen) return;
    stopListening();
    if (pr.open) closePrompter();
    state.modalOpen = false;
    els.root.hidden = true;
    document.documentElement.style.overflow = state.prevOverflow ? state.prevOverflow.html : '';
    document.body.style.overflow = state.prevOverflow ? state.prevOverflow.body : '';
    try { els.fab.focus({ preventScroll: true }); } catch (e) {}
  }

  /* ==========================================================================
     11) 공용 하단 모서리 도크(.eeun-corner) — 화면 맨 아래 오른쪽
         글자 크기 돋보기 버튼(text-size.js)과 나란히(8px) 서고, 하단 막대가 있으면 그 위로,
         화면을 꽉 덮는 모달·프롬프터(z 45 이상)가 뜨면 숨는다.
     ========================================================================== */
  var cornerRO = null;
  function cornerZoom() {
    var z = parseFloat(getComputedStyle(document.documentElement).zoom);
    return (z && z > 0) ? z : 1;
  }
  function cornerBars() {
    var vh = window.innerHeight, vw = window.innerWidth, out = [];
    if (!document.body) return out;
    var all = document.body.querySelectorAll('*');
    for (var i = 0; i < all.length; i++) {
      var e = all[i];
      if (e.id === 'eeunCornerDock' || e.id === 'eeunCornerSpacer' || e.id === 'eeunTextSizePanel') continue;
      var tag = e.tagName;
      if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'LINK' || tag === 'META' || tag === 'CANVAS' || tag === 'BR' || tag === 'SVG' || tag === 'IMG' || tag === 'VIDEO') continue;
      var st = getComputedStyle(e);
      if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) === 0) continue;
      if (st.position !== 'fixed' && st.position !== 'absolute') continue;
      var r = e.getBoundingClientRect();
      if (r.width < vw * 0.4 || r.height < 28 || r.height > vh * 0.4) continue;
      if (r.bottom < vh - 48) continue;   /* 화면 맨 아래에 붙은 막대만 */
      out.push(e);
    }
    return out;
  }
  function cornerOverlayOnTop() {
    var vw = window.innerWidth, vh = window.innerHeight;
    if (!document.body) return false;
    var all = document.body.querySelectorAll('*');
    for (var i = 0; i < all.length; i++) {
      var e = all[i];
      if (e.id === 'eeunCornerDock' || e.id === 'eeunCornerSpacer') continue;
      var st = getComputedStyle(e);
      if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) < 0.5) continue;
      if (st.position !== 'fixed' && st.position !== 'absolute') continue;
      var z = parseInt(st.zIndex, 10);
      if (!(z >= 35)) continue;
      var r = e.getBoundingClientRect();
      if (r.width >= vw * 0.92 && r.height >= vh * 0.92) return true;
    }
    return false;
  }
  /* 도크가 덮은 자리에 보이는 버튼·입력·링크가 있으면 그 위로 비켜 선다
     — 높이의 절반 넘게 가려진, 화면에 온전히 보이는 조작 요소만 */
  function cornerHitTop(d) {
    var dr = d.getBoundingClientRect();
    if (dr.width < 4 || dr.height < 4) return null;
    var vh = window.innerHeight;
    var nodes = document.querySelectorAll('button,a[href],input,select,textarea,[role="button"],summary');
    var top = null;
    for (var i = 0; i < nodes.length; i++) {
      var e = nodes[i];
      if (d.contains(e)) continue;
      if (e.closest && e.closest('#eeunSeRoot, .eeun-se-prompter, details:not([open])')) continue;
      var st = getComputedStyle(e);
      if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) === 0 || st.pointerEvents === 'none') continue;
      var r = e.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) continue;
      if (r.top < 0 || r.bottom > vh - 2) continue;
      if (r.right <= dr.left || r.left >= dr.right || r.bottom <= dr.top || r.top >= dr.bottom) continue;
      var covered = Math.min(r.bottom, dr.bottom) - Math.max(r.top, dr.top);
      if (covered < r.height * 0.5) continue;
      if (top === null || r.top < top) top = r.top;
    }
    return top;
  }
  function ensureBottomSpace(barCount) {
    if (document.getElementById('eeunCornerSpacer')) return;
    if (!document.body) return;
    var hs = getComputedStyle(document.documentElement), bs = getComputedStyle(document.body);
    if (hs.overflowY === 'hidden' || bs.overflowY === 'hidden') return;   /* 한 화면 앱형 페이지 */
    if (barCount > 0) return;                                            /* 하단 막대 위로 뜨므로 불필요 */
    if (bs.display !== 'block') return;
    var sp = document.createElement('div');
    sp.id = 'eeunCornerSpacer';
    sp.setAttribute('aria-hidden', 'true');
    sp.style.cssText = 'display:block; width:100%; height:76px; pointer-events:none; flex:none;';
    document.body.appendChild(sp);
  }
  function layoutCorner() {
    var d = document.getElementById('eeunCornerDock');
    if (!d) return;
    var vh = window.innerHeight, z = cornerZoom();
    var bars = cornerBars();
    var lift = 0;
    for (var i = 0; i < bars.length; i++) {
      var top = bars[i].getBoundingClientRect().top;
      if (top > 0 && vh - top > lift) lift = vh - top;
    }
    var covered = cornerOverlayOnTop();
    d.style.visibility = covered ? 'hidden' : '';
    if (!covered) {
      var baseLift = lift, settled = false;
      var maxLift = Math.round(vh * 0.45);
      for (var t = 0; t < 5; t++) {
        if (lift > 0) d.style.setProperty('--eeun-corner-lift', Math.round(lift / z) + 'px');
        else d.style.removeProperty('--eeun-corner-lift');
        var hitTop = cornerHitTop(d);
        if (hitTop === null) { settled = true; break; }
        var need = vh - hitTop + 8;
        if (need <= lift) need = lift + 8;
        if (need > maxLift) break;
        lift = need;
      }
      if (!settled) lift = baseLift;   /* 깔끔한 자리를 못 찾으면 하단 기준 위치 그대로 */
    }
    if (lift > 0) d.style.setProperty('--eeun-corner-lift', Math.round(lift / z) + 'px');
    else d.style.removeProperty('--eeun-corner-lift');
    if (typeof ResizeObserver !== 'undefined') {
      if (!cornerRO) cornerRO = new ResizeObserver(function () { layoutCorner(); });
      cornerRO.disconnect();
      for (var j = 0; j < bars.length; j++) cornerRO.observe(bars[j]);
    }
    ensureBottomSpace(bars.length);
  }
  var cornerSyncTimer = null;
  function scheduleCornerLayout() {
    if (cornerSyncTimer) return;
    cornerSyncTimer = setTimeout(function () { cornerSyncTimer = null; layoutCorner(); }, 60);
  }
  /* 모달·시작 화면·드로어가 열리고 닫힐 때도 도크가 따라 숨/표시·자리 이동을 하도록 */
  document.addEventListener('click', scheduleCornerLayout, true);
  document.addEventListener('keydown', scheduleCornerLayout, true);
  document.addEventListener('transitionend', scheduleCornerLayout, true);

  function getCornerDock() {
    var d = document.getElementById('eeunCornerDock');
    if (d) return d;
    d = document.createElement('div');
    d.id = 'eeunCornerDock';
    d.className = 'eeun-corner';
    document.body.appendChild(d);
    window.__eeunCorner = { el: d, layout: layoutCorner };
    return d;
  }

  /* ==========================================================================
     12) 이벤트 연결 · 시작
     ========================================================================== */
  function wire() {
    els.fab.addEventListener('click', function (ev) { ev.stopPropagation(); openModal(); });
    els.eeunSeClose.addEventListener('click', closeModal);
    els.root.addEventListener('click', function (ev) { if (ev.target === els.root) closeModal(); });

    els.mic.addEventListener('click', startListening);
    els.ta.addEventListener('input', function () {
      if (els.ta.value.length > MAX_CHARS) els.ta.value = els.ta.value.slice(0, MAX_CHARS);
      updateCount();
      if (els.ta.value.length < MAX_CHARS) { hideMicNote(); hideInputErr(); }
    });
    els.run.addEventListener('click', runEdit);

    els.tone.innerHTML = '';
    TONES.forEach(function (t) {
      var o = document.createElement('option');
      o.value = t; o.textContent = t;
      els.tone.appendChild(o);
    });
    els.tone.value = DEFAULT_TONE;

    els.eeunSeCodeBtn.addEventListener('click', verifyCode);
    els.eeunSeCode.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); verifyCode(); } });

    els.eeunSeAgain.addEventListener('click', showInputView);
    els.eeunSeCopyOrig.addEventListener('click', function () { copyText(state.lastOriginal || els.ta.value.trim(), els.eeunSeCopyOrig); });
    els.download.addEventListener('click', downloadTxt);
    els.promptBtn.addEventListener('click', openPrompter);

    /* 프롬프터 */
    els.pPlay.addEventListener('click', function () { if (pr.timer) pStop(); else pStart(); });
    els.pReset.addEventListener('click', function () { pStop(); pr.y = 0; pPaint(); });
    els.pClose.addEventListener('click', closePrompter);
    els.pSpeed.addEventListener('input', function () {
      pr.speed = Math.min(3, Math.max(0.5, parseFloat(els.pSpeed.value) || PROMPTER_DEFAULT_SPEED));
      els.pSpeedVal.textContent = pr.speed.toFixed(1) + '×';
    });
    els.pFontDown.addEventListener('click', function () {
      pr.fs = Math.max(PROMPTER_FONT_MIN, pr.fs - 2); pApplyFont();
    });
    els.pFontUp.addEventListener('click', function () {
      pr.fs = Math.min(PROMPTER_FONT_MAX, pr.fs + 2); pApplyFont();
    });

    /* 일시정지 중 끌기·휠 스크롤 (script-edit 프롬프터와 같은 동작) */
    els.stage.addEventListener('pointerdown', function (e) {
      if (pr.timer) return;
      pr.dragging = { y: e.clientY, start: pr.y };
      try { e.currentTarget.setPointerCapture(e.pointerId); } catch (err) {}
    });
    els.stage.addEventListener('pointermove', function (e) {
      if (!pr.dragging || pr.timer) return;
      pr.y = pr.dragging.start + (e.clientY - pr.dragging.y);
      pPaint();
    });
    var dragEnd = function () { if (!pr.dragging) return; pr.dragging = null; pPaint(); };
    els.stage.addEventListener('pointerup', dragEnd);
    els.stage.addEventListener('pointercancel', dragEnd);
    els.stage.addEventListener('wheel', function (e) {
      if (pr.timer) return;
      e.preventDefault(); pr.y -= e.deltaY; pPaint();
    }, { passive: false });

    /* ESC: 프롬프터 → 모달 순서로 닫기 */
    document.addEventListener('keydown', function (ev) {
      if (ev.key !== 'Escape' && ev.key !== 'Esc') return;
      if (pr.open) { ev.preventDefault(); ev.stopPropagation(); closePrompter(); return; }
      if (state.modalOpen) { ev.preventDefault(); ev.stopPropagation(); closeModal(); }
    }, true);

    window.addEventListener('resize', function () {
      layoutCorner();
      if (pr.open) pMetrics();
    });
    window.addEventListener('orientationchange', function () { setTimeout(layoutCorner, 250); });
  }

  function boot() {
    if (byId('eeunSeRoot')) return;
    injectCss();
    var wrap = document.createElement('div');
    wrap.id = 'eeunSpeakEditMount';
    wrap.innerHTML = buildHtml();
    while (wrap.firstChild) document.body.appendChild(wrap.firstChild);
    wrap.parentNode && wrap.parentNode.removeChild(wrap);
    cacheEls();
    /* 「첨삭」 동그란 버튼은 공용 하단 모서리 도크로 옮긴다 — 돋보기 버튼과 나란히 */
    try { getCornerDock().appendChild(els.fab); } catch (e) {}

    if (!SR) {
      els.mic.disabled = true;
      showMicNote('이 브라우저는 음성 인식을 지원하지 않아요. 직접 입력해 주세요.');
    }

    wire();
    refreshQuotaUI();
    updateCount();
    layoutCorner();
    setTimeout(layoutCorner, 120);
    setTimeout(layoutCorner, 500);
    try { if (document.fonts && document.fonts.ready) document.fonts.ready.then(layoutCorner); } catch (e) {}

    /* 테스트·확인용 최소 인터페이스 */
    window.EeunSpeakEdit = {
      open: openModal, close: closeModal,
      positionFab: layoutCorner,
      layout: layoutCorner,
      tool: TOOL,
      quota: function () { return { used: readUsed(), remaining: remaining(), unlocked: isUnlocked(), maxChars: MAX_CHARS, freeTrials: FREE_TRIALS, quotaKey: QUOTA_KEY }; },
      resetQuota: function () { try { localStorage.removeItem(QUOTA_KEY); localStorage.removeItem(UNLOCK_KEY); } catch (e) {} refreshQuotaUI(); },
      openPrompter: openPrompter, closePrompter: closePrompter
    };
  }

  if (document.body) boot();
  else document.addEventListener('DOMContentLoaded', boot);
})();
