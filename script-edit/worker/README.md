# 아나운서 대본 첨삭 API — Cloudflare Worker

`script-edit/index.html` 이 부르는 AI 서버다. Cloudflare Workers **무료 플랜**(하루 10만 요청 · 카드 등록 없음)에서 돌고, AI 도 **무료 등급**만 쓴다(자동 과금 없음).

```
script-edit/
  index.html            화면 (실전 리딩 마킹본 v3)
  terms.html            이용약관 · 개인정보처리방침 (앵커 #terms, #privacy)
  legacy-engine.js      AI 서버가 없을 때의 로컬 규칙 엔진(6264ce7 이식) · hwp/hwpx/docx 파서
  worker/
    worker.js           라우트 · AI 어댑터 2개 · 코드 검증 · 신청 저장 (v3.2)
    prompt.js           프롬프트 (v3.0, 2026-12-31 · 이은스피치랩 자체 기준)
    wrangler.toml       배포 설정
    .dev.vars.example   로컬 Gemini 키 예시
    README.md           이 문서
```

## API

| 메서드 · 경로 | 요청 | 응답 |
|---|---|---|
| `POST /api/edit` | `{text, tone, tier, stage, code}` | basic: `{ok, editedText, coachComment}` · premium: `+ diagnosis[9]({name,score,comment}), totalScore, maxScore:90, sticker, elementTable[{section,keyword,tone,tempo}], reasons, questions[], replacements[{from,to}]` |
| `POST /api/verify-code` | `{code}` | `{ok:true,type,exp?}` / `{ok:false,message}` (HTTP 403) |
| `POST /api/apply` | `{name, contact, kind, memo}` | `{ok:true}` (KV 저장) / `{ok:false, fallbackMailto:"contact@eeunspeechlab.com"}` (KV 없음) |
| `GET /` | — | 상태·버전·모델 |

- `tone` 5종: `뉴스` · `발표·강의` · `설명` · `유튜브·쇼츠` · `행사 사회`
- `tier`: `basic` | `premium` (premium 은 유효한 강사 코드 필요 — 없으면 403)
- `stage`: `1`(무료 체험 · 400자 · basic) | `2`(전체 리딩 마킹 · 1,000자 · premium) | `3`(설득 구조화 · 3,000자 · premium) | `4`(마스터 코칭 VIP · 글자 수 제한 없음(안전 상한 20,000자) · premium). 넘으면 413
- `stage` 없이 옛 호출이 오면 `basic→1단계`, `premium→3단계` 한도를 적용한다. 강사 코드가 있어도 2·3단계는 그 단계 한도를 따르고, 4단계 VIP 만 자유 길이다.
- 강사 코드: `VOICE777`(비상용) 또는 `ESL1.…` 라이선스 키(`shared/trial-gate.js` 와 같은 공개키로 서명·만료 검증)
- 오류: 400 원고/모드/단계 오류 · 403 강사 코드("전체 리딩 마킹·설득 구조화는 강사 코드가 필요합니다.") · 413 단계별 글자 수 초과 · 429 무료 AI 한도 · 502/503 AI 서버
- 무료 체험: 프론트에서 앞 400자·3회 제한 (worker 는 받은 원고를 그대로 처리)
- 안정화(v3.1): 모델이 문자열 안에 그대로 넣은 줄바꿈·잘못된 이스케이프(\')는 JSON.parse 전에 보정하고,
  그래도 깨지거나 일시적 502 면 350ms→900ms 쉬었다가 최대 3회까지 다시 묻는다(429·403 은 재시도 안 함).
  프론트도 502/503/504 와 네트워크 끊김을 짧은 지연 후 재시도하고, 429 는 한도 안내를 따로 보여 준다.
- 신청 저장 TTL: 180일(6개월) — 개인정보처리방침 보유 기간과 일치
- CORS: `ALLOWED_ORIGINS` + `*.github.io` + `http://localhost:*`·`http://127.0.0.1:*` 허용

## 배포 절차 (계정이 생기면)

Node.js 18+ 와 wrangler 가 필요하다(이 작업 환경에는 node 가 없어 `wrangler` 실행은 못 했고, `worker.js` 는 브라우저 모듈로 불러와 전 라우트를 자동 테스트했다 — `work/script-edit-v2/tests/`).

```bash
# 1) Cloudflare 로그인 (무료 계정 · 카드 불필요)
npm install -g wrangler        # 또는 매번 npx wrangler
wrangler login                 # 브라우저가 열리면 Cloudflare 계정으로 승인

# 2) (선택) Gemini 무료 등급을 쓸 때만
cd script-edit/worker
wrangler secret put GEMINI_API_KEY      # 무료 키를 붙여넣기
#   그리고 wrangler.toml [vars] 에서
#   AI_PROVIDER = "gemini" / MODEL = "gemini-2.5-flash-lite" 로 변경

# 3) (선택) 신청 폼을 KV 에 저장할 때만
wrangler kv namespace create APPLIES    # 출력된 id 를 wrangler.toml 의 [[kv_namespaces]] 에 넣기

# 4) 배포
wrangler deploy
#   → https://eeun-script-edit-api.<본인-subdomain>.workers.dev
```

5) 배포된 주소를 `script-edit/index.html` 맨 위 한 줄에 넣는다.
```js
const API_BASE = "https://eeun-script-edit-api.<본인-subdomain>.workers.dev";
```
6) `main` 에 푸시하면 GitHub Pages 로 라이브. **`API_BASE` 가 placeholder(`YOUR-SUBDOMAIN`) 인 동안에도 화면은 깨지지 않는다** — AI 서버 없이 로컬 규칙 엔진(폴백)이 같은 마킹 문법으로 대본을 그린다.

### 로컬 실행
```bash
cd script-edit/worker
wrangler dev        # http://localhost:8787 · Workers AI 바인딩 포함
```

## AI 어댑터

| provider | 조건 | 무료 한도 | 기본 모델 |
|---|---|---|---|
| `workers-ai` (기본) | `wrangler.toml` 의 `[ai] binding = "AI"` | 10,000 뉴런/일 | `@cf/google/gemma-4-26b-a4b-it` |
| `gemini` | `GEMINI_API_KEY` secret + `AI_PROVIDER="gemini"` | Flash-Lite 15 RPM · 500 RPD | `gemini-2.5-flash-lite` |

- 모델명은 `[vars] MODEL` 로 바꾼다. `MAX_TOKENS_BASIC`(기본 2600) / `MAX_TOKENS_PREMIUM`(기본 5000) / `TEMPERATURE`(0.2) 도 조절 가능.
- 한도 초과는 429 + 한국어 안내로 돌려준다. 카드가 없으므로 자동 과금은 없다.
- 모델 응답이 JSON 이 아니면 502, 응답이 규격과 달라도 이름·점수·합계는 worker 가 다시 정규화한다(9기준 이름은 항상 `prompt.js` 의 `CRITERIA`).

## 프롬프트

`prompt.js` — `PROMPT_VERSION = "esl-script-edit-v3.1-2026-12-31"`.
- 실전 리딩 마킹 문법(`[구간]`, `[감정어 / 어조 / 템포]`, `**강조**`, `==음영==`, `∨`, `/`, `↗↘`, `''`, `남:`/`여:`, `<지시문>`)과 금지 규칙
- 상황 모드 5종별 어조·템포·구간 지시문 예
- 이은스피치랩 기준: 구어체·긴 문장 쪼개기·감정어 살리기·표준발음·일본어 잔재/오용어·경어법·공적 말하기 리스크·OBC 구조
- 프리미엄 9기준 채점 루브릭(각 10점·총 90점) + JSON 스키마, 기본은 `editedText`+`coachComment` 만

## 비용·한도 메모
- Workers 무료 10만 요청/일 · Workers AI 무료 10,000 뉴런/일 · Gemini Flash-Lite 무료 15 RPM / 500 RPD · KV 무료 1,000 writes/일.
- 프리미엄은 한 번에 출력 토큰이 많아 기본(2.6k)보다 5k 를 잡는다. 무료 한도에 가깝게 되면 `MODEL` 을 더 가벼운 모델로 바꾸거나 프리미엄만 Gemini 로 돌린다.
