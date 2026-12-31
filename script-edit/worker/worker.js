/* ==========================================================================
   이은스피치랩 · 아나운서 대본 첨삭 — Cloudflare Worker API (v3.1 · 2026-12-31)
   라우트
     POST /api/edit         {text, tone, tier, code}
         → basic   : {ok, editedText, coachComment}
         → premium : {ok, editedText, diagnosis[9], totalScore, maxScore:90, sticker,
                      elementTable[], reasons, questions[], replacements[], coachComment}
     POST /api/verify-code  {code} → {ok:true, type, exp?} | {ok:false, message}
     POST /api/apply        {name, contact, kind, memo} → {ok:true} (KV) | {ok:false, fallbackMailto}
     GET  /                 → 상태 확인

   AI (무료 등급만 — 카드 없음, 자동 과금 없음)
     · 기본: Workers AI 바인딩 env.AI  (무료 10,000 뉴런/일)   env.AI_PROVIDER=http-ai(기본)
     · 선택: Gemini 무료 등급 env.GEMINI_API_KEY (Flash-Lite 15 RPM / 500 RPD)
             → wrangler.toml [vars] AI_PROVIDER = "gemini", MODEL = "gemini-2.5-flash-lite"
     · 모델명은 env.MODEL 로 바꾼다.
   강사 코드
     · VOICE777 (비상용) · ESL1.<payload>.<서명> 라이선스 키(shared/trial-gate.js 와 같은 공개키)
   ========================================================================== */

import { buildMessages, buildAnalysisMessages, PROMPT_VERSION, TONES, CRITERIA } from "./prompt.js";

const VERSION = "3.3.0";
const INSTRUCTOR_CODE = "VOICE777";
const LICENSE_PREFIX = "ESL1";
/* shared/trial-gate.js 의 LICENSE_PUB_JWK 와 같은 공개키 (서명 검증 전용) */
const LICENSE_PUB_JWK = {
  kty: "EC", crv: "P-256",
  x: "jw7yYcF5SKNr5SWHwW7we94XTTK6NrH143-XipldGCE",
  y: "YbwAa4WFIT8uONQOcM0fK1yb1oT1um5CwCKa94CjI6A"
};
const DEFAULT_MODEL_WORKERS_AI = "@cf/google/gemma-4-26b-a4b-it";
const DEFAULT_MODEL_GEMINI = "gemini-2.5-flash-lite";
const DEFAULT_ORIGINS = "https://eeunspeech.github.io,http://localhost:8000,http://127.0.0.1:8000";
/* 단계별 원고 글자 수 상한 — 4단계 VIP 는 글자 수 제한 없음(안전 상한 20,000자). */
const STAGE_LIMITS = { 1: 400, 2: 1000, 3: 3000, 4: 20000 };
const STAGE_LIMIT_LABELS = { 1: "400", 2: "1,000", 3: "3,000" };

class ApiError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

/* ---------------- CORS ---------------- */
function pickOrigin(request, env) {
  const origin = request.headers.get("Origin") || "";
  const list = String(env.ALLOWED_ORIGINS || DEFAULT_ORIGINS).split(",").map(s => s.trim()).filter(Boolean);
  if (!origin) return list[0] || "*";
  if (list.includes("*") || list.includes(origin)) return origin;
  /* GitHub Pages 미리보기(github.io 하위)는 허용 */
  try { if (/^https:\/\/[a-z0-9-]+\.github\.io$/i.test(new URL(origin).origin)) return origin; } catch (e) {}
  /* 로컬 미리보기(localhost·127.0.0.1, 포트 무관)는 허용 */
  try { if (/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(new URL(origin).origin)) return origin; } catch (e) {}
  return list[0] || "*";
}
function corsHeaders(origin) {
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin"
  };
}
function json(data, status, origin, extra) {
  return new Response(JSON.stringify(data), {
    status: status || 200,
    headers: Object.assign({ "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" }, corsHeaders(origin), extra || {})
  });
}

/* ---------------- 유틸 ---------------- */
function asText(v) {
  if (v == null) return "";
  if (Array.isArray(v)) return v.map(x => (typeof x === "string" ? x : JSON.stringify(x))).join("\n");
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}
function clampInt(n, lo, hi) {
  const x = Math.round(Number(n));
  if (!isFinite(x)) return lo;
  return Math.max(lo, Math.min(hi, x));
}
function b64uToBytes(str) {
  const t = String(str).replace(/-/g, "+").replace(/_/g, "/") + "===".slice((String(str).length + 3) % 4);
  const bin = atob(t);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function utf8Decode(bytes) { return new TextDecoder("utf-8").decode(bytes); }

/* ---------------- 강사 코드 · 라이선스 ---------------- */
async function verifyLicense(rawKey) {
  const key = String(rawKey || "").replace(/\s+/g, "");
  const parts = key.split(".");
  if (parts.length !== 3 || parts[0].toUpperCase() !== LICENSE_PREFIX) return { ok: false, reason: "format" };
  let pbytes, sig;
  try { pbytes = b64uToBytes(parts[1]); sig = b64uToBytes(parts[2]); } catch (e) { return { ok: false, reason: "format" }; }
  if (!pbytes.length || sig.length !== 64) return { ok: false, reason: "format" };
  try {
    const k = await crypto.subtle.importKey("jwk", LICENSE_PUB_JWK, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    const ok = await crypto.subtle.verify({ name: "ECDSA", hash: { name: "SHA-256" } }, k, sig, pbytes);
    if (!ok) return { ok: false, reason: "signature" };
    const p = utf8Decode(pbytes).split("|");
    if (p.length !== 3 || p[0] !== "1" || !/^[A-Z0-9]{4,12}$/.test(p[1]) || !/^\d{8}$/.test(p[2])) return { ok: false, reason: "format" };
    const y = +p[2].slice(0, 4), m = +p[2].slice(4, 6), d = +p[2].slice(6, 8);
    const expMs = Date.UTC(y, m - 1, d, 14, 59, 59);   /* 만료일 당일 23:59:59 KST */
    if (!(expMs > 0)) return { ok: false, reason: "format" };
    if (Date.now() > expMs) return { ok: false, reason: "expired", id: p[1], exp: p[2] };
    return { ok: true, id: p[1], exp: p[2] };
  } catch (e) { return { ok: false, reason: "error" }; }
}
async function checkCode(raw) {
  const clean = String(raw || "").replace(/\s+/g, "").toUpperCase();
  if (!clean) return { ok: false, message: "강사 코드를 입력해 주세요." };
  if (clean === INSTRUCTOR_CODE) return { ok: true, type: "instructor" };
  if (clean.indexOf(LICENSE_PREFIX + ".") === 0) {
    const r = await verifyLicense(raw);
    if (r.ok) return { ok: true, type: "license", id: r.id, exp: r.exp };
    if (r.reason === "expired") return { ok: false, message: "만료된 라이선스예요 (" + r.exp + "). 새 키를 입력해 주세요." };
    if (r.reason === "signature") return { ok: false, message: "라이선스 서명이 올바르지 않습니다." };
    return { ok: false, message: "라이선스 키 형식을 확인해 주세요." };
  }
  return { ok: false, message: "코드가 올바르지 않습니다." };
}

/* ---------------- AI 어댑터 2개 ---------------- */
function pickProvider(env) {
  const p = String(env.AI_PROVIDER || "").trim().toLowerCase();
  if (p === "gemini") return "gemini";
  if (p === "workers-ai" || p === "workers_ai" || p === "ai") return "workers-ai";
  if (env.GEMINI_API_KEY && !env.AI) return "gemini";
  return "workers-ai";
}
async function fetchWithTimeout(url, options, ms) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms || 55000);
  try { return await fetch(url, Object.assign({}, options, { signal: ctrl.signal })); }
  finally { clearTimeout(timer); }
}
async function callWorkersAI(env, messages, maxTokens) {
  if (!env.AI || typeof env.AI.run !== "function") {
    throw new ApiError(503, "AI 바인딩(env.AI)이 연결되지 않았습니다. wrangler.toml 의 [ai] binding = \"AI\" 를 확인해 주세요.");
  }
  const model = env.MODEL || DEFAULT_MODEL_WORKERS_AI;
  let out;
  const aiOpts = { messages, max_tokens: maxTokens, temperature: Number(env.TEMPERATURE || 0.2) };
  /* Gemini 계열 추론 모델은 기본으로 생각(thinking)부터 하느라 답이 잘린다 → 끈다 */
  if (/gemma-4/i.test(model)) aiOpts.chat_template_kwargs = { enable_thinking: false };
  try {
    out = await env.AI.run(model, aiOpts);
  } catch (e) {
    throw mapAiError(e);
  }
  if (typeof out === "string") return out;
  if (out && typeof out.response === "string") return out.response;
  if (out && out.choices && out.choices[0] && out.choices[0].message) return out.choices[0].message.content || "";
  if (out && out.result && typeof out.result.response === "string") return out.result.response;
  return JSON.stringify(out || "");
}
async function callGemini(env, messages, maxTokens) {
  if (!env.GEMINI_API_KEY) throw new ApiError(503, "GEMINI_API_KEY 가 설정되지 않았습니다. wrangler secret put GEMINI_API_KEY 로 넣어 주세요.");
  const model = env.MODEL || DEFAULT_MODEL_GEMINI;
  const sys = messages.filter(m => m.role === "system").map(m => m.content).join("\n");
  const usr = messages.filter(m => m.role !== "system").map(m => m.content).join("\n");
  const url = "https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(model) + ":generateContent?key=" + encodeURIComponent(env.GEMINI_API_KEY);
  const body = {
    system_instruction: { parts: [{ text: sys }] },
    contents: [{ role: "user", parts: [{ text: usr }] }],
    generationConfig: { temperature: Number(env.TEMPERATURE || 0.2), maxOutputTokens: maxTokens, responseMimeType: "application/json" }
  };
  let r;
  try { r = await fetchWithTimeout(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }, 55000); }
  catch (e) { throw new ApiError(502, "Gemini 서버에 연결하지 못했습니다. 잠시 후 다시 시도해 주세요."); }
  if (!r.ok) {
    let msg = "";
    try { const j = await r.json(); msg = (j.error && j.error.message) || ""; } catch (e) {}
    if (r.status === 429) throw new ApiError(429, "오늘 무료 AI 한도를 넘었습니다. 잠시 후 다시 시도해 주세요.");
    throw new ApiError(502, "Gemini 오류 (" + r.status + ")" + (msg ? ": " + msg.slice(0, 120) : ""));
  }
  const j = await r.json();
  const parts = (((j.candidates || [])[0] || {}).content || {}).parts || [];
  return parts.map(p => p.text || "").join("");
}
function mapAiError(e) {
  const s = String((e && e.message) || e || "");
  /* Workers AI 무료 하루 한도 소진(4006: daily free allocation of 10,000 neurons) — 한국 시간 매일 09:00 에 초기화된다 */
  if (/4006|neurons?\b|allocation|daily free/i.test(s)) return new ApiError(429, "오늘 무료 AI 한도를 넘었습니다. 무료 한도는 매일 오전 9시(한국 시간)에 다시 채워집니다.");
  if (/429|rate|limit|quota|exceed/i.test(s)) return new ApiError(429, "오늘 무료 AI 한도를 넘었습니다. 잠시 후 다시 시도해 주세요.");
  return new ApiError(502, "AI 서버가 응답하지 않았습니다. 잠시 후 다시 시도해 주세요.");
}
async function callAI(env, messages, maxTokens) {
  const provider = pickProvider(env);
  if (provider === "gemini") return callGemini(env, messages, maxTokens);
  return callWorkersAI(env, messages, maxTokens);
}
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* 모델이 가끔 문자열 안에 줄바꿈(제어문자)을 그대로 넣거나 \' 같은 잘못된 이스케이프를 낸다.
   JSON.parse 가 그대로 거부하는 부분만 최소한으로 고친다. */
function repairJsonText(s) {
  let out = "", inStr = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (!inStr) { if (ch === '"') inStr = true; out += ch; continue; }
    if (ch === '"') {
      let j = i + 1;
      while (j < s.length && /\s/.test(s[j])) j++;
      const nx = s[j];
      if (nx === undefined || nx === "," || nx === ":" || nx === "}" || nx === "]") { inStr = false; out += ch; }
      else out += '\\"';
      continue;
    }
    if (ch === "\\") {
      const nx = s[i + 1];
      if (nx === undefined) { out += "\\\\"; continue; }
      if (nx === '"' || nx === "\\" || nx === "/" || nx === "b" || nx === "f" || nx === "n" || nx === "r" || nx === "t" || nx === "u") { out += ch + nx; i++; continue; }
      if (nx === "'") { out += "'"; i++; continue; }
      out += nx; i++; continue;   /* 잘못된 이스케이프 — 백슬래시만 버린다 */
    }
    if (ch === "\n") { out += "\\n"; continue; }
    if (ch === "\r") { out += "\\r"; continue; }
    if (ch === "\t") { out += "\\t"; continue; }
    out += ch;
  }
  return out;
}

/* ---------------- 모델 응답 JSON 파싱 · 정규화 ---------------- */
function parseModelJson(raw) {
  let s = String(raw || "").trim();
  if (!s) throw new ApiError(502, "AI가 빈 응답을 보냈습니다. 다시 시도해 주세요.");
  s = s.replace(/^```(?:json)?\s*/i, "").replace(/\s*```\s*$/i, "").trim();
  const a = s.indexOf("{"), b = s.lastIndexOf("}");
  if (a < 0 || b <= a) throw new ApiError(502, "AI 응답을 해석하지 못했습니다. 다시 시도해 주세요.");
  s = s.slice(a, b + 1);
  try { return JSON.parse(s); }
  catch (e) {
    /* 흔한 깨짐: 문자열 안의 그대로 들어온 줄바꿈(제어문자) · \' 같은 잘못된 이스케이프 · 후행 쉼표 */
    try { return JSON.parse(repairJsonText(s).replace(/,\s*([}\]])/g, "$1")); }
    catch (e2) {
      try { return JSON.parse(repairJsonText(s).replace(/,\s*([}\]])/g, "$1").replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "")); }
      catch (e3) { throw new ApiError(502, "AI 응답(JSON)을 해석하지 못했습니다. 다시 시도해 주세요."); }
    }
  }
}
function normalizeDiagnosis(list) {
  const src = Array.isArray(list) ? list : [];
  const out = [];
  for (let i = 0; i < CRITERIA.length; i++) {
    let hit = null;
    for (const x of src) {
      if (x && typeof x === "object" && String(x.name || "").replace(/\s+/g, "") === CRITERIA[i].replace(/\s+/g, "")) { hit = x; break; }
    }
    if (!hit && src[i] && typeof src[i] === "object") hit = src[i];   /* 이름이 조금 달라도 순서대로 */
    out.push({
      name: CRITERIA[i],
      score: hit ? clampInt(hit.score, 0, 10) : 0,
      comment: hit ? asText(hit.comment || hit.reason || "") : "이 기준의 진단이 AI 응답에 없었습니다."
    });
  }
  return out;
}
function normalizeEditResult(parsed, tier) {
  if (!parsed || typeof parsed !== "object") throw new ApiError(502, "AI 응답 형식이 올바르지 않습니다.");
  const editedText = typeof parsed.editedText === "string" ? parsed.editedText.trim() : "";
  if (!editedText) throw new ApiError(502, "AI 응답에 첨삭 대본(editedText)이 없습니다. 다시 시도해 주세요.");
  if (tier !== "premium") {
    return { ok: true, editedText, coachComment: asText(parsed.coachComment || "") };
  }
  const diagnosis = normalizeDiagnosis(parsed.diagnosis);
  const totalScore = diagnosis.reduce((n, x) => n + x.score, 0);
  const elementTable = (Array.isArray(parsed.elementTable) ? parsed.elementTable : [])
    .filter(r => r && typeof r === "object")
    .map(r => ({ section: asText(r.section), keyword: asText(r.keyword), tone: asText(r.tone), tempo: asText(r.tempo) }))
    .slice(0, 40);
  const questions = (Array.isArray(parsed.questions) ? parsed.questions : []).map(asText).filter(Boolean).slice(0, 4);
  const seen = {};
  const replacements = (Array.isArray(parsed.replacements) ? parsed.replacements : [])
    .filter(r => r && typeof r === "object" && r.from != null && r.to != null && String(r.from) !== String(r.to))
    .filter(r => { const k = String(r.from) + "→" + String(r.to); if (seen[k]) return false; seen[k] = 1; return true; })
    .slice(0, 30)
    .map(r => ({ from: asText(r.from), to: asText(r.to) }));
  return {
    ok: true,
    editedText,
    diagnosis,
    totalScore,
    maxScore: 90,
    sticker: asText(parsed.sticker || ""),
    elementTable,
    reasons: asText(parsed.reasons || ""),
    questions,
    replacements,
    coachComment: asText(parsed.coachComment || "")
  };
}

/* ---------------- 긴 원고 분할 · 원문 보존 검증 ---------------- */
/* 구간 헤더([...]) · 부 표기(1부 / 2부 / 클로징 …) · 화자 표기 줄 앞에서 자른다.
   지시 박스([감정 / 어조 / 템포])는 '/'가 들어 있어 경계로 보지 않는다(헤더와 붙어 있게). */
const HEADER_LINE_RE = /^\s*(?:\[[^\]\/\n]{1,60}\]|[\[【]?\s*(?:오프닝|클로징|마무리|인사말|개회|폐회|1부|2부|3부|4부|5부|제\s*\d+\s*부|PART\s*\d+)[^\]\n]{0,40}|(?:남|여|남자|여자|남\s*[,·]\s*[녀여]|MC|사회자|진행자|아나운서|해설)\s*[:：])/i;

function sentenceRanges(str) {
  const out = [];
  let start = 0;
  const re = /[.!?。？！…]+[\s\n]+/g;
  let m;
  while ((m = re.exec(str))) {
    const end = m.index + m[0].length;
    out.push([start, end]);
    start = end;
  }
  if (start < str.length) out.push([start, str.length]);
  return out;
}

/* 원문을 문단·헤더·화자 경계에서 maxLen 이하 구간으로 나눈다. 이어 붙이면 원문 그대로. */
function splitIntoChunks(text, maxLen) {
  const MAX = Math.max(300, Math.round(Number(maxLen) || 1600));
  const src = String(text).replace(/\r\n?/g, "\n");
  if (src.length <= MAX) return [src.trim()];
  const lines = src.split("\n");
  const bounds = [0];
  let pos = 0;
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];
    if (i > 0 && ln.trim() && HEADER_LINE_RE.test(ln)) bounds.push(pos);
    pos += ln.length + 1;
  }
  const ranges = [];
  for (let k = 0; k < bounds.length; k++) {
    const s = bounds[k], e = k + 1 < bounds.length ? bounds[k + 1] : src.length;
    if (e > s) ranges.push([s, e]);
  }
  const units = [];
  for (const [s, e] of ranges) {
    if (e - s <= MAX) { units.push([s, e]); continue; }
    const piece = src.slice(s, e);
    for (const [a, b] of sentenceRanges(piece)) {
      if (b - a <= MAX) { units.push([s + a, s + b]); continue; }
      let cur = s + a;
      while (cur < s + b) {
        let cut = Math.min(cur + MAX, s + b);
        if (cut < s + b) {
          const at = Math.max(piece.lastIndexOf(" ", cut - s), piece.lastIndexOf("\n", cut - s));
          if (at > (cur - s) + MAX * 0.5) cut = s + at + 1;
        }
        units.push([cur, cut]);
        cur = cut;
      }
    }
  }
  const chunks = [];
  let cur = null;
  for (const [s, e] of units) {
    if (cur && e - cur[0] <= MAX) cur[1] = e;
    else { if (cur) chunks.push(cur); cur = [s, e]; }
  }
  if (cur) chunks.push(cur);
  /* 마지막 구간이 너무 짧으면 앞 구간에 붙인다(합쳐도 MAX의 1.3배 이내일 때만) */
  if (chunks.length > 1) {
    const a = chunks[chunks.length - 2], b = chunks[chunks.length - 1];
    if ((b[1] - b[0]) < MAX * 0.45 && (b[1] - a[0]) <= MAX * 1.3) { a[1] = b[1]; chunks.pop(); }
  }
  return chunks.map(r => src.slice(r[0], r[1]).trim()).filter(Boolean);
}

function coverageNorm(s) {
  /* 마킹 기호·문장부호·괄호만 걷어 낸다 — 구간 헤더([1부 …]) · 지시 박스 · 표준발음 괄호의 글자는 남긴다 */
  return String(s || "").replace(/[^0-9A-Za-z\uAC00-\uD7A3]/g, "").toLowerCase();
}

/* 포함률 기준 — 환경 변수로 조정 가능(기본: 전체 0.86 · 4분위 0.62 · 길이 비율 0.82~1.5) */
function covLimits(env) {
  const num = (v, d) => (v != null && v !== "" && isFinite(Number(v)) ? Number(v) : d);
  return {
    minRecall: num(env && env.COV_RECALL, 0.86),
    minQuarter: num(env && env.COV_QUARTER, 0.62),
    minRatio: num(env && env.COV_MIN_RATIO, 0.82),
    maxRatio: num(env && env.COV_MAX_RATIO, 1.5)
  };
}

/* 첨삭본이 원문을 얼마나 그대로 담았는지 — 마킹만 빼고 4글자 조각 포함률(앞/중간/뒤 균등)과 길이 비율 */
function checkCoverage(original, editedText, lim) {
  const L = lim || { minRecall: 0.86, minQuarter: 0.62, minRatio: 0.82, maxRatio: 1.5 };
  const o = coverageNorm(original), e = coverageNorm(editedText);
  const ratio = e.length / Math.max(1, o.length);
  if (o.length < 120) return { ok: true, recall: 1, minQuarter: 1, ratio: Math.round(ratio * 1000) / 1000, skipped: true };
  if (!e.length) return { ok: false, recall: 0, minQuarter: 0, ratio: 0 };
  const eg = new Set();
  for (let i = 0; i + 4 <= e.length; i++) eg.add(e.slice(i, i + 4));
  const g = [];
  for (let i = 0; i + 4 <= o.length; i++) g.push(o.slice(i, i + 4));
  const q = Math.max(1, Math.floor(g.length / 4));
  const qN = [0, 0, 0, 0], qHit = [0, 0, 0, 0];
  for (let i = 0; i < g.length; i++) {
    const k = Math.min(3, Math.floor(i / q));
    qN[k]++;
    if (eg.has(g[i])) qHit[k]++;
  }
  let hit = 0; for (let k = 0; k < 4; k++) hit += qHit[k];
  const recall = hit / g.length;
  const minQuarter = Math.min.apply(null, [0, 1, 2, 3].map(k => qHit[k] / Math.max(1, qN[k])));
  const OMIT = /(중략|생략|이하\s*동일|동일\s*패턴|반복\s*생략|반복됨|\.\.\.\s*반복|⋯)/;
  const omitMarker = OMIT.test(String(editedText)) && !OMIT.test(String(original));
  /* 짧은 원고일수록 구어체 다듬기가 차지하는 비율이 커서 포함률이 조금 낮게 나온다(실측 400자 0.84~0.90 · 760자 0.88 · 1,800자 구간 0.95~0.98).
     그래서 기준을 길이에 따라 낮춘다: 1,200자 이상 100% · 600~1,199자 95% · 600자 미만 87% */
  const scale = o.length >= 1200 ? 1 : (o.length >= 600 ? 0.95 : 0.87);
  const needRecall = L.minRecall <= 0 ? 0 : L.minRecall * scale;
  const needQ = L.minQuarter <= 0 ? 0 : L.minQuarter * (o.length >= 1200 ? 1 : 0.8);
  const ok = recall >= needRecall && minQuarter >= needQ && ratio >= L.minRatio && ratio <= L.maxRatio && !omitMarker;
  return { ok, recall: Math.round(recall * 1000) / 1000, minQuarter: Math.round(minQuarter * 1000) / 1000, ratio: Math.round(ratio * 1000) / 1000, omitMarker };
}

function tailLines(chunk, n) {
  const ls = String(chunk).split("\n").map(s => s.trim()).filter(Boolean);
  return ls.slice(-n).join(" ").slice(-180);
}
function headLines(chunk, n) {
  const ls = String(chunk).split("\n").map(s => s.trim()).filter(Boolean).filter(s => !/^\[[^\]\n]*\]$/.test(s));
  return ls.slice(0, n).join(" ").slice(0, 180);
}
function mergeCoachComments(list) {
  const seen = {}, lines = [];
  for (const c of list) for (const ln of String(c || "").split("\n").map(s => s.trim()).filter(Boolean)) {
    if (!seen[ln]) { seen[ln] = 1; lines.push(ln); }
  }
  let out = lines.join("\n");
  if (out.length > 700) out = out.slice(0, 700).replace(/\s+\S*$/, "") + " …";
  return out;
}
async function runPool(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0, firstErr = null;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      try { out[i] = await fn(items[i], i); }
      catch (e) { if (!firstErr) firstErr = e; return; }
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, () => worker()));
  if (firstErr) throw firstErr;
  return out;
}

/* 한 번에 처리하는 짧은 원고 — 응답 전체를 받고, 원문 포함률을 검사해 빠지면 재시도한다. */
async function editWholeOneCall(env, text, tone, tier) {
  const messages = buildMessages({ text, tone, tier });
  const maxTokens = tier === "premium" ? Number(env.MAX_TOKENS_PREMIUM || 5000) : Number(env.MAX_TOKENS_BASIC || 2600);
  let out = null, lastErr = null;
  const attempts = clampInt(env.AI_RETRIES != null ? Number(env.AI_RETRIES) + 1 : 3, 1, 4);
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (attempt > 0) await sleep(attempt === 1 ? 350 : 900);
    try {
      const raw = await callAI(env, messages, maxTokens);
      const parsed = parseModelJson(raw);
      out = normalizeEditResult(parsed, tier);
      const cov = checkCoverage(text, out.editedText, covLimits(env));
      if (!cov.ok) {
        lastErr = new ApiError(502, "원고 일부가 빠진 첨삭본이라 실패로 처리했습니다 (원문 포함률 " + Math.round(cov.recall * 100) + "%). 다시 시도해 주세요.");
        out = null;
        continue;
      }
      out.coverage = { recall: cov.recall, minQuarter: cov.minQuarter, ratio: cov.ratio };
      break;
    } catch (e) {
      lastErr = e;
      const st = (e instanceof ApiError) ? e.status : 502;
      if (st !== 502) throw e;
    }
  }
  if (!out) throw lastErr || new ApiError(502, "AI 서버가 응답하지 않았습니다. 잠시 후 다시 시도해 주세요.");
  return out;
}

/* 긴 원고의 한 구간 — 공통 SYSTEM_PROMPT 그대로, 이 구간만 basic 출력(editedText·coachComment).
   포함률·JSON 검사에 실패하면 그 구간만 다시 묻는다. */
async function editChunkBasic(env, chunk, tone, part, maxTokens) {
  let lastErr = null, warn = "", result = null;
  const attempts = clampInt(env.AI_RETRIES != null ? Number(env.AI_RETRIES) + 1 : 3, 1, 4);
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (attempt > 0) await sleep(attempt === 1 ? 350 : 900);
    try {
      const messages = buildMessages({ text: chunk, tone, tier: "basic", part, warn });
      const raw = await callAI(env, messages, maxTokens);
      const parsed = parseModelJson(raw);
      const editedText = typeof parsed.editedText === "string" ? parsed.editedText.trim() : "";
      if (!editedText) throw new ApiError(502, "AI 응답에 이 구간의 첨삭 대본(editedText)이 없습니다.");
      const cov = checkCoverage(chunk, editedText, covLimits(env));
      if (!cov.ok) {
        lastErr = new ApiError(502, "이 구간 원고 일부가 빠졌습니다 (원문 포함률 " + Math.round(cov.recall * 100) + "%).");
        warn = "지난 시도에서 이 구간 원고의 포함률이 " + Math.round(cov.recall * 100) + "%였습니다. 구간의 모든 문장을 합치거나 빼지 말고 그대로 마킹하라. 요약·중략 금지.";
        continue;
      }
      result = { editedText, coachComment: asText(parsed.coachComment || ""), coverage: cov };
      break;
    } catch (e) {
      lastErr = e;
      const st = (e instanceof ApiError) ? e.status : 502;
      if (st !== 502) throw e;
    }
  }
  if (!result) throw lastErr || new ApiError(502, "구간 첨삭에 실패했습니다.");
  return result;
}

/* 긴 원고(premium) 종합 진단 — 구간별 첨삭본을 이어 붙인 전체를 보고 9기준 진단 필드만 받는다. */
async function analyzeWhole(env, text, editedText, tone, parts) {
  const messages = buildAnalysisMessages({ text, editedText, tone, parts });
  const maxTokens = Number(env.MAX_TOKENS_PREMIUM || 5000);
  let lastErr = null;
  const attempts = clampInt(env.AI_RETRIES != null ? Number(env.AI_RETRIES) + 1 : 3, 1, 4);
  for (let attempt = 0; attempt < attempts; attempt++) {
    if (attempt > 0) await sleep(attempt === 1 ? 350 : 900);
    try {
      const raw = await callAI(env, messages, maxTokens);
      const parsed = parseModelJson(raw);
      if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.diagnosis)) throw new ApiError(502, "긴 원고 종합 진단 응답 형식이 올바르지 않습니다.");
      return parsed;
    } catch (e) {
      lastErr = e;
      const st = (e instanceof ApiError) ? e.status : 502;
      if (st !== 502) throw e;
    }
  }
  throw lastErr || new ApiError(502, "긴 원고 종합 진단에 실패했습니다.");
}

async function editInChunks(env, text, chunks, tone, tier) {
  const total = chunks.length;
  const chunkMaxTokens = Number(env.MAX_TOKENS_CHUNK || 4000);
  const concurrency = clampInt(env.CHUNK_CONCURRENCY != null ? Number(env.CHUNK_CONCURRENCY) : 5, 1, 6);
  const results = await runPool(chunks, concurrency, async (chunk, i) => {
    const part = {
      index: i + 1, total, chars: chunk.length, totalChars: text.length,
      prevTail: i > 0 ? tailLines(chunks[i - 1], 1) : "",
      nextHead: i < total - 1 ? headLines(chunks[i + 1], 1) : ""
    };
    try {
      return await editChunkBasic(env, chunk, tone, part, chunkMaxTokens);
    } catch (e) {
      if (e instanceof ApiError && e.status === 429) throw e;
      const why = e && e.message ? e.message : "알 수 없는 오류";
      throw new ApiError(502, "긴 원고 " + (i + 1) + "/" + total + "구간(" + chunk.length + "자) 첨삭이 누락되어 완료하지 못했습니다. " + why);
    }
  });
  const editedText = results.map(r => r.editedText).join("\n");
  let out;
  if (tier === "premium") {
    const analysis = await analyzeWhole(env, text, editedText, tone, total);
    out = normalizeEditResult(Object.assign({}, analysis, { editedText }), "premium");
  } else {
    out = { ok: true, editedText, coachComment: mergeCoachComments(results.map(r => r.coachComment)) };
  }
  out.parts = total;
  out.coverage = {
    recall: Math.min.apply(null, results.map(r => r.coverage.recall)),
    minQuarter: Math.min.apply(null, results.map(r => r.coverage.minQuarter)),
    ratio: results[0].coverage.ratio
  };
  return out;
}

/* ---------------- 라우트 ---------------- */
async function handleEdit(request, env) {
  let body;
  try { body = await request.json(); } catch (e) { throw new ApiError(400, "요청 형식이 올바르지 않습니다."); }
  const text = String((body && body.text) || "").trim();
  const tone = String((body && body.tone) || "행사 사회").trim();
  const tier = String((body && body.tier) || "basic").trim();
  const code = body && body.code ? String(body.code) : "";
  if (!text) throw new ApiError(400, "원고를 입력해 주세요.");
  if (TONES.indexOf(tone) < 0) throw new ApiError(400, "상황 모드 값이 올바르지 않습니다: " + tone);
  if (tier !== "basic" && tier !== "premium") throw new ApiError(400, "첨삭 단계 값이 올바르지 않습니다: " + tier);
  /* stage(1~4) 가 있으면 그 단계 한도로 검증한다. 없으면 옛 호출 호환: basic→1단계, premium→3단계. */
  let stage;
  if (body && body.stage !== undefined && body.stage !== null && body.stage !== "") {
    stage = Number(body.stage);
    const expectedTier = stage === 1 ? "basic" : "premium";
    if (!STAGE_LIMITS[stage] || tier !== expectedTier) throw new ApiError(400, "첨삭 단계 값이 올바르지 않습니다: " + body.stage);
  } else {
    stage = tier === "premium" ? 3 : 1;
  }
  if (text.length > STAGE_LIMITS[stage]) {
    if (stage === 4) throw new ApiError(413, "원고가 너무 깁니다 (최대 20,000자).");
    throw new ApiError(413, stage + "단계는 " + STAGE_LIMIT_LABELS[stage] + "자까지입니다. 긴 원고는 상담 후 범위를 조정해 드립니다.");
  }
  if (tier === "premium") {
    const c = await checkCode(code);
    if (!c.ok) throw new ApiError(403, "전체 리딩 마킹·설득 구조화는 강사 코드가 필요합니다. " + (c.message || ""));
  }
  /* 긴 원고는 한 번에 묻지 않는다 — 모델이 출력 한도 안에 맞추려고 중간을 요약·중략한다.
     구간(기본 1,800자, 문단·헤더·화자 경계)으로 나눠 같은 프롬프트로 각각 첨삭하고 순서대로 이어 붙인다.
     구간마다 원문 포함률(4글자 조각)을 검사해 빠지면 그 구간을 재시도하고, 끝내 빠지면 502 로 실패시킨다. */
  const chunkMax = clampInt(env.CHUNK_MAX != null ? Number(env.CHUNK_MAX) : 1800, 300, 6000);
  const chunks = splitIntoChunks(text, chunkMax);
  const out = chunks.length === 1
    ? await editWholeOneCall(env, text, tone, tier)
    : await editInChunks(env, text, chunks, tone, tier);
  out.provider = pickProvider(env);
  out.promptVersion = PROMPT_VERSION;
  return out;
}

export default {
  async fetch(request, env, ctx) {
    const origin = pickOrigin(request, env);
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "") || "/";
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders(origin) });
    try {
      if (path === "/" || path === "/api") {
        if (request.method !== "GET") throw new ApiError(405, "GET 만 지원합니다.");
        return json({ ok: true, name: "eeun-script-edit-api", version: VERSION, promptVersion: PROMPT_VERSION, tones: TONES, criteria: CRITERIA, stageLimits: STAGE_LIMITS, provider: pickProvider(env), model: env.MODEL || (pickProvider(env) === "gemini" ? DEFAULT_MODEL_GEMINI : DEFAULT_MODEL_WORKERS_AI) }, 200, origin);
      }
      if (path === "/api/edit") {
        if (request.method !== "POST") throw new ApiError(405, "POST 만 지원합니다.");
        const out = await handleEdit(request, env);
        return json(out, 200, origin);
      }
      if (path === "/api/verify-code") {
        if (request.method !== "POST") throw new ApiError(405, "POST 만 지원합니다.");
        let body; try { body = await request.json(); } catch (e) { throw new ApiError(400, "요청 형식이 올바르지 않습니다."); }
        const c = await checkCode(body && body.code);
        return json(c, c.ok ? 200 : 403, origin);
      }
      if (path === "/api/apply") {
        if (request.method !== "POST") throw new ApiError(405, "POST 만 지원합니다.");
        let body; try { body = await request.json(); } catch (e) { throw new ApiError(400, "요청 형식이 올바르지 않습니다."); }
        const name = String((body && body.name) || "").trim();
        const contact = String((body && body.contact) || "").trim();
        const kind = String((body && body.kind) || "").trim();
        const memo = String((body && body.memo) || "").trim();
        if (!name || !contact) throw new ApiError(400, "이름과 연락처를 입력해 주세요.");
        if (!env.APPLIES || typeof env.APPLIES.put !== "function") {
          return json({ ok: false, fallbackMailto: "contact@eeunspeechlab.com", message: "신청 저장소(KV)가 아직 연결되지 않았습니다. 메일로 신청해 주세요." }, 200, origin);
        }
        const rec = { name: name.slice(0, 80), contact: contact.slice(0, 120), kind: kind.slice(0, 80), memo: memo.slice(0, 2000), ts: Date.now(), ua: (request.headers.get("User-Agent") || "").slice(0, 160) };
        const key = "apply:" + new Date().toISOString().slice(0, 10) + ":" + Date.now() + "-" + Math.random().toString(36).slice(2, 8);
        await env.APPLIES.put(key, JSON.stringify(rec), { expirationTtl: 60 * 60 * 24 * 180 });
        return json({ ok: true, message: "신청이 접수됐습니다. 확인 후 연락드리겠습니다." }, 200, origin);
      }
      throw new ApiError(404, "없는 경로입니다.");
    } catch (e) {
      if (e instanceof ApiError) return json({ ok: false, message: e.message }, e.status, origin);
      return json({ ok: false, message: "서버 오류가 있었습니다. 잠시 후 다시 시도해 주세요." }, 500, origin);
    }
  }
};
