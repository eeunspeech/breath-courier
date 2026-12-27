/* ==========================================================================
   eeunspeechLab · MIC SELECT (shared) — v1.1
   마이크 입력 선택 (유선 외장 마이크 우선) — 발음·발성 / 구조화 / 순발력 도구 공통.

   - enumerateDevices() 로 audioinput 목록을 읽고 devicechange 를 실시간 감시.
   - '내장/기본 마이크' vs 연결된 각 장치(유선 외장 · Bluetooth · DJI · RODE …) 선택.
   - 자동 우선순위: 유선 외장(wired) > 블루투스/무선(bt) > 내장(builtin).
   - '유선 외장 마이크 연결 시 우선 연결' 토글(기본 ON) — 유선 외장 마이크가
     연결되면 블루투스가 함께 연결돼 있어도 유선 외장을 최우선으로 쓰고, 없으면
     블루투스, 그것도 없으면 기본 마이크로 동작한다. 외부 미연결이면
     '유선 외장 대기' 로 표시('기본 마이크로 전환' 버튼 제공).
   - localStorage `eeun_mic_device_id`, `eeun_mic_prefer_external` 로 페이지를
     옮겨 다녀도 설정 유지.
   - navigator.mediaDevices.getUserMedia 만 얇게 감싸(기존 페이지 코드 무수정)
     선택된 장치가 있으면 audio.deviceId:{exact:id} 를 끼워 넣는다. 실패/분리 시
     원래 제약으로 한 번만 자동 폴백 + 안내 토스트.
     ※ 이 모듈은 스스로 getUserMedia 를 호출하지 않는다(페이지 수명당 1회 원칙,
       안드로이드 SpeechRecognition 충돌 방지 그대로 유지).

   script 속성
     data-mic-mode="stt" | "analysis"   (기본 analysis)
       stt      : 실시간 받아쓰기(SpeechRecognition)만 쓰는 도구 — 선택은 저장되고
                  STT 는 브라우저 기본 입력을 따른다는 안내를 함께 표시.
       analysis : getUserMedia 로 소리 크기·호흡을 재는 도구 — 선택한 장치가 적용됨.
     data-mic-theme="studio" | "kd"     (기본 studio) STUDIO 딥틸·에메랄드 / K-DICTION
     data-mic-mount="after-header" | "head-right"   (기본 after-header)
       head-right : 헤더 여백이 없는 페이지(속말 온도계)에서 .head 우측 상단에
                    겹쳐 놓아 본문 높이를 1px도 밀지 않는다.

   입력 게인 (v1.2)
     갤럭시 등 내장 마이크가 너무 크게 울릴 때를 위한 입력 감쇠·증폭(20%~200%, 기본 100%).
     마이크 드로어 안 슬라이더 + localStorage `eeun_mic_gain_pct` 저장.
     Web Audio 로 소리를 분석하는 도구는 `MicSelect.applyGain(ctx, src, dest)` 로
     소스 → GainNode → 분석기 사이에 실제 GainNode 를 끼워 넣는다. 슬라이더를 움직이면
     연결된 모든 GainNode 에 즉시 반영된다. SpeechRecognition(STT) 은 OS 기본 마이크를
     쓰므로 게인이 STT 입력 자체를 바꾸지는 못한다(드로어에 한 줄 안내).

   공개 API(window.MicSelect): refresh(), open(), close(), effective(), state(),
     getGain() / getGainPct() / setGain(pct) / resetGain() / onGainChange(fn) /
     applyGain(audioCtx, sourceNode, destNode)
   ========================================================================== */
(function () {
  'use strict';
  if (window.__eeunMicSelectLoaded) return;
  window.__eeunMicSelectLoaded = true;

  var script = document.currentScript;
  var MODE = (script && script.getAttribute('data-mic-mode')) || 'analysis';
  var THEME = (script && script.getAttribute('data-mic-theme')) || 'studio';
  var MOUNT = (script && script.getAttribute('data-mic-mount')) || 'after-header';

  var LS_DEVICE = 'eeun_mic_device_id';
  var LS_PREFER = 'eeun_mic_prefer_external';
  var LS_GAIN = 'eeun_mic_gain_pct';
  var GAIN_MIN = 20, GAIN_MAX = 200, GAIN_STEP = 5, GAIN_DEF = 100;
  var STT_NOTE = '※ 실시간 받아쓰기(STT)는 브라우저 특성상 기기 기본 마이크를 따라가요. 블루투스가 안 잡히면 USB-C 유선 수신기(예: DJI Mic RX)를 꽂아 주세요.';
  var ANALYSIS_NOTE = '※ 이 도구의 소리 분석은 위에서 고른 마이크로 이 기기에서 실행됩니다. 이미 시작한 측정에는 다음 시작부터 적용됩니다.';
  var GAIN_NOTE_ANALYSIS = '내장 마이크가 너무 크게 울리면 낮춰 주세요. 분석 입력에 바로 반영됩니다.';
  var GAIN_NOTE_STT = '받아쓰기(STT)는 기기 기본 마이크를 따르므로, 이 게인은 STT 입력에 적용되지 않아요.';

  var state = {
    selected: '',      // '' = 자동 | 'default' = 내장·기본 강제 | deviceId
    prefer: true,      // 유선 외장 우선(자동) 사용 (기본 ON)
    gainPct: GAIN_DEF, // 입력 게인 % (20~200, 기본 100)
    devices: [],       // audioinput 목록 [{id, label, groupId, kind: 'wired'|'bt'|'builtin', external}]
    supported: !!(navigator.mediaDevices && typeof navigator.mediaDevices.enumerateDevices === 'function'),
    open: false,
    lastError: '',
    firstScan: true,
    prevExternalKey: '',
    prevExternalKind: ''
  };

  /* ------------------------------------------------------------------ utils */
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }

  function readPrefs() {
    var d = lsGet(LS_DEVICE);
    state.selected = (d === null) ? '' : String(d);
    var p = lsGet(LS_PREFER);
    state.prefer = (p === null) ? true : (p === '1');
    var g = lsGet(LS_GAIN);
    state.gainPct = (g === null || g === '') ? GAIN_DEF : clampGainPct(g);
  }

  /* ------------------------------------------------------------ 입력 게인 */
  function clampGainPct(pct) {
    var n = Number(pct);
    if (!isFinite(n)) n = GAIN_DEF;
    n = Math.round((n - GAIN_MIN) / GAIN_STEP) * GAIN_STEP + GAIN_MIN;
    return Math.max(GAIN_MIN, Math.min(GAIN_MAX, n));
  }
  function gainValue() { return state.gainPct / 100; }
  function gainText(pct) {
    var db = 20 * Math.log10(pct / 100);
    var txt = (Math.abs(db) < 0.05) ? '0.0' : ((db > 0 ? '+' : '-') + Math.abs(db).toFixed(1));
    return pct + '% · ' + txt + ' dB';
  }

  var gainNodes = [];      // applyGain() 으로 연결된 {ctx, node} — ctx 가 닫히면 자동 정리
  var gainListeners = [];
  function pruneGainNodes() {
    for (var i = gainNodes.length - 1; i >= 0; i--) {
      var g = gainNodes[i];
      if (!g.ctx || g.ctx.state === 'closed') gainNodes.splice(i, 1);
    }
    while (gainNodes.length > 48) gainNodes.shift();
  }
  function syncGainNodes() {
    pruneGainNodes();
    var v = gainValue();
    for (var i = 0; i < gainNodes.length; i++) {
      try { gainNodes[i].node.gain.value = v; } catch (e) {}
    }
  }
  /* 소스 → GainNode → (dest: analyser 등). 슬라이더 값이 이 GainNode 에 즉시 반영된다. */
  function applyGain(ctx, src, dest) {
    if (!ctx || !src || typeof ctx.createGain !== 'function') return null;
    try {
      var g = ctx.createGain();
      g.gain.value = gainValue();
      src.connect(g);
      if (dest) g.connect(dest);
      gainNodes.push({ ctx: ctx, node: g });
      pruneGainNodes();
      return g;
    } catch (e) { return null; }
  }
  function setGain(pct, opts) {
    var next = clampGainPct(pct);
    state.gainPct = next;
    lsSet(LS_GAIN, String(next));
    syncGainNodes();
    updateGainUI();
    updateGainBadge();
    for (var i = 0; i < gainListeners.length; i++) {
      try { gainListeners[i](next, next / 100); } catch (e) {}
    }
    if (opts && opts.toast) toast('마이크 입력 게인 ' + next + '%');
    return next;
  }
  function onGainChange(fn) {
    if (typeof fn !== 'function') return function () {};
    gainListeners.push(fn);
    return function () {
      var i = gainListeners.indexOf(fn);
      if (i !== -1) gainListeners.splice(i, 1);
    };
  }

  /* 장치 이름 분류 — 자동 우선순위: wired(유선 외장) > bt(블루투스·무선) > builtin(내장) */
  // 블루투스/무선 키워드가 함께 있으면 usb·receiver·dji 같은 유선 키워드가 있어도 bt 로 본다.
  var RE_BT = /(bluetooth|블루투스|wireless|무선|airpods|에어팟|buds|버즈|earbuds|이어버드|freebuds|tws|headset|헤드셋|headphone|헤드폰|earphone|이어폰|hands[\s-]?free|핸즈프리|\bsco\b|\bbt\b|wh-|wf-)/i;
  // 유선 외장: USB-C 수신기(DJI Mic RX 등)·오디오 인터페이스·3.5mm·동글·브랜드 마이크
  var RE_WIRED = /(usb|type[\s-]?c|usbc|3\.5|trrs|\btrs\b|wired|유선|audio[\s-]?interface|오디오\s*인터페이스|dongle|동글|adapter|어댑터|receiver|리시버|수신기|\bdji\b|rode|boya|보야|shure|sennheiser|젠하이저|\bzoom\b|tascam|hollyland|saramonic|saramo|lark|moma|comica|fifine|maono|elgato|blue[\s-]?yeti|yeti|focusrite|scarlett|audio[- ]?technica|오디오테크니카|jabra|logitech|로지텍|hyperx|razer|steelseries|audix|go\s?mic|mic\s?mini|u\s?mic|external|외장|외부)/i;
  var RE_BUILTIN = /(built[\s-]?in|internal|내장|기본|onboard|on-board|integrated|기기|device|phone|speakerphone|스피커폰|스피커|본체|핸드셋|handset|macbook|imac|맥북|default)/i;

  function devKind(label) {
    var l = String(label || '').trim();
    if (!l) return 'builtin';
    if (RE_WIRED.test(l) && !RE_BT.test(l)) return 'wired';
    if (RE_BT.test(l)) return 'bt';
    return 'builtin';
  }
  function isExternalLabel(label) { return devKind(label) !== 'builtin'; }
  function kindLabel(kind) { return kind === 'wired' ? '유선 외장' : (kind === 'bt' ? '블루투스' : '내장'); }
  function isExtKind(k) { return k === 'wired' || k === 'bt'; }

  function devIndex(dev) {
    for (var i = 0; i < state.devices.length; i++) if (state.devices[i] === dev) return i;
    return -1;
  }
  function devName(dev, i) {
    var label = (dev && dev.label) ? dev.label : '';
    if (label) return label;
    var n = (i === undefined ? devIndex(dev) : i);
    return '마이크 ' + (n + 1);
  }
  function findDevice(id) {
    for (var i = 0; i < state.devices.length; i++) {
      if (state.devices[i].id && state.devices[i].id === id) return state.devices[i];
    }
    return null;
  }
  function firstByKind(kind) {
    for (var i = 0; i < state.devices.length; i++) {
      if (state.devices[i].kind === kind && state.devices[i].id) return state.devices[i];
    }
    return null;
  }
  function firstWired() { return firstByKind('wired'); }
  function firstBt() { return firstByKind('bt'); }
  // 자동 선택 1순위: 유선 외장 → (없을 때) 블루투스
  function firstExternal() { return firstWired() || firstBt(); }
  function anyExternal() { return !!firstExternal(); }

  /* 선택 상태 → 실제로 쓸 입력 장치 (kind: wired | bt | builtin | default) */
  function effective() {
    var sel = state.selected;
    if (sel === 'default') return { id: null, kind: 'default', external: false, label: '기본 마이크', auto: false };
    if (sel) {
      var d = findDevice(sel);
      if (d) return { id: d.id, kind: d.kind, external: isExtKind(d.kind), label: devName(d), device: d, auto: false };
      // 저장해 둔 장치가 지금 연결되어 있지 않음 → 자동 우선순위(유선 외장 → 블루투스)로 폴백
      if (state.prefer) {
        var e = firstExternal();
        if (e) return { id: e.id, kind: e.kind, external: true, label: devName(e), device: e, auto: true, missing: sel };
      }
      return { id: null, kind: 'default', external: false, label: '기본 마이크', auto: true, missing: sel };
    }
    if (state.prefer) {
      var e2 = firstExternal();
      if (e2) return { id: e2.id, kind: e2.kind, external: true, label: devName(e2), device: e2, auto: true };
    }
    return { id: null, kind: 'default', external: false, label: '기본 마이크', auto: true };
  }

  function shortLabel(s, max) {
    s = String(s || '');
    max = max || 18;
    if (s.length <= max) return s;
    return s.slice(0, max - 1).trim() + '…';
  }

  /* ------------------------------------------------------------------- CSS */
  var CSS = [
    '.mcs-wrap{position:relative; z-index:8; width:100%; max-width:var(--maxw,1240px); margin:0 auto; padding:0 16px; font-family:var(--font,"Pretendard Variable",Pretendard,-apple-system,"Apple SD Gothic Neo","Noto Sans KR",sans-serif); box-sizing:border-box;}',
    '.mcs-wrap *,.mcs-wrap *::before,.mcs-wrap *::after{box-sizing:border-box;}',
    '.mcs-wrap [hidden]{display:none !important;}',
    '.mcs-bar{display:flex; align-items:center; gap:8px; min-height:26px; flex-wrap:nowrap; min-width:0;}',
    '.mcs-chip{display:inline-flex; align-items:center; gap:5px; min-width:0; height:26px; padding:0 9px 0 8px; border-radius:999px; border:1px solid rgba(214,240,233,.18); background:rgba(6,20,24,.74); color:var(--ink-dim,#B9CDD0); font:inherit; font-size:11.5px; font-weight:700; letter-spacing:-.1px; cursor:pointer; white-space:nowrap; -webkit-tap-highlight-color:transparent;}',
    '.mcs-chip:hover{border-color:rgba(16,185,129,.5);}',
    '.mcs-chip:focus-visible{outline:2px solid var(--gold,#F59E0B); outline-offset:2px;}',
    '.mcs-chip svg{flex:0 0 auto; display:block;}',
    '.mcs-chip-k{color:var(--ink-faint,#7E959A); font-weight:800;}',
    '.mcs-chip-v{color:var(--ink,#F8FAFC); overflow:hidden; text-overflow:ellipsis; max-width:168px;}',
    '.mcs-chip.is-ext{border-color:rgba(16,185,129,.42);}',
    '.mcs-chip.is-ext .mcs-chip-v{color:#34D399;}',
    '.mcs-chev{flex:0 0 auto; opacity:.65; margin-left:1px;}',
    '.mcs-badge{display:inline-flex; align-items:center; gap:5px; flex:0 0 auto; height:26px; padding:0 2px; border:0; background:none; font:inherit; font-size:11px; font-weight:800; white-space:nowrap; cursor:pointer; color:var(--ink-faint,#7E959A); -webkit-tap-highlight-color:transparent;}',
    '.mcs-badge i{width:6px; height:6px; border-radius:50%; background:currentColor; flex:0 0 auto;}',
    '.mcs-badge.ext{color:#34D399;}',
    '.mcs-badge.ext i{box-shadow:0 0 6px #10B981;}',
    '.mcs-badge.bt{color:#93C5FD;}',
    '.mcs-badge.bt i{box-shadow:0 0 6px #60A5FA;}',
    '.mcs-badge.det{color:#FCD34D;}',
    '.mcs-badge.wait{font-weight:700;}',
    '.mcs-drawer{position:absolute; top:calc(100% + 4px); left:16px; width:min(364px,calc(100vw - 24px)); z-index:80; background:#06161A; border:1px solid rgba(214,240,233,.18); border-radius:16px; box-shadow:0 24px 60px -12px rgba(0,0,0,.85); padding:12px 12px 10px; color:var(--ink,#F8FAFC); font-size:12px; line-height:1.45; text-align:left;}',
    '.mcs-drawer[hidden]{display:none !important;}',
    '.mcs-dhead{display:flex; align-items:center; justify-content:space-between; gap:8px; margin-bottom:8px;}',
    '.mcs-dtitle{font-size:13px; font-weight:800; letter-spacing:-.1px;}',
    '.mcs-close{height:26px; padding:0 8px; border-radius:8px; border:1px solid rgba(214,240,233,.16); background:transparent; color:var(--ink-dim,#B9CDD0); font:inherit; font-size:11px; font-weight:700; cursor:pointer;}',
    '.mcs-switch-row{display:flex; gap:10px; align-items:center; padding:8px 10px; border-radius:12px; background:rgba(214,240,233,.06); border:1px solid rgba(214,240,233,.1); margin-bottom:8px;}',
    '.mcs-switch{position:relative; width:38px; height:22px; flex:0 0 auto; display:block;}',
    '.mcs-switch input{position:absolute; inset:0; width:100%; height:100%; margin:0; opacity:0; cursor:pointer; z-index:2;}',
    '.mcs-slider{position:absolute; inset:0; border-radius:999px; background:rgba(255,255,255,.16); transition:background .15s;}',
    '.mcs-slider::after{content:""; position:absolute; top:2px; left:2px; width:18px; height:18px; border-radius:50%; background:#fff; transition:transform .15s;}',
    '.mcs-switch input:checked + .mcs-slider{background:#10B981;}',
    '.mcs-switch input:checked + .mcs-slider::after{transform:translateX(16px);}',
    '.mcs-switch input:focus-visible + .mcs-slider{outline:2px solid var(--gold,#F59E0B); outline-offset:2px;}',
    '.mcs-sw-txt{min-width:0;}',
    '.mcs-sw-txt b{display:block; font-size:12px; font-weight:800; line-height:1.35;}',
    '.mcs-sw-txt small{display:block; font-size:10.5px; color:var(--ink-faint,#7E959A); font-weight:600; line-height:1.35;}',
    '.mcs-list{display:flex; flex-direction:column; gap:4px; margin-bottom:6px;}',
    '.mcs-opt{display:flex; align-items:center; gap:8px; width:100%; text-align:left; padding:7px 9px; border-radius:10px; border:1px solid rgba(214,240,233,.1); background:rgba(255,255,255,.03); color:var(--ink,#F8FAFC); font:inherit; font-size:12px; font-weight:700; cursor:pointer;}',
    '.mcs-opt:focus-visible{outline:2px solid var(--gold,#F59E0B); outline-offset:1px;}',
    '.mcs-radio{width:14px; height:14px; border-radius:50%; border:2px solid rgba(214,240,233,.35); flex:0 0 auto; position:relative;}',
    '.mcs-opt[aria-checked="true"]{border-color:rgba(16,185,129,.6); background:rgba(16,185,129,.12);}',
    '.mcs-opt[aria-checked="true"] .mcs-radio{border-color:#34D399;}',
    '.mcs-opt[aria-checked="true"] .mcs-radio::after{content:""; position:absolute; inset:2px; border-radius:50%; background:#34D399;}',
    '.mcs-opt-main{flex:1 1 auto; min-width:0;}',
    '.mcs-opt-name{display:block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;}',
    '.mcs-opt-sub{display:block; font-size:10px; font-weight:600; color:var(--ink-faint,#7E959A); line-height:1.35;}',
    '.mcs-tag{flex:0 0 auto; font-size:9.5px; font-weight:800; padding:1px 6px; border-radius:999px; border:1px solid rgba(16,185,129,.4); color:#34D399; background:rgba(16,185,129,.12); letter-spacing:.02em; white-space:nowrap;}',
    '.mcs-tag.bt{color:#93C5FD; border-color:rgba(147,197,253,.42); background:rgba(147,197,253,.12);}',
    '.mcs-tag.builtin{color:var(--ink-faint,#7E959A); border-color:rgba(214,240,233,.18); background:transparent;}',
    '.mcs-status{display:flex; align-items:center; gap:6px; flex-wrap:wrap; font-size:11px; font-weight:700; color:var(--ink-dim,#B9CDD0); padding:6px 2px 0;}',
    '.mcs-status b{font-weight:800;}',
    '.mcs-status.ext{color:#34D399;}',
    '.mcs-status.det{color:#FCD34D;}',
    '.mcs-dot{width:7px; height:7px; border-radius:50%; background:currentColor; flex:0 0 auto;}',
    '.mcs-status.ext .mcs-dot{box-shadow:0 0 6px #10B981;}',
    '.mcs-mini{margin-left:auto; height:26px; padding:0 10px; border-radius:999px; border:1px solid rgba(245,158,11,.45); background:rgba(245,158,11,.12); color:#FCD34D; font:inherit; font-size:10.5px; font-weight:800; cursor:pointer; white-space:nowrap;}',
    '.mcs-mini:focus-visible{outline:2px solid var(--gold,#F59E0B); outline-offset:2px;}',
    '.mcs-note{margin:8px 0 0; padding-top:8px; border-top:1px solid rgba(214,240,233,.1); font-size:10.5px; line-height:1.5; color:var(--ink-faint,#7E959A); font-weight:600; word-break:keep-all;}',
    '.mcs-note + .mcs-note{margin-top:4px; padding-top:0; border-top:0;}',
    '.mcs-empty{font-size:10.5px; color:var(--ink-faint,#7E959A); font-weight:600; padding:2px 2px 6px;}',
    '.mcs-toast{position:fixed; left:50%; bottom:calc(18px + env(safe-area-inset-bottom,0px)); transform:translate(-50%,8px); opacity:0; pointer-events:none; z-index:9999; max-width:calc(100vw - 28px); padding:9px 14px; border-radius:999px; background:rgba(6,20,24,.96); border:1px solid rgba(16,185,129,.5); color:#D6E7E3; font-family:var(--font,"Pretendard Variable",Pretendard,sans-serif); font-size:12px; font-weight:800; text-align:center; box-shadow:0 12px 30px -8px rgba(0,0,0,.7); transition:opacity .2s, transform .2s;}',
    '.mcs-toast.show{opacity:1; transform:translate(-50%,0);}',
    /* head-right mount: .head 우측 상단에 겹쳐 본문 높이를 밀지 않는다 */
    '.mcs-wrap.mcs-float{position:absolute; top:1px; right:0; width:auto; max-width:calc(100% - 172px); padding:0; z-index:20;}',
    '.mcs-float .mcs-bar{gap:6px; min-height:24px; justify-content:flex-end; max-width:100%;}',
    '.mcs-float .mcs-chip{height:24px; font-size:11px; flex:0 1 auto; min-width:0;}',
    '.mcs-float .mcs-chip-k{display:none;}',
    '.mcs-float .mcs-chip-v{max-width:none; flex:0 1 auto; min-width:0;}',
    '.mcs-float .mcs-badge{height:24px; font-size:10.5px;}',
    '.mcs-float .mcs-badge.wait{display:none;}',
    '.mcs-float .mcs-drawer{left:auto; right:0; top:calc(100% + 8px); width:min(360px,calc(100vw - 20px));}',
    /* head-inline mount (기자회견 Q&A): 모바일은 .head 첫 줄에 아이콘 칩으로 끼워 넣어(빨간/초록 점)
       제목은 자동으로 말줄임, 높이는 늘리지 않는다. 데스크톱은 헤더 우측 상단 텍스트 칩. */
    '.mcs-wrap.mcs-inline{position:absolute; top:0; right:0; width:auto; max-width:none; padding:0; z-index:20;}',
    '.mcs-inline .mcs-bar{gap:6px; justify-content:flex-end;}',
    '.mcs-inline .mcs-drawer{left:auto; right:0; top:calc(100% + 8px); width:min(360px,calc(100vw - 20px));}',
    '.mcs-inline .mcs-chip-v{max-width:150px;}',
    '.mcs-inline.mcs-theme-kd{position:static;}',
    /* K-DICTION: .app flex gap 안에 자연스럽게 끼도록 위아래 간격만 살짝 줄인다 */
    '.mcs-theme-kd.mcs-wrap{margin-top:-6px; margin-bottom:-6px;}',
    /* K-DICTION (white/blue, html.dark 자동 대응) */
    '.mcs-theme-kd .mcs-chip{background:var(--bg-card,#fff); border-color:var(--border-card,#E8EDF3); color:var(--ink-secondary,#4E5968);}',
    '.mcs-theme-kd .mcs-chip:hover{border-color:var(--brand-blue,#3182F6);}',
    '.mcs-theme-kd .mcs-chip-v{color:var(--ink-primary,#191F28);}',
    '.mcs-theme-kd .mcs-chip-k{color:var(--ink-muted,#8B95A1);}',
    '.mcs-theme-kd .mcs-chip.is-ext{border-color:rgba(5,150,105,.45);}',
    '.mcs-theme-kd .mcs-chip.is-ext .mcs-chip-v{color:var(--ok,#059669);}',
    '.mcs-theme-kd .mcs-badge.ext{color:var(--ok,#059669);}',
    '.mcs-theme-kd .mcs-badge.bt{color:var(--brand-blue,#3182F6);}',
    '.mcs-theme-kd .mcs-badge.det{color:#B45309;}',
    '.mcs-theme-kd .mcs-badge.wait,.mcs-theme-kd .mcs-badge{color:var(--ink-muted,#8B95A1);}',
    '.mcs-theme-kd .mcs-drawer{background:var(--bg-card,#fff); border-color:var(--border-card,#E8EDF3); color:var(--ink-primary,#191F28); box-shadow:0 18px 50px -12px rgba(25,31,40,.28);}',
    '.mcs-theme-kd .mcs-close{color:var(--ink-muted,#8B95A1); border-color:var(--border-card,#E8EDF3);}',
    '.mcs-theme-kd .mcs-switch-row{background:var(--bg-subtle,#F8FAFC); border-color:var(--border-card,#E8EDF3);}',
    '.mcs-theme-kd .mcs-sw-txt small,.mcs-theme-kd .mcs-opt-sub,.mcs-theme-kd .mcs-empty{color:var(--ink-muted,#8B95A1);}',
    '.mcs-theme-kd .mcs-slider{background:rgba(25,31,40,.16);}',
    '.mcs-theme-kd .mcs-switch input:checked + .mcs-slider{background:var(--brand-blue,#3182F6);}',
    /* 입력 게인 — 칩 옆 배지 + 드로어 슬라이더 */
    '.mcs-gainbadge{display:inline-flex; align-items:center; gap:4px; flex:0 0 auto; height:26px; padding:0 8px; border-radius:999px; border:1px solid rgba(245,158,11,.45); background:rgba(245,158,11,.12); color:#FCD34D; font:inherit; font-size:10.5px; font-weight:800; font-variant-numeric:tabular-nums; cursor:pointer; white-space:nowrap; -webkit-tap-highlight-color:transparent;}',
    '.mcs-gainbadge::before{content:""; width:5px; height:5px; border-radius:50%; background:currentColor; opacity:.9; flex:0 0 auto;}',
    '.mcs-gainbadge:focus-visible{outline:2px solid var(--gold,#F59E0B); outline-offset:2px;}',
    '.mcs-gainbadge[hidden]{display:none !important;}',
    '.mcs-theme-kd .mcs-gainbadge{color:var(--brand-light-text,#1B64DA); background:var(--brand-light-bg,#E8F3FF); border-color:transparent;}',
    '.mcs-gain{margin:8px 0 6px; padding:9px 10px 8px; border-radius:12px; background:rgba(214,240,233,.06); border:1px solid rgba(214,240,233,.1);}',
    '.mcs-gain-head{display:flex; align-items:center; gap:8px; margin-bottom:4px;}',
    '.mcs-gain-title{font-size:12px; font-weight:800; white-space:nowrap;}',
    '.mcs-gain-val{margin-left:auto; font-size:11.5px; font-weight:800; font-variant-numeric:tabular-nums; color:var(--ink,#F8FAFC); white-space:nowrap; cursor:pointer; user-select:none; -webkit-user-select:none;}',
    '.mcs-gain-reset{height:22px; padding:0 8px; border-radius:999px; border:1px solid rgba(214,240,233,.18); background:transparent; color:var(--ink-dim,#B9CDD0); font:inherit; font-size:10.5px; font-weight:700; cursor:pointer; white-space:nowrap;}',
    '.mcs-gain-reset:disabled{opacity:.38; cursor:default;}',
    '.mcs-gain-reset:focus-visible{outline:2px solid var(--gold,#F59E0B); outline-offset:2px;}',
    '.mcs-gain-range{-webkit-appearance:none; appearance:none; display:block; width:100%; height:26px; margin:0; padding:0; background:transparent; cursor:pointer; touch-action:pan-y;}',
    '.mcs-gain-range:focus{outline:none;}',
    '.mcs-gain-range:focus-visible::-webkit-slider-thumb{box-shadow:0 0 0 3px rgba(245,158,11,.5);}',
    '.mcs-gain-range::-webkit-slider-runnable-track{height:6px; border-radius:999px; background:linear-gradient(90deg, var(--gc,#10B981) 0%, var(--gc,#10B981) var(--gp,44.4%), rgba(214,240,233,.16) var(--gp,44.4%));}',
    '.mcs-gain-range::-webkit-slider-thumb{-webkit-appearance:none; appearance:none; width:20px; height:20px; margin-top:-7px; border-radius:50%; background:#F8FAFC; border:3px solid var(--gc,#10B981); box-shadow:0 2px 8px rgba(0,0,0,.45);}',
    '.mcs-gain-range::-moz-range-track{height:6px; border-radius:999px; background:rgba(214,240,233,.16);}',
    '.mcs-gain-range::-moz-range-progress{height:6px; border-radius:999px; background:var(--gc,#10B981);}',
    '.mcs-gain-range::-moz-range-thumb{width:16px; height:16px; border-radius:50%; background:#F8FAFC; border:3px solid var(--gc,#10B981);}',
    '.mcs-gain-scale{display:flex; justify-content:space-between; padding:0 1px; margin-top:-4px; font-size:9.5px; font-weight:700; color:var(--ink-faint,#7E959A); font-variant-numeric:tabular-nums;}',
    '.mcs-gain-note{margin:5px 0 0; font-size:10.5px; line-height:1.45; color:var(--ink-faint,#7E959A); font-weight:600; word-break:keep-all;}',
    '.mcs-gain-note.warn{color:#FCD34D;}',
    '.mcs-theme-kd .mcs-gain{background:var(--bg-subtle,#F8FAFC); border-color:var(--border-card,#E8EDF3);}',
    '.mcs-theme-kd .mcs-gain-val{color:var(--ink-primary,#191F28);}',
    '.mcs-theme-kd .mcs-gain-reset{color:var(--ink-muted,#8B95A1); border-color:var(--border-card,#E8EDF3);}',
    '.mcs-theme-kd .mcs-gain-range::-webkit-slider-runnable-track{background:linear-gradient(90deg, var(--brand-blue,#3182F6) 0%, var(--brand-blue,#3182F6) var(--gp,44.4%), rgba(25,31,40,.12) var(--gp,44.4%));}',
    '.mcs-theme-kd .mcs-gain-range::-webkit-slider-thumb{border-color:var(--brand-blue,#3182F6); background:#fff; box-shadow:0 2px 6px rgba(25,31,40,.22);}',
    '.mcs-theme-kd .mcs-gain-range::-moz-range-progress{background:var(--brand-blue,#3182F6);}',
    '.mcs-theme-kd .mcs-gain-range::-moz-range-thumb{border-color:var(--brand-blue,#3182F6); background:#fff;}',
    '.mcs-theme-kd .mcs-gain-scale,.mcs-theme-kd .mcs-gain-note{color:var(--ink-muted,#8B95A1);}',
    '.mcs-theme-kd .mcs-gain-note.warn{color:#B45309;}',
    '.mcs-theme-kd .mcs-opt{background:var(--bg-card,#fff); border-color:var(--border-card,#E8EDF3); color:var(--ink-primary,#191F28);}',
    '.mcs-theme-kd .mcs-radio{border-color:rgba(25,31,40,.22);}',
    '.mcs-theme-kd .mcs-opt[aria-checked="true"]{border-color:var(--brand-blue,#3182F6); background:var(--brand-light-bg,#E8F3FF);}',
    '.mcs-theme-kd .mcs-opt[aria-checked="true"] .mcs-radio{border-color:var(--brand-blue,#3182F6);}',
    '.mcs-theme-kd .mcs-opt[aria-checked="true"] .mcs-radio::after{background:var(--brand-blue,#3182F6);}',
    '.mcs-theme-kd .mcs-tag{color:var(--ok,#059669); border-color:rgba(5,150,105,.35); background:rgba(5,150,105,.08);}',
    '.mcs-theme-kd .mcs-tag.bt{color:var(--brand-blue,#3182F6); border-color:rgba(49,130,246,.35); background:rgba(49,130,246,.08);}',
    '.mcs-theme-kd .mcs-tag.builtin{color:var(--ink-muted,#8B95A1); border-color:var(--border-card,#E8EDF3); background:transparent;}',
    '.mcs-theme-kd .mcs-status{color:var(--ink-secondary,#4E5968);}',
    '.mcs-theme-kd .mcs-status.ext{color:var(--ok,#059669);}',
    '.mcs-theme-kd .mcs-status.det{color:#B45309;}',
    '.mcs-theme-kd .mcs-mini{color:var(--brand-light-text,#1B64DA); background:var(--brand-light-bg,#E8F3FF); border-color:transparent;}',
    '.mcs-theme-kd .mcs-note{color:var(--ink-muted,#8B95A1); border-top-color:var(--border-card,#E8EDF3);}',
    '.mcs-toast.mcs-theme-kd{background:#191F28; border-color:rgba(255,255,255,.14); color:#F8FAFC;}',
    /* 모바일: 한 줄 유지·가로 넘침 금지 */
    '@media (max-width:760px){',
    '  .mcs-wrap{padding:0 12px;}',
    '  .mcs-theme-kd.mcs-wrap{margin-top:-4px; margin-bottom:-4px;}',
    '  .mcs-drawer{left:12px; width:calc(100vw - 24px); max-height:72dvh; overflow-y:auto; -webkit-overflow-scrolling:touch;}',
    '  .mcs-float{padding:0;}',
    '  .mcs-float .mcs-drawer{left:auto; right:-2px; width:min(340px,calc(100vw - 24px));}',
    '  .mcs-gainbadge{height:24px; padding:0 7px; font-size:10px;}',
    '  .mcs-float .mcs-gainbadge{height:24px; padding:0 7px; font-size:10px;}',
    '  .mcs-inline .mcs-gainbadge{display:none !important;}',
    '  .mcs-theme-kd .mcs-gain-range::-webkit-slider-thumb{border-color:var(--brand-blue,#3182F6);}',
    '  .mcs-wrap.mcs-inline{position:relative; flex:0 0 auto; align-self:center; width:auto; margin:0; padding:0;}',
    '  .mcs-inline .mcs-bar{gap:0;}',
    '  .mcs-inline .mcs-chip{height:24px; width:32px; min-width:32px; padding:0; justify-content:center; gap:0; border-radius:999px;}',
    '  .mcs-inline .mcs-chip-k,.mcs-inline .mcs-chip-v,.mcs-inline .mcs-chev{display:none;}',
    '  .mcs-inline .mcs-chip.is-ext::after{content:""; width:6px; height:6px; border-radius:50%; background:#34D399; box-shadow:0 0 6px #10B981; margin-left:2px; flex:0 0 auto;}',
    '  .mcs-inline .mcs-badge{display:none !important;}',
    '  .mcs-inline .mcs-drawer{left:auto; right:-2px; top:calc(100% + 6px); width:calc(100vw - 24px);}',
    '  .mcs-chip-v{max-width:132px;}',
    '}'
  ].join('\n');

  /* ------------------------------------------------------------------- DOM */
  var refs = {};

  function el(tag, attrs, html) {
    var e = document.createElement(tag);
    if (attrs) for (var k in attrs) {
      if (!Object.prototype.hasOwnProperty.call(attrs, k)) continue;
      if (k === 'class') e.className = attrs[k];
      else if (k === 'text') e.textContent = attrs[k];
      else e.setAttribute(k, attrs[k]);
    }
    if (html !== undefined) e.innerHTML = html;
    return e;
  }

  var IC_MIC = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3" fill="currentColor" fill-opacity=".22"/><path d="M5.8 11.4a6.2 6.2 0 0 0 12.4 0M12 17.6V21M8.6 21h6.8"/></svg>';
  var IC_CHEV = '<svg class="mcs-chev" viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>';

  function build() {
    if (document.getElementById('mcs-style')) return;
    var style = el('style', { id: 'mcs-style' });
    style.textContent = CSS;
    document.head.appendChild(style);

    var mountCls = MOUNT === 'head-right' ? ' mcs-float' : (MOUNT === 'head-inline' ? ' mcs-inline' : '');
    var wrap = el('div', { class: 'mcs-wrap mcs-theme-' + THEME + mountCls });
    wrap.id = 'mcsWrap';

    var bar = el('div', { class: 'mcs-bar', role: 'group', 'aria-label': '마이크 입력 설정' });
    var chip = el('button', { type: 'button', class: 'mcs-chip', id: 'mcsChip', 'aria-haspopup': 'true', 'aria-expanded': 'false', 'aria-controls': 'mcsDrawer' });
    chip.innerHTML = IC_MIC + '<span class="mcs-chip-k">마이크</span><span class="mcs-chip-v" id="mcsChipV">기본(자동)</span>' + IC_CHEV;
    chip.title = MODE === 'stt'
      ? STT_NOTE
      : '마이크 입력 선택 · 유선 외장 마이크가 연결되면 최우선으로 씁니다';
    var gainBadge = el('button', { type: 'button', class: 'mcs-gainbadge', id: 'mcsGainBadge', hidden: '', 'aria-label': '마이크 입력 게인 — 마이크 설정 열기' });
    var badgeExt = el('button', { type: 'button', class: 'mcs-badge ext', id: 'mcsBadgeExt', hidden: '' }, '<i></i>유선 외장 연결됨');
    var badgeDet = el('button', { type: 'button', class: 'mcs-badge det', id: 'mcsBadgeDet', hidden: '' }, '<i></i>외부 마이크 감지됨');
    var badgeWait = el('button', { type: 'button', class: 'mcs-badge wait', id: 'mcsBadgeWait', hidden: '' }, '유선 외장 대기');
    badgeExt.setAttribute('aria-label', '유선 외장 마이크 연결됨 — 마이크 설정 열기');
    badgeDet.setAttribute('aria-label', '외부 마이크 감지됨 — 마이크 설정 열기');
    badgeWait.setAttribute('aria-label', '유선 외장 마이크 연결 대기 중 — 마이크 설정 열기');
    bar.appendChild(chip); bar.appendChild(gainBadge); bar.appendChild(badgeExt); bar.appendChild(badgeDet); bar.appendChild(badgeWait);
    wrap.appendChild(bar);

    var drawer = el('div', { class: 'mcs-drawer', id: 'mcsDrawer', role: 'dialog', 'aria-label': '마이크 입력 설정', hidden: '' });
    wrap.appendChild(drawer);

    if (MOUNT === 'head-right' || MOUNT === 'head-inline') {
      var head = document.querySelector('.head');
      if (head) {
        if (MOUNT === 'head-inline') {
          // .ai-sub 는 flex-basis 100% 라 그 앞에 끼워야 제목과 같은 줄에 앉는다
          var sub = head.querySelector('.ai-sub');
          if (sub) head.insertBefore(wrap, sub); else head.appendChild(wrap);
        } else {
          head.appendChild(wrap);
        }
      }
      else { document.body.insertBefore(wrap, document.body.firstChild); }
    } else {
      var hdr = document.querySelector('header');
      if (hdr && hdr.parentNode) hdr.parentNode.insertBefore(wrap, hdr.nextSibling);
      else document.body.insertBefore(wrap, document.body.firstChild);
    }

    refs.wrap = wrap; refs.chip = chip; refs.chipV = wrap.querySelector('#mcsChipV');
    refs.gainBadge = gainBadge;
    refs.badgeExt = badgeExt; refs.badgeDet = badgeDet; refs.badgeWait = badgeWait;
    refs.drawer = drawer;

    chip.addEventListener('click', function (ev) { ev.stopPropagation(); toggle(); });
    gainBadge.addEventListener('click', function (ev) { ev.stopPropagation(); open(); });
    badgeExt.addEventListener('click', function (ev) { ev.stopPropagation(); open(); });
    badgeDet.addEventListener('click', function (ev) { ev.stopPropagation(); open(); });
    badgeWait.addEventListener('click', function (ev) { ev.stopPropagation(); open(); });

    document.addEventListener('click', function (ev) {
      if (!state.open) return;
      var path = (typeof ev.composedPath === 'function') ? ev.composedPath() : null;
      if (path) { if (path.indexOf(refs.wrap) !== -1) return; }
      else if (refs.wrap && refs.wrap.contains(ev.target)) return;
      close();
    });
    document.addEventListener('keydown', function (ev) {
      if (state.open && (ev.key === 'Escape' || ev.key === 'Esc')) close();
    });

    var toast = el('div', { class: 'mcs-toast' + (THEME === 'kd' ? ' mcs-theme-kd' : ''), role: 'status', 'aria-live': 'polite', id: 'mcsToast' });
    document.body.appendChild(toast);
    refs.toast = toast;
  }

  var toastTimer = 0;
  function toast(msg) {
    if (!refs.toast) return;
    refs.toast.textContent = msg;
    refs.toast.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { refs.toast.classList.remove('show'); }, 3200);
  }

  function updateGainBadge() {
    if (!refs.gainBadge) return;
    var show = state.gainPct !== GAIN_DEF;
    refs.gainBadge.hidden = !show;
    if (show) {
      refs.gainBadge.textContent = state.gainPct + '%';
      refs.gainBadge.setAttribute('aria-label', '마이크 입력 게인 ' + state.gainPct + '% — 마이크 설정 열기');
    }
  }

  function updateGainUI() {
    if (!refs.drawer) return;
    var gr = refs.drawer.querySelector('#mcsGainRange');
    if (!gr) return;
    var p = state.gainPct;
    if (String(gr.value) !== String(p)) gr.value = p;
    var pos = (p - GAIN_MIN) / (GAIN_MAX - GAIN_MIN) * 100;
    gr.style.setProperty('--gp', pos.toFixed(1) + '%');
    gr.style.setProperty('--gc', p > GAIN_DEF ? '#F59E0B' : '#10B981');
    var gv = refs.drawer.querySelector('#mcsGainVal');
    if (gv) gv.textContent = gainText(p);
    var grs = refs.drawer.querySelector('#mcsGainReset');
    if (grs) grs.disabled = (p === GAIN_DEF);
  }

  /* ---------------------------------------------------------------- render */
  function render() {
    if (!refs.wrap) return;
    var eff = effective();
    var extEff = !!eff.external;
    var best = firstExternal();       // 지금 자동 선택 대상(유선 외장 → 블루투스)
    var extHere = !!best;
    updateGainBadge();

    // 칩 표기
    var v = '';
    if (extEff) v = shortLabel(eff.label, 20) + (eff.auto ? ' · 자동' : '');
    else if (eff.kind === 'builtin') v = shortLabel(eff.label, 20);
    else if (state.selected === 'default' || !state.prefer) v = '기본 마이크';
    else v = '기본(자동)';
    refs.chipV.textContent = v;
    refs.chip.classList.toggle('is-ext', extEff);
    refs.chip.setAttribute('aria-label', '마이크 입력 설정 — ' + (extEff ? kindLabel(eff.kind) + ' 연결됨 ' + eff.label : v));

    // 배지 — 유선 외장 사용 중 '유선 외장 연결됨'(초록 점), 블루투스 사용 중 '블루투스 연결됨', 외부 미연결+우선 ON '유선 외장 대기'
    refs.badgeExt.hidden = !extEff;
    refs.badgeExt.classList.toggle('bt', eff.kind === 'bt');
    if (extEff) {
      refs.badgeExt.innerHTML = '<i></i>' + (eff.kind === 'wired' ? '유선 외장 연결됨' : '블루투스 연결됨');
      refs.badgeExt.setAttribute('aria-label', (eff.kind === 'wired' ? '유선 외장 마이크' : '블루투스 마이크') + ' 연결됨 — 마이크 설정 열기');
    }
    refs.badgeDet.hidden = !(!extEff && extHere);
    if (!extEff && extHere) {
      refs.badgeDet.innerHTML = '<i></i>' + (best.kind === 'wired' ? '유선 외장 감지됨' : '블루투스 감지됨');
      refs.badgeDet.setAttribute('aria-label', (best.kind === 'wired' ? '유선 외장 마이크' : '블루투스 마이크') + ' 감지됨 — 마이크 설정 열기');
    }
    refs.badgeWait.hidden = !(!extEff && !extHere && state.prefer);

    if (state.open) renderDrawer();
  }

  function optRow(value, name, sub, checked, tag) {
    var b = el('button', { type: 'button', class: 'mcs-opt', role: 'radio', 'aria-checked': checked ? 'true' : 'false', 'data-val': value });
    var t = '';
    if (tag === 'wired') t = '<span class="mcs-tag">유선 외장</span>';
    else if (tag === 'bt') t = '<span class="mcs-tag bt">블루투스</span>';
    else if (tag === 'builtin') t = '<span class="mcs-tag builtin">내장</span>';
    b.innerHTML = '<span class="mcs-radio" aria-hidden="true"></span><span class="mcs-opt-main"><span class="mcs-opt-name"></span>' + (sub ? '<span class="mcs-opt-sub"></span>' : '') + '</span>' + t;
    b.querySelector('.mcs-opt-name').textContent = name;
    if (sub) b.querySelector('.mcs-opt-sub').textContent = sub;
    b.addEventListener('click', function (ev) { if (ev && ev.stopPropagation) ev.stopPropagation(); choose(value); });
    return b;
  }

  var drawerSig = '';
  function drawerSignature() {
    var parts = [state.selected, state.prefer ? '1' : '0', MODE, THEME];
    for (var i = 0; i < state.devices.length; i++) {
      var dv = state.devices[i];
      parts.push(dv.id + '|' + dv.kind + '|' + dv.label);
    }
    return parts.join('§');
  }

  function renderDrawer(force) {
    var d = refs.drawer;
    var sig = drawerSignature();
    // 3초마다 도는 기기 재조회로 드로어를 다시 그리면 게인 슬라이더 드래그가 끊긴다 →
    // 장치/선택 상태가 그대로면 DOM 을 유지하고 게인 표시만 맞춘다.
    if (!force && sig === drawerSig && d.firstChild) { updateGainUI(); return; }
    var eff = effective();
    var extEff = !!eff.external;
    var extDev = firstExternal();
    var extHere = !!extDev;
    var html = '';

    html += '<div class="mcs-dhead"><span class="mcs-dtitle">마이크 입력 설정</span><button type="button" class="mcs-close" id="mcsClose">닫기 ✕</button></div>';

    // 유선 외장 마이크 우선 연결 토글
    html += '<div class="mcs-switch-row">'
      + '<label class="mcs-switch" aria-label="유선 외장 마이크 연결 시 우선 연결"><input type="checkbox" id="mcsPrefer"' + (state.prefer ? ' checked' : '') + '><span class="mcs-slider"></span></label>'
      + '<span class="mcs-sw-txt"><b>유선 외장 마이크 연결 시 우선 연결</b><small>유선 외장(USB-C·수신기·3.5mm) 연결 시 최우선으로 사용합니다</small></span>'
      + '</div>';

    // 선택 목록
    html += '<div class="mcs-list" role="radiogroup" aria-label="마이크 입력 선택" id="mcsList"></div>';

    // 상태
    var st = '';
    if (eff.kind === 'wired' || eff.kind === 'bt') {
      st = '<div class="mcs-status ext" id="mcsStatus"><span class="mcs-dot"></span><b>' + (eff.kind === 'wired' ? '유선 외장 연결됨' : '블루투스 연결됨') + '</b> — ' + esc(eff.label) + (eff.auto ? ' (자동 선택)' : '') + '</div>';
    } else if (extHere) {
      st = '<div class="mcs-status det" id="mcsStatus"><span class="mcs-dot"></span><b>' + (extDev.kind === 'wired' ? '유선 외장 감지됨' : '블루투스 감지됨') + '</b> — ' + esc(devName(extDev)) + ' (지금은 사용 안 함)</div>';
    } else if (state.prefer) {
      st = '<div class="mcs-status" id="mcsStatus"><span class="mcs-dot"></span>유선 외장 대기 중 — 연결하면 자동으로 전환됩니다'
        + '<button type="button" class="mcs-mini" id="mcsUseDefault">기본 마이크로 전환</button></div>';
    } else {
      st = '<div class="mcs-status" id="mcsStatus"><span class="mcs-dot"></span>기본 마이크 모드</div>';
    }
    if (state.selected && state.selected !== 'default' && !findDevice(state.selected)) {
      st += '<div class="mcs-empty">저장해 둔 마이크가 지금 연결되어 있지 않아 기본 마이크로 동작합니다.</div>';
    }
    html += st;

    // 입력 게인 — 소리를 분석하는 도구는 실제 GainNode 에 반영된다
    html += '<div class="mcs-gain" id="mcsGainBox">'
      + '<div class="mcs-gain-head"><span class="mcs-gain-title">마이크 입력 게인</span>'
      + '<span class="mcs-gain-val" id="mcsGainVal" title="두 번 탭하면 100%로 초기화"></span>'
      + '<button type="button" class="mcs-gain-reset" id="mcsGainReset" title="100%로 초기화">초기화</button></div>'
      + '<input type="range" class="mcs-gain-range" id="mcsGainRange" min="' + GAIN_MIN + '" max="' + GAIN_MAX + '" step="' + GAIN_STEP + '" value="' + state.gainPct + '" aria-label="마이크 입력 게인 (%)">'
      + '<div class="mcs-gain-scale"><span>' + GAIN_MIN + '%</span><span>100% 기본</span><span>' + GAIN_MAX + '%</span></div>'
      + '<p class="mcs-gain-note' + (MODE === 'stt' ? ' warn' : '') + '" id="mcsGainNote">' + esc(MODE === 'stt' ? GAIN_NOTE_STT : GAIN_NOTE_ANALYSIS) + '</p>'
      + '</div>';

    // 솔직한 안내
    if (MODE === 'analysis') html += '<p class="mcs-note">' + esc(ANALYSIS_NOTE) + '</p>';
    html += '<p class="mcs-note" id="mcsSttNote">' + esc(STT_NOTE) + '</p>';

    d.innerHTML = html;
    drawerSig = sig;

    // 목록 채우기 — 자동 우선순위: 유선 외장 → 블루투스 → 내장
    var list = d.querySelector('#mcsList');
    var autoSub = state.prefer
      ? '유선 외장 → 블루투스 → 내장 순 자동 선택'
      : '기본 마이크를 사용합니다';
    list.appendChild(optRow('auto', state.prefer ? '자동 (유선 외장 우선)' : '자동 (기본 마이크)', autoSub, state.selected === ''));
    list.appendChild(optRow('default', '내장 · 기본 마이크', '기기의 기본 입력', state.selected === 'default'));
    for (var i = 0; i < state.devices.length; i++) {
      var dv = state.devices[i];
      if (!dv.id) continue;
      var devSub = dv.kind === 'wired' ? '최우선 자동 선택' : (dv.kind === 'bt' ? '유선 외장 다음 순위' : '');
      list.appendChild(optRow(dv.id, devName(dv, i), devSub, state.selected === dv.id, dv.kind));
    }
    if (!state.devices.length) {
      list.appendChild(el('div', { class: 'mcs-empty', text: '연결된 마이크 목록이 아직 없습니다. 마이크를 한 번 허용하면 기기 이름이 여기에 표시됩니다.' }));
    } else if (!state.supported) {
      list.appendChild(el('div', { class: 'mcs-empty', text: '이 브라우저는 마이크 목록 조회를 지원하지 않습니다.' }));
    }

    d.querySelector('#mcsClose').addEventListener('click', function (ev) { ev.stopPropagation(); close(); });
    var gr = d.querySelector('#mcsGainRange');
    if (gr) {
      gr.addEventListener('input', function (ev) { ev.stopPropagation(); setGain(parseInt(gr.value, 10)); });
      gr.addEventListener('change', function (ev) { ev.stopPropagation(); toast('마이크 입력 게인 ' + state.gainPct + '%'); });
      gr.addEventListener('click', function (ev) { ev.stopPropagation(); });
    }
    var gv = d.querySelector('#mcsGainVal');
    if (gv) {
      gv.addEventListener('click', function (ev) { ev.stopPropagation(); });
      gv.addEventListener('dblclick', function (ev) { ev.stopPropagation(); setGain(GAIN_DEF, { toast: true }); });
    }
    var grs = d.querySelector('#mcsGainReset');
    if (grs) grs.addEventListener('click', function (ev) { ev.stopPropagation(); setGain(GAIN_DEF, { toast: true }); });
    updateGainUI();
    var pref = d.querySelector('#mcsPrefer');
    pref.addEventListener('change', function () {
      state.prefer = !!pref.checked;
      lsSet(LS_PREFER, state.prefer ? '1' : '0');
      if (state.prefer) { state.selected = ''; lsSet(LS_DEVICE, ''); }
      else if (state.selected === 'default') { /* 그대로 */ }
      else { state.selected = ''; lsSet(LS_DEVICE, ''); }
      render();
    });
    pref.addEventListener('click', function (ev) { ev.stopPropagation(); });
    var ub = d.querySelector('#mcsUseDefault');
    if (ub) ub.addEventListener('click', function (ev) {
      ev.stopPropagation();
      state.prefer = false; state.selected = 'default';
      lsSet(LS_PREFER, '0'); lsSet(LS_DEVICE, 'default');
      render();
      toast('기본 마이크로 전환했습니다');
    });
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c];
    });
  }

  function choose(val) {
    if (val === 'auto') {
      state.selected = '';
      lsSet(LS_DEVICE, '');
    } else if (val === 'default') {
      state.selected = 'default'; state.prefer = false;
      lsSet(LS_DEVICE, 'default'); lsSet(LS_PREFER, '0');
    } else {
      state.selected = val;
      lsSet(LS_DEVICE, val);
    }
    render();
    var eff = effective();
    toast('마이크 설정 저장 — ' + shortLabel(eff.label, 24));
  }

  function open() {
    if (!refs.drawer) return;
    state.open = true;
    refs.drawer.hidden = false;
    refs.chip.setAttribute('aria-expanded', 'true');
    renderDrawer(true);
    refresh();
  }
  function close() {
    if (!refs.drawer) return;
    state.open = false;
    refs.drawer.hidden = true;
    refs.chip.setAttribute('aria-expanded', 'false');
  }
  function toggle() { if (state.open) close(); else open(); }

  /* --------------------------------------------------------------- devices */
  function refresh() {
    if (!state.supported) { render(); return Promise.resolve([]); }
    return navigator.mediaDevices.enumerateDevices().then(function (list) {
      var seen = {}, arr = [];
      (list || []).forEach(function (dv) {
        if (!dv || dv.kind !== 'audioinput') return;
        var id = dv.deviceId || '';
        if (id === 'default' || id === 'communications') return;
        if (id && seen[id]) return;
        if (!id) return;
        seen[id] = true;
        var lab = String(dv.label || '').trim();
        var kind = devKind(lab);
        arr.push({ id: id, label: lab, groupId: dv.groupId || '', kind: kind, external: kind !== 'builtin' });
      });
      state.devices = arr;
      var extNow = firstExternal();
      var extKey = extNow ? (extNow.id + '|' + extNow.label) : '';
      var extKindNow = extNow ? extNow.kind : '';
      if (!state.firstScan && extKey !== state.prevExternalKey) {
        if (extKey && !state.prevExternalKey) {
          toast((extKindNow === 'wired' ? '유선 외장 마이크 연결됨 — ' : '블루투스 마이크 연결됨 — ') + shortLabel(devName(extNow), 22));
        } else if (!extKey && state.prevExternalKey) {
          toast('마이크 연결 해제 — 기본 마이크로 전환됩니다');
        } else if (extKindNow === 'wired') {
          toast('유선 외장 마이크 연결됨 — ' + shortLabel(devName(extNow), 22));
        } else if (extKindNow === 'bt' && state.prevExternalKind === 'wired') {
          toast('유선 외장 연결 해제 — 블루투스 마이크로 전환됩니다');
        }
      }
      state.prevExternalKey = extKey;
      state.prevExternalKind = extKindNow;
      state.firstScan = false;
      render();
      return arr;
    }).catch(function (err) {
      state.lastError = String(err && err.message || err);
      state.devices = [];
      render();
      return [];
    });
  }

  /* ------------------------------------------------------------ gum wrapping */
  function isFallbackError(err) {
    var n = (err && (err.name || err)) + '';
    return /Overconstrained|NotFound|NotReadable|DevicesNotFound|ConstraintNotSatisfied/i.test(n);
  }

  function withDevice(constraints, id) {
    var out = {};
    if (constraints && typeof constraints === 'object') {
      for (var k in constraints) {
        if (Object.prototype.hasOwnProperty.call(constraints, k)) out[k] = constraints[k];
      }
    }
    var a = (constraints && typeof constraints === 'object') ? constraints.audio : true;
    var base = (a && typeof a === 'object') ? (function () { var c = {}; for (var kk in a) if (Object.prototype.hasOwnProperty.call(a, kk)) c[kk] = a[kk]; return c; })() : {};
    // 페이지가 직접 지정한 값은 그대로 보존한다(속말 온도계는 소리 크기 분석을 위해
    // echoCancellation·noiseSuppression·autoGainControl 을 false 로 둔다).
    if (base.echoCancellation === undefined) base.echoCancellation = true;
    if (base.noiseSuppression === undefined) base.noiseSuppression = true;
    if (base.autoGainControl === undefined) base.autoGainControl = true;
    base.deviceId = { exact: id };
    out.audio = base;
    return out;
  }

  function installHook() {
    var md = navigator.mediaDevices;
    if (!md || typeof md.getUserMedia !== 'function') return;
    if (md.getUserMedia.__eeunMicWrapped) return;
    var orig = md.getUserMedia;

    function wrapped(constraints) {
      var eff = null;
      try { eff = effective(); } catch (e) { eff = null; }
      if (!eff || !eff.id) {
        try { api.lastConstraints = constraints; api.lastEffective = eff; } catch (e) {}
        return orig.call(md, constraints);
      }
      var c2 = withDevice(constraints, eff.id);
      try { api.lastConstraints = c2; api.lastEffective = eff; api.lastRequestedId = eff.id; } catch (e) {}
      var p = orig.call(md, c2);
      if (!p || typeof p.then !== 'function') return p;
      return p.then(function (stream) {
        api.lastUsedId = eff.id;
        return stream;
      }, function (err) {
        if (!isFallbackError(err)) throw err;
        state.lastError = String((err && err.name) || err);
        toast('연결된 외부 마이크를 열지 못해 기본 마이크로 전환했습니다');
        try { api.fallbackCount = (api.fallbackCount || 0) + 1; } catch (e) {}
        // 원래 제약 그대로 한 번만 폴백
        return orig.call(md, constraints);
      });
    }
    wrapped.__eeunMicWrapped = true;
    try { md.getUserMedia = wrapped; }
    catch (e) { try { Object.defineProperty(md, 'getUserMedia', { value: wrapped, configurable: true, writable: true }); } catch (e2) {} }
  }

  /* ------------------------------------------------------------------- init */
  var api = {
    refresh: refresh,
    open: open,
    close: close,
    effective: effective,
    state: function () { return { selected: state.selected, prefer: state.prefer, gainPct: state.gainPct, devices: state.devices.slice(), open: state.open, mode: MODE, mount: MOUNT, safe: MODE === 'stt' }; },
    getGain: function () { return gainValue(); },
    getGainPct: function () { return state.gainPct; },
    setGain: function (pct) { return setGain(pct); },
    resetGain: function () { return setGain(GAIN_DEF, { toast: true }); },
    onGainChange: onGainChange,
    applyGain: applyGain,
    gainNodeCount: function () { pruneGainNodes(); return gainNodes.length; },
    gainNodeValues: function () { pruneGainNodes(); return gainNodes.map(function (g) { return g.node.gain.value; }); },
    isExternalLabel: isExternalLabel,
    devKind: devKind,
    kindLabel: kindLabel,
    lastConstraints: null,
    lastEffective: null,
    lastRequestedId: null,
    lastUsedId: null,
    fallbackCount: 0
  };
  window.MicSelect = api;

  readPrefs();
  installHook();

  function initUI() {
    build();
    render();
    refresh();
    var md = navigator.mediaDevices;
    if (md && typeof md.addEventListener === 'function') {
      try { md.addEventListener('devicechange', refresh); } catch (e) {}
    }
    window.addEventListener('focus', function () { refresh(); });
    document.addEventListener('visibilitychange', function () { if (!document.hidden) refresh(); });
    // 마이크 권한 허용 직후 기기 이름이 열리는 경우를 잡기 위한 가벼운 재조회(권한 요청 아님)
    setInterval(function () { if (!document.hidden) refresh(); }, 3000);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', initUI);
  else initUI();
})();
