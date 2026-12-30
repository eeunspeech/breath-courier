/* ==========================================================================
   이은스피치랩 · 아나운서 대본 첨삭 — 브라우저 로컬 규칙 엔진 (레거시 6264ce7 이식)
   · AI 서버 미연결 시 폴백 첨삭과 .hwp/.hwpx/.docx 파일 읽기에만 쓴다
   · 서버 호출 없음 · 원고를 저장하거나 전송하지 않음
   ========================================================================== */
(function (global) {
  'use strict';

  var MAX_CHARS = 20000;
  var MAX_CHUNK = 7;        // 한 덩어리 최대 어절
  var LONG_SENT = 18;       // 이 어절 수를 넘으면 (숨)
  var SPLIT_SENT = 20;      // 이 어절 수를 넘으면 긴 문장 나누기 시도
  var MAX_EM = 2;           // 문장당 강조 최대

  /* ---------- 한글 도우미 ---------- */
  function roFor(stem) {
    if (!stem) return '로';
    var c = stem.charCodeAt(stem.length - 1);
    if (c >= 0xAC00 && c <= 0xD7A3) {
      var j = (c - 0xAC00) % 28;
      return (j === 0 || j === 8) ? '로' : '으로';
    }
    return '로';
  }
  function esc(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  /* ==========================================================================
     1) 대체어(구어체) 사전 — 문어체·한자어·번역투 → 말하기 편한 말
     ========================================================================== */
  function rep(from, to, out, prefixLen) {
    if (out == null) out = to;
    var p = prefixLen || 0;
    return { out: out, start: p, end: p + to.length, from: from, to: to };
  }

  var DICT_RULES = [
    /* 문어체 접속어 */
    { re: /그럼에도\s*불구하고/g, why: '문어체 접속어 → 구어체', fn: function (m) { return rep(m, '그래도', '그래도', 0); } },
    { re: /그러므로(?!써)/g, why: '문어체 접속어 → 구어체', fn: function (m) { return rep(m, '그래서', '그래서', 0); } },
    { re: /(^|[,;:!?。？！]\s*)따라서(?=\s|,|$)/g, why: '문어체 접속어 → 구어체', fn: function (m, p) { return rep('따라서', '그래서', p + '그래서', p.length); } },
    { re: /(^|[,;:!?。？！]\s*)또한(?=\s|,|$)/g, why: '문어체 접속어 → 구어체', fn: function (m, p) { return rep('또한', '또', p + '또', p.length); } },
    { re: /([가-힣])\s+및\s+(?=[가-힣A-Za-z0-9])/g, why: '문어체 나열 → 구어체 (받침에 따라 과/와)', fn: function (m, a) { var c = a.charCodeAt(0); if (c < 0xAC00 || c > 0xD7A3) return null; var to = ((c - 0xAC00) % 28) > 0 ? '과' : '와'; return rep('및', to, a + to + ' ', a.length); } },
    { re: /([가-힣]+)도록\s*하겠습니다/g, why: "군더더기 '하도록'을 덜어 단정하고 리드미컬하게 마무리", fn: function (m, stem) { var to = stem + '겠습니다'; return rep(m, to, to, 0); } },
    { re: /하는\s*바입니다/g, why: '군더더기 표현을 덜어 단정하게', fn: function (m) { return rep(m, '합니다', '합니다', 0); } },
    conjRule('취식하', { '취식하다': '먹다', '취식합니다': '먹습니다', '취식하고': '먹고', '취식하는': '먹는', '취식하며': '먹으며', '취식하면': '먹으면', '취식하여': '먹어', '취식해': '먹어', '취식했습니다': '먹었습니다', '취식했': '먹었', '취식하겠': '먹겠', '취식할': '먹을' }, '한자어 → 쉬운 말'),
    conjRule('인지하', { '인지하다': '알다', '인지합니다': '압니다', '인지하고': '알고', '인지하는': '아는', '인지하면': '알면', '인지하여': '알아', '인지해': '알아', '인지했습니다': '알았습니다', '인지했': '알았', '인지하겠': '알겠', '인지할': '알', '인지하며': '알며' }, '한자어 → 쉬운 말'),
    conjRule('상이', { '상이하다': '다르다', '상이합니다': '다릅니다', '상이하고': '다르고', '상이한': '다른', '상이하며': '다르며', '상이하여': '달라', '상이해': '달라', '상이했습니다': '달랐습니다', '상이했': '달랐', '상이하면': '다르면', '상이할': '다를' }, '한자어 → 쉬운 말'),
    conjRule('명기', { '명기하다': '적어 두다', '명기합니다': '적어 둡니다', '명기하고': '적어 두고', '명기한': '적어 둔', '명기하여': '적어 두어', '명기해': '적어 둬', '명기했습니다': '적어 두었습니다', '명기했': '적어 두었', '명기하면': '적어 두면', '명기할': '적어 둘', '명기하며': '적어 두며' }, '한자어 → 쉬운 말'),

    { re: /즉,\s*/g, why: '문어체 접속어 → 구어체', fn: function (m) { return rep(m, '그러니까,', '그러니까, ', 0); } },
    { re: /아울러/g, why: '문어체 접속어 → 구어체', fn: function (m) { return rep(m, '그리고', '그리고', 0); } },
    { re: /더불어(?!민주)/g, why: '문어체 부사 → 구어체', fn: function (m) { return rep(m, '함께', '함께', 0); } },
    /* 한자어·관청어 */
    { re: /금일(?!봉)/g, why: '한자어 → 쉬운 말', fn: function (m) { return rep(m, '오늘', '오늘', 0); } },
    { re: /명일/g, why: '한자어 → 쉬운 말', fn: function (m) { return rep(m, '내일', '내일', 0); } },
    { re: /향후/g, why: '한자어 → 쉬운 말', fn: function (m) { return rep(m, '앞으로', '앞으로', 0); } },
    { re: /현재는/g, why: '한자어 → 쉬운 말', fn: function (m) { return rep(m, '지금은', '지금은', 0); } },
    { re: /현재(?!가|고|형)/g, why: '한자어 → 쉬운 말', fn: function (m) { return rep(m, '지금', '지금', 0); } },
    { re: /(^|[^가-힣])당사(?!자|국|항)/g, why: '관청어·기업어 → 구어체', fn: function (m, p) { return rep('당사', '우리', p + '우리', p.length); } },
    { re: /지속적으로/g, why: '한자어 → 쉬운 말', fn: function (m) { return rep(m, '계속', '계속', 0); } },
    { re: /불가피하게/g, why: '한자어 → 쉬운 말', fn: function (m) { return rep(m, '어쩔 수 없이', '어쩔 수 없이', 0); } },
    { re: /불가피한/g, why: '한자어 → 쉬운 말', fn: function (m) { return rep(m, '어쩔 수 없는', '어쩔 수 없는', 0); } },
    { re: /우선적으로/g, why: '문어체 부사 → 구어체', fn: function (m) { return rep(m, '먼저', '먼저', 0); } },
    /* 문어체 부사 */
    { re: /매우/g, why: '문어체 부사 → 구어체', fn: function (m) { return rep(m, '아주', '아주', 0); } },
    { re: /상당히/g, why: '문어체 부사 → 구어체', fn: function (m) { return rep(m, '꽤', '꽤', 0); } },
    { re: /대단히/g, why: '문어체 부사 → 구어체', fn: function (m) { return rep(m, '아주', '아주', 0); } },
    { re: /다소(?!곳)/g, why: '문어체 부사 → 구어체', fn: function (m) { return rep(m, '좀', '좀', 0); } },
    { re: /반드시/g, why: '문어체 부사 → 구어체', fn: function (m) { return rep(m, '꼭', '꼭', 0); } },
    /* 번역투 */
    { re: /이와\s+같이/g, why: '번역투 → 구어체', fn: function (m) { return rep(m, '이렇게', '이렇게', 0); } },
    { re: /이와\s+같은/g, why: '번역투 → 구어체', fn: function (m) { return rep(m, '이런', '이런', 0); } },
    { re: /([가-힣]+?)에\s+있어서/g, why: '번역투 → 구어체', fn: function (m, stem) { if (!stem || stem.length < 2) return null; var to = stem + '에서'; return rep(m, to, to, 0); } },
    { re: /통하여/g, why: '문어체 → 구어체', fn: function (m) { return rep(m, '통해', '통해', 0); } },
    { re: /([가-힣]{2,}?)함으로써/g, why: '문어체 어미 → 구어체', fn: function (m, stem) { var to = stem + '해서'; return rep(m, to, to, 0); } },
    { re: /하므로(?!써)/g, why: '문어체 어미 → 구어체', fn: function (m) { return rep(m, '하니까', '하니까', 0); } },
    { re: /으므로(?!써)/g, why: '문어체 어미 → 구어체', fn: function (m) { return rep(m, '으니까', '으니까', 0); } },
    { re: /이므로(?!써)/g, why: '문어체 어미 → 구어체', fn: function (m) { return rep(m, '이니까', '이니까', 0); } },
    { re: /([가-힣]+)으나/g, why: '문어체 어미 → 구어체', fn: function (m, stem) { if (m === '그러나' || m === '하나') return null; var to = stem + '지만'; return rep(m, to, to, 0); } },
    { re: /관련하여/g, why: '문어체 → 구어체', fn: function (m) { return rep(m, '관련해서', '관련해서', 0); } },
    { re: /관하여/g, why: '문어체 → 구어체', fn: function (m) { return rep(m, '관해', '관해', 0); } },
    { re: /대하여/g, why: '문어체 → 구어체', fn: function (m) { return rep(m, '대해', '대해', 0); } },
    { re: /다름\s+아닌/g, why: '문어체 → 구어체', fn: function (m) { return rep(m, '바로', '바로', 0); } },
    /* 준말·이중 피동 */
    { re: /이루어(지|져)/g, why: '문어체 → 구어체 준말', fn: function (m, a) { var to = '이뤄' + a; return rep(m, to, to, 0); } },
    { re: /되어지/g, why: '이중 피동 정리', fn: function (m) { return rep(m, '되', '되', 0); } }
  ];

  function conjRule(stem, map, why) {
    return {
      re: new RegExp('(^|[^가-힣])(' + escRe(stem) + '[가-힣]*)', 'g'),
      why: why,
      fn: function (m, pre, w) {
        var to = map[w];
        if (!to) return null;
        return rep(w, to, pre + to, pre.length);
      }
    };
  }

  /* 문자열에 사전을 차례로 적용하고, 바뀐 자리(spans)를 함께 돌려준다 */
  function applyRules(sentence, rules) {
    var s = sentence;
    var spans = [];
    var changes = [];
    for (var r = 0; r < rules.length; r++) {
      var rule = rules[r];
      var flags = rule.re.flags.indexOf('g') >= 0 ? rule.re.flags : rule.re.flags + 'g';
      var re = new RegExp(rule.re.source, flags);
      var matches = [], m;
      re.lastIndex = 0;
      while ((m = re.exec(s)) !== null) {
        if (m[0].length === 0) { re.lastIndex++; continue; }
        matches.push({ idx: m.index, len: m[0].length, m: m });
      }
      if (!matches.length) continue;
      var out = '', last = 0, repls = [];
      for (var k = 0; k < matches.length; k++) {
        var mm = matches[k], res = null;
        try { res = rule.fn.apply(null, mm.m); } catch (e) { res = null; }
        if (!res) continue;
        out += s.slice(last, mm.idx) + res.out;
        var outStart = out.length - res.out.length;
        repls.push({
          idx: mm.idx, len: mm.len, newLen: res.out.length,
          span: {
            start: outStart + res.start, end: outStart + res.end,
            from: res.from || mm.m[0], to: res.to || res.out, why: rule.why, type: rule.type || '대체어'
          }
        });
        last = mm.idx + mm.len;
      }
      if (!repls.length) continue;
      out += s.slice(last);
      for (var q = 0; q < spans.length; q++) {
        var d = 0;
        for (var z = 0; z < repls.length; z++) { if (repls[z].idx <= spans[q].start) d += repls[z].newLen - repls[z].len; }
        spans[q].start += d; spans[q].end += d;
      }
      for (var w = 0; w < repls.length; w++) { spans.push(repls[w].span); changes.push(repls[w].span); }
      s = out;
    }
    spans.sort(function (a, b) { return a.start - b.start; });
    return { text: s, spans: spans, changes: changes };
  }

  function applyDict(sentence) { return applyRules(sentence, DICT_RULES); }

  /* ==========================================================================
     EXECUTIVE — 이은스피치랩 미디어 스피치 8대 심화 기준 (핵심 6규칙 위에 얹음)
      1 큐시트(지시문) 분리 · 2 구어체 축약·자연 발음 · 3 표준발음·불필요한 경음
      4 장단음·성씨 장음 · 5 일본어 잔재·오용어 · 6 경어법·자기소개 어순
      7 OBC 구조·여음 리포트 · 8 공적 말하기 리스크
     ※ 원칙·표준 발음·오용어 기준만 자체 규칙으로 새로 구현 (문장·예시 전재 없음)
     ========================================================================== */

  /* ---------- 상황 모드 — 권장 호흡·속도·강조 상한 ---------- */
  var MODES = {
    news:    { key: 'news',    label: '뉴스·발표',    maxChunk: 7, longSent: 18, splitSent: 20, maxEm: 2, pace: 300,
               tip: '뉴스·발표 — 7어절 안에서 끊고, 18어절이 넘으면 (숨). 분당 300자 안팎으로 또박또박.' },
    lecture: { key: 'lecture', label: '강의·설명',    maxChunk: 8, longSent: 20, splitSent: 22, maxEm: 2, pace: 280,
               tip: '강의·설명 — 8어절 안에서 끊고, 20어절이 넘으면 (숨). 분당 280자 안팎으로 조금 천천히.' },
    mc:      { key: 'mc',      label: '행사 사회',    maxChunk: 7, longSent: 18, splitSent: 20, maxEm: 2, pace: 300,
               tip: '행사 사회 — 호명과 순서 안내를 또렷하게, 7어절 안에서 끊기. 분당 300자 안팎.' },
    youtube: { key: 'youtube', label: '유튜브·쇼츠',  maxChunk: 6, longSent: 16, splitSent: 16, maxEm: 1, pace: 320,
               tip: '유튜브·쇼츠 — 6어절마다 짧게 끊고 강조는 한 문장에 1곳. 분당 320자 안팎으로 빠르게.' }
  };

  function escRe(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

  /* ---------- 조사 맞추기 — 받침에 따라 이/가·을/를·은/는·과/와·으로/로 ---------- */
  var PARTS = '(에서는|에서|으로는|으로|까지|부터|처럼|보다|만큼|마저|조차|이|가|을|를|은|는|과|와|로|도|만|에|야|요|나|뿐)?';
  function adjustParticle(word, par) {
    if (!par) return '';
    var c = word.charCodeAt(word.length - 1);
    var jong = (c >= 0xAC00 && c <= 0xD7A3) ? ((c - 0xAC00) % 28) : -1;
    var has = jong > 0;
    if (par === '이' || par === '가') return has ? '이' : '가';
    if (par === '을' || par === '를') return has ? '을' : '를';
    if (par === '은' || par === '는') return has ? '은' : '는';
    if (par === '과' || par === '와') return has ? '과' : '와';
    if (par === '으로' || par === '로') return (has && jong !== 8) ? '으로' : '로';
    if (par === '으로는' || par === '로는') return (has && jong !== 8) ? '으로는' : '로는';
    if (par === '이야' || par === '야') return has ? '이야' : '야';
    return par;
  }
  /* 낱말 하나를 바꾸는 규칙 — 뒤에 붙은 조사도 받침에 맞춰 함께 고친다 */
  function flexRule(from, to, type, why) {
    var re = new RegExp('(^|[^가-힣])' + escRe(from) + PARTS, 'g');
    return {
      re: re, type: type, why: why,
      fn: function (m, pre, par) {
        var src = from + (par || '');
        var dst = to + adjustParticle(to, par || '');
        return rep(src, dst, pre + dst, pre.length);
      }
    };
  }

  /* ---------- 2) 구어체 축약 (Ch.1) ---------- */
  var T_CONTRACT = '구어체 축약', W_CONTRACT = '구어체 축약 — 문어체 활용을 말소리로';
  var P_CONTRACT = [
    { re: /되었습니다/g, type: T_CONTRACT, why: W_CONTRACT, fn: function (m) { return rep(m, '됐습니다', '됐습니다', 0); } },
    { re: /되었던/g,    type: T_CONTRACT, why: W_CONTRACT, fn: function (m) { return rep(m, '됐던', '됐던', 0); } },
    { re: /되었음/g,    type: T_CONTRACT, why: W_CONTRACT, fn: function (m) { return rep(m, '됐음', '됐음', 0); } },
    { re: /되었다/g,    type: T_CONTRACT, why: W_CONTRACT, fn: function (m) { return rep(m, '됐다', '됐다', 0); } },
    { re: /되었고/g,    type: T_CONTRACT, why: W_CONTRACT, fn: function (m) { return rep(m, '됐고', '됐고', 0); } },
    { re: /되었는/g,    type: T_CONTRACT, why: W_CONTRACT, fn: function (m) { return rep(m, '됐는', '됐는', 0); } },
    { re: /되었지/g,    type: T_CONTRACT, why: W_CONTRACT, fn: function (m) { return rep(m, '됐지', '됐지', 0); } },
    { re: /되어(?!지)/g, type: T_CONTRACT, why: W_CONTRACT, fn: function (m) { return rep(m, '돼', '돼', 0); } },
    { re: /하였습니다/g, type: T_CONTRACT, why: W_CONTRACT, fn: function (m) { return rep(m, '했습니다', '했습니다', 0); } },
    { re: /하였던/g,    type: T_CONTRACT, why: W_CONTRACT, fn: function (m) { return rep(m, '했던', '했던', 0); } },
    { re: /하였음/g,    type: T_CONTRACT, why: W_CONTRACT, fn: function (m) { return rep(m, '했음', '했음', 0); } },
    { re: /하였다/g,    type: T_CONTRACT, why: W_CONTRACT, fn: function (m) { return rep(m, '했다', '했다', 0); } },
    { re: /하였고/g,    type: T_CONTRACT, why: W_CONTRACT, fn: function (m) { return rep(m, '했고', '했고', 0); } },
    { re: /하였는/g,    type: T_CONTRACT, why: W_CONTRACT, fn: function (m) { return rep(m, '했는', '했는', 0); } },
    { re: /하였지/g,    type: T_CONTRACT, why: W_CONTRACT, fn: function (m) { return rep(m, '했지', '했지', 0); } },
    { re: /하여(?!금)/g, type: T_CONTRACT, why: W_CONTRACT, fn: function (m) { return rep(m, '해', '해', 0); } }
  ];

  /* ---------- 5) 일본어 잔재 → 우리말 (Ch.1·Ch.5) ---------- */
  var T_LOAN = '어휘 순화', W_LOAN = '일본어 잔재 → 우리말', W_LOAN2 = '일본어식 표현 → 우리말';
  var P_LOAN = [
    flexRule('다대기', '다진양념', T_LOAN, W_LOAN),
    flexRule('오뎅', '어묵', T_LOAN, W_LOAN),
    flexRule('닭도리탕', '닭볶음탕', T_LOAN, W_LOAN),
    flexRule('잔반', '남은 음식', T_LOAN, W_LOAN),
    flexRule('곤색', '청색', T_LOAN, W_LOAN),
    flexRule('호치케스', '스테이플러', T_LOAN, W_LOAN),
    flexRule('식대', '밥값', T_LOAN, W_LOAN),
    flexRule('고참', '선임자', T_LOAN, W_LOAN),
    flexRule('구라', '거짓말', T_LOAN, W_LOAN),
    flexRule('쇼부', '승부', T_LOAN, W_LOAN),
    flexRule('시말서', '경위서', T_LOAN, W_LOAN),
    flexRule('노가다', '노동', T_LOAN, W_LOAN),
    flexRule('땡깡', '투정', T_LOAN, W_LOAN),
    flexRule('기스', '상처', T_LOAN, W_LOAN),
    flexRule('땡땡이', '물방울무늬', T_LOAN, W_LOAN),
    flexRule('애매하다', '모호하다', T_LOAN, W_LOAN2),
    flexRule('애매한', '모호한', T_LOAN, W_LOAN2),
    flexRule('애매하게', '모호하게', T_LOAN, W_LOAN2),
    flexRule('망년회', '송년회', T_LOAN, W_LOAN),
    flexRule('무대뽀', '막무가내', T_LOAN, W_LOAN),
    flexRule('앙꼬', '팥소', T_LOAN, W_LOAN),
    { re: /(^|[^가-힣])간지(?!럽)/g, type: T_LOAN, why: W_LOAN2,
      fn: function (m, pre) { return rep('간지', '멋', pre + '멋', pre.length); } },
    { re: /지리탕/g, type: T_LOAN, why: W_LOAN,
      fn: function (m) { return rep(m, '맑은 탕', '맑은 탕', 0); } },
    { re: /(^|[^가-힣])(닭|개|고기|생선)\s?지리(?!탕|산|적|학|지|도)/g, type: T_LOAN, why: W_LOAN,
      fn: function (m, pre, food) { return rep(m, food + ' 맑은 탕', pre + food + ' 맑은 탕', pre.length); } }
  ];

  /* ---------- 5) 자주 틀리는 어휘·비표준어 → 바른말 (Ch.5) ---------- */
  var T_WRONG = '어휘 순화', W_WRONG = '자주 틀리는 말 → 바른 표현', W_LOAN2B = '일본어식 표현 → 우리말';
  var P_WRONG = [
    flexRule('오지랍', '오지랖', T_WRONG, W_WRONG),
    flexRule('주구장창', '주야장천', T_WRONG, W_WRONG),
    flexRule('풍지박산', '풍비박산', T_WRONG, W_WRONG),
    { re: /가르키(?=[다는고길면지니세셨었어])/g, type: T_WRONG, why: W_WRONG, fn: function (m) { return rep(m, '가리키', '가리키', 0); } },
    { re: /가르켜/g, type: T_WRONG, why: W_WRONG, fn: function (m) { return rep(m, '가리켜', '가리켜', 0); } },
    { re: /가르킨/g, type: T_WRONG, why: W_WRONG, fn: function (m) { return rep(m, '가리킨', '가리킨', 0); } },
    { re: /가르킬/g, type: T_WRONG, why: W_WRONG, fn: function (m) { return rep(m, '가리킬', '가리킬', 0); } },
    { re: /(^|[^가-힣])어따\s*대고/g, type: T_WRONG, why: W_WRONG, fn: function (m, pre) { return rep('어따 대고', '어디에다 대고', pre + '어디에다 대고', pre.length); } },
    { re: /(^|[^가-힣])어따(?=[\s,.!?]|$)/g, type: T_WRONG, why: W_WRONG, fn: function (m, pre) { return rep('어따', '어디에다', pre + '어디에다', pre.length); } },
    { re: /(^|[^가-힣])(댑다|대따|댑따)(?=\s)/g, type: T_WRONG, why: W_WRONG, fn: function (m, pre) { return rep(m.slice(pre.length), '아주', pre + '아주', pre.length); } },
    flexRule('대빵', '엄청', T_WRONG, W_WRONG),
    { re: /티미한/g, type: T_WRONG, why: W_WRONG, fn: function (m) { return rep(m, '분명하지 않은', '분명하지 않은', 0); } },
    { re: /티미하(?=[다고지면며])/g, type: T_WRONG, why: W_WRONG, fn: function (m) { return rep(m, '분명하지 않', '분명하지 않', 0); } },
    flexRule('어리버리', '어리바리', T_WRONG, W_WRONG),
    { re: /사단이(?=\s*(?:났|나))/g, type: T_WRONG, why: W_WRONG, fn: function (m) { return rep(m, '사달이', '사달이', 0); } },
    { re: /(색\s*)?바램/g, type: T_WRONG, why: W_WRONG, fn: function (m) { if (m.charAt(0) === '색') return null; return rep('바램', '바람', '바람', 0); } },
    flexRule('설레임', '설렘', T_WRONG, W_WRONG),
    flexRule('도찐개찐', '도긴개긴', T_WRONG, W_WRONG),
    flexRule('과부화', '과부하', T_WRONG, W_WRONG),
    flexRule('괴씸하다', '괘씸하다', T_WRONG, W_WRONG),
    flexRule('그닥', '그다지', T_WRONG, W_WRONG),
    flexRule('뇌졸증', '뇌졸중', T_WRONG, W_WRONG),
    flexRule('눈꼽', '눈곱', T_WRONG, W_WRONG),
    flexRule('단촐하다', '단출하다', T_WRONG, W_WRONG),
    flexRule('당췌', '당최', T_WRONG, W_WRONG),
    flexRule('댓가', '대가', T_WRONG, W_WRONG),
    flexRule('건데기', '건더기', T_WRONG, W_WRONG),
    flexRule('건들이다', '건드리다', T_WRONG, W_WRONG),
    flexRule('구비구비', '굽이굽이', T_WRONG, W_WRONG),
    flexRule('내노라하는', '내로라하는', T_WRONG, W_WRONG),
    flexRule('무릎팍', '무릎', T_WRONG, W_WRONG),
    flexRule('밑둥', '밑동', T_WRONG, W_WRONG),
    flexRule('번번히', '번번이', T_WRONG, W_WRONG),
    flexRule('붓기', '부기', T_WRONG, W_WRONG),
    flexRule('삼가하다', '삼가다', T_WRONG, W_WRONG),
    flexRule('쑥맥', '숙맥', T_WRONG, W_WRONG),
    { re: /안절부절하(?=[다지고면며])/g, type: T_WRONG, why: W_WRONG, fn: function (m) { return rep(m, '안절부절못하', '안절부절못하', 0); } },
    flexRule('우뢰', '우레', T_WRONG, W_WRONG),
    flexRule('설겆이', '설거지', T_WRONG, W_WRONG),
    flexRule('강남콩', '강낭콩', T_WRONG, W_WRONG),
    flexRule('돋구다', '돋우다', T_WRONG, W_WRONG),
    flexRule('돌맹이', '돌멩이', T_WRONG, W_WRONG),
    flexRule('동거동락', '동고동락', T_WRONG, W_WRONG)
  ];

  /* ---------- 5) 외래어 표기 (Ch.5) ---------- */
  var T_LOAN3 = '외래어 표기', W_LOAN3 = '외래어 표기법에 맞게';
  var P_ETC = [
    flexRule('네비게이션', '내비게이션', T_LOAN3, W_LOAN3),
    flexRule('돈까스', '돈가스', T_LOAN3, W_LOAN3),
    flexRule('까페', '카페', T_LOAN3, W_LOAN3),
    flexRule('리더쉽', '리더십', T_LOAN3, W_LOAN3),
    flexRule('케잌', '케이크', T_LOAN3, W_LOAN3),
    flexRule('컨텐츠', '콘텐츠', T_LOAN3, W_LOAN3),
    flexRule('워크샵', '워크숍', T_LOAN3, W_LOAN3),
    flexRule('오리지날', '오리지널', T_LOAN3, W_LOAN3),
    flexRule('쥬스', '주스', T_LOAN3, W_LOAN3),
    flexRule('타겟', '타깃', T_LOAN3, W_LOAN3),
    flexRule('샷시', '새시', T_LOAN3, W_LOAN3),
    flexRule('쉐프', '셰프', T_LOAN3, W_LOAN3),
    flexRule('앰블란스', '앰뷸런스', T_LOAN3, W_LOAN3),
    flexRule('오마쥬', '오마주', T_LOAN3, W_LOAN3),
    flexRule('발란스', '밸런스', T_LOAN3, W_LOAN3),
    flexRule('비지니스', '비즈니스', T_LOAN3, W_LOAN3),
    flexRule('초콜렛', '초콜릿', T_LOAN3, W_LOAN3),
    flexRule('세레머니', '세리모니', T_LOAN3, W_LOAN3),
    flexRule('콩쿨', '콩쿠르', T_LOAN3, W_LOAN3),
    flexRule('컨퍼런스', '콘퍼런스', T_LOAN3, W_LOAN3),
    flexRule('컨테스트', '콘테스트', T_LOAN3, W_LOAN3)
  ];

  /* ---------- 3) 불필요한 경음 순화 (Ch.1) ---------- */
  var T_SOFT = '경음 순화', W_SOFT = '불필요한 된소리 → 부드럽게';
  var P_SOFT = [
    flexRule('쏘주', '소주', T_SOFT, W_SOFT),
    flexRule('뽁음밥', '복음밥', T_SOFT, W_SOFT),
    flexRule('꼬추장', '고추장', T_SOFT, W_SOFT),
    flexRule('쎄련', '세련', T_SOFT, W_SOFT),
    flexRule('싸납', '사납', T_SOFT, W_SOFT),
    flexRule('짜르', '자르', T_SOFT, W_SOFT),
    flexRule('쭐이', '줄이', T_SOFT, W_SOFT),
    { re: /(^|[^가-힣])쭐인/g, type: T_SOFT, why: W_SOFT, fn: function (m, pre) { return rep('쭐인', '줄인', pre + '줄인', pre.length); } }
  ];

  /* ---------- 6) 경어법 · 사물 존칭 · 중복 표현 (Ch.3·Ch.5) ---------- */
  var T_HON = '경어법', W_HON1 = '사물 존칭 — 물건에 -시를 붙이지 않습니다', W_HON2 = '한자어 → 말하듯 쉬운 말로', W_HON3 = '겹치는 말을 덜어 간결하게', W_HON4 = '주시를 덜어 자연스러운 존대', W_HON5 = '피동 중복을 바로잡아 단정하게';
  var P_HON = [
    { re: /세일이십니다/g, type: T_HON, why: W_HON1, fn: function (m) { return rep(m, '세일입니다', '세일입니다', 0); } },
    { re: /(원)이십니다/g, type: T_HON, why: W_HON1, fn: function (m, w) { return rep(m, w + '입니다', w + '입니다', 0); } },
    { re: /원이시고요/g, type: T_HON, why: W_HON1, fn: function (m) { return rep(m, '원이고요', '원이고요', 0); } },
    { re: /이시겠습니다/g, type: T_HON, why: W_HON1, fn: function (m) { return rep(m, '이겠습니다', '이겠습니다', 0); } },
    { re: /되시겠습니다/g, type: T_HON, why: W_HON1, fn: function (m) { return rep(m, '되겠습니다', '되겠습니다', 0); } },
    { re: /((?:피자|커피|음료|음료수|상품|가방|옷|물건|음식|식사|자료|서류|신발|택배|주문|안내문|차량|상품권|책자|리플릿)[가-힣]*\s*(?:이|가|은|는)?\s*)나오셨습니다/g, type: T_HON, why: W_HON1,
      fn: function (m, pre) { return rep(m, pre + '나왔습니다', pre + '나왔습니다', 0); } },
    { re: /착석\s*해\s*주시기\s*바랍니다/g, type: T_HON, why: W_HON2, fn: function (m) { return rep(m, '앉아 주시기 바랍니다', '앉아 주시기 바랍니다', 0); } },
    { re: /사회\s*진행을\s*맡은/g, type: T_HON, why: W_HON3, fn: function (m) { return rep(m, '사회를 맡은', '사회를 맡은', 0); } },
    { re: /자리해\s*주셨습니다/g, type: T_HON, why: W_HON4, fn: function (m) { return rep(m, '자리하셨습니다', '자리하셨습니다', 0); } },
    { re: /시간\s*관계상/g, type: T_HON, why: W_HON2, fn: function (m) { return rep(m, '시간 관계로', '시간 관계로', 0); } },
    { re: /진행\s*되겠습니다/g, type: T_HON, why: W_HON5, fn: function (m) { return rep(m, '진행됩니다', '진행됩니다', 0); } }
  ];

  /* ---------- 6) 자기소개 어순 — 소속 + 직급 + 이름 (Ch.3) ---------- */
  var T_INTRO = '자기소개 어순', W_INTRO = '소속 + 직급 + 이름 순서로';
  var INTRO_EXCL = { '우리': 1, '저희': 1, '나': 1, '너': 1, '그': 1, '이': 1, '저': 1, '오늘': 1, '이번': 1, '다음': 1, '지난': 1, '이날': 1, '행사': 1, '현재': 1, '지금': 1, '국민': 1, '여러분': 1, '모두': 1, '세상': 1, '시간': 1, '문제': 1, '정부': 1, '회사': 1, '때': 1, '곳': 1, '사람': 1, '분야': 1, '나라': 1, '말': 1, '글': 1, '모습': 1, '것': 1, '수': 1, '위': 1, '아래': 1, '앞': 1, '뒤': 1, '안': 1, '밖': 1, '옆': 1, '편': 1, '쪽': 1 };
  var P_INTRO = [
    { re: /(^|[^가-힣])([가-힣A-Za-z○]{2,12}의)\s+([가-힣]{2,4})\s+(아나운서|부장|과장|팀장|실장|국장|차장|원장|소장|사장|회장|대표|교수|기자|앵커|해설위원|강사|감독|변호사|의원)(?=\s*(?:입니다|이고|이시|이\s|님|께서|는|가))/g,
      type: T_INTRO, why: W_INTRO,
      fn: function (m, pre, org, name, title) {
        var o = org.slice(0, -1);
        if (INTRO_EXCL[o]) return null;
        var dst = o + ' ' + title + ' ' + name;
        return rep(m.slice(pre.length), dst, pre + dst, pre.length);
      } },
    { re: /(^|[^가-힣])([가-힣]{1,5}(?:부|처|과|팀|국|실|청))\s+([가-힣]{2,4})\s+(부장|과장|팀장|국장|실장|차장|원장|소장)(?=\s*(?:입니다|이고|이시))/g,
      type: T_INTRO, why: W_INTRO,
      fn: function (m, pre, dept, name, title) {
        var dst = dept + title.slice(1) + ' ' + name;
        return rep(m.slice(pre.length), dst, pre + dst, pre.length);
      } }
  ];

  var P_ALL = P_CONTRACT.concat(P_LOAN, P_WRONG, P_ETC, P_SOFT, P_HON, P_INTRO);

  /* ---------- 3) 표준발음 힌트 (Ch.1) ---------- */
  var P_STD = [
    { w: '월요일', r: '워료일' }, { w: '금요일', r: '그묘일' }, { w: '목요일', r: '모교일' }, { w: '일요일', r: '이료일' },
    { w: '금융', r: '그뮹' }, { w: '참여', r: '차며' }, { w: '감염', r: '가몀' }, { w: '활약', r: '화략' },
    { w: '폭발', r: '폭빨' }, { w: '육월', r: '유월' }, { w: '십월', r: '시월' }, { w: '오지랖', r: '오지라피' },
    { w: '넓다', r: '널따' }, { w: '넓은', r: '널븐' }, { w: '맛있다', r: '마싣따' },
    { w: '읽다', r: '익따' }, { w: '밟다', r: '밥따' }, { w: '문고리', r: '문꼬리' }, { w: '눈동자', r: '눈똥자' },
    { w: '신바람', r: '신빠람' }, { w: '협력', r: '혐녁' }, { w: '여덟', r: '여덜' }, { w: '온라인', r: '온나인' }
  ];

  /* ---------- 어려운 시사·한자어 풀이 힌트 (보수적으로 확실한 것만) ---------- */
  var P_GLOSS = [
    { w: '수복', r: '잃었던 것 되찾음' },
    { w: '점령지', r: '빼앗긴 땅·점령한 지역' },
    { w: '요충지', r: '중요한 자리' }
  ];

  /* ---------- 4) 장단음(ː) — 뜻이 갈리는 낱말, «확인»으로 보수적 표기 (Ch.1) ---------- */
  var P_LONG = [
    { w: '눈', r: '눈:' }, { w: '말', r: '말:' }, { w: '배', r: '배:' }, { w: '병', r: '병:' },
    { w: '사과', r: '사:과' }, { w: '경기', r: '경:기' }, { w: '강도', r: '강:도' }, { w: '부자', r: '부:자' },
    { w: '상품', r: '상:품' }, { w: '성인', r: '성:인' }, { w: '연기', r: '연:기' }, { w: '전기', r: '전:기' },
    { w: '정상', r: '정:상' }, { w: '향수', r: '향:수' }, { w: '없다', r: '없:따' }
  ];

  /* 단어 앞뒤 경계를 보는 정규식 — 한 글자 낱말은 조사·문장부호 앞에서만, 긴 낱말은 활용 꼬리 3자까지 허용 */
  (function () {
    var i, e, tail;
    for (i = 0; i < P_STD.length; i++) {
      e = P_STD[i];
      e.re = e.w.length === 1
        ? new RegExp('(?:^|[^가-힣])' + escRe(e.w) + '(?=[은는이가을를에도에서의과와만부터까지로,.;:!?。？！…"\'”’)\\]\\s]|$)')
        : new RegExp('(?:^|[^가-힣])' + escRe(e.w) + '(?=[가-힣]{0,3}(?:[^가-힣]|$))');
    }
    for (i = 0; i < P_LONG.length; i++) {
      e = P_LONG[i];
      e.re = e.w.length === 1
        ? new RegExp('(?:^|[^가-힣])' + escRe(e.w) + '(?=[은는이가을를에도에서의과와만부터까지로,.;:!?。？！…"\'”’)\\]\\s]|$)')
        : new RegExp('(?:^|[^가-힣])' + escRe(e.w) + '(?=[가-힣]{0,3}(?:[^가-힣]|$))');
    }
  })();

  /* 성씨 장음 확인 — 성씨 + 이름(2~3자) 뒤에 직함·님이 올 때만 */
  var P_SURNAME = '이정조임송심채공변신마맹';
  var P_TITLES = ['님', '씨', '의원', '교수', '대표', '부장', '과장', '팀장', '실장', '국장', '차장', '원장', '소장', '사장', '회장', '선생', '박사', '변호사', '기자', '아나운서', '앵커', '감독', '장관', '의장', '시장', '도지사', '군수', '간사', '위원', '위원장', '대사', '검사', '판사', '의사', '교장', '목사', '신부', '주무관', '사무관', '서기관', '상무', '전무', '이사', '대통령', '부통령', '국무총리', '총리', '비서관', '수석'];
  var P_SUR_EXCL = { '이것': 1, '이번': 1, '이날': 1, '이달': 1, '이후': 1, '이상': 1, '이하': 1, '이내': 1, '이전': 1, '이제': 1, '이런': 1, '이같': 1, '이러한': 1, '정부': 1, '정도': 1, '정말': 1, '정책': 1, '조금': 1, '조사': 1, '조치': 1, '조건': 1, '조명': 1, '조율': 1, '조합': 1, '조각': 1, '조상': 1, '조류': 1, '임시': 1, '임금': 1, '송출': 1, '송년': 1, '심사': 1, '심지': 1, '심층': 1, '채널': 1, '채용': 1, '공개': 1, '공식': 1, '공감': 1, '공연': 1, '공공': 1, '변화': 1, '신속': 1, '신문': 1, '신호': 1, '마련': 1, '마음': 1, '맹세': 1 };
  function titleStart(t) {
    for (var i = 0; i < P_TITLES.length; i++) if (t.indexOf(P_TITLES[i]) === 0) return P_TITLES[i];
    return '';
  }

  /* ---------- 1) 큐시트(무대 지시문) 분리 ---------- */
  var CUE_LABELS = /^(?:남|여|남자|여자|남녀|남\s*[,·/]\s*[녀여]|사회자|진행자|아나운서|해설자?|패널\s*\d?|발표자|강사|연사|리포터|기자|진행|MC|대표|학생|선생님?)(?:\s*[,·/]\s*(?:남|여|남자|여자|사회자|진행자|아나운서|해설자?|패널|발표자|강사|기자)){0,2}\s*:/i;
  function extractLineCues(line) {
    var cues = [], s = String(line == null ? '' : line).trim();
    if (!s) return { cues: cues, spoken: '' };
    /* 줄 전체가 지시문인 경우 — 구분선·기호 머리글·링크·〈...〉·#해시태그·[시각] */
    if (/^(?:={3,}|-{3,}|─{3,}|_{3,}|■|●|▶|◆|◇|★|☆|※|┗|☞|→)/.test(s)) { cues.push(s); return { cues: cues, spoken: '' }; }
    if (/^https?:\/\/\S+$/i.test(s)) { cues.push(s); return { cues: cues, spoken: '' }; }
    if (/^<[^>]{1,80}>$/.test(s)) { cues.push(s); return { cues: cues, spoken: '' }; }
    if (/^#(?:[^\s#]+\s*)+$/.test(s)) { cues.push(s); return { cues: cues, spoken: '' }; }
    if (/^\[[^\]]{1,30}\]$/.test(s)) { cues.push(s); return { cues: cues, spoken: '' }; }
    var guard = 0;
    while (guard++ < 14 && s) {
      var prev = s, m;
      if ((m = /^\[[^\]]{1,30}\]\s*/.exec(s))) { cues.push(m[0].trim()); s = s.slice(m[0].length); }
      else if ((m = /^<[^>]{1,80}>\s*/.exec(s))) { cues.push(m[0].trim()); s = s.slice(m[0].length); }
      else if ((m = /^https?:\/\/\S+\s*/i.exec(s))) { cues.push(m[0].trim()); s = s.slice(m[0].length); }
      else if ((m = /^#(?:[^\s#]+\s*)+/.exec(s))) { cues.push(m[0].trim()); s = s.slice(m[0].length); }
      else if ((m = CUE_LABELS.exec(s))) { cues.push(m[0].trim()); s = s.slice(m[0].length); }
      if (s === prev) break;
      s = s.replace(/^\s+/, '');
    }
    /* 문장 사이에 섞인 < ... > 큐도 떼어 지시문으로 */
    s = s.replace(/<[^>]{1,80}>/g, function (mm) { cues.push(mm.trim()); return ' '; });
    s = s.replace(/\s+/g, ' ').trim();
    return { cues: cues, spoken: s };
  }

  /* ---------- 2) 받침 없는 말 뒤 「입니다」 → 「-ㅂ니다」 이어 읽기 (연음·비음화) ---------- */
  function hComp(cho, jung, jong) { return String.fromCharCode(0xAC00 + (cho * 21 + jung) * 28 + jong); }
  /* 받침(종성) 번호 → 다음 글자 초성 번호 (연음할 때 옮겨 앉는 소리) */
  var JONG2CHO = [11, 0, 1, 1, 2, 2, 2, 3, 5, 5, 5, 5, 5, 5, 5, 5, 6, 7, 7, 9, 9, 11, 12, 14, 15, 16, 17, 18];
  function contractIpnida(stem) {
    var arr = stem.split('');
    var lastCode = arr[arr.length - 1].charCodeAt(0);
    if (lastCode < 0xAC00 || lastCode > 0xD7A3) return stem + '입니다';
    arr[arr.length - 1] = String.fromCharCode(lastCode + 17);   /* ㅂ 받침 붙임 */
    arr.push('니'); arr.push('다');
    var i, a, b, ja, cb, to;
    for (i = 0; i < arr.length - 1; i++) {                       /* 연음 — 받침이 다음 초성 ㅇ(11)으로 넘어감 */
      a = arr[i].charCodeAt(0) - 0xAC00; b = arr[i + 1].charCodeAt(0) - 0xAC00;
      if (a < 0 || a > 11171 || b < 0 || b > 11171) continue;
      ja = a % 28; cb = Math.floor(b / 588);
      if (ja !== 0 && cb === 11) {
        arr[i] = hComp(Math.floor(a / 588), Math.floor((a % 588) / 28), 0);
        arr[i + 1] = hComp(JONG2CHO[ja], Math.floor((b % 588) / 28), b % 28);
      }
    }
    for (i = 0; i < arr.length - 1; i++) {                       /* 비음화 — ㄱ·ㄷ·ㅂ + ㄴ·ㅁ */
      a = arr[i].charCodeAt(0) - 0xAC00; b = arr[i + 1].charCodeAt(0) - 0xAC00;
      if (a < 0 || a > 11171 || b < 0 || b > 11171) continue;
      ja = a % 28; cb = Math.floor(b / 588);
      to = null;
      if (ja === 1 && (cb === 2 || cb === 6)) to = 21;
      else if (ja === 7 && (cb === 2 || cb === 6)) to = 4;
      else if (ja === 17 && (cb === 2 || cb === 6)) to = 16;
      if (to !== null) arr[i] = hComp(Math.floor(a / 588), Math.floor((a % 588) / 28), to);
    }
    return arr.join('');
  }

  /* 토큰에 발음·장단음·성씨 힌트를 붙인다 (Executive) */
  function applyPremiumHints(tokens, ctx, result, reasons) {
    for (var i = 0; i < tokens.length; i++) {
      var tok = tokens[i];
      if (tok.ph) continue;
      var t = tok.t;
      if (!t) continue;
      var m, k, e;
      /* 2) ~입니다 축약 — 받침 없는 말 뒤 */
      m = /^(.*[가-힣])(입니다)([.,;:!?。？！…"'”’)\]]*)$/.exec(t);
      if (m && m[1].length >= 2) {
        var lc = m[1].charCodeAt(m[1].length - 1);
        if (lc >= 0xAC00 && lc <= 0xD7A3 && ((lc - 0xAC00) % 28) === 0) {
          var rd = contractIpnida(m[1]);
          tok.ph = { read: rd, kind: 'lite', label: '[' + rd + ']', why: '받침 없는 말 뒤 「입니다」는 「-ㅂ니다」로 이어 읽습니다' };
          result.premiumHints.lite.push({ word: m[1] + '입니다', read: rd });
          reasons.push('‘' + m[1] + '입니다’ → [' + rd + '] — 받침 없는 말 뒤 ㅂ 받침으로 이어 읽기');
          continue;
        }
      }
      /* 3) 표준발음 */
      for (k = 0; k < P_STD.length; k++) {
        e = P_STD[k];
        if (e.re.test(t)) {
          tok.ph = { read: e.r, kind: 'std', label: '[' + e.r + ']', why: '자주 틀리는 표준발음' };
          result.premiumHints.std.push({ word: e.w, read: e.r });
          reasons.push('‘' + e.w + '’ → [' + e.r + '] — 표준발음');
          break;
        }
      }
      if (tok.ph) continue;
      /* 4) 장단음 — 뜻이 갈리는 낱말, 처음 나온 자리에만 «확인»으로 */
      for (k = 0; k < P_LONG.length; k++) {
        e = P_LONG[k];
        if (ctx.seenLong[e.w]) continue;
        if (e.re.test(t)) {
          ctx.seenLong[e.w] = 1;
          tok.ph = { read: e.r, kind: 'long', label: '[' + e.r + ' 확인]', why: '뜻에 따라 장단음이 갈리는 낱말 — 문맥을 확인하세요' };
          result.premiumHints.long.push({ word: e.w, read: e.r });
          reasons.push('‘' + e.w + '’ → [' + e.r + '] 확인 — 뜻에 따라 장단음이 갈립니다');
          break;
        }
      }
      if (tok.ph) continue;
      /* 4) 성씨 장음 — 성씨 + 이름 뒤에 직함·님이 올 때 */
      var cw = t.replace(/^["'“”‘’(\[]+|[.,;:!?。？！…"'”’)\]]+$/g, '');
      if (cw.length >= 2 && cw.length <= 3 && /^[가-힣]+$/.test(cw) && P_SURNAME.indexOf(cw.charAt(0)) >= 0 && !P_SUR_EXCL[cw] && !ctx.seenSurname[cw]) {
        var nw = '', nw2 = '', title = '';
        if (i + 1 < tokens.length) nw = tokens[i + 1].t.replace(/^["'“”‘’(\[]+|[.,;:!?。？！…"'”’)\]]+$/g, '');
        if (nw) title = titleStart(nw);
        if (!title && (nw === '전' || nw === '현' || nw === '前') && i + 2 < tokens.length) {
          nw2 = tokens[i + 2].t.replace(/^["'“”‘’(\[]+|[.,;:!?。？！…"'”’)\]]+$/g, '');
          title = titleStart(nw2);
        }
        if (title) {
          ctx.seenSurname[cw] = 1;
          tok.ph = { read: '성씨 장음 확인', kind: 'surname', label: '[성씨 장음 확인]', why: '성씨는 한자에 따라 장음·단음이 갈립니다 — ' + title + ' 호칭 앞' };
          result.premiumHints.surname.push({ word: cw, read: title });
          reasons.push('‘' + cw + ' ' + title + '’ — 성씨 한자에 따라 장음·단음이 갈립니다 (확인)');
        }
      }
    }
    /* 어려운 시사·한자어 — 괄호로 짧은 풀이 */
    for (var gi = 0; gi < tokens.length; gi++) {
      var gt = tokens[gi];
      if (gt.gl) continue;
      var gw = stripTailPunct(gt.t);
      for (var gk = 0; gk < P_GLOSS.length; gk++) {
        if (gw.indexOf(P_GLOSS[gk].w) >= 0) { gt.gl = { r: P_GLOSS[gk].r }; reasons.push('‘' + P_GLOSS[gk].w + '’ — ' + P_GLOSS[gk].r + ' (쉽게 풀어 읽기)'); break; }
      }
    }
  }

  /* ---------- 8) 공적 말하기 리스크 체크 (Ch.5) ---------- */
  var RISK_GUESS = /(?:것\s*같(?:습니다|다|아요|아|고|은데|네요|은|이)|듯(?:합니다|하다|해요|한|이|싶)|아마도|아마\s+[가-힣]|확실치는\s*않지만|것으로\s*(?:보입니다|예상됩니다|판단됩니다|전망됩니다)|아닌가\s*싶)/g;
  var RISK_EVADE = /(?:생각되어\s*집니다|생각돼\s*집니다|되어\s*집니다|돼\s*집니다|생각됩니다|여겨집니다|(?:이름은|이름이)\s*[^\s]{1,12}\s*(?:라고|이라고)\s*합니다)/g;
  var SENS_WORDS = [
    ['장애우', '장애인'], ['장애자', '장애인'], ['불구자', '장애인'], ['비정상인', '비장애인'], ['정상인', '비장애인'],
    ['장님', '시각 장애인'], ['소경', '시각 장애인'], ['맹인', '시각 장애인'], ['곱추', '지체 장애인'], ['난쟁이', '지체 장애인'],
    ['문둥병', '한센병'], ['튀기', '혼혈인'], ['결손가정', '한부모 가정'], ['윤락', '성매매'], ['학부형', '학부모'],
    ['미망인', '고인 ○○○씨 부인'], ['처녀작', '첫 작품'], ['처녀비행', '첫 비행'], ['살색', '살구색'],
    ['아프리카 흑인', '아프리카인'], ['꿀 먹은 벙어리', '사용 자제'], ['귀머거리', '청각 장애인'], ['절름발이', '사용 자제'], ['눈 뜬 장님', '사용 자제']
  ];
  var SENS_MAP = {}, SENS_RE = (function () {
    var parts = [];
    for (var i = 0; i < SENS_WORDS.length; i++) { SENS_MAP[SENS_WORDS[i][0]] = SENS_WORDS[i][1]; parts.push(escRe(SENS_WORDS[i][0])); }
    return new RegExp('(' + parts.join('|') + ')', 'g');
  })();

  function tokensInRange(tokens, s, e) {
    var out = [];
    for (var i = 0; i < tokens.length; i++) { if (tokens[i].s < e && tokens[i].e > s) out.push(i); }
    return out;
  }
  function applyRiskScan(tokens, text, result, reasons) {
    var m, idxs, ft, w, sug;
    RISK_GUESS.lastIndex = 0;
    while ((m = RISK_GUESS.exec(text)) !== null) {
      if (!m[0].length) { RISK_GUESS.lastIndex++; continue; }
      idxs = tokensInRange(tokens, m.index, m.index + m[0].length);
      if (!idxs.length) continue;
      ft = tokens[idxs[0]];
      if (!ft.warn) ft.warn = { label: '추측', msg: '추측성 표현 — 확인한 뒤 분명하게 말하세요' };
      w = m[0].replace(/\s+/g, ' ');
      result.warnings.push({ kind: '추측', text: w, suggest: '확인한 뒤 분명하게' });
      reasons.push('주의: 추측성 표현 ‘' + w + '’ — 확인한 뒤 분명하게');
    }
    RISK_EVADE.lastIndex = 0;
    while ((m = RISK_EVADE.exec(text)) !== null) {
      if (!m[0].length) { RISK_EVADE.lastIndex++; continue; }
      idxs = tokensInRange(tokens, m.index, m.index + m[0].length);
      if (!idxs.length) continue;
      ft = tokens[idxs[0]];
      if (!ft.warn) ft.warn = { label: '회피', msg: '책임을 흐리는 표현 — "입니다"로 분명하게' };
      w = m[0].replace(/\s+/g, ' ');
      result.warnings.push({ kind: '회피', text: w, suggest: '“입니다”로 분명하게' });
      reasons.push('주의: 책임을 흐리는 표현 ‘' + w + '’ — “입니다”로 분명하게');
    }
    SENS_RE.lastIndex = 0;
    while ((m = SENS_RE.exec(text)) !== null) {
      if (!m[0].length) { SENS_RE.lastIndex++; continue; }
      w = m[1]; sug = SENS_MAP[w] || '';
      idxs = tokensInRange(tokens, m.index, m.index + w.length);
      if (!idxs.length) continue;
      ft = tokens[idxs[0]];
      if (!ft.warn) ft.warn = { label: '민감', msg: '공적인 자리에서 주의할 표현 — ' + sug };
      result.warnings.push({ kind: '민감 표현', text: w, suggest: sug });
      reasons.push('주의: 민감·비하 소지 표현 ‘' + w + '’ → ' + sug);
    }
  }

  /* ---------- 7) OBC 구조 · 여음 · 반복 어휘 · 예상 낭독 시간 리포트 ---------- */
  var FILLERS = ['그러니까', '이제', '정말', '진짜로', '말하자면', '사실은'];
  var FILLER_PAT = /^(?:어+|음+|아+|에+)[.…]*$/;
  var STOPWORDS = { '그리고': 1, '그러나': 1, '하지만': 1, '그런데': 1, '그래서': 1, '또한': 1, '이것': 1, '저것': 1, '그것': 1, '우리': 1, '저희': 1, '여러분': 1, '때문': 1, '경우': 1, '부분': 1, '사람': 1, '것입니다': 1, '있습니다': 1, '합니다': 1, '됩니다': 1, '입니다': 1, '없습니다': 1, '있는': 1, '없는': 1, '하는': 1, '되는': 1, '다음': 1, '이번': 1, '오늘': 1, '내일': 1, '지금': 1, '때': 1, '수': 1, '등': 1, '및': 1, '또': 1, '더': 1, '잘': 1, '안': 1, '못': 1, '한': 1, '두': 1, '세': 1, '네': 1, '이': 1, '그': 1, '저': 1, '있는': 1, '대한': 1, '위한': 1, '통해': 1, '관련': 1, '대해': 1, '에서': 1, '으로': 1, '하고': 1, '하는데': 1, '면서': 1, '는데': 1 };

  function fmtKorTime(sec) {
    sec = Math.max(0, Math.round(sec));
    var m = Math.floor(sec / 60), s = sec % 60;
    if (!m) return s + '초';
    return m + '분 ' + s + '초';
  }

  function buildReport(result, cfg) {
    var sents = [];
    result.paragraphs.forEach(function (p) { p.forEach(function (s) { sents.push(s); }); });
    var total = sents.length || 1;
    var long20 = 0, fillerTotal = 0, hintTotal = 0, guessTotal = 0;
    var fillerCount = {}, wordCount = {};
    var i, si, ti, fi;
    for (si = 0; si < sents.length; si++) {
      var s = sents[si];
      if (s.tokens.length > 20) long20++;
      for (ti = 0; ti < s.tokens.length; ti++) {
        var tk = s.tokens[ti];
        var cw = stripTailPunct(tk.t).replace(/^["'“”‘’(\[]+/, '');
        if (!cw) continue;
        if (tk.hint) { hintTotal++; if (tk.hint.guess) guessTotal++; }
        if (FILLER_PAT.test(cw)) { fillerCount['어·음'] = (fillerCount['어·음'] || 0) + 1; fillerTotal++; continue; }
        for (fi = 0; fi < FILLERS.length; fi++) {
          if (cw === FILLERS[fi]) { fillerCount[cw] = (fillerCount[cw] || 0) + 1; fillerTotal++; break; }
        }
        if (/^[가-힣]{2,}$/.test(cw) && !STOPWORDS[cw] && !/[다요까죠네군음함]$/.test(cw)) {
          var stem = cw.replace(/(에서는|에서|으로는|으로|까지|부터|처럼|보다|만큼|하고|은|는|이|가|을|를|의|에|로|와|과|도|만)$/, '');
          if (stem.length >= 2 && !STOPWORDS[stem]) wordCount[stem] = (wordCount[stem] || 0) + 1;
        }
      }
    }
    function toSorted(obj, minCount) {
      var arr = [];
      for (var k in obj) if (Object.prototype.hasOwnProperty.call(obj, k) && obj[k] >= (minCount || 1)) arr.push({ word: k, count: obj[k] });
      arr.sort(function (a, b) { return b.count - a.count; });
      return arr;
    }
    var fillers = toSorted(fillerCount, 1).slice(0, 8);
    var repeats = toSorted(wordCount, 2).slice(0, 5);
    var firstS = sents.length ? sents[0].spoken : '';
    var lastS = sents.length ? sents[sents.length - 1].spoken : '';
    var allSpoken = sents.map(function (x) { return x.spoken; }).join(' ');
    var opening = /(안녕하십니까|안녕하세요|반갑습니다|환영합니다|감사합니다|고맙습니다|시작하겠습니다|사회를 맡은|진행을 맡은|오늘은|저는|먼저|첫 번째)/.test(firstS);
    var closing = /(감사합니다|고맙습니다|부탁드립니다|기원합니다|바랍니다|마치겠습니다|맺겠습니다|이상입니다|여기까지|부탁드리겠습니다|모시겠습니다|함께해 주)/.test(lastS);
    var body = (result.hints && result.hints.length > 0) || /(첫째|둘째|셋째|왜냐하면|그 이유는|예를 들어|근거|통계|사례)/.test(allSpoken) || /[0-9]/.test(allSpoken);
    var leadIdx = (opening && sents.length > 1) ? 1 : 0;
    var lead = sents.length ? sents[leadIdx].spoken : '';
    var concl = /[0-9]/.test(lead) || /(핵심|결론|목적|요점|중요|반드시|무엇보다|가장 큰|첫 번째로)/.test(lead);
    if (!concl) {
      for (i = 0; i < repeats.length; i++) { if (repeats[i].count >= 2 && lead.indexOf(repeats[i].word) >= 0) { concl = true; break; } }
    }
    var longRatio = long20 / total;
    var structure = (opening ? 30 : 8) + (body ? 35 : 15) + (closing ? 25 : 8) + (concl ? 10 : 4);
    var rhythm = Math.round(100 - longRatio * 60);
    if (rhythm < 25) rhythm = 25; if (rhythm > 100) rhythm = 100;
    var habit = 100 - fillerTotal * 10; if (habit < 0) habit = 0;
    var risk = 100 - result.warnings.length * 12; if (risk < 0) risk = 0;
    var totalScore = Math.round((structure + rhythm + habit + risk) / 4);
    /* 종결 어미 — 3문장 연속 같은 어미(단조로움) · 합니다체/해요체 혼용 */
    var endFormal = 0, endHaeyo = 0, endPlain = 0, forms = [], se;
    for (se = 0; se < sents.length; se++) {
      var lt = sents[se].tokens.length ? stripTailPunct(sents[se].tokens[sents[se].tokens.length - 1].t) : '';
      var fm = 'plain';
      if (/니다$/.test(lt) || /깝니까$/.test(lt) || /습니까$/.test(lt)) fm = 'formal';
      else if (/요$/.test(lt)) fm = 'haeyo';
      forms.push(fm);
      if (fm === 'formal') endFormal++; else if (fm === 'haeyo') endHaeyo++; else endPlain++;
    }
    var maxRun = 0, runKind = '', runAt = 0, cur = 1;
    for (se = 1; se <= forms.length; se++) {
      if (se < forms.length && forms[se] === forms[se - 1] && forms[se] !== 'plain') cur++;
      else {
        if (cur > maxRun) { maxRun = cur; runKind = forms[se - 1]; runAt = se - cur; }
        cur = 1;
      }
    }
    var ending = {
      formal: endFormal, haeyo: endHaeyo, plain: endPlain,
      maxRun: maxRun, runKind: runKind === 'formal' ? '합니다체' : (runKind === 'haeyo' ? '해요체' : ''), runAt: runAt,
      monotone: maxRun >= 3 && runKind !== '',
      mixed: endFormal > 0 && endHaeyo > 0
    };
    return {
      reading: {
        chars: result.stats.spokenChars, seconds: result.stats.seconds, secondsMin: result.stats.secondsMin, secondsMax: result.stats.secondsMax,
        pace: cfg.pace, eojeol: result.stats.eojeol, cues: result.stats.cues, sentences: result.stats.sentences
      },
      obc: { opening: opening, body: body, closing: closing, conclusionFirst: concl, openingText: firstS.slice(0, 46), closingText: lastS.slice(0, 46) },
      fillers: fillers, fillerTotal: fillerTotal,
      repeats: repeats, long20: long20, sentences: sents.length, longRatio: longRatio,
      hintTotal: hintTotal, guessTotal: guessTotal,
      warnings: result.warnings,
      hints: result.premiumHints,
      ending: ending,
      scores: { total: totalScore, structure: structure, rhythm: rhythm, habit: habit, risk: risk }
    };
  }

  /* ==========================================================================
     2) 문장 나누기 (문장부호 기준) + 긴 문장 쪼개기 (접속사 기준)
     ========================================================================== */
  var CLOSE_Q = '”’"\'）)」』';
  function splitSentences(paragraph) {
    var out = [];
    var buf = '';
    var quote = false;
    var n = paragraph.length;
    for (var i = 0; i < n; i++) {
      var ch = paragraph[i];
      buf += ch;
      if (ch === '“' || ch === '‘' || ch === '"' || ch === '「' || ch === '『') quote = true;
      if (ch === '”' || ch === '’' || ch === '"' || ch === '」' || ch === '』') quote = false;
      if ('.!?。？！'.indexOf(ch) >= 0) {
        var prev = paragraph[i - 1] || '', next = paragraph[i + 1] || '';
        if (ch === '.' && /\d/.test(prev) && /\d/.test(next)) continue;   // 2.3
        if (ch === '.' && (next === '.' || prev === '.')) continue;        // …
        var isEnd = false, endAt = i;
        if (!quote) {
          // consume closing quotes right after the mark
          while (endAt + 1 < n && CLOSE_Q.indexOf(paragraph[endAt + 1]) >= 0) endAt++;
          var after = paragraph[endAt + 1];
          if (after === undefined || /\s/.test(after) || '。？！!?'.indexOf(after) >= 0) isEnd = true;
          else if ('”’"\')」』'.indexOf(after) >= 0) isEnd = true;
          // 라고/라며 등 인용 뒤 연결어가 바로 오면 자르지 않음
          if (isEnd) {
            var tail = paragraph.slice(endAt + 1, endAt + 8);
            if (/^\s*(라고|라며|라는|하고|하며|이며|여\s|고\s|며\s)/.test(tail)) isEnd = false;
          }
        } else {
          // 닫는 따옴표가 바로 따라오고 그 뒤가 공백/끝이면 자른다 (인용문 종결)
          var q = i;
          while (q + 1 < n && CLOSE_Q.indexOf(paragraph[q + 1]) >= 0) q++;
          if (q > i) {
            var afterQ = paragraph[q + 1];
            var tail2 = paragraph.slice(q + 1, q + 8);
            if ((afterQ === undefined || /\s/.test(afterQ) || '。？！!?'.indexOf(afterQ) >= 0) &&
                !/^\s*(라고|라며|라는|하고|하며|이며)/.test(tail2)) {
              isEnd = true; endAt = q; quote = false;
            }
          }
        }
        if (isEnd) {
          if (endAt > i) { buf += paragraph.slice(i + 1, endAt + 1); i = endAt; }
          var t = buf.trim();
          if (t) out.push(t);
          buf = '';
        }
      }
    }
    var last = buf.trim();
    if (last) out.push(last);
    return out.length ? out : [];
  }

  var SPLIT_CONN = '(?:그런데|그러나|하지만|그렇지만|그럼에도|그래서|또한|또|따라서|한편|다만|즉|아울러|예를 들어|이에 따라|그 결과|반면|오히려|그러면서|결국|특히|무엇보다도|이와 함께|이어서)';

  function maybeSplitLong(text, spans, splitSent) {
    var toks = text.trim().split(/\s+/);
    if (toks.length <= (splitSent || SPLIT_SENT)) return { parts: [{ text: text, spans: spans }], split: null };
    var rx = new RegExp('[,;]\\s*(' + SPLIT_CONN + ')(?=\\s)', 'g');
    var m, best = null;
    rx.lastIndex = 0;
    while ((m = rx.exec(text)) !== null) {
      var connStart = m.index + m[0].length - m[1].length;
      var leftRaw = text.slice(0, m.index).trim();
      var rightRaw = text.slice(connStart).trim();
      if (!leftRaw || !rightRaw) continue;
      var lc = leftRaw.split(/\s+/).length, rc = rightRaw.split(/\s+/).length;
      if (lc < 6 || rc < 6) continue;
      // 왼쪽이 문장으로 끝나는 자리(…습니다·…한다·…요 등)에서만 나눈다 — 연결어미(…으며·…하고) 뒤는 나누지 않음
      var leftTail = leftRaw.replace(/[\s"'”’)\]]+$/, '');
      if (!/(다|요|까|죠|네|군|음|함|[.!?。？！])$/.test(leftTail)) continue;
      var balance = Math.abs(lc - rc);
      if (!best || balance < best.balance) best = { cut: m.index, connStart: connStart, leftRaw: leftRaw, rightRaw: rightRaw, lc: lc, rc: rc, balance: balance };
    }
    if (!best) return { parts: [{ text: text, spans: spans }], split: null };
    var leftText = /[.!?。？！]$/.test(best.leftRaw) ? best.leftRaw : best.leftRaw + '.';
    var rightText = best.rightRaw;
    var lSpans = [], rSpans = [];
    for (var i = 0; i < spans.length; i++) {
      var sp = spans[i];
      if (sp.start < best.connStart) lSpans.push({ start: sp.start, end: Math.min(sp.end, best.cut), from: sp.from, to: sp.to, why: sp.why });
      else rSpans.push({ start: sp.start - best.connStart, end: sp.end - best.connStart, from: sp.from, to: sp.to, why: sp.why });
    }
    var r0 = rightText.slice(0, 1);
    rightText = r0.toUpperCase() + rightText.slice(1);
    return {
      parts: [{ text: leftText, spans: lSpans }, { text: rightText, spans: rSpans }],
      split: { left: leftText, right: rightText, orig: text }
    };
  }

  /* ==========================================================================
     3) 숫자·단위 낭독 표기 힌트
     ========================================================================== */
  var DIG = ['영', '일', '이', '삼', '사', '오', '육', '칠', '팔', '구'];
  function sino4(n) {
    var out = '';
    var th = Math.floor(n / 1000), hu = Math.floor(n / 100) % 10, te = Math.floor(n / 10) % 10, on = n % 10;
    if (th) out += (th > 1 ? DIG[th] : '') + '천';
    if (hu) out += (hu > 1 ? DIG[hu] : '') + '백';
    if (te) out += (te > 1 ? DIG[te] : '') + '십';
    if (on) out += DIG[on];
    return out;
  }
  function sinoInt(digits) {
    digits = String(digits).replace(/,/g, '').replace(/^0+(?=\d)/, '');
    if (digits === '0') return '영';
    if (digits.length > 16) return null;
    var units = ['', '만', '억', '조', '경'];
    var groups = [];
    for (var i = digits.length; i > 0; i -= 4) groups.push(digits.slice(Math.max(0, i - 4), i));
    var out = [];
    for (var g = groups.length - 1; g >= 0; g--) {
      var v = parseInt(groups[g], 10);
      if (!v) continue;
      if (g === 1 && v === 1) out.push('만');
      else out.push(sino4(v) + units[g]);
    }
    return out.join(' ');
  }
  function digits1by1(str, zeroChar) {
    var o = '';
    var z = zeroChar || '영';
    for (var i = 0; i < str.length; i++) {
      var c = str[i];
      if (c === '0') o += z;
      else if (c >= '1' && c <= '9') o += DIG[+c];
    }
    return o;
  }
  function readNumStr(raw) {
    var s = String(raw).replace(/,/g, '');
    if (s.indexOf('.') >= 0) {
      var a = s.split('.');
      var ip = sinoInt(a[0] || '0');
      var fp = digits1by1(a[1] || '');
      return (ip || '영') + ' 점 ' + fp;
    }
    // leading zero (e.g. 007) → 공공칠
    if (s.length > 1 && s[0] === '0') return digits1by1(s, '공');
    var r = sinoInt(s);
    return r || s;
  }
  var NATIVE = { 1: '한', 2: '두', 3: '세', 4: '네', 5: '다섯', 6: '여섯', 7: '일곱', 8: '여덟', 9: '아홉' };
  var NATIVE_ATT = { 1: '한', 2: '두', 3: '세', 4: '네', 5: '다섯', 6: '여섯', 7: '일곱', 8: '여덟', 9: '아홉' };
  var MONTHS = ['', '일월', '이월', '삼월', '사월', '오월', '유월', '칠월', '팔월', '구월', '시월', '십일월', '십이월'];
  var HOURS = ['', '한', '두', '세', '네', '다섯', '여섯', '일곱', '여덟', '아홉', '열', '열한', '열두'];

  /* 단위 사전 (긴 표기부터) */
  var UNITS = [
    { u: 'km²', k: 'unit', r: '제곱킬로미터' }, { u: '㎢', k: 'unit', r: '제곱킬로미터' }, { u: 'm²', k: 'unit', r: '제곱미터' }, { u: '㎡', k: 'unit', r: '제곱미터' },
    { u: '퍼센트포인트', k: 'pctp' }, { u: '퍼센트', k: 'pct' },
    { u: '개월', k: 'sino' }, { u: '시간', k: 'native' }, { u: '년도', k: 'year' }, { u: '년간', k: 'year' },
    { u: '분기', k: 'sino' }, { u: '마리', k: 'native' }, { u: '달러', k: 'sino' }, { u: '유로', k: 'sino' },
    { u: '㎞', k: 'unit', r: '킬로미터' }, { u: 'km', k: 'unit', r: '킬로미터' }, { u: 'kg', k: 'unit', r: '킬로그램' }, { u: '㎏', k: 'unit', r: '킬로그램' },
    { u: 'cm', k: 'unit', r: '센티미터' }, { u: 'mm', k: 'unit', r: '밀리미터' }, { u: '℃', k: 'unit', r: '도' },
    { u: '%p', k: 'pctp' }, { u: '%', k: 'pct' },
    { u: '년', k: 'year' }, { u: '월', k: 'month' }, { u: '일', k: 'day' }, { u: '시', k: 'hour' }, { u: '분', k: 'sino' }, { u: '초', k: 'sino' }, { u: '박', k: 'nsino' },
    { u: '명', k: 'native' }, { u: '원', k: 'won' }, { u: '개', k: 'native' }, { u: '곳', k: 'native' }, { u: '건', k: 'native' },
    { u: '번', k: 'native' }, { u: '회', k: 'sino' }, { u: '배', k: 'sino' }, { u: '위', k: 'sino' }, { u: '층', k: 'sino' },
    { u: '호', k: 'sino' }, { u: '동', k: 'sino' }, { u: '대', k: 'native' }, { u: '살', k: 'native' }, { u: '쪽', k: 'native' },
    { u: '인', k: 'sino' }, { u: '등', k: 'sino' }, { u: '쪽', k: 'native' }
  ];
  var SCALES = ['조', '억', '만'];

  function readUnitValue(raw, unit) {
    var s = String(raw).replace(/,/g, '');
    var isDec = s.indexOf('.') >= 0;
    var v = isDec ? 0 : parseInt(s, 10);
    switch (unit.k) {
      case 'pct': return readNumStr(s) + ' 퍼센트';
      case 'pctp': return readNumStr(s) + ' 퍼센트포인트';
      case 'month':
        if (!isDec && v >= 1 && v <= 12) return MONTHS[v];
        return readNumStr(s) + ' 월';
      case 'hour':
        if (!isDec && v >= 1 && v <= 12) return HOURS[v] + ' 시';
        return readNumStr(s) + ' 시';
      case 'day': return readNumStr(s) + ' 일';
      case 'year': return readNumStr(s) + ' 년';
      case 'won': return readNumStr(s) + ' 원';
      case 'nsino': return readNumStr(s) + unit.u;
      case 'unit': return readNumStr(s) + ' ' + unit.r;
      case 'native':
        if (!isDec && v >= 1 && v <= 9) return NATIVE_ATT[v] + ' ' + unit.u;
        return readNumStr(s) + ' ' + unit.u;
      default: /* sino */
        return readNumStr(s) + ' ' + unit.u;
    }
  }

  /* 토큰 하나에서 숫자 표현을 찾아 {pos, read, guess, scale} 또는 null */
  function hintForToken(text) {
    var s = text;
    if (!/\d/.test(s)) return null;

    /* 1) 날짜 YYYY-MM-DD / YYYY.MM.DD */
    var dm = /(\d{4})[.\-\/](\d{1,2})[.\-\/](\d{1,2})/.exec(s);
    if (dm) {
      var y = parseInt(dm[1], 10), mo = parseInt(dm[2], 10), d = parseInt(dm[3], 10);
      if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) {
        var read = sinoInt(dm[1]) + ' 년 ' + (MONTHS[mo] || (mo + ' 월')) + ' ' + sinoInt(String(d)) + ' 일';
        return { pos: dm.index + dm[0].length, read: read, guess: false };
      }
    }
    /* 2) 시각 HH:MM */
    var tm = /(\d{1,2}):(\d{2})/.exec(s);
    if (tm) {
      var hh = parseInt(tm[1], 10), mi = parseInt(tm[2], 10);
      if (hh >= 0 && hh <= 24 && mi >= 0 && mi <= 59) {
        var hRead = (hh >= 1 && hh <= 12) ? HOURS[hh] : sinoInt(String(hh));
        return { pos: tm.index + tm[0].length, read: hRead + ' 시 ' + sinoInt(tm[2]) + ' 분', guess: true };
      }
    }
    /* 3) 범위 3~4% / 3∼4명 / 2020~2025년 */
    var rm = /(\d[\d,]*(?:\.\d+)?)\s*[~∼]\s*(\d[\d,]*(?:\.\d+)?)([가-힣A-Za-z%℃]*)/.exec(s);
    if (rm) {
      var right = rm[2], unitStr = rm[3] || '', unit = null;
      for (var ui = 0; ui < UNITS.length; ui++) { if (unitStr.indexOf(UNITS[ui].u) === 0) { unit = UNITS[ui]; break; } }
      var leftRead = readNumStr(rm[1]);
      var rightBase = readNumStr(right);
      var rightRead;
      if (unit) {
        var full = readUnitValue(right, unit);
        // replace leading readNumStr(right) with base to add 에서
        rightRead = baseUnitRead(right, unit);
      } else rightRead = rightBase;
      return { pos: rm.index + rm[0].length, read: leftRead + '에서 ' + rightRead, guess: true };
    }
    /* 4) 일반 숫자 + 단위 */
    var gm = /(\d[\d,]*(?:\.\d+)?)/.exec(s);
    if (!gm) return null;
    var num = gm[1];
    var numEnd = gm.index + num.length;
    var rest = s.slice(numEnd);
    // leading zero → digit by digit, bare
    if (/^0\d/.test(num.replace(/,/g, ''))) {
      return { pos: numEnd, read: digits1by1(num, '공'), guess: true };
    }
    // scale suffix? (조/억/만)
    var sc = null;
    for (var si = 0; si < SCALES.length; si++) {
      if (rest.indexOf(SCALES[si]) === 0) { sc = SCALES[si]; break; }
    }
    if (sc) {
      var afterScale = rest.slice(sc.length);
      var scaleRead = (String(num).replace(/,/g, '') === '1' && sc === '만') ? '만' : (readNumStr(num) + sc);
      // 같은 토큰 안에 단위가 바로 붙어 있으면(예: 1,400억원) 여기서 끝
      for (var uj = 0; uj < UNITS.length; uj++) {
        if (afterScale.indexOf(UNITS[uj].u) === 0) {
          var unitW = UNITS[uj];
          var unitRead = unitW.u === '원' ? '원' : readUnitOnly(unitW);
          return { pos: numEnd + sc.length + unitW.u.length, read: scaleRead + ' ' + unitRead, guess: false };
        }
      }
      if (afterScale === '' || /^[,.;:!?。？！）)\]"'”’]+$/.test(afterScale)) {
        return { pos: numEnd + sc.length, read: scaleRead, guess: false, scale: { read: scaleRead } };
      }
      return { pos: numEnd + sc.length, read: scaleRead, guess: false, scale: { read: scaleRead } };
    }
    // unit attached right after the number
    for (var u = 0; u < UNITS.length; u++) {
      var un = UNITS[u];
      if (rest.indexOf(un.u) === 0) {
        var readU = readUnitValue(num, un);
        var guess = false;
        if (un.u === '회' && parseInt(num, 10) <= 9) guess = true;
        if ((un.u === '동' || un.u === '호') && num.replace(/,/g, '').length >= 3) guess = true;
        if (un.u === '일' && num.length === 1 && parseInt(num, 10) <= 3) guess = true;
        if (un.u === '%' && /^0\d/.test(num)) guess = true;
        return { pos: numEnd + un.u.length, read: readU, guess: guess };
      }
    }
    // bare number
    var bare = readNumStr(num);
    var bareGuess = /^\d$/.test(num) || /\d{4,}/.test(num.replace(/,/g, '') ) && false;
    return { pos: numEnd, read: bare, guess: bareGuess };
  }
  function baseUnitRead(raw, unit) {
    // 범위 오른쪽: "4%" → "사 퍼센트", "4명" → "네 명"
    return readUnitValue(raw, unit) + (unit.k === 'month' ? '' : '');
  }
  function readUnitOnly(unit) {
    return unit.u === '원' ? '원' : unit.u;
  }

  /* 토큰 배열에 숫자 힌트 붙이기 (조/억/만 + 다음 토큰의 단위 연결 포함) */
  function applyNumberHints(tokens) {
    var mainIdx = [];   // 강조 후보가 되는 숫자 토큰 인덱스
    var n = tokens.length;
    for (var i = 0; i < n; i++) {
      if (tokens[i].skipHint) continue;
      var h = hintForToken(tokens[i].t);
      if (!h) continue;
      tokens[i].hint = h;
      if (h.scale) {
        // 다음 토큰부터 스케일 사슬/단위 연결 시도
        var chainRead = h.scale.read;
        var chainSrc = tokens[i].t;
        var j = i + 1;
        var consumed = [i];
        var ok = false;
        while (j < n) {
          var tj = tokens[j].t;
          // 다음 토큰이 숫자+스케일인가? (예: "5,000억 원")
          var m2 = /^(\d[\d,]*(?:\.\d+)?)(조|억|만)([.,;:!?。？！]*)$/.exec(tj);
          if (m2) {
            var partRead = (String(m2[1]).replace(/,/g, '') === '1' && m2[2] === '만') ? '만' : (readNumStr(m2[1]) + m2[2]);
            chainRead += ' ' + partRead;
            chainSrc += ' ' + tj;
            tokens[j].hint = null;      // 사슬 중간은 따로 표시하지 않음
            tokens[j].skipHint = true;
            consumed.push(j);
            j++;
            continue;
          }
          // 다음 토큰이 단위로 시작하는가? (예: "원의", "명")
          var unit = null;
          for (var u = 0; u < UNITS.length; u++) { if (tj.indexOf(UNITS[u].u) === 0) { unit = UNITS[u]; break; } }
          if (unit) {
            var uRead = readUnitOnly(unit);
            var pos = unit.u.length;
            // 다음 토큰 자체가 숫자로 시작하지 않을 때만
            tokens[j].hint = { pos: pos, read: chainRead + ' ' + uRead, guess: false, src: chainSrc + ' ' + unit.u };
            tokens[j].scaleUnit = true;
            tokens[i].hint = null;   // 숫자 토큰에는 따로 표시하지 않고 단위 토큰에 합쳐 표시
            mainIdx.push(i);
            ok = true;
          }
          break;
        }
        if (!ok) {
          // 연결될 단위가 없으면 숫자 토큰에 스케일 읽기만 표시
          mainIdx.push(i);
        } else {
          continue;
        }
      } else if (h) {
        mainIdx.push(i);
      }
    }
    // 사슬 중간에 hint가 null로 비워진 숫자 토큰 중 mainIdx에 없는 것은 후보 제외
    return mainIdx;
  }

  /* ==========================================================================
     4) 강조 3종 — 강하게(강) · 천천히(느림) · 약하게(약)
        · 강하게 : 숫자 · 핵심어 · 반전어 뒤 주장부 · 중요한 맥락 뒤 핵심 어절
        · 천천히 : 고유명사(따옴표 명칭 · 기관·기업·학교 명칭 · 인명+직함)
        · 약하게 : 당부·감사·여운으로 닫는 문장의 마무리 구간
        문장당 최대 3곳 (강하게는 상황 모드 상한 maxEm, 천천히·약하게는 각 1곳)
     ========================================================================== */
  var TWIST = { '그런데': 1, '그러나': 1, '하지만': 1, '그렇지만': 1, '그럼에도': 1, '그래도': 1, '반면': 1, '오히려': 1, '다만': 1 };
  var KEYWORDS = { '최초': 1, '최대': 1, '최소': 1, '최고': 1, '최악': 1, '유일': 1, '핵심': 1, '반드시': 1, '결국': 1, '마침내': 1, '역대': 1, '전혀': 1, '결코': 1, '가장': 1, '처음으로': 1, '사상': 1, '최우선': 1, '역대급': 1 };
  var LIGHT_VERB = { '있습니다': 1, '없습니다': 1, '합니다': 1, '됩니다': 1, '입니다': 1, '아닙니다': 1, '있다': 1, '없다': 1, '한다': 1, '된다': 1, '이다': 1, '아니다': 1, '했다': 1, '됐다': 1, '였다': 1, '이었다': 1, '했습니다': 1, '됐습니다': 1, '였습니다': 1, '이었습니다': 1, '보입니다': 1, '있었습니다': 1, '없었습니다': 1, '하겠습니다': 1, '하겠다': 1 };
  function stripTailPunct(w) { return w.replace(/[.,;:!?。？！…"'”’)\]}]+$/, ''); }
  function endsComma(w) { return /[,;][”’"')\]]*$/.test(w); }

  /* ---------- 중요한 맥락 표지 — 앞에 쉼(/), 뒤 핵심 어절 강조 ---------- */
  var CONTEXT_MARKS_1 = { '하지만': 1, '그런데': 1, '그러나': 1, '결론은': 1, '핵심은': 1, '무엇보다': 1, '무엇보다도': 1, '특히': 1, '정리하면': 1, '사실은': 1, '바로': 1 };
  var CONTEXT_MARKS_2 = { '중요한 것은': 1, '다시 말해': 1 };
  function ctxMarkLen(tokens, k) {
    if (k < 0 || k >= tokens.length) return 0;
    var a = stripTailPunct(tokens[k].t);
    if (CONTEXT_MARKS_1[a]) return 1;
    if (k + 1 < tokens.length) {
      var b = stripTailPunct(tokens[k + 1].t);
      if (CONTEXT_MARKS_2[a + ' ' + b]) return 2;
    }
    return 0;
  }

  /* ---------- 고유명사 판별 (보수적 패턴 — 오탐 최소화) ---------- */
  var PROPER_KNOWN = { '이은스피치랩': 1 };
  var PROPER_ORG_SUFFIX = ['위원회', '대학교', '대학원', '연구원', '연구소', '인재개발원', '진흥원', '평가원', '관리원', '센터', '협회', '재단', '공사', '공단', '은행', '본부', '박물관', '미술관', '도서관', '병원', '조합', '공제회'];
  var PROPER_ORG_PREFIX = ['국립', '한국', '서울', '부산', '경기', '인천', '대구', '광주', '대전', '울산', '세종', '제주', '행정', '기획', '교육', '외교', '법무', '국방', '문화', '농림', '산업', '보건', '고용', '여성', '국토', '해양', '중소', '금융', '공정', '경찰', '인사', '국세', '통계', '기상', '조달', '식품', '질병', '개인정보', '방송통신', '산림', '특허', '원자력', '소방', '병무', '관세', '중앙', '지방'];
  var PROPER_MIN_SUFFIX = ['부', '처', '청', '원'];
  var PROPER_TITLES = ['대표원장', '위원장', '본부장', '센터장', '해설위원', '주무관', '사무관', '서기관', '원장', '대표', '부장', '과장', '팀장', '실장', '국장', '차장', '소장', '사장', '회장', '교수', '기자', '앵커', '강사', '감독', '변호사', '박사', '장관', '의원', '시장', '군수', '총장', '이사', '상무', '전무', '아나운서', '선생', '목사', '신부', '위원', '처장', '단장'];
  var PROPER_SURNAME = '김이박최정강조윤장임한오서신권황안송류홍전고문양손배백허유남심노하곽성차주우구민진지엄채원천방공현함변염여추도소석선설마길연위표명기반왕금옥육인맹제탁국어은편용예봉사부';
  var PROPER_EXCL = { '이번': 1, '이날': 1, '이달': 1, '이후': 1, '이상': 1, '이하': 1, '이내': 1, '이전': 1, '이제': 1, '이런': 1, '이렇': 1, '이같': 1, '이러한': 1, '정부': 1, '정도': 1, '정말': 1, '정책': 1, '조금': 1, '조사': 1, '조치': 1, '조건': 1, '조명': 1, '조율': 1, '조합': 1, '한국': 1, '국민': 1, '사람': 1, '모두': 1, '가장': 1, '최근': 1, '현재': 1, '기준': 1, '문제': 1, '방법': 1, '부분': 1, '상황': 1, '시간': 1, '시작': 1, '신문': 1, '공개': 1, '공식': 1, '공감': 1, '변화': 1, '자리': 1, '주요': 1, '직접': 1, '진행': 1, '마련': 1, '마음': 1, '정상': 1, '전문': 1, '도시': 1, '문서': 1, '자료': 1, '대상': 1, '대표': 1, '서류': 1, '오늘': 1, '정확': 1, '시대': 1, '지역': 1, '기후': 1, '사실': 1, '사업': 1, '기업': 1, '시민': 1, '사회': 1, '경제': 1, '산업': 1, '기술': 1, '기관': 1, '기금': 1, '국회': 1, '정당': 1, '마을': 1, '세계': 1, '현장': 1, '방송': 1, '연구': 1, '효과': 1, '결과': 1, '원인': 1, '과정': 1, '피해': 1, '진단': 1, '공공': 1, '제도': 1, '주민': 1, '학생': 1, '근로': 1, '노동': 1, '소비': 1, '생산': 1, '수출': 1, '수입': 1, '투자': 1, '예산': 1, '세금': 1, '요금': 1, '물가': 1, '고용': 1, '복지': 1, '안전': 1, '환경': 1, '교통': 1, '주택': 1, '의료': 1, '건강': 1, '소식': 1, '사진': 1, '영상': 1, '문장': 1, '보도': 1, '기사': 1 };
  function properKind(tokens, k) {
    var tok = tokens[k], raw = tok.t, cw = stripTailPunct(raw), i;
    if (!cw) return '';
    var core = cw.replace(/(은|는|이|가|을|를|의|에|에서|에게|도|만|과|와|로|부터|까지|보다|처럼)$/, '');
    var vars = [cw]; if (core && core !== cw && core.length >= 2) vars.push(core);
    for (var v = 0; v < vars.length; v++) { if (PROPER_KNOWN[vars[v]]) return 'known'; }
    if (/^['‘“"「『][^'’”"」』]{2,24}['’”"」』](?:은|는|이|가|을|를|의|에|에서|에게|로|도|만|과|와|라고|라는|이라고|이란)?$/.test(cw)) return 'quote';
    if (/^(?:㈜|주식회사\s?)/.test(raw)) return 'org';
    for (var vv = 0; vv < vars.length; vv++) {
      var w = vars[vv];
      if (w.length >= 3 && /^[가-힣]+$/.test(w)) {
        for (i = 0; i < PROPER_ORG_SUFFIX.length; i++) {
          var suf = PROPER_ORG_SUFFIX[i];
          if (w.length >= suf.length && w.slice(w.length - suf.length) === suf) return 'org';
        }
        for (i = 0; i < PROPER_ORG_PREFIX.length; i++) {
          var pre = PROPER_ORG_PREFIX[i];
          if (w.indexOf(pre) === 0 && w.length > pre.length + 1) {
            var tailCh = w.charAt(w.length - 1);
            if (PROPER_MIN_SUFFIX.indexOf(tailCh) >= 0) return 'org';
          }
        }
      }
    }
    if (cw.length >= 2 && cw.length <= 4 && /^[가-힣]+$/.test(cw) && PROPER_SURNAME.indexOf(cw.charAt(0)) >= 0 && !PROPER_EXCL[cw]) {
      if (k + 1 < tokens.length) {
        var nx = stripTailPunct(tokens[k + 1].t);
        for (i = 0; i < PROPER_TITLES.length; i++) if (nx.indexOf(PROPER_TITLES[i]) === 0) return 'person';
      }
    }
    return '';
  }

  var SOFT_END_RE = /(?:감사합니다|감사드립니다|고맙습니다|부탁드립니다|부탁드리겠습니다|바랍니다|기원합니다|축하합니다|축하드립니다|해\s*주시기|해\s*주세요|해\s*주셔서|함께해\s*주)/;

  function applyEmphasis(tokens, numIdx, maxEm) {
    var n = tokens.length;
    if (!n) return [];
    var cap = maxEm || MAX_EM;
    var cands = [];
    var hasTwist = false;
    for (var i = 0; i < n; i++) { var c = stripTailPunct(tokens[i].t); if (TWIST[c]) hasTwist = true; }
    /* 강하게 — 숫자 */
    for (var q = 0; q < numIdx.length; q++) {
      var idx = numIdx[q];
      var tok = tokens[idx];
      var readTxt = tok.hint ? tok.hint.read : '';
      var pri = 2.0;
      if (/%|퍼센트|원|조|억|만|년/.test(readTxt) || /[%]/.test(tok.t) || tok.scale) pri = 3.0;
      if (readTxt.length >= 5) pri += 0.4;
      cands.push({ i: idx, pri: pri, style: 'strong', type: 'num' });
    }
    /* 강하게 — 핵심어 */
    for (var k = 0; k < n; k++) {
      var cw = stripTailPunct(tokens[k].t);
      if (KEYWORDS[cw]) cands.push({ i: k, pri: 2.2, style: 'strong', type: 'key' });
    }
    /* 강하게 — 반전어 뒤 주장부 */
    if (hasTwist) {
      var li = n - 1;
      var lw = stripTailPunct(tokens[li].t);
      if (LIGHT_VERB[lw] && li >= 1) li = li - 1;
      if (stripTailPunct(tokens[li].t).length >= 2) cands.push({ i: li, pri: 3.2, style: 'strong', type: 'twist' });
    }
    /* 강하게 — 중요한 맥락(하지만·그런데·그러나·결론은·중요한 것은·핵심은·무엇보다·특히·정리하면·다시 말해·사실은·바로) 뒤 핵심 어절 */
    for (var mk = 0; mk < n; mk++) {
      var ml = ctxMarkLen(tokens, mk);
      if (!ml) continue;
      var ki = mk + ml, guard = 0;
      while (ki < n && guard++ < 4) {
        var kw = stripTailPunct(tokens[ki].t);
        if (!kw || kw.length < 2 || LIGHT_VERB[kw] || NO_END[kw] || ADNOM_WORDS[kw]) { ki++; continue; }
        break;
      }
      if (ki < n) {
        var kword = stripTailPunct(tokens[ki].t);
        if (kword.length >= 2 && !LIGHT_VERB[kword] && !TWIST[kword]) cands.push({ i: ki, pri: 2.6, style: 'strong', type: 'context' });
      }
    }
    /* 천천히 — 고유명사 (명칭·기관명·인명+직함) */
    for (var pn = 0; pn < n; pn++) {
      if (properKind(tokens, pn)) cands.push({ i: pn, pri: 2.9, style: 'slow', type: 'proper' });
    }
    /* 약하게 — 당부·감사·여운으로 닫는 문장의 마무리 어절 */
    var flat = tokens.map(function (t) { return t.t; }).join(' ');
    if (SOFT_END_RE.test(flat) || /…$/.test(tokens[n - 1].t) || /\.\.\.$/.test(tokens[n - 1].t)) {
      var wi = n - 1;
      var ww = stripTailPunct(tokens[wi].t);
      if (LIGHT_VERB[ww] && wi >= 1) wi = wi - 1;
      if (stripTailPunct(tokens[wi].t).length >= 2) cands.push({ i: wi, pri: 1.6, style: 'weak', type: 'soft' });
    }

    var byIdx = {};
    for (var c2 = 0; c2 < cands.length; c2++) {
      var cd = cands[c2];
      if (!byIdx[cd.i] || byIdx[cd.i].pri < cd.pri) byIdx[cd.i] = cd;
    }
    var list = [];
    for (var key in byIdx) { if (Object.prototype.hasOwnProperty.call(byIdx, key)) list.push(byIdx[key]); }
    list.sort(function (a, b) { return b.pri - a.pri || a.i - b.i; });

    var used = 0, strongN = 0, slowN = 0, weakN = 0, picked = [];
    for (var p = 0; p < list.length && used < 3; p++) {
      var c3 = list[p];
      if (c3.style === 'strong' && strongN >= cap) continue;
      if (c3.style === 'slow' && slowN >= 1) continue;
      if (c3.style === 'weak' && weakN >= 1) continue;
      tokens[c3.i].emStyle = c3.style;
      if (c3.style === 'strong') { tokens[c3.i].em = true; tokens[c3.i].emType = c3.type; strongN++; picked.push(c3.i); }
      else { tokens[c3.i].ema = c3.style; tokens[c3.i].emaType = c3.type; if (c3.style === 'slow') slowN++; else weakN++; }
      used++;
    }
    picked.sort(function (a, b) { return a - b; });
    return picked;
  }

  /* ==========================================================================
     5) 끊어 읽기 · 호흡 — 어절 경계 점수로 덩어리 나누기 (최대 7어절)
     ========================================================================== */
  var ADNOM_WORDS = {
    '많은': 1, '높은': 1, '낮은': 1, '좋은': 1, '작은': 1, '큰': 1, '어려운': 1, '가까운': 1, '새로운': 1, '늦은': 1, '오랜': 1,
    '다른': 1, '같은': 1, '모든': 1, '어떤': 1, '이런': 1, '그런': 1, '저런': 1, '이러한': 1, '그러한': 1, '있는': 1, '없는': 1,
    '우리': 1, '총': 1, '각': 1, '매': 1, '몇': 1, '새': 1, '한': 1, '두': 1, '세': 1, '네': 1, '다섯': 1, '이': 1, '그': 1, '저': 1,
    '위한': 1, '대한': 1, '통한': 1, '관한': 1, '인한': 1, '따른': 1, '의한': 1
  };
  var NO_END = {
    '특히': 1, '또한': 1, '아울러': 1, '그리고': 1, '그런데': 1, '그러나': 1, '하지만': 1, '그래서': 1, '다만': 1, '즉': 1, '한편': 1,
    '결국': 1, '반면': 1, '오히려': 1, '그러면서': 1, '물론': 1, '앞으로': 1, '현재': 1, '지금': 1, '먼저': 1, '우선': 1, '함께': 1,
    '다시': 1, '이미': 1, '아직': 1, '여전히': 1, '모두': 1, '각각': 1, '직접': 1, '실제로': 1, '약': 1, '대략': 1, '매년': 1, '매달': 1,
    '최근': 1, '심지어': 1, '게다가': 1, '더욱': 1, '매우': 1, '아주': 1, '꽤': 1, '좀': 1, '가장': 1, '너무': 1, '거의': 1, '비교적': 1,
    '상당히': 1, '다소': 1, '주로': 1, '흔히': 1, '자주': 1, '항상': 1, '늘': 1, '곧': 1, '이후': 1, '이전': 1, '당시': 1, '올해': 1,
    '내년': 1, '지난': 1, '이번': 1, '다음': 1, '또': 1, '예를': 1, '무엇보다도': 1
  };
  var BREATH_CONJ = { '그런데': 1, '그러나': 1, '하지만': 1, '그렇지만': 1, '그럼에도': 1, '그래서': 1, '그러면서': 1, '한편': 1, '다만': 1, '오히려': 1, '반면': 1, '그리고': 1, '아울러': 1 };
  var CONJ_START = { '그런데': 1, '그러나': 1, '하지만': 1, '그렇지만': 1, '그럼에도': 1, '그래서': 1, '그러니까': 1, '그리고': 1, '또한': 1, '또': 1, '한편': 1, '다만': 1, '즉': 1, '아울러': 1, '오히려': 1, '반면': 1, '결국': 1, '물론': 1, '특히': 1, '무엇보다도': 1 };
  var DEP_ADNOM = { '위한': 1, '대한': 1, '통한': 1, '관한': 1, '인한': 1, '따른': 1, '의한': 1 };
  var UNIT_START = ['원', '명', '년', '월', '일', '시', '분', '초', '개', '곳', '건', '회', '번', '배', '위', '층', '호', '동', '대', '마리', '살', '쪽', '인', '달러', '엔', '유로', '조', '억', '만', '%'];

  function isAdnominal(w) {
    if (!w) return false;
    if (ADNOM_WORDS[w]) return true;
    if (/(한|할|된|될|하는|되는)$/.test(w)) return true;
    if (w.length >= 3 && /인$/.test(w)) return true;
    return false;
  }
  function isUnitStart(w) {
    for (var i = 0; i < UNIT_START.length; i++) { if (w.indexOf(UNIT_START[i]) === 0) return true; }
    return false;
  }

  function scoreBoundary(tokens, start, i, forced) {
    var prev = tokens[i - 1].t, next = tokens[i].t;
    var pw = stripTailPunct(prev), nw = stripTailPunct(next);
    var len = i - start;
    var sc = 0;
    if (forced) return 100;
    if (endsComma(prev)) sc += 6;
    if (CONJ_START[nw]) sc += 2.4;
    if (isAdnominal(pw)) sc -= 4;
    if (DEP_ADNOM[nw]) sc -= 4;
    if (NO_END[pw]) sc -= 3;
    if (/\d/.test(pw) && isUnitStart(nw)) sc -= 5;
    if (/[가-힣](며|면서|지만|는데|으나|거나|도록|려고|어서|아서|여서|으면|느라|더니|고서)$/.test(pw) && pw.length >= 2) sc += 1.6;
    else if (/[가-힣]고$/.test(pw) && endsComma(prev)) sc += 1.6;
    else if (/[가-힣](은|는)$/.test(pw) && pw.length >= 2) sc += 1.5;
    else if (/[가-힣](을|를)$/.test(pw) && pw.length >= 2) sc += 1.5;
    else if (/[가-힣](이|가)$/.test(pw) && pw.length >= 3) sc += 1.0;
    else if (/(에서|으로|로|에|에게|께|부터|까지|보다|처럼|만큼|대로|위해|통해|대해|관해|따라|의해|와|과|의|도|만)$/.test(pw) && pw.length >= 2) sc += 1.1;
    if (len >= 4 && len <= 6) sc += 0.4;
    if (len === 7) sc += 0.1;
    if (len < 3 && !endsComma(prev)) sc -= 2;
    return sc;
  }

  function computeCuts(tokens, cfg) {
    var maxChunk = (cfg && cfg.maxChunk) || MAX_CHUNK;
    var longSent = (cfg && cfg.longSent) || LONG_SENT;
    var n = tokens.length;
    var cuts = [];
    if (n < 2) return cuts;
    var forced = {};
    for (var f = 1; f < n; f++) {
      if (BREATH_CONJ[stripTailPunct(tokens[f].t)] && !endsComma(tokens[f - 1].t)) forced[f] = true;
    }
    var start = 0;
    while (n - start > maxChunk) {
      var lo = start + 2, hi = Math.min(start + maxChunk, n - 2);
      if (lo > hi) break;
      var best = -1, bestScore = -1e9;
      for (var i = lo; i <= hi; i++) {
        var sc = scoreBoundary(tokens, start, i, forced[i]);
        if (sc > bestScore + 1e-9) { bestScore = sc; best = i; }
      }
      if (best < 0) break;
      cuts.push({ before: best, kind: forced[best] ? 'long' : 'short' });
      start = best;
    }
    // 마지막 덩어리(≤7) 안의 쉼표·강제 호흡 자리
    for (var j = start + 2; j <= n - 2; j++) {
      if (forced[j]) { cuts.push({ before: j, kind: 'long' }); continue; }
      if (endsComma(tokens[j - 1].t) && (n - start) >= 5 && !forced[j]) {
        // 이미 같은 자리가 있으면 건너뜀
        var dup = false; for (var c = 0; c < cuts.length; c++) if (cuts[c].before === j) dup = true;
        if (!dup) cuts.push({ before: j, kind: 'short' });
      }
    }
    cuts.sort(function (a, b) { return a.before - b.before; });
    // 덩어리가 2어절 미만으로 너무 잘게 쪼개진 경우 정리(쉼표 자리는 유지)
    // 긴 문장 호흡: 18어절 초과 → (숨) 표시
    function cumOf(cutBefore) { return cutBefore; }
    function longs() { var a = []; for (var k = 0; k < cuts.length; k++) if (cuts[k].kind === 'long') a.push(k); return a; }
    if (n > longSent) {
      var want = n > 26 ? 2 : 1;
      var L = longs();
      if (L.length < want) {
        // 중앙에 가까운 경계 고르기 (양쪽 4어절 이상)
        var cands = [];
        for (var k2 = 0; k2 < cuts.length; k2++) {
          var cb = cuts[k2].before;
          if (cb >= 4 && n - cb >= 4) cands.push(k2);
        }
        cands.sort(function (a, b) { return Math.abs(cuts[a].before - n / 2) - Math.abs(cuts[b].before - n / 2); });
        for (var ci = 0; ci < cands.length && longs().length < want; ci++) {
          if (cuts[cands[ci]].kind !== 'long') cuts[cands[ci]].kind = 'long';
        }
      }
      // 호흡은 문장당 최대 2곳
      var L2 = longs();
      if (L2.length > 2) {
        L2.sort(function (a, b) { return Math.abs(cuts[a].before - n / 2) - Math.abs(cuts[b].before - n / 2); });
        for (var d2 = 2; d2 < L2.length; d2++) cuts[L2[d2]].kind = 'short';
      }
    } else {
      // 짧은 문장: 강제 호흡은 최대 1곳
      var L3 = longs();
      if (L3.length > 1) { for (var d3 = 1; d3 < L3.length; d3++) cuts[L3[d3]].kind = 'short'; }
    }
    for (var q = 0; q < cuts.length; q++) cuts[q].breath = cuts[q].kind === 'long';
    return cuts;
  }

  /* ==========================================================================
     6) 문장 처리 · 전체 분석
     ========================================================================== */
  function annotateTokens(text, spans) {
    var tokens = [];
    var rx = /\S+/g, m;
    while ((m = rx.exec(text)) !== null) {
      tokens.push({ t: m[0], s: m.index, e: m.index + m[0].length, rep: false, from: '', why: '', em: false, hint: null, scale: null });
    }
    for (var i = 0; i < spans.length; i++) {
      var sp = spans[i];
      for (var j = 0; j < tokens.length; j++) {
        if (tokens[j].s < sp.end && tokens[j].e > sp.start) { tokens[j].rep = true; tokens[j].from = sp.from; tokens[j].why = sp.why; }
      }
    }
    return tokens;
  }

  /* 중요한 맥락 표지(하지만·그런데·그러나·결론은·중요한 것은·핵심은·무엇보다·특히·정리하면·다시 말해·사실은·바로) 앞에 쉼이 없으면 / 를 넣는다 */
  function addContextPauses(tokens, cuts) {
    var n = tokens.length;
    if (n < 3) return cuts;
    var has = {}, c;
    for (c = 0; c < cuts.length; c++) has[cuts[c].before] = cuts[c];
    for (var k = 2; k < n - 1; k++) {
      if (!ctxMarkLen(tokens, k)) continue;
      if (has[k] || has[k - 1]) continue;
      var cut = { before: k, kind: 'short', ctx: true, breath: false };
      cuts.push(cut); has[k] = cut;
    }
    cuts.sort(function (a, b) { return a.before - b.before; });
    return cuts;
  }

  /* ==========================================================================
     내레이션 연출 배지 — 감정어를 지우지 않고, 어떻게 읽을지 방향만 붙인다
       [톤 낮춰] · [감정 실어] · [미소 띠며] · [힘 빼고]
     ========================================================================== */
  var NAR_LOW = ['사망', '숨지', '숨졌', '별세', '희생', '참사', '사고', '재난', '피해', '위기', '우려', '걱정', '심각', '경고', '책임', '반성', '유감', '애도', '추모', '고통', '상처', '갈등', '논란', '위험', '어려움', '부담', '침체', '우울', '질병', '환자', '장애', '차별', '폭력', '범죄', '체포', '구속', '수사', '사기', '비판', '좌절', '실패', '위협', '공포', '불안', '절망', '슬픔', '슬프', '끔찍', '비극', '한숨', '후회', '반대', '논쟁'];
  var NAR_SMILE = ['환영', '반갑', '반가', '안녕하세', '축하', '응원', '화이팅', '어서 오', '함께해 주', '만나 뵙', '좋은 소식', '기쁜 소식', '웃으며', '웃는'];
  var NAR_SOFT = ['감사합니다', '감사드립니다', '고맙습니다', '부탁드립니다', '부탁드려요', '부탁드리겠습니다', '천천히', '잠시', '편안', '편하게', '조심스럽게', '솔직히', '부담 없이', '다행', '괜찮', '여유'];
  var NAR_EMO = ['감동', '눈물', '설렘', '설레', '기쁨', '기쁘', '기뻐', '행복', '따뜻', '그리움', '그립', '안타깝', '아쉬', '서운', '뭉클', '벅차', '희망', '사랑', '고마', '반갑', '즐겁', '즐거', '웃음', '미소', '환희', '감사', '두근', '떨림', '떨려', '후련', '뿌듯', '자랑', '소중', '아름답', '찬란', '눈부시', '활기', '생생', '뜨거', '감격', '기대'];

  function applyNarration(tokens) {
    var count = 0, n = tokens.length;
    for (var i = 0; i < n && count < 2; i++) {
      var tok = tokens[i];
      if (tok.nar || tok.ph) continue;
      var cw = stripTailPunct(tok.t).replace(/^['‘“"「『]+/, '').replace(/['’”"」』]+$/, '');
      if (!cw || cw.length < 2) continue;
      var label = '', why = '', k;
      for (k = 0; k < NAR_LOW.length; k++) if (cw.indexOf(NAR_LOW[k]) >= 0) { label = '톤 낮춰'; why = '무거운 내용 — 한 박자 가라앉혀 또박또박'; break; }
      if (!label) for (k = 0; k < NAR_SMILE.length; k++) if (cw.indexOf(NAR_SMILE[k]) >= 0) { label = '미소 띠며'; why = '환영·격려 — 표정을 살짝 열고 따뜻하게'; break; }
      if (!label) for (k = 0; k < NAR_SOFT.length; k++) if (cw.indexOf(NAR_SOFT[k]) >= 0) { label = '힘 빼고'; why = '당부·마무리 — 힘을 빼고 편안하게'; break; }
      if (!label) for (k = 0; k < NAR_EMO.length; k++) if (cw.indexOf(NAR_EMO[k]) >= 0) { label = '감정 실어'; why = '감정어 — 지우지 말고 마음을 담아'; break; }
      if (!label) continue;
      tok.nar = { label: label, why: why };
      count++;
    }
    return count;
  }

  function analyze(text, opts) {
    opts = opts || {};
    var dictOn = opts.dict !== false;
    var premium = !!opts.premium;
    var modeKey = (opts.mode && MODES[opts.mode]) ? opts.mode : 'news';
    var cfg = MODES[modeKey];
    var src = String(text == null ? '' : text).replace(/\r\n?/g, '\n').replace(/\uFEFF/g, '');
    var truncated = false;
    if (src.length > MAX_CHARS) { src = src.slice(0, MAX_CHARS); truncated = true; }
    var lines = src.split('\n').map(function (s) { return s.trim(); }).filter(function (s) { return s.length > 0; });

    var result = {
      truncated: truncated, chars: src.trim().length, dictOn: dictOn, premium: premium, mode: modeKey,
      paragraphs: [], blocks: [], paraReasons: [], paraCoach: [], cues: [], changes: [], hints: [], warnings: [],
      premiumHints: { lite: [], std: [], long: [], surname: [] },
      stats: { sentences: 0, eojeol: 0, cuts: 0, breaths: 0, emphasis: 0, slow: 0, weak: 0, ctxPauses: 0, narration: 0, replacements: 0, dictReplacements: 0, splits: 0, hints: 0, guesses: 0, cues: 0, spokenChars: 0, seconds: 0, secondsMin: 0, secondsMax: 0 }
    };
    /* Executive은 Essential 대체어 규칙 뒤에 8대 심화 규칙(구어체 축약·어휘 순화·경어법·자기소개 어순)을 이어 붙인다 */
    var rulesAll = DICT_RULES;
    if (premium) rulesAll = dictOn ? DICT_RULES.concat(P_ALL) : P_ALL;
    var ctx = { seenLong: {}, seenSurname: {}, premium: premium, cfg: cfg };

    for (var li = 0; li < lines.length; li++) {
      var spokenLine = lines[li];
      if (premium) {
        var ex = extractLineCues(lines[li]);
        for (var ci = 0; ci < ex.cues.length; ci++) {
          result.cues.push(ex.cues[ci]);
          result.stats.cues++;
          result.blocks.push({ type: 'cue', text: ex.cues[ci] });
        }
        spokenLine = ex.spoken;
      }
      if (!spokenLine || !spokenLine.trim()) continue;

      var sents = splitSentences(spokenLine);
      var paraSents = [], repPool = [], hintPool = [], emPool = [], rSeen = {};
      var pStats = { cuts: 0, breaths: 0, em: 0, slow: 0, weak: 0, ctx: 0, narration: 0, hints: 0, splits: 0, eojeol: 0 };
      function pushRep(s) { if (s && !rSeen['r:' + s]) { rSeen['r:' + s] = 1; repPool.push(s); } }
      function pushHint(s) { if (s && !rSeen['h:' + s]) { rSeen['h:' + s] = 1; hintPool.push(s); } }
      function pushEm(s) { if (s && !rSeen['e:' + s]) { rSeen['e:' + s] = 1; emPool.push(s); } }

      for (var si = 0; si < sents.length; si++) {
        var raw = sents[si];
        var d = (!premium && !dictOn) ? { text: raw, spans: [], changes: [] } : applyRules(raw, rulesAll);
        var sr = maybeSplitLong(d.text, d.spans, cfg.splitSent);
        if (sr.split) {
          result.changes.push({ type: '문장 나누기', from: raw, to: sr.split.left + ' // ' + sr.split.right, why: cfg.splitSent + '어절 초과 — 아나운서식 짧은 문장으로' });
          result.stats.splits++; pStats.splits++;
          pushHint('긴 문장 나누기 — ' + cfg.splitSent + '어절이 넘어 둘로 나눴습니다');
        }
        for (var pi = 0; pi < sr.parts.length; pi++) {
          var part = sr.parts[pi];
          var tokens = annotateTokens(part.text, part.spans);
          var numIdx = applyNumberHints(tokens);
          var emIdx = applyEmphasis(tokens, numIdx, cfg.maxEm);
          var cuts = computeCuts(tokens, cfg);
          cuts = addContextPauses(tokens, cuts);

          /* 바뀐 것 목록 (대체어 + Executive 어휘·경어법 규칙) */
          for (var sp2 = 0; sp2 < part.spans.length; sp2++) {
            var s2 = part.spans[sp2];
            var chType = s2.type || '대체어';
            result.changes.push({ type: chType, from: s2.from, to: s2.to, why: s2.why });
            result.stats.replacements++;
            if (chType === '대체어') result.stats.dictReplacements++;
            pushRep('‘' + s2.from + '’ → ‘' + s2.to + '’ — ' + s2.why);
          }

          var sentHints = [];
          if (premium) {
            applyPremiumHints(tokens, ctx, result, sentHints);
            applyRiskScan(tokens, part.text, result, sentHints);
          }
          for (var rr = 0; rr < sentHints.length; rr++) pushHint(sentHints[rr]);

          /* 내레이션 연출 배지 — 감정어는 그대로 두고 [감정 실어]·[톤 낮춰]·[미소 띠며]·[힘 빼고] 방향만 */
          var nNar = applyNarration(tokens);
          result.stats.narration += nNar; pStats.narration += nNar;

          /* 강조 3종 — 강하게(강) · 천천히(느림) · 약하게(약) */
          var nSlow = 0, nWeak = 0;
          for (var ei = 0; ei < tokens.length; ei++) {
            var et = tokens[ei];
            var ew = stripTailPunct(et.t);
            if (et.em) {
              pushEm('강하게(강) ‘' + ew + '’' + (et.emType === 'num' ? ' — 숫자' : (et.emType === 'twist' ? ' — 반전어 뒤 주장부' : (et.emType === 'context' ? ' — 중요한 맥락 뒤 핵심 어절' : ' — 핵심어'))));
            } else if (et.ema === 'slow') {
              nSlow++;
              pushEm('천천히(느림) ‘' + ew + '’ — 고유명사·명칭');
            } else if (et.ema === 'weak') {
              nWeak++;
              pushEm('약하게(약) ‘' + ew + '’ — 마무리 여운·당부');
            }
          }

          /* 숫자 힌트 목록 + 통계 */
          for (var ti = 0; ti < tokens.length; ti++) {
            var tk = tokens[ti];
            if (tk.hint) {
              result.stats.hints++; pStats.hints++;
              if (tk.hint.guess) result.stats.guesses++;
              result.hints.push({ text: tk.hint.src || tk.t, read: tk.hint.read, guess: tk.hint.guess });
            }
          }
          var nc = cuts.filter(function (c) { return c.kind === 'short'; }).length;
          var nb = cuts.filter(function (c) { return c.kind === 'long'; }).length;
          var nctx = cuts.filter(function (c) { return c.ctx; }).length;
          result.stats.cuts += nc; result.stats.breaths += nb; pStats.cuts += nc; pStats.breaths += nb;
          result.stats.ctxPauses += nctx; pStats.ctx += nctx;
          result.stats.emphasis += emIdx.length; pStats.em += emIdx.length;
          result.stats.slow += nSlow; pStats.slow += nSlow;
          result.stats.weak += nWeak; pStats.weak += nWeak;
          result.stats.eojeol += tokens.length; pStats.eojeol += tokens.length;
          result.stats.sentences += 1;
          for (var tc = 0; tc < tokens.length; tc++) result.stats.spokenChars += tokens[tc].t.length;
          paraSents.push({ orig: raw, spoken: tokens.map(function (t) { return t.t; }).join(' '), tokens: tokens, cuts: cuts, em: emIdx });
        }
      }
      if (paraSents.length) {
        /* 첨삭 이유 — 바꾼 것 → 강조·발음·주의 → 리듬 순으로 간결하게 */
        var rhythm = [];
        if (pStats.cuts > 0) rhythm.push('끊어 읽기 — 한 덩어리 ' + cfg.maxChunk + '어절을 넘지 않게 / 를 넣었습니다 (' + pStats.cuts + '곳)');
        if (pStats.breaths > 0) rhythm.push('긴 호흡 — 길게 이어지는 자리에 (숨)을 넣었습니다 (' + pStats.breaths + '곳)');
        if (pStats.ctx > 0) rhythm.push('중요한 맥락 앞 쉼 — 하지만·결론은·중요한 것은·특히 앞에 / 를 넣었습니다 (' + pStats.ctx + '곳)');
        if (pStats.em > 0) rhythm.push('강조 ' + pStats.em + '곳 — 강하게(숫자·핵심어·반전·맥락 뒤 주장부) · 문장당 최대 ' + cfg.maxEm + '곳' + (pStats.slow || pStats.weak ? ' · 천천히 ' + pStats.slow + '곳 · 약하게 ' + pStats.weak + '곳' : ''));
        if (pStats.hints > 0) rhythm.push('숫자 읽기 힌트 ' + pStats.hints + '곳 — 괄호 안대로 읽으면 됩니다');
        if (pStats.narration > 0) rhythm.push('내레이션 연출 ' + pStats.narration + '곳 — 감정어는 그대로 살리고 [감정 실어]·[톤 낮춰]·[미소 띠며]·[힘 빼고]로 방향만 붙였습니다');
        var reasons = repPool.slice(0, 4).concat(emPool.slice(0, 3), hintPool.slice(0, 2), rhythm.slice(0, 5));
        result.paraReasons.push(reasons);
        /* Executive — 문맥·전달 목적 기반 실전 아나운서 첨삭지: 한 줄 현장 지시(전달 코칭 메모) */
        if (premium) {
          var coach = [], hasLong = false, hasCresc = false, hasDecresc = false, hasEndTarget = false;
          for (var cs = 0; cs < paraSents.length; cs++) {
            var stn = paraSents[cs];
            if (stn.tokens.length >= 12) hasLong = true;
            for (var cc = 0; cc < stn.cuts.length; cc++) if (stn.cuts[cc].kind === 'long') hasLong = true;
            for (var ct2 = 0; ct2 < stn.tokens.length; ct2++) {
              if (stn.tokens[ct2].em) { hasCresc = true; hasEndTarget = true; }
              if (stn.tokens[ct2].ema === 'slow') { hasCresc = true; hasEndTarget = true; }
              if (stn.tokens[ct2].ema === 'weak') hasDecresc = true;
            }
            if (stn.tokens.length >= 5) hasDecresc = true;
          }
          if (hasLong) coach.push('우다다 읽지 말 것 · 의미 덩어리마다 한 호흡');
          if (hasCresc) coach.push('상승조에 힘 빼기 — 힘 들어가면 소리가 튐');
          if (hasDecresc) coach.push('마지막 음절까지 호흡·입모양 유지, 뜨지 않게 마무리');
          if (hasEndTarget) coach.push('앞만 강조하고 뒤 조사는 가볍게');
          result.paraCoach.push(coach);
        }
        result.paragraphs.push(paraSents);
        result.blocks.push({ type: 'p', i: result.paragraphs.length - 1 });
      }
    }
    var sc = result.stats.spokenChars;
    result.stats.seconds = sc / cfg.pace * 60;
    result.stats.secondsMin = sc / 320 * 60;
    result.stats.secondsMax = sc / 280 * 60;
    if (premium) result.report = buildReport(result, cfg);
    return result;
  }

  function escAttr(s) { return esc(String(s == null ? '' : s)).replace(/\n/g, ' '); }
  function emBadge(style) {
    if (style === 'strong') return '<span class="emb emb-strong">강</span>';
    if (style === 'slow') return '<span class="emb emb-slow">느림</span>';
    return '<span class="emb emb-weak">약</span>';
  }
  function coreAndTail(tok) {
    var tm = /[.,;:!?。？！…"'”’)\]]+$/.exec(tok);
    if (tm && tm.index > 0) return [tok.slice(0, tm.index), tok.slice(tm.index)];
    return [tok, ''];
  }
  function phHtml(tok) {
    var ph = tok.ph;
    if (!ph) return '';
    var cls = 'ms-ph' + (ph.kind === 'long' ? ' long' : (ph.kind === 'surname' ? ' surname' : ''));
    return '<span class="' + cls + '" title="' + escAttr(ph.why || '발음 힌트') + '">' + esc(ph.label) + '</span>';
  }
  function tokenHtml(tok, mode) {
    var html;
    if (tok.hint) {
      var before = esc(tok.t.slice(0, tok.hint.pos)), after = esc(tok.t.slice(tok.hint.pos));
      var label = (tok.hint.guess ? '추정: ' : '') + tok.hint.read;
      html = before + '<span class="ms-nh' + (tok.hint.guess ? ' guess' : '') + '" title="숫자 읽기 힌트' + (tok.hint.guess ? ' (추정)' : '') + '">(' + esc(label) + ')</span>' + after;
    } else if (tok.em && mode === 'edit') {
      /* 꼬리 문장부호는 강조 밖으로 — 강하게(강) */
      var ct = coreAndTail(tok.t);
      html = '<strong class="ms-em">' + esc(ct[0]) + emBadge('strong') + '</strong>' + esc(ct[1]);
    } else if (tok.ema && mode === 'edit') {
      /* 천천히(느림) · 약하게(약) */
      var ct2 = coreAndTail(tok.t);
      html = '<span class="ms-emv ' + tok.ema + '">' + esc(ct2[0]) + emBadge(tok.ema) + '</span>' + esc(ct2[1]);
    } else {
      html = esc(tok.t);
    }
    if (mode === 'edit') {
      if (tok.em && tok.hint) html = '<strong class="ms-em">' + html + emBadge('strong') + '</strong>';
      if (tok.ema && tok.hint) html = '<span class="ms-emv ' + tok.ema + '">' + html + emBadge(tok.ema) + '</span>';
      if (tok.rep) html = '<span class="ms-rep" title="원문: ' + escAttr(tok.from) + '">' + html + '</span>';
      if (tok.warn) html = '<span class="ms-warn" title="' + escAttr(tok.warn.msg || '') + '">' + html + '<span class="ms-warnb">' + esc(tok.warn.label || '주의') + '</span></span>';
    }
    if (tok.ph) html += phHtml(tok);
    if (tok.gl) html += '<span class="ms-gloss" title="쉽게 풀어서">(' + esc(tok.gl.r) + ')</span>';
    if (tok.nar && mode === 'edit') html += '<span class="nar-badge" title="' + escAttr(tok.nar.why || '내레이션 연출') + '">[' + esc(tok.nar.label) + ']</span>';
    return html;
  }
  function sentenceHtml(sent, mode) {
    var parts = [], n = sent.tokens.length;
    var by = {};
    for (var c = 0; c < sent.cuts.length; c++) by[sent.cuts[c].before] = sent.cuts[c];
    for (var i = 0; i < n; i++) {
      if (i > 0 && by[i]) {
        if (by[i].kind === 'long') {
          parts.push('<span class="ms-breath">(숨)</span>');
          parts.push('<span class="ms-cut long">//</span>');
        } else {
          parts.push('<span class="ms-cut">/</span>');
        }
      }
      parts.push(tokenHtml(sent.tokens[i], mode));
    }
    parts.push('<span class="ms-cut' + (mode === 'read' ? ' long' : '') + ' end">//</span>');
    return parts.join(' ');
  }
  function cueHtml(text) {
    return '<p class="cue-p"><span class="ms-cue" title="무대 지시문 — 읽지 않습니다">' + esc(text) + '</span></p>';
  }
  function toHtml(result, mode) {
    var out = [];
    var blocks = result.blocks || [];
    for (var bi = 0; bi < blocks.length; bi++) {
      var b = blocks[bi];
      if (b.type === 'cue') { out.push(cueHtml(b.text)); continue; }
      var sents = result.paragraphs[b.i], arr = [];
      for (var s = 0; s < sents.length; s++) arr.push(sentenceHtml(sents[s], mode));
      out.push('<p>' + arr.join(' ') + '</p>');
    }
    return out.join('');
  }

  /* ---------- 어조 그래프 (Intonation Curve SVG) ----------
     첫 어절 강세 → 에스컬레이트처럼 서서히 상승 → 정점(강/느림/약) → 자연스러운 하강 → 마지막 음절 호흡 유지(입모양 고정)
     쉼(/) 자리는 짧은 골로 표시. 100% 자체 SVG (외부 라이브러리 없음) */
  function toneTrunc(w, n) {
    var s = stripTailPunct(String(w || '').replace(/^['‘“"「『]+/, '').replace(/['’”"」』]+$/, ''));
    return s.length > n ? s.slice(0, n) + '…' : s;
  }
  function toneData(sent) {
    var tokens = sent.tokens, n = tokens.length, i;
    var cutAt = {};
    for (var c = 0; c < sent.cuts.length; c++) cutAt[sent.cuts[c].before] = sent.cuts[c];
    var h = [];
    for (i = 0; i < n; i++) {
      var t = n === 1 ? 0 : i / (n - 1);
      h[i] = t <= 0.62 ? (0.40 + 0.36 * (t / 0.62)) : (0.76 - 0.42 * ((t - 0.62) / 0.38));
    }
    h[0] = 0.72;
    var ems = [];
    for (i = 0; i < n; i++) {
      var tk = tokens[i];
      if (tk.em) { h[i] = 1.0; ems.push({ i: i, style: 'strong' }); }
      else if (tk.ema === 'slow') {
        h[i] = 0.86;
        if (i + 1 < n && !tokens[i + 1].em && !tokens[i + 1].ema) h[i + 1] = Math.min(1, Math.max(h[i + 1], 0.84));
        ems.push({ i: i, style: 'slow' });
      } else if (tk.ema === 'weak') { h[i] = 0.30; ems.push({ i: i, style: 'weak' }); }
    }
    var lastPeak = -1;
    for (i = 0; i < ems.length; i++) if (ems[i].style !== 'weak' && ems[i].i > lastPeak) lastPeak = ems[i].i;
    /* 정점이 첫 어절에 있어도 그 자리는 첫 강세 — 정점 이후(두 번째 어절부터)면 자연스럽게 하강 */
    if (lastPeak > 0 && lastPeak < n - 1) {
      var ph = h[lastPeak];
      for (var j = lastPeak + 1; j < n; j++) {
        var f = (j - lastPeak) / (n - 1 - lastPeak);
        h[j] = Math.min(h[j], ph - (ph - 0.26) * f);
      }
    }
    var peakIdx = -1, peakH = 0.85;
    for (i = 0; i < ems.length; i++) {
      if (ems[i].style === 'weak') continue;
      if (h[ems[i].i] > peakH) { peakH = h[ems[i].i]; peakIdx = ems[i].i; }
    }
    return { h: h, cutAt: cutAt, ems: ems, peakIdx: peakIdx, n: n };
  }
  function n1(v) { return Math.round(v * 10) / 10; }
  function smoothPath(pts) {
    if (pts.length < 2) return '';
    var d = 'M' + n1(pts[0].x) + ' ' + n1(pts[0].y);
    for (var i = 0; i < pts.length - 1; i++) {
      var p0 = pts[i - 1] || pts[i], p1 = pts[i], p2 = pts[i + 1], p3 = pts[i + 2] || pts[i + 1];
      var c1x = p1.x + (p2.x - p0.x) / 6, c1y = p1.y + (p2.y - p0.y) / 6;
      var c2x = p2.x - (p3.x - p1.x) / 6, c2y = p2.y - (p3.y - p1.y) / 6;
      d += ' C' + n1(c1x) + ' ' + n1(c1y) + ' ' + n1(c2x) + ' ' + n1(c2y) + ' ' + n1(p2.x) + ' ' + n1(p2.y);
    }
    return d;
  }
  function toneHtml(sent, sentNo) {
    var tokens = sent.tokens, n = tokens.length;
    if (!n) return '';
    var d = toneData(sent);
    /* 악보처럼 — 오선(5선) 배경 · 곡선(불투명) · 크레센도/데크레센도 헤어핀 · 연한 테라코타 면 */
    var W = 360, H = 114, padL = 14, padR = 14, top = 16, base = 66;
    var span = W - padL - padR;
    var dx = n > 1 ? span / (n - 1) : 0;
    function xOf(i) { return n > 1 ? padL + i * dx : W / 2; }
    function yOf(v) { return base - v * (base - top); }
    var pts = [], i;
    for (i = 0; i < n; i++) {
      if (i > 0 && d.cutAt[i]) {
        var mx = (xOf(i - 1) + xOf(i)) / 2;
        var off = Math.min(6, dx * 0.16);
        pts.push({ x: mx - off, y: yOf(d.h[i - 1]) });
        pts.push({ x: mx, y: base - 2 });
        pts.push({ x: mx + off, y: yOf(d.h[i]) });
      }
      pts.push({ x: xOf(i), y: yOf(d.h[i]) });
    }
    var line = smoothPath(pts);
    var area = line + ' L' + n1(xOf(n - 1)) + ' ' + base + ' L' + n1(xOf(0)) + ' ' + base + ' Z';
    var gid = 'tg' + sentNo;
    var s = '<svg class="tone-curve" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="악보식 어조 그래프 — 첫 어절 강세에서 크레센도로 올라가 정점을 찍고 데크레센도로 내려오며 마지막 음절 호흡 유지">' +
      '<defs><linearGradient id="' + gid + '" x1="0" y1="0" x2="0" y2="1">' +
      '<stop offset="0%" stop-color="#C24A30" stop-opacity=".20"/><stop offset="100%" stop-color="#C24A30" stop-opacity=".02"/></linearGradient></defs>';
    /* 오선 — 얇고 은은한 반투명 가로 기준선 5개 */
    s += '<g class="tone-staff" stroke="#8C7E76" stroke-width=".9" opacity=".22">';
    for (i = 0; i < 5; i++) { var sy = top + 4 + i * 10; s += '<line x1="8" y1="' + sy + '" x2="' + (W - 8) + '" y2="' + sy + '"/>'; }
    s += '</g>';
    s += '<line class="tone-base" x1="8" y1="' + base + '" x2="' + (W - 8) + '" y2="' + base + '" stroke="#E5DDD7" stroke-width="1"/>';
    s += '<path class="tone-area" d="' + area + '" fill="url(#' + gid + ')"/>';
    s += '<path class="tone-line" d="' + line + '" fill="none" stroke="#C24A30" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>';
    /* 크레센도(‹) · 데크레센도(›) 헤어핀 — 악보의 음량 표기처럼 */
    var pkX = d.peakIdx >= 0 ? xOf(d.peakIdx) : xOf(Math.round((n - 1) * 0.62));
    var hpY = 80, hpO = 6;
    var cA = xOf(0) + 6, cB = pkX - 4;
    if (cB - cA >= 14) {
      s += '<g class="tone-hairpin tone-cresc" stroke="#C24A30" stroke-width="1.6" fill="none" stroke-linecap="round" opacity=".62">' +
        '<path d="M' + n1(cA) + ' ' + hpY + ' L' + n1(cB) + ' ' + (hpY - hpO) + ' M' + n1(cA) + ' ' + hpY + ' L' + n1(cB) + ' ' + (hpY + hpO) + '"/>' +
        '<text x="' + n1((cA + cB) / 2) + '" y="' + (hpY + 17) + '" text-anchor="middle" font-size="8.5" font-weight="700" fill="#A46050" stroke="none">크레센도 — 점점 크게</text></g>';
    }
    var dA = pkX + 4, dB = xOf(n - 1) - 4;
    if (n > 1 && dB - dA >= 14) {
      s += '<g class="tone-hairpin tone-decresc" stroke="#1D1A18" stroke-width="1.6" fill="none" stroke-linecap="round" opacity=".5">' +
        '<path d="M' + n1(dA) + ' ' + (hpY - hpO) + ' L' + n1(dB) + ' ' + hpY + ' M' + n1(dA) + ' ' + (hpY + hpO) + ' L' + n1(dB) + ' ' + hpY + '"/>' +
        '<text x="' + n1((dA + dB) / 2) + '" y="' + (hpY + 17) + '" text-anchor="middle" font-size="8.5" font-weight="700" fill="#6B625D" stroke="none">데크레센도 — 점점 작게</text></g>';
    }
    /* 쉼 골 표시 */
    for (i = 1; i < n; i++) {
      if (!d.cutAt[i]) continue;
      var cx = (xOf(i - 1) + xOf(i)) / 2;
      s += '<circle class="tone-pause" cx="' + n1(cx) + '" cy="' + (base - 2) + '" r="2.2" fill="#A46050"/>';
    }
    /* 첫 어절 강세 점 */
    s += '<circle class="tone-start" cx="' + n1(xOf(0)) + '" cy="' + n1(yOf(d.h[0])) + '" r="4.4" fill="#C24A30"/>' +
      '<text class="tone-tag" x="' + n1(Math.min(W - 70, xOf(0) + 8)) + '" y="11" font-size="10" font-weight="700" fill="#C24A30">첫 강세</text>';
    /* 정점 · 천천히 · 약하게 점 */
    for (i = 0; i < d.ems.length; i++) {
      var e = d.ems[i];
      var col = e.style === 'strong' ? '#C24A30' : (e.style === 'slow' ? '#1D1A18' : '#7A6F69');
      var rr = e.style === 'strong' ? 4.6 : 4;
      s += '<circle class="tone-em tone-em-' + e.style + '" cx="' + n1(xOf(e.i)) + '" cy="' + n1(yOf(d.h[e.i])) + '" r="' + rr + '" fill="' + col + '" stroke="#FFFFFF" stroke-width="1.4"/>';
    }
    /* 마지막 음절 — 호흡 유지 · 입모양 고정 */
    var ex = xOf(n - 1), ey = yOf(d.h[n - 1]);
    s += '<circle class="tone-end" cx="' + n1(ex) + '" cy="' + n1(ey) + '" r="3.8" fill="#FFFFFF" stroke="#C24A30" stroke-width="2"/>' +
      '<path class="tone-arrow" d="M' + n1(ex) + ' ' + n1(ey + 6) + ' L' + n1(ex) + ' ' + (base + 6) + ' M' + n1(ex - 3.5) + ' ' + (base + 2.5) + ' L' + n1(ex) + ' ' + (base + 6.5) + ' L' + n1(ex + 3.5) + ' ' + (base + 2.5) + '" fill="none" stroke="#C24A30" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<text class="tone-hint" x="' + (W - 6) + '" y="' + (H - 4) + '" text-anchor="end" font-size="10.5" font-weight="700" fill="#6B625D">호흡 유지 → 입모양 고정</text>' +
      '</svg>';
    var lab = '<div class="tone-labels">' +
      '<span class="tl"><i>첫 어절</i>' + esc(toneTrunc(tokens[0].t, 7)) + '</span>' +
      (d.peakIdx >= 0 ? '<span class="tl mid"><i>정점 · ' + (tokens[d.peakIdx].em ? '강하게' : (tokens[d.peakIdx].ema === 'slow' ? '천천히' : '약하게')) + '</i>' + esc(toneTrunc(tokens[d.peakIdx].t, 7)) + '</span>' : '') +
      (n > 1 ? '<span class="tl end"><i>마지막 어절</i>' + esc(toneTrunc(tokens[n - 1].t, 7)) + '</span>' : '') +
      '</div>';
    return '<div class="tone-card">' +
      '<div class="tone-head"><span class="tone-t">어조 그래프</span><span class="tone-n">문장 ' + (sentNo + 1) + '</span>' +
      (sentNo === 0 ? '<span class="tone-first">첫 문장 강세</span>' : '') + '</div>' +
      s + lab + '</div>';
  }

  /* 첨삭본 + 문단마다 「왜 이렇게 바꿨는지」 블록 (처음엔 CSS로 숨김, 「첨삭 이유 보기」를 켜면 표시) */
  function toHtmlWithReasons(result) {
    var out = [];
    var blocks = result.blocks || [];
    var sentNo = 0;
    for (var bi = 0; bi < blocks.length; bi++) {
      var b = blocks[bi];
      if (b.type === 'cue') { out.push(cueHtml(b.text)); continue; }
      var sents = result.paragraphs[b.i];
      for (var s = 0; s < sents.length; s++) {
        out.push('<p class="ms-sent">' + sentenceHtml(sents[s], 'edit') + '</p>');
        out.push(toneHtml(sents[s], sentNo));
        sentNo++;
      }
      var rs = (result.paraReasons && result.paraReasons[b.i]) || [];
      var cs = (result.paraCoach && result.paraCoach[b.i]) || [];
      if (rs.length || cs.length) {
        var li = '', cl = '';
        for (var k = 0; k < rs.length; k++) li += '<li>' + esc(rs[k]) + '</li>';
        for (var ck = 0; ck < cs.length; ck++) cl += '<li>' + esc(cs[ck]) + '</li>';
        out.push('<div class="why-block"><span class="why-t">왜 이렇게 바꿨는지</span><ul>' + li + '</ul>' +
          (cl ? '<div class="coach"><span class="coach-t">전달 코칭 메모</span><ul>' + cl + '</ul></div>' : '') + '</div>');
      }
    }
    return out.join('');
  }
  function tokenPlain(tok, mode) {
    var text = tok.t;
    if (tok.hint) {
      text = tok.t.slice(0, tok.hint.pos) + '(' + (tok.hint.guess ? '추정: ' : '') + tok.hint.read + ')' + tok.t.slice(tok.hint.pos);
      if (mode === 'edit' && tok.em) text = '**' + text + '**';
    } else if (mode === 'edit' && tok.em) {
      var tm = /[.,;:!?。？！…"'”’)\]]+$/.exec(tok.t);
      if (tm && tm.index > 0) text = '**' + tok.t.slice(0, tm.index) + '**' + tok.t.slice(tm.index);
      else text = '**' + tok.t + '**';
    }
    if (tok.ph) text += tok.ph.label;
    return text;
  }
  function sentencePlain(sent, mode) {
    var out = '', n = sent.tokens.length, by = {};
    for (var c = 0; c < sent.cuts.length; c++) by[sent.cuts[c].before] = sent.cuts[c];
    for (var i = 0; i < n; i++) {
      if (i > 0) out += by[i] ? (by[i].kind === 'long' ? ' (숨) // ' : ' / ') : ' ';
      out += tokenPlain(sent.tokens[i], mode);
    }
    return out + ' //';
  }
  function toPlain(result, mode) {
    var parts = [];
    var blocks = result.blocks || [];
    for (var bi = 0; bi < blocks.length; bi++) {
      var b = blocks[bi];
      if (b.type === 'cue') { if (mode === 'edit') parts.push(b.text); continue; }
      var sents = result.paragraphs[b.i], arr = [];
      for (var s = 0; s < sents.length; s++) arr.push(sentencePlain(sents[s], mode));
      parts.push(arr.join(' '));
    }
    return parts.join('\n\n');
  }
  function toDiffPlain(result) {
    var lines = [];
    for (var i = 0; i < result.changes.length; i++) {
      var c = result.changes[i];
      lines.push('[' + c.type + '] ' + c.from + ' → ' + c.to + ' (' + c.why + ')');
    }
    if (result.hints && result.hints.length) {
      lines.push('');
      lines.push('[숫자 읽기 힌트]');
      for (var h = 0; h < result.hints.length; h++) lines.push(result.hints[h].text + ' → ' + result.hints[h].read + (result.hints[h].guess ? ' (추정)' : ''));
    }
    if (!lines.length) lines.push('바뀐 곳이 없습니다.');
    return lines.join('\n');
  }

  /* ==========================================================================
     8) 파일 읽기 — .txt/.md (UTF-8·EUC-KR) · .docx (ZIP) · .hwpx (OWPML ZIP)
        · .hwp (한글 5.0 바이너리 · OLE2 CFB) — 모두 브라우저 안에서만 읽습니다
     ========================================================================== */
  function decodeTextBytes(buf) {
    var bytes = new Uint8Array(buf);
    if (bytes.length >= 3 && bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF) return new TextDecoder('utf-8').decode(buf.slice(3));
    if (bytes.length >= 2 && bytes[0] === 0xFF && bytes[1] === 0xFE) return new TextDecoder('utf-16le').decode(buf.slice(2));
    try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); }
    catch (e) {
      try { return new TextDecoder('euc-kr').decode(buf); }
      catch (e2) { return new TextDecoder('utf-8').decode(buf); }
    }
  }

  function docxXmlToText(xml) {
    var s = String(xml);
    s = s.replace(/<w:tab\b[^>]*\/>/g, '\t').replace(/<w:br\b[^>]*\/>/g, '\n').replace(/<\/w:p>/g, '\n');
    s = s.replace(/<[^>]+>/g, '');
    s = s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')
         .replace(/&#x([0-9a-fA-F]+);/g, function (m, h) { try { return String.fromCodePoint(parseInt(h, 16)); } catch (e) { return ''; } })
         .replace(/&#(\d+);/g, function (m, d) { try { return String.fromCodePoint(parseInt(d, 10)); } catch (e) { return ''; } });
    return s.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  }

  /* ---------- ZIP (중앙 디렉터리) — 지정한 항목만 꺼내 압축 해제 ---------- */
  function zipReadEntries(arrayBuffer, want) {
    return new Promise(function (resolve, reject) {
      try {
        if (typeof DecompressionStream === 'undefined') { reject(new Error('no-decompression')); return; }
        var u8 = new Uint8Array(arrayBuffer), dv = new DataView(arrayBuffer);
        var eocd = -1;
        for (var i = u8.length - 22; i >= Math.max(0, u8.length - 65558); i--) {
          if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
        }
        if (eocd < 0) { reject(new Error('not-zip')); return; }
        var count = dv.getUint16(eocd + 10, true);
        var p = dv.getUint32(eocd + 16, true);
        var jobs = [];
        for (var n = 0; n < count; n++) {
          if (p + 46 > u8.length || dv.getUint32(p, true) !== 0x02014b50) break;
          var method = dv.getUint16(p + 10, true);
          var csize = dv.getUint32(p + 20, true);
          var fnLen = dv.getUint16(p + 28, true), exLen = dv.getUint16(p + 30, true), cmLen = dv.getUint16(p + 32, true);
          var lho = dv.getUint32(p + 42, true);
          var fn = new TextDecoder('utf-8').decode(u8.subarray(p + 46, p + 46 + fnLen));
          if (want(fn)) jobs.push({ name: fn, method: method, csize: csize, lho: lho });
          p += 46 + fnLen + exLen + cmLen;
        }
        if (!jobs.length) { reject(new Error('no-entry')); return; }
        var out = {}, pending = jobs.length, failed = false;
        var fail = function (err) { if (!failed) { failed = true; reject(err); } };
        jobs.forEach(function (job) {
          var done = function (bytes) {
            if (failed) return;
            out[job.name] = bytes;
            pending -= 1;
            if (pending === 0) resolve(out);
          };
          try {
            if (job.lho + 30 > u8.length || dv.getUint32(job.lho, true) !== 0x04034b50) { fail(new Error('bad-local')); return; }
            var lfn = dv.getUint16(job.lho + 26, true), lex = dv.getUint16(job.lho + 28, true);
            var start = job.lho + 30 + lfn + lex;
            var comp = u8.subarray(start, start + job.csize);
            if (job.method === 0) { done(comp); return; }
            if (job.method !== 8) { fail(new Error('zip-method')); return; }
            var stream = new Blob([comp]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
            new Response(stream).arrayBuffer().then(function (ab) { done(new Uint8Array(ab)); }, fail);
          } catch (err) { fail(err); }
        });
      } catch (err) { reject(err); }
    });
  }

  function docxToText(arrayBuffer) {
    return zipReadEntries(arrayBuffer, function (name) { return name === 'word/document.xml'; })
      .then(function (files) { return docxXmlToText(new TextDecoder('utf-8').decode(files['word/document.xml'])); });
  }

  /* 추출한 글 정리 — 탭은 공백, 줄 끝 공백·빈 줄 정리 */
  function cleanExtractedText(s) {
    var t = String(s == null ? '' : s).replace(/\r\n?/g, '\n').replace(/\t/g, ' ')
      .replace(/[ ]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    if (!t) throw new Error('empty');
    return t;
  }

  /* ---------- .hwpx (OWPML) — Contents/sectionN.xml 의 <hp:p> · <hp:t> ---------- */
  function hwpxSectionXmlToText(xml) {
    var doc = new DOMParser().parseFromString(String(xml), 'application/xml');
    if (!doc || !doc.documentElement || doc.documentElement.nodeName === 'parsererror' || doc.getElementsByTagName('parsererror').length) throw new Error('bad-xml');
    var out = [];
    function local(el) { return el.localName || String(el.nodeName || '').replace(/^[^:]+:/, ''); }
    (function walk(node) {
      for (var c = node.firstChild; c; c = c.nextSibling) {
        if (c.nodeType !== 1) continue;
        var ln = local(c);
        if (ln === 't') { out.push(c.textContent || ''); continue; }
        if (ln === 'tab') { out.push('\t'); continue; }
        if (ln === 'lineBreak' || ln === 'br') { out.push('\n'); continue; }
        walk(c);
        if (ln === 'p') out.push('\n');
      }
    })(doc.documentElement);
    return out.join('');
  }

  function hwpxToText(arrayBuffer) {
    return zipReadEntries(arrayBuffer, function (name) { return /^Contents\/section\d+\.xml$/i.test(name); })
      .then(function (files) {
        var names = Object.keys(files).sort(function (a, b) {
          return parseInt(/(\d+)\.xml$/i.exec(a)[1], 10) - parseInt(/(\d+)\.xml$/i.exec(b)[1], 10);
        });
        var parts = [];
        for (var i = 0; i < names.length; i++) parts.push(hwpxSectionXmlToText(new TextDecoder('utf-8').decode(files[names[i]])));
        return cleanExtractedText(parts.join('\n'));
      });
  }

  /* ---------- .hwp (한글 5.0 바이너리) — OLE2 CFB 컨테이너 ---------- */
  function isCfb(u8) {
    if (u8.length < 512) return false;
    var sig = [0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1];
    for (var i = 0; i < 8; i++) if (u8[i] !== sig[i]) return false;
    return true;
  }

  function bytesConcat(chunks, size) {
    var total = 0, i;
    for (i = 0; i < chunks.length; i++) total += chunks[i].length;
    if (size == null || size > total) size = total;
    var out = new Uint8Array(size), off = 0;
    for (i = 0; i < chunks.length && off < size; i++) {
      var take = Math.min(chunks[i].length, size - off);
      out.set(chunks[i].subarray(0, take), off);
      off += take;
    }
    return out;
  }

  /* CFB 헤더 → FAT · 디렉터리 · 미니 FAT 을 거쳐 스트림 이름별 바이트를 돌려줍니다 */
  function cfbRead(u8) {
    if (!isCfb(u8)) throw new Error('not-cfb');
    var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    var secShift = dv.getUint16(30, true), miniShift = dv.getUint16(32, true);
    if (secShift < 7 || secShift > 16 || miniShift < 3 || miniShift > secShift) throw new Error('bad-cfb');
    var secSize = 1 << secShift, miniSize = 1 << miniShift;
    var numFat = dv.getUint32(44, true);
    var dirStart = dv.getUint32(48, true);
    var miniCutoff = dv.getUint32(56, true);
    var miniFatStart = dv.getUint32(60, true);
    var difatStart = dv.getUint32(68, true);
    var secPos = function (n) { return (n + 1) * secSize; };

    // DIFAT — FAT 섹터 목록: 헤더 앞 109개 + 추가 DIFAT 섹터 체인
    var fatSectors = [];
    for (var i = 0; i < 109; i++) fatSectors.push(dv.getUint32(76 + i * 4, true));
    var nx = difatStart, guard = 0;
    while (nx < 0xFFFFFFFA && guard++ < 1000) {
      var doff = secPos(nx);
      if (doff + secSize > u8.length) break;
      var per = secSize / 4 - 1;
      for (var j = 0; j < per; j++) fatSectors.push(dv.getUint32(doff + j * 4, true));
      nx = dv.getUint32(doff + secSize - 4, true);
    }
    // FAT
    var fat = [];
    for (var f = 0; f < numFat && f < fatSectors.length; f++) {
      var fs = fatSectors[f];
      if (fs >= 0xFFFFFFFA) continue;
      var foff = secPos(fs);
      if (foff + secSize > u8.length) continue;
      for (var k = 0; k < secSize / 4; k++) fat.push(dv.getUint32(foff + k * 4, true));
    }
    var chain = function (start, table) {
      var list = [], n = start, g = 0;
      while (n < 0xFFFFFFFA && n < table.length && g++ < 1048576) { list.push(n); n = table[n]; }
      return list;
    };
    var readFatStream = function (start, size) {
      var list = chain(start, fat), chunks = [];
      for (var q = 0; q < list.length; q++) {
        var o = secPos(list[q]);
        if (o >= u8.length) break;
        chunks.push(u8.subarray(o, Math.min(o + secSize, u8.length)));
      }
      return bytesConcat(chunks, size);
    };

    // 디렉터리 엔트리 (128바이트씩)
    var dir = readFatStream(dirStart);
    var utf16 = new TextDecoder('utf-16le');
    var entries = [];
    for (var e = 0; e + 128 <= dir.length; e += 128) {
      var edv = new DataView(dir.buffer, dir.byteOffset + e, 128);
      var nlen = edv.getUint16(64, true);
      var name = nlen >= 2 ? utf16.decode(dir.subarray(e, e + Math.min(64, nlen - 2))) : '';
      entries.push({
        name: name, type: dir[e + 66],
        left: edv.getUint32(68, true), right: edv.getUint32(72, true), child: edv.getUint32(76, true),
        start: edv.getUint32(116, true), size: edv.getUint32(120, true) + edv.getUint32(124, true) * 4294967296
      });
    }
    var root = null;
    for (var r = 0; r < entries.length; r++) if (entries[r].type === 5) { root = entries[r]; break; }
    if (!root) throw new Error('bad-cfb');

    // 미니 스트림(작은 스트림 저장소) + 미니 FAT
    var miniStream = root.size ? readFatStream(root.start, root.size) : new Uint8Array(0);
    var miniFat = [];
    var miniList = chain(miniFatStart, fat);
    for (var m = 0; m < miniList.length; m++) {
      var mo = secPos(miniList[m]);
      if (mo + secSize > u8.length) continue;
      for (var k2 = 0; k2 < secSize / 4; k2++) miniFat.push(dv.getUint32(mo + k2 * 4, true));
    }
    var readMini = function (start, size) {
      var list = chain(start, miniFat), chunks = [];
      for (var q2 = 0; q2 < list.length; q2++) {
        var o2 = list[q2] * miniSize;
        if (o2 >= miniStream.length) break;
        chunks.push(miniStream.subarray(o2, Math.min(o2 + miniSize, miniStream.length)));
      }
      return bytesConcat(chunks, size);
    };
    var readEntry = function (en) {
      if (en.size < miniCutoff) return readMini(en.start, en.size);
      return readFatStream(en.start, en.size);
    };

    // 디렉터리 트리 순회 → 'BodyText/Section0' 같은 경로 이름으로 스트림 수집
    var streams = {};
    var seen = new Uint8Array(entries.length);
    (function walk(idx, prefix, depth) {
      if (idx >= entries.length || seen[idx] || depth > 64) return;
      seen[idx] = 1;
      var en = entries[idx];
      if (en.left !== 0xFFFFFFFF) walk(en.left, prefix, depth + 1);
      if (en.type === 1 && en.name) walk(en.child, prefix + en.name + '/', depth + 1);
      else if (en.type === 2) streams[prefix + en.name] = readEntry(en);
      if (en.right !== 0xFFFFFFFF) walk(en.right, prefix, depth + 1);
    })(root.child, '', 0);
    return streams;
  }

  /* HWPTAG_PARA_TEXT(67) 레코드의 UTF-16LE 단위열 → 글자
     · 0x000D 문단 끝 · 0x000A 줄 나누기 → 줄바꿈, 0x0009 탭 → 공백
     · 그 밖의 제어문자는 [코드 + 정보 6단위 + 코드] 16바이트 블록(탭 블록도 같은 길이) → 통째로 건너뜀 */
  function hwpParaTextToText(bytes) {
    var n = Math.floor(bytes.length / 2), out = [], i = 0;
    var unit = function (k) { return bytes[k * 2] | (bytes[k * 2 + 1] << 8); };
    while (i < n) {
      var u = unit(i);
      if (u === 0x0D || u === 0x0A) { out.push('\n'); i += 1; continue; }
      if (u === 0x00) { i += 1; continue; }
      if (u === 0x09) {
        if (i + 7 < n && unit(i + 7) === 0x09 && unit(i + 4) === 0 && unit(i + 5) === 0 && unit(i + 6) === 0) i += 8;
        else i += 1;
        out.push(' ');
        continue;
      }
      if (u < 0x20) {
        i += (i + 7 < n && unit(i + 7) === u) ? 8 : 1;
        continue;
      }
      out.push(String.fromCharCode(u)); i += 1;
    }
    return out.join('');
  }

  /* 본문 섹션 스트림 → 레코드 순회 (tagID 10bit · level 10bit · size 12bit, size=0xFFF면 다음 4바이트가 실제 크기) */
  function hwpSectionToText(raw) {
    var dv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
    var pos = 0, len = raw.length, out = [], guard = 0;
    while (pos + 4 <= len && guard++ < 2000000) {
      var h = dv.getUint32(pos, true); pos += 4;
      var tag = h & 0x3FF, size = (h >>> 20) & 0xFFF;
      if (size === 0xFFF) {
        if (pos + 4 > len) break;
        size = dv.getUint32(pos, true); pos += 4;
      }
      if (pos + size > len) break;
      if (tag === 67) { // HWPTAG_PARA_TEXT
        try { out.push(hwpParaTextToText(raw.subarray(pos, pos + size))); } catch (err) { /* 깨진 레코드는 건너뜀 */ }
      }
      pos += size;
    }
    return out.join('');
  }

  function inflateStrict(bytes, format) {
    return new Promise(function (resolve, reject) {
      try {
        if (typeof DecompressionStream === 'undefined') { reject(new Error('no-decompression')); return; }
        var stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream(format));
        new Response(stream).arrayBuffer().then(function (ab) { resolve(new Uint8Array(ab)); }, reject);
      } catch (err) { reject(err); }
    });
  }

  /* DecompressionStream 이 스트림 끝의 꼬리 때문에 오류를 내도 이미 풀린 데이터가 있으면 그만큼 살립니다 */
  function inflateLenient(bytes, format) {
    return new Promise(function (resolve, reject) {
      try {
        if (typeof DecompressionStream === 'undefined') { reject(new Error('no-decompression')); return; }
        var ds = new DecompressionStream(format);
        var writer = ds.writable.getWriter(), reader = ds.readable.getReader();
        var parts = [], total = 0;
        var failed = function () { if (total) resolve(bytesConcat(parts)); else reject(new Error('inflate-failed')); };
        var step = function (res) {
          if (res.done) { resolve(bytesConcat(parts)); return; }
          parts.push(new Uint8Array(res.value)); total += res.value.length;
          reader.read().then(step, failed);
        };
        reader.read().then(step, failed);
        try { writer.write(bytes).catch(function () {}); } catch (e) {}
        try { writer.close().catch(function () {}); } catch (e2) {}
      } catch (err) { reject(err); }
    });
  }

  /* 한글 5.0 압축 스트림은 deflate 끝에 8바이트 꼬리(해시)가 붙는 경우가 대부분 —
     그대로 풀어 보고, 실패하면 꼬리를 잘라 재시도, 그래도 안 되면 풀린 만큼만 살립니다. */
  function inflateBytes(bytes, format) {
    return inflateStrict(bytes, format).catch(function (err) {
      if (err && err.message === 'no-decompression') throw err;
      if (bytes.length > 8) {
        return inflateStrict(bytes.subarray(0, bytes.length - 8), format).catch(function () { return inflateLenient(bytes, format); });
      }
      return inflateLenient(bytes, format);
    });
  }

  /* .hwp → { text, preview }. 실패 코드: not-hwp · old-hwp · password · distribution · drm · empty */
  function hwpExtract(arrayBuffer) {
    return new Promise(function (resolve, reject) {
      try {
        var u8 = new Uint8Array(arrayBuffer);
        if (!isCfb(u8)) { reject(new Error('not-hwp')); return; }
        var streams = cfbRead(u8);
        var fh = streams['FileHeader'];
        if (!fh || fh.length < 40) { reject(new Error('not-hwp')); return; }
        var sig = '';
        for (var i = 0; i < 32 && fh[i]; i++) sig += String.fromCharCode(fh[i]);
        if (sig.indexOf('HWP Document File') !== 0) { reject(new Error('not-hwp')); return; }
        var fdv = new DataView(fh.buffer, fh.byteOffset, fh.byteLength);
        var version = fdv.getUint32(32, true), props = fdv.getUint32(36, true);
        if (((version >>> 24) & 0xFF) < 5) { reject(new Error('old-hwp')); return; }
        if (props & 2) { reject(new Error('password')); return; }
        if (props & 4) { reject(new Error('distribution')); return; }
        if (props & 16) { reject(new Error('drm')); return; }
        var compressed = !!(props & 1);
        var names = [];
        for (var key in streams) {
          if (Object.prototype.hasOwnProperty.call(streams, key) && /^BodyText\/Section\d+$/i.test(key)) names.push(key);
        }
        names.sort(function (a, b) { return parseInt(/(\d+)$/.exec(a)[1], 10) - parseInt(/(\d+)$/.exec(b)[1], 10); });
        var jobs = names.map(function (name) {
          var raw = streams[name];
          // 한글 본문 스트림은 보통 zlib 헤더 없는 raw deflate — 실패하면 zlib(deflate)로 한 번 더
          var step = compressed
            ? inflateBytes(raw, 'deflate-raw').catch(function () { return inflateBytes(raw, 'deflate'); })
            : Promise.resolve(raw);
          return step.then(function (bytes) {
            try { return hwpSectionToText(bytes); } catch (err) { return ''; }
          }, function () { return ''; });
        });
        Promise.all(jobs).then(function (parts) {
          var txt = '';
          try { txt = cleanExtractedText(parts.join('')); } catch (err) { txt = ''; }
          if (txt) { resolve({ text: txt, preview: false }); return; }
          // 보조책 — 미리보기 텍스트 스트림(PrvText, UTF-16LE)
          var pv = streams['PrvText'];
          if (pv && pv.length) {
            var prev = new TextDecoder('utf-16le').decode(pv).replace(/\u0000/g, '').replace(/\r\n?/g, '\n')
              .replace(/\n{3,}/g, '\n\n').trim();
            if (prev) { resolve({ text: prev, preview: true }); return; }
          }
          reject(new Error('empty'));
        });
      } catch (err) { reject(err); }
    });
  }

  function hwpToText(arrayBuffer) {
    return hwpExtract(arrayBuffer).then(function (r) { return r.text; });
  }

  /* ==========================================================================
     9) 예시 원고 — AI가 써 준 듯한 문어체 발표 원고 (가공 예시)
     ========================================================================== */
  var SAMPLE = [
    '최근 인공지능 기술의 급격한 발전은 우리 사회 전반에 걸쳐 큰 변화를 불러일으키고 있으며, 특히 공공 기관의 행정 서비스 분야에서 그 영향력이 더욱 두드러지게 나타나고 있습니다.',
    '정부는 금일 발표한 정책 자료를 통해 향후 3년간 총 1,400억 원의 예산을 투입하여 디지털 행정 혁신을 추진하겠다고 밝혔습니다.',
    '따라서 각 부처는 이와 같은 변화에 대응하기 위한 구체적인 실행 계획을 마련해야 하며, 무엇보다도 국민의 눈높이에서 실질적인 체감도를 높이는 것이 중요합니다.'
  ].join(' ') + '\n\n' + [
    '아울러 데이터를 투명하게 공개함으로써 국민의 신뢰를 높이고, 의사 결정 과정에 있어서도 실질적인 참여를 확대해야 합니다.',
    '그럼에도 불구하고 일부에서는 여전히 개인정보 보호와 일자리 감소에 대한 우려가 제기되고 있습니다, 그러나 정부는 다음 달부터 구체적인 보완 대책을 마련해 시행하겠다고 밝혔습니다.',
    '하지만 일부 전문가들은 이러한 변화가 매우 빠르게 진행되고 있다고 지적했습니다.',
    '현재 시범 운영 중인 이 서비스는 2027년 정식 출시를 앞두고 있으며, 이용자의 87.4%가 만족한다고 응답해 연간 2.3%의 비용 절감과 1,400명의 일자리 창출 효과가 기대됩니다.'
  ].join(' ');

  /* ---- 레거시 엔진 공개 API (script-edit v3 폴백·파일 파서용) ---- */
  global.SELegacy = {
    version: '6264ce7',
    analyze: analyze,
    MODES: MODES,
    SAMPLE: SAMPLE,
    properKind: properKind,
    stripTailPunct: stripTailPunct,
    decodeTextBytes: decodeTextBytes,
    docxToText: docxToText,
    hwpxToText: hwpxToText,
    hwpToText: hwpToText
  };
})(window);
