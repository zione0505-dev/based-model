# 명세: 테스트 세트 정확도 평가 (`scripts/eval-testsets.ts`, `scripts/eval/score.ts`, `scripts/eval/run.ts`)

- 상태: 승인됨 (2026-12-10, 4.7~4.11절 개정 포함)
- 관련: `docs/api-contract.md`의 "검사 흐름", `docs/specs/merge-results.md`(개념 정규화), `lib/checker/types.ts`의 `CheckLog`
- 형식: EARS (Ubiquitous / When / While / If-Then / Where)

## 1. 목적

`uploads/testsets/<set>`의 테스트 세트(정리본에서 개념 5개를 지운 `planted.docx` + 강의록 PDF)로 검사 엔진을 실제 서비스와 같은 흐름으로 돌린다. 그 결과를 정답표(`key.json`)와 대조해 탐지율, 중요도 일치, 틀린 지적 후보 등을 센다.

- `scripts/eval/score.ts`: 채점(정답과 결과 대조), 실행 간 category 변동, 비용 계산. **순수 함수**만 둔다. 파일·네트워크를 쓰지 않으며 단위 테스트 대상이다.
- `scripts/eval-testsets.ts`: 파일 읽기, 엔진 실행, 출력, 기록. 실제 API를 부르므로 단위 테스트하지 않는다.

평가 작업으로 `lib/checker/`, `shared/`, UI, DB 코드는 바꾸지 않는다. 비전 입력(4.12절)의 렌더러는 `docs/specs/render-pages.md`, 엔진 변경은 `check-claude.md`·`claude-client.md`가 정한다.

## 2. 테스트 세트 파일

| 파일 | 쓰는 곳 | Claude 프롬프트에 들어가는가 |
|---|---|---|
| `planted.docx` | `extractNoteParagraphs` | 들어감 (검사 대상) |
| 강의록 PDF (`.pdf` 하나) | `extractLecturePages` | 들어감 |
| `key.json` | 채점만 | **절대 안 들어감** |
| `keywords.json` | 채점만 | **절대 안 들어감** |
| `original.docx` | 쓰지 않음, 열지 않음 | 안 들어감 |
| `README.md` | 쓰지 않음 | 안 들어감 |

`key.json`
```ts
type AnswerKey = {
  id: string;            // "k1" …
  concept: string;
  heading: string;
  sourcePage: string;    // "p.20" 또는 "p.12–13"
  category: Category;
  // 그 밖의 필드(kind, removedLines, removedText …)는 읽지 않는다
};
type KeyFile = { set: string; note?: string; answers: AnswerKey[] };
```

`keywords.json`: `{ [answerId: string]: string[] }`. 족보 내용이라 스크립트 소스와 `docs/`에 넣지 않는다.

### 2.1 공개 인터페이스 (`scripts/eval/score.ts`)

```ts
import type { ClaudeUsage } from "../../lib/checker/claudeClient";
import type { Category, Issue } from "../../shared/types";

export class EvalInputError extends Error {}            // R-E-01~03

export type PageRange = { from: number; to: number };
export type AnswerKey = { id: string; concept: string; heading: string; sourcePage: string; category: Category };
export type KeyFile = { set: string; note?: string; answers: AnswerKey[] };
export type Keywords = Record<string, string[]>;
export type LectureInfo = { pageCount: number; unreadablePages: readonly number[] };

/** R-E-10~13: matched=정답 일치, candidate=찾음 후보, pageMismatch=쪽 불일치, falsePositive=틀린 지적 후보 */
export type IssueKind = "matched" | "candidate" | "pageMismatch" | "falsePositive";

export type ClassifiedIssue = {
  index: number;               // issues 배열 위치
  issue: Issue;
  kind: IssueKind;
  answerId: string | null;     // falsePositive면 null
};

export type AnswerScore = {
  id: string;
  range: PageRange;
  found: boolean;                          // R-E-20
  conceptFound: boolean;                   // R-E-60
  categoryMatch: boolean;                  // R-E-21
  matchedIndices: number[];                // "정답 일치(k)" 지적의 issues 위치, 오름차순
  duplicates: number;                      // R-E-22
  representativeCategory: Category | null; // R-E-23
  unreadablePages: number[];               // R-E-24
  pagesOutOfLecture: number[];             // R-E-25
};

export type RunTotals = {
  answers: number;
  found: number;
  conceptFound: number;                    // R-E-61
  categoryMatched: number;
  categoryAgreement: number | null;        // categoryMatched / found, found가 0이면 null
  matched: number;
  candidates: number;
  pageMismatches: number;
  falsePositives: number;
  extraIssues: Record<Category, number>;   // R-E-65
  duplicates: number;
};

export type RunScore = { answers: AnswerScore[]; issues: ClassifiedIssue[]; totals: RunTotals };

/** R-E-70: 쪽수와 상관없는 고정 기준(초) */
export const TIME_LIMIT_SECONDS: 120;
export type TimeCheck = { seconds: number; pageCount: number; limitSeconds: number; overLimit: boolean };

/** R-E-80 */
export type RunStat = { min: number; max: number; mean: number; n: number };

export type FlipStat = { compared: number; changed: number; rate: number | null };
export type CategoryFlips = { answers: FlipStat; others: FlipStat; total: FlipStat };

export type Price = { input: number; output: number; cacheWrite: number; cacheRead: number };
export type CostEntry = { model: string; usage: ClaudeUsage };

/** 달러 / 100만 토큰, 대략 (R-E-51) */
export const PRICES: Readonly<Record<string, Price>>;

export function normalizeText(s: string): string;                       // 3절
export function parsePageRange(s: string): PageRange;                   // 3절, R-E-02
export function validateEvalInput(key: KeyFile, keywords: Keywords): void; // R-E-01~03
/** 4.2~4.4절. 먼저 validateEvalInput을 거친다 */
export function scoreRun(key: KeyFile, keywords: Keywords, issues: readonly Issue[], lecture: LectureInfo): RunScore;
/** 4.5절. 실행이 2번 미만이면 null (R-E-43) */
export function categoryFlips(runs: readonly RunScore[]): CategoryFlips | null;
export function sumUsage(usages: readonly ClaudeUsage[]): ClaudeUsage;  // R-E-50
/** 4.6절. 항목이 없으면 0, 단가표에 없는 모델이 하나라도 있으면 null (R-E-52) */
export function estimateCost(entries: readonly CostEntry[]): number | null;
/** 4.9절 (R-E-70~72) */
export function timeCheck(seconds: number, pageCount: number): TimeCheck;
/** 4.10절. null은 빼고 계산, 남는 값이 없으면 null (R-E-80~82) */
export function summarizeRuns(values: readonly (number | null)[]): RunStat | null;

/** 4.12절 R-E-106. 정답별 여러 실행의 찾음·개념 맞음 횟수. 정답 순서는 첫 실행의 answers 순서 */
export type AnswerTally = { id: string; runs: number; found: number; conceptFound: number };
export function answerTallies(runs: readonly RunScore[]): AnswerTally[];
```

### 2.2 공개 인터페이스 (`scripts/eval/run.ts`)

```ts
import type { ClaudeClient } from "../../lib/checker/claudeClient";
import type { CheckLog, CheckSectionInput } from "../../lib/checker/types";
import type { SectionCheckResult } from "../../shared/types";

/** 4.11절. 전체 중단 원인 */
export type EvalAbortReason = "billing" | "auth" | "config";

/** R-E-93: ClaudeUnavailableError → 그 reason, ClaudeConfigError → "config", 그 밖 → null */
export function evalAbortReason(e: unknown): EvalAbortReason | null;

/** R-E-90·92: 전체 중단. message는 reason만으로 만든 고정 문장 */
export class EvalAbortError extends Error {
  readonly reason: EvalAbortReason;
  constructor(reason: EvalAbortReason);
}

export type CheckSectionFn = (
  input: CheckSectionInput,
  client: ClaudeClient,
) => Promise<{ result: SectionCheckResult; log: CheckLog }>;

export type SectionOutcome = {
  sectionId: string;
  result: SectionCheckResult;
  /** 성공한 시도의 로그. 실패하면 null */
  log: CheckLog | null;
  attempts: number;
  error: string | null;
};

/**
 * 5.2절 6~7단계. 첫 단원 단독, 응답 뒤 나머지는 최대 2개씩 동시에. 결과는 입력 순서.
 * 중단 원인 오류가 나면 EvalAbortError로 거부한다 (R-E-90). check 기본값은 checkSection
 */
export function runAllSections(
  inputs: readonly CheckSectionInput[],
  client: ClaudeClient,
  check?: CheckSectionFn,
): Promise<SectionOutcome[]>;

/** 콘솔 한 줄: `✖ 전체 중단 (원인: <reason>)` (R-E-92) */
export function abortLine(reason: EvalAbortReason): string;
```

## 3. 용어

- **텍스트 정규화**: `mergeResults`의 개념 정규화와 같다. ① `normalize("NFKC")` ② `toLowerCase()` ③ `/[\s\p{P}]/gu` 삭제(기호 `\p{S}`는 남김).
- **쪽 범위**: `sourcePage` 문자열에서 얻은 닫힌 구간 `[from, to]`. `"p.20"` → `[20, 20]`, `"p.12–13"` → `[12, 13]`. 구분자는 `–`(en dash), `-`, `—`, `~`를 모두 인정한다. 앞의 `p.`/`p`와 공백은 없어도 된다.
- **쪽 맞음**(issue, 정답 k): `k.from ≤ issue.sourcePage ≤ k.to`. ±1쪽은 허용하지 않는다.
- **키워드 맞음**(issue, 정답 k): k의 키워드 중 하나 이상의 정규화 결과가 `issue.concept`의 정규화 결과 **또는** `issue.suggestedText`의 정규화 결과(`null`이면 `""`)에 부분 문자열로 들어 있다. `reason`, `sourceQuote`는 보지 않는다.
- **지적**: `mergeResults`로 합친 뒤의 `result.issues` 하나.

## 4. 요구사항

### 4.1 입력 검사

| ID | 유형 | 요구사항 |
|---|---|---|
| R-E-01 | If-Then | `key.json`의 `answers`가 비었거나, 같은 `id`가 두 번 나오거나, `category`가 `essential`·`supplement`·`optional`이 아니면 `EvalInputError`를 던져야 한다. |
| R-E-02 | If-Then | `sourcePage`에서 쪽 범위를 얻을 수 없거나 `from > to`이거나 `from < 1`이면 `EvalInputError`를 던져야 한다. |
| R-E-03 | If-Then | `keywords.json`의 키 집합이 정답 `id` 집합과 다르거나, 어떤 정답의 키워드 배열이 비었거나, 정규화 결과가 `""`인 키워드가 있으면 `EvalInputError`를 던져야 한다. |
| R-E-04 | Ubiquitous | 채점 함수는 인자를 바꾸지 않아야 한다. |

### 4.2 지적 하나의 분류

지적마다 아래 순서로 **처음 맞는 분류 하나**만 준다. 정답은 `key.json`의 `answers` 순서로 본다.

| ID | 분류 | 조건 |
|---|---|---|
| R-E-10 | **정답 일치** (k) | 쪽 맞음과 키워드 맞음을 둘 다 만족하는 첫 정답 k |
| R-E-11 | **찾음 후보(사람 확인)** (k) | R-E-10이 아니고, 쪽 맞음만 만족하는 첫 정답 k |
| R-E-12 | **쪽 불일치** (k) | R-E-10·11이 아니고, 키워드 맞음만 만족하는 첫 정답 k |
| R-E-13 | **틀린 지적 후보** | 어느 정답과도 쪽·키워드가 맞지 않음 |

- R-E-14 (Ubiquitous): 찾음 후보와 쪽 불일치는 찾음에도, 틀린 지적 후보에도 세지 않는다. 사람이 확인하도록 목록으로만 보여 준다.
- R-E-15 (Ubiquitous): 쪽 맞음이 키워드 맞음보다 앞선다. 예를 들어 k1 쪽 범위 안에 있고 k3 키워드만 맞는 지적은 "k1 찾음 후보"다. 한 세트 안의 정답 쪽 범위는 서로 겹치지 않는다고 가정하지만, 겹쳐도 위 순서로 하나만 고른다.

### 4.3 정답별 판정

| ID | 유형 | 요구사항 |
|---|---|---|
| R-E-20 | Ubiquitous | 정답 k는 "정답 일치(k)" 지적이 하나 이상이면 **찾음**이다. 지적이 몇 개든 1번만 센다. |
| R-E-21 | Ubiquitous | 찾은 정답 k는 "정답 일치(k)" 지적 중 **하나라도** `category === k.category`이면 **중요도 일치**다. |
| R-E-22 | Ubiquitous | 정답 k의 **중복 지적 수** = "정답 일치(k)" 지적 수 − 1(찾지 못하면 0). 세트 전체의 "같은 정답 중복 지적" 수는 그 합이다. 이 지적들은 틀린 지적 후보에 넣지 않는다. |
| R-E-23 | Ubiquitous | 정답 k의 **대표 category** = "정답 일치(k)" 지적 중 `issues` 배열에서 가장 앞의 것의 category. 찾지 못하면 `null`이다(4.5절에서 씀). |
| R-E-24 | Where | 강의록의 글자 못 읽는 쪽(`unreadablePages`)이 정답 k의 쪽 범위에 들어 있으면 k에 `unreadablePages: number[]`(범위 안의 것만, 오름차순)를 붙여 보고서에 표시한다. 판정에는 영향을 주지 않는다. |
| R-E-25 | Where | 정답 k의 쪽 범위 중 강의록에 없는 쪽(`page > 강의록 쪽 수`)이 있으면 k에 `pagesOutOfLecture: number[]`를 붙여 경고로 표시한다. |

### 4.4 실행 하나의 지표

| 지표 | 정의 |
|---|---|
| 찾은 수 | 찾은 정답 수. "찾은 수 / 정답 수"로 표시 |
| 개념 맞음 수 | 개념이 맞은 정답 수(R-E-61). "개념 맞음 수 / 정답 수"로 표시 |
| 중요도 일치 | 중요도가 일치한 정답 수 / 찾은 수. 찾은 수가 0이면 `null`("–"로 표시) |
| 틀린 지적 후보 수 | R-E-13 지적 수 |
| category별 틀린 지적 후보 수 | R-E-13 지적을 `essential`·`supplement`·`optional`로 나눈 수(R-E-65) |
| 찾음 후보 수 | R-E-11 지적 수 |
| 쪽 불일치 수 | R-E-12 지적 수 |
| 중복 지적 수 | R-E-22의 합 |

- R-E-30: 분류별 지적 수의 합은 `issues.length`와 같아야 한다. 즉 정답 일치 + 찾음 후보 + 쪽 불일치 + 틀린 지적 후보 = 지적 수이고, 정답 일치 = 찾은 수 + 중복 지적 수다.
- R-E-31: 찾은 수 ≤ 개념 맞음 수 ≤ 정답 수이고, category별 틀린 지적 후보 수의 합 = 틀린 지적 후보 수다.

### 4.5 실행 간 category 변동 (`--runs` ≥ 2)

| ID | 유형 | 요구사항 |
|---|---|---|
| R-E-40 | Ubiquitous | **정답 단위**: 정답 k가 2번 이상의 실행에서 찾음이면 비교 대상이다. 그 실행들의 대표 category(R-E-23)가 모두 같지 않으면 "바뀜"이다. |
| R-E-41 | Ubiquitous | **그 밖의 지적 단위**: 정답 일치가 아닌 지적(R-E-11·12·13)을 키 `(sourcePage, 정규화 concept)`로 묶는다. 정규화 concept가 `""`이면 묶지 않는다. 한 키가 2번 이상의 실행에 나오면 비교 대상이고, 실행마다의 category가 모두 같지 않으면 "바뀜"이다. 한 실행 안에서 같은 키가 둘 이상이면 배열에서 앞의 것을 쓴다. |
| R-E-42 | Ubiquitous | 변동 비율 = 바뀐 수 / 비교 대상 수. 정답 단위, 그 밖의 지적 단위, 둘을 합친 전체를 따로 낸다. 비교 대상이 0이면 `null`이다. |
| R-E-43 | Where | 실행이 1번이면 변동을 계산하지 않는다. |

### 4.6 토큰과 비용

| ID | 유형 | 요구사항 |
|---|---|---|
| R-E-50 | Ubiquitous | 토큰은 단원마다 `CheckLog.usage`의 4개 값(입력, 출력, 캐시 쓰기, 캐시 읽기)을 실행 단위로 더한다. 재시도한 단원은 실패한 시도의 usage도 알 수 있으면 더한다. 알 수 없으면 더하지 않고 보고서에 "재시도 n회(실패 시도 토큰 미포함)"로 적는다. |
| R-E-51 | Ubiquitous | 단가(달러 / 100만 토큰, **대략**)는 아래 표를 쓴다. |
| R-E-52 | Ubiquitous | 비용은 단원마다 `log.model`(없으면 `ANTHROPIC_MODEL`, 그것도 없으면 엔진 기본 모델)의 단가로 계산해 더한다. 단가표에 없는 모델이 하나라도 있으면 실행 비용은 `null`(빈칸)이다. |

| 모델 | 입력 | 출력 | 캐시 쓰기 | 캐시 읽기 |
|---|---|---|---|---|
| `claude-sonnet-5-5` | 2 | 10 | 2.5 | 0.10 |
| `claude-opus-5-5` | 4 | 20 | 5 | 0.20 |

비용 = (입력×입력단가 + 출력×출력단가 + 캐시쓰기×캐시쓰기단가 + 캐시읽기×캐시읽기단가) / 1,000,000

### 4.7 개념 맞음 (쪽과 상관없음)

| ID | 유형 | 요구사항 |
|---|---|---|
| R-E-60 | Ubiquitous | 정답 k에 "정답 일치(k)"(R-E-10) 또는 "쪽 불일치(k)"(R-E-12) 지적이 하나 이상 있으면 k는 **개념 맞음**이다. 지적이 몇 개든 1번만 센다. |
| R-E-61 | Ubiquitous | 실행의 개념 맞음 수는 개념 맞음인 정답 수다. |
| R-E-62 | Ubiquitous | 개념 맞음은 4.2절 분류를 바꾸지 않는다. 예를 들어 k1 쪽 범위 안에 있고 k3 키워드만 맞는 지적은 "k1 찾음 후보"이므로 k3의 개념 맞음에도, k1의 개념 맞음에도 들어가지 않는다. 중요도 일치(R-E-21)와 중복 지적 수(R-E-22)는 지금처럼 정답 일치 지적만 본다. |

### 4.8 category별 틀린 지적 후보

| ID | 유형 | 요구사항 |
|---|---|---|
| R-E-65 | Ubiquitous | `extraIssues`는 R-E-13 틀린 지적 후보만 그 지적의 `category`별로 센다. 찾음 후보(R-E-11), 쪽 불일치(R-E-12), 중복 지적(R-E-22)은 넣지 않는다. 세 category 키는 0이어도 항상 있다. |
| R-E-66 | Ubiquitous | 이 값은 "틀린 지적 후보"다. 출력은 틀렸다고 단정하지 않고 "사람 확인 필요"로 표시한다. |
| R-E-67 | Ubiquitous | 자세한 보고서(`uploads/eval/`)에는 틀린 지적 후보마다 `concept`, `sourcePage`, `category`, `reason`을 목록으로 남긴다. `sourceQuote`는 넣지 않는다. |

### 4.9 처리 시간

| ID | 유형 | 요구사항 |
|---|---|---|
| R-E-70 | Ubiquitous | 기준 시간은 강의록 쪽수와 상관없이 **120초**(`TIME_LIMIT_SECONDS`)다. 팀 완료 조건 "40쪽 강의록 2분 이내"에서 왔다. |
| R-E-71 | Ubiquitous | `timeCheck(seconds, pageCount)`는 `{ seconds, pageCount, limitSeconds: 120, overLimit }`를 돌려준다. `overLimit`은 `seconds > 120`일 때만 `true`다(120초 정각은 이내). |
| R-E-72 | Ubiquitous | 시간은 실행마다 5.2절 6단계 시작부터 8단계 합치기 끝까지 잰다(텍스트 추출 제외). `pageCount`는 추출된 강의록 쪽 수(`lecture.pages.length`)다. |
| R-E-73 | If-Then | `overLimit`이면 콘솔, 자세한 보고서, `docs/plans/eval.md`에 기준 초과를 표시해야 한다. |

측정 범위: 평가 스크립트는 `checkSection`을 같은 프로세스에서 직접 부른다. 실제 화면에서 드는 브라우저 텍스트 추출, 검사 시작 요청, `/api/check` HTTP 왕복은 들어가지 않으므로, 실제 화면보다 시간이 짧게 나올 수 있다. 단원 동시성(첫 단원 단독, 응답 뒤 최대 2개씩)은 `app/check/page.tsx`와 같다.

### 4.10 반복 실행 요약 (`--runs` ≥ 2)

| ID | 유형 | 요구사항 |
|---|---|---|
| R-E-80 | Ubiquitous | `summarizeRuns(values)`는 `null`이 아닌 값들의 `{ min, max, mean, n }`을 돌려준다. `n`은 그 값의 개수이고, `mean`은 산술 평균이며 반올림하지 않는다. |
| R-E-81 | If-Then | 값이 없거나 모두 `null`이면 `null`을 돌려줘야 한다. |
| R-E-82 | Ubiquitous | 인자를 바꾸지 않는다. |
| R-E-83 | Where | `--runs` ≥ 2이면 세트별로 다음 지표의 최소·최대·평균을 출력한다: 찾은 수, 개념 맞음 수, 중요도 일치 수, 중요도 일치율, 틀린 지적 후보 수(합계, category별), 찾음 후보 수, 쪽 불일치 수, 중복 지적 수, 버려진 수, 실패 단원 수, 시간, 토큰 4종, 비용. 기준 초과는 "초과한 실행 수 / 실행 수"로 출력한다. |
| R-E-84 | Where | 실행이 1번이면 요약을 출력하지 않는다. |

### 4.11 API를 쓸 수 없을 때 중단

크레딧 부족·인증 실패·키/모델 설정 오류는 다시 보내도 성공하지 않는다. 계속 돌리면 실패 단원만 있는 행이 `eval.md`에 남고 그 행이 지표를 왜곡한다(2026-12-10 평가에서 실제로 일어남).

| ID | 유형 | 요구사항 |
|---|---|---|
| R-E-90 | If-Then | 단원 검사에서 `ClaudeUnavailableError`(`reason`: `billing`·`auth`) 또는 `ClaudeConfigError`가 나면 그 단원을 재시도하지 않고 전체 실행을 중단해야 한다. 같은 실행의 남은 단원, 남은 실행, 남은 세트 모두 새 호출을 시작하지 않는다. 이미 보낸 동시 호출은 기다리지 않고 바로 종료한다. |
| R-E-91 | If-Then | 중단된 실행은 `docs/plans/eval.md`와 `uploads/eval/` 보고서에 남기지 않아야 한다. 그 세트의 `요약`·`변동` 행도 쓰지 않는다. 중단 전에 끝난 실행의 행은 그대로 둔다. |
| R-E-92 | If-Then | 중단하면 콘솔(stderr)에 `✖ 전체 중단 (원인: <reason>)` 한 줄만 출력하고 종료 코드 1로 끝내야 한다. `<reason>`은 `billing`·`auth`·`config` 중 하나다. 오류 메시지, HTTP 상태, SDK 오류 내용, 그 단원의 "실패" 줄은 출력하지 않는다. 클라이언트를 만들 때(`createAnthropicClaudeClient`) 난 `ClaudeConfigError`도 같다. |
| R-E-93 | Ubiquitous | `evalAbortReason(e)`는 `e`가 `ClaudeUnavailableError`이면 그 `reason`, `ClaudeConfigError`이면 `"config"`, 그 밖(`ClaudeRefusalError`, `ClaudeTimeoutError`, `CheckInputError`, 일반 `Error`, 오류가 아닌 값)이면 `null`을 돌려준다. |
| R-E-94 | Ubiquitous | `EvalAbortError`의 `message`는 `reason`만으로 만든 고정 문장이다. 원래 오류의 메시지를 넣지 않는다. |

### 4.12 비전 입력 (`--vision on|off`)

`docs/plans/vision.md` 5절 1-a. 그림 위주 쪽을 이미지로 함께 보냈을 때의 효과를 이미지 끔과 비교한다.

| ID | 유형 | 요구사항 |
|---|---|---|
| R-E-100 | Where | `--vision on`이면 세트마다 한 번, 5.2절 2단계(텍스트 추출) 뒤에 같은 PDF 바이트로 `createNodeRasterizer`를 만들고 `renderPageImages(lecture.pages, rasterize)`(기본 예산 3,000,000)로 이미지를 만든다. 기준(80자 미만, 최대 40쪽, 1024px·q0.7부터 줄이는 순서)은 렌더러 명세 그대로다. 다 쓰면 `close()`한다. |
| R-E-101 | Ubiquitous | 한 세트에서 만든 `images` 배열은 그 세트의 모든 실행·모든 단원 입력의 `lecture.images`에 **같은 값**으로 넣는다. 실행 사이에 다시 렌더링하지 않는다(캐시 접두사가 바이트 단위로 같아야 한다). |
| R-E-102 | Where | `--vision off`(기본)이면 렌더링하지 않고, 단원 입력에 `images` 키를 넣지 않는다(지금과 같은 입력). |
| R-E-103 | If-Then | `--vision on`인데 렌더링이 실패하면(`RenderError`, 그리기 함수 오류) 그 세트를 오류로 끝낸다. 이미지 끔으로 바꿔 계속하지 않는다. |
| R-E-104 | Where | `--vision on`이면 세트마다 콘솔에 한 줄을 출력한다(`--dry-run` 포함): 고른 쪽 수, 보낸 쪽 수, 뺀 쪽 수(`oversize`·`budget`별), 최종 단계(긴 변 px·품질), base64 합계(KB), 이미지 토큰 추정 합계, 렌더링 시간(초). 렌더링 시간은 텍스트 추출처럼 `시간(s)`(R-E-72)에 넣지 않는다. |
| R-E-105 | Ubiquitous | `docs/plans/eval.md`에 `이미지 쪽`, `이미지 토큰` 칸을 `강의록 쪽` 칸 바로 뒤에 더한다. 이미지 끔이면 `이미지 쪽` 칸은 `끔`, `이미지 토큰` 칸은 `–`이다. 켬이면 보낸 쪽 수와 `estimatedTokens`(추정, 단원 한 번에 보내는 양)를 쓴다. `요약` 행은 실행마다 값이 같으므로 그 값 하나를 쓴다(다르면 `최소–최대`). 칸 순서가 바뀌므로 `MD_COLUMNS`, `mdRow`, `mdSummaryRow`, `mdFlipRow`를 함께 고치고, 표 머리가 달라지므로 기존 규칙대로 새 표를 시작한다(5.3절). |
| R-E-106 | Where | `--runs` ≥ 2이면 세트별로 정답마다 `k2 찾음 2/3 · 개념 맞음 3/3` 형식의 줄을 콘솔과 자세한 보고서에 출력한다(`answerTallies`). 정답 id만 쓰고 개념 이름은 `uploads/eval/` 보고서에만 쓴다. `eval.md`에는 넣지 않는다. |
| R-E-107 | Ubiquitous | `uploads/eval/` 보고서에 렌더링 통계(R-E-104 값, 보낸 쪽·뺀 쪽 번호)와 단원별 `log.images`를 남긴다. 이미지 `data`와 렌더링한 이미지 파일은 저장하지 않는다. |
| R-E-108 | Ubiquitous | 비용은 지금처럼 API usage로 계산한다(R-E-50~52). 이미지 토큰은 usage의 입력·캐시 토큰에 이미 들어 있으므로 `이미지 토큰` 칸을 비용에 다시 더하지 않는다. |
| R-E-109 | Ubiquitous | `eval.md`의 `PROMPT_VERSION` 칸(실행·`요약`·`변동` 행)과 보고서에는 단원 로그의 `log.promptVersion`을 쓴다. 이미지를 보낸 실행은 `check-claude/2026-12-10.5+vision`, 이미지 끔이거나 `--vision on`이어도 고른 쪽이 0개면 `check-claude/2026-12-10.5`다. 한 실행 안에서 값이 여러 개면 `,`로 잇는다(모델 칸과 같은 규칙). 로그가 없으면(모든 단원 실패) `promptVersionFor(images.length)`를 쓴다. |

`answerTallies`(R-E-106): 정답 id마다 `runs` = 실행 수, `found` = 그 정답이 찾음(R-E-20)인 실행 수, `conceptFound` = 개념 맞음(R-E-60)인 실행 수. 실행이 0개면 `[]`. 인자를 바꾸지 않는다.

### 4.13 판정 (사람이 한다)

스크립트는 판정하지 않는다. 이미지 끔(`check-claude/2026-12-10.5`)과 켬(`check-claude/2026-12-10.5+vision`)을 **같은 모델**로 세트마다 `--runs 3` 이상 돌린 `eval.md` 행과 보고서로 아래 표(`docs/plans/vision.md` 5절 7번 그대로)를 확인한다. 비전 입력은 이미지가 없는 요청을 바꾸지 않으므로(`check-claude.md` R-C1-19) 이미지 끔은 기존 v.5 Sonnet 5.5 기록을 비교 기준으로 쓴다. 이미지 끔을 다시 돌릴지는 평가 단계에서 정한다.

| 항목 | 기준 |
|---|---|
| 효과 | 목표 정답 3개(set1 k2, set2 k3, set2 k4) 중 2개 이상에서, 3회 중 "찾음 또는 개념 맞음" 횟수가 이미지 끔보다 1회 이상 늘어남 |
| 회귀 없음 | 세트별 개념 맞음 평균이 이미지 끔보다 줄지 않음 |
| 부작용 한도 | 버려짐 평균 +1개 이하, 틀린 후보 평균 +30% 이하(세트별) |
| 비용·시간 | 검사 1회 비용 +$0.10 이하(세트별 평균), 시간 120초 이내(모든 실행) |

- "찾음 또는 개념 맞음" 횟수는 R-E-60에 따라 개념 맞음이 찾음을 포함하므로 `answerTallies`의 `conceptFound`로 센다.
- 네 항목을 모두 만족하면 1-b로 간다. 하나라도 어기면 결과를 보고 다시 정한다.

## 5. 실행 스크립트 (`scripts/eval-testsets.ts`)

### 5.1 명령

```
npm run eval -- [--set set1|set2|all] [--runs N] [--vision on|off] [--dry-run]
```
- `--vision` 기본값은 `off`다. `on`·`off` 밖의 값이면 사용법을 출력하고 종료 코드 2로 끝낸다(4.12절).
- `package.json`에 `"eval": "tsx --env-file=.env.local scripts/eval-testsets.ts"` 한 줄만 추가한다. 스크립트는 `.env.local`을 직접 열지 않는다.
- `--set` 기본값은 `all`(= `uploads/testsets` 아래 `set1`, `set2`), `--runs` 기본값은 1이다. N은 1 이상의 정수다. 잘못된 값이면 사용법을 출력하고 종료 코드 2로 끝낸다.
- 모델은 `ANTHROPIC_MODEL` 환경변수로 정한다(엔진의 `createAnthropicClaudeClient`가 읽음).

### 5.2 흐름 (실제 서비스와 같게)

세트마다 한 번:
1. 세트 폴더에서 `.pdf`가 정확히 하나, `planted.docx`, `key.json`, `keywords.json`이 있는지 확인한다. 아니면 그 세트를 오류로 끝낸다.
2. `extractLecturePages(강의록)`, `extractNoteParagraphs(planted.docx)`(`shared/extractPages.node`).
3. `splitSections(문단)`. 단원이 0개이면 그 세트를 오류로 끝낸다.
4. `key.json`·`keywords.json`을 읽고 검사한다(R-E-01~03). 이 값은 5단계 이후 채점에만 쓴다.

실행(run)마다:

5. `checkId = "eval-YYYYMMDD-<set>-r<n>-<무작위 4자>"`.
6. 단원마다 `checkSection(input, client)`를 호출한다. `input`은 `docs/api-contract.md` 4절의 `CheckRequest`와 같게 만든다(`lecture.pages`·`outline`은 추출 결과 객체 그대로, `note.paragraphs`는 그 단원 문단의 `{ id, text }`, `format: "docx"`). 첫 단원은 단독으로 보내고, 응답(성공·실패)을 받은 뒤 나머지를 최대 2개씩 동시에 보낸다.
7. 재시도: `ClaudeUnavailableError`, `ClaudeConfigError`는 재시도하지 않고 전체를 중단한다(4.11절). `CheckInputError`, `ClaudeRefusalError`는 재시도하지 않고 그 단원을 실패로 둔다. 그 밖의 오류는 그 단원만 1번 재시도하고, 그래도 실패하면 `failedSectionResult`로 둔다.
8. `mergeResults(checkId, outline, 결과들)` → `result.issues`를 채점한다(4절).

### 5.3 출력

콘솔(세트·실행마다):
- 첫 줄: `찾음 N/정답 수 · 개념 맞음 M/정답 수 · 중요도 일치 a/N (비율)`
- 정답별 상태: 찾음 / 개념 맞음(쪽 불일치) / 놓침, 중요도 일치, 글자 못 읽는 쪽 경고
- 찾음 후보, 쪽 불일치, 틀린 지적 후보 목록(concept, sourcePage, category). 틀린 지적 후보는 "사람 확인 필요"로만 표시하고 틀렸다고 단정하지 않는다. 목록 머리에 category별 수(필수·보충·선택)를 적는다.
- 중복 지적 수
- 근거 검증으로 버려진 수와 이유(`log.dropped` 합계, 이유별), 실패한 단원
- 단원 수, 강의록 쪽 수, 걸린 시간(검사 시작~합치기 끝, 초), 기준(120초) 초과이면 `⚠ 기준 120초 초과`, 토큰 4종 합계, 대략 비용
- `--runs` ≥ 2이면 세트별 지표 요약(4.10절, 지표마다 한 줄 `최소–최대 (평균)`)과 category 변동 비율(4.5절)

`docs/plans/eval.md` (커밋됨): **숫자만** 누적한다. 파일이 없으면 제목과 표 머리를 만들고, 있으면 표 끝에 행을 더한다. 개념 이름, 키워드, 인용문, 정리본·강의록 문장은 넣지 않는다.

| 날짜 | 모델 | PROMPT_VERSION | 세트 | 실행 | 찾음 | 개념 맞음 | 중요도 일치 | 틀린 후보 | 틀린 후보(필수/보충/선택) | 찾음 후보 | 쪽 불일치 | 중복 | 버려짐 | 실패 단원 | 단원 | 강의록 쪽 | 이미지 쪽 | 이미지 토큰 | 시간(s) | 기준 초과 | 입력 | 출력 | 캐시 쓰기 | 캐시 읽기 | 비용($, 대략) |

- 세트 칸에는 `set1`·`set2`만 쓴다.
- `이미지 쪽`·`이미지 토큰` 칸은 R-E-105를 따른다. 파일 첫머리 설명(`MD_COLUMN_NOTES`)에 "이미지 쪽 = 함께 보낸 쪽 이미지 수(끔이면 `끔`), 이미지 토큰 = 단원 한 번에 보내는 이미지 토큰 추정(ceil(w/28)×ceil(h/28) 합)"을 더한다.
- `틀린 후보(필수/보충/선택)` 칸은 `2/1/0`처럼 쓴다. `기준 초과` 칸은 초과면 `⚠`, 아니면 빈칸이다.
- `--runs` ≥ 2이면 같은 세트의 실행 행들 아래에 `요약` 행(실행 칸 `요약`, 수치 칸마다 `최소–최대 (평균)`, 평균은 소수 첫째 자리, 비율은 %, 비용은 소수 셋째 자리, 기준 초과 칸은 `초과 수/실행 수`, 값이 없으면 `–`)을 더하고, 그 아래에 `변동` 행 하나를 더한다(정답 단위·그 밖·전체 비율).
- 모델 칸에는 실제 응답 모델(`log.model`)을 쓰고, 여러 개면 `,`로 잇는다.
- 파일 끝 표의 머리가 지금 표 머리와 다르면(열이 바뀐 경우) 기존 표를 고치지 않고 빈 줄 뒤에 새 표 머리를 만들어 행을 더한다. 파일 첫머리 설명은 새로 만들 때만 쓴다.

`uploads/eval/` (gitignore 대상, 커밋 안 됨): 실행마다 자세한 보고서 `<YYYYMMDD-HHmmss>-<set>-r<n>.md`와 원자료 `….json`(합친 `CheckResult`, 단원별 `CheckLog`, 채점 결과, `timeCheck` 결과)을 저장한다. 개념 이름이 들어가도 된다. `sourceQuote`는 넣지 않는다. 보고서에는 틀린 지적 후보 목록(R-E-67: concept, sourcePage, category, reason)을 "사람 확인 필요" 표시와 함께 넣는다.

### 5.4 하지 않는 것
- `uploads/testsets/` 파일을 수정·복사하지 않는다. `original.docx`는 열지 않는다.
- `key.json`·`keywords.json`의 내용을 `checkSection` 입력에 넣지 않는다.
- 자동 commit/push를 하지 않는다.

## 6. 단위 테스트 범위 (`tests/eval-score.test.ts`)

가짜 정답·키워드·지적으로 4절 규칙을 확인한다. 실제 파일과 API는 쓰지 않는다.
- 쪽 범위 해석(`p.20`, `p.12–13`, `-`/`~`/`—`, 잘못된 문자열)
- 분류 4가지와 우선순위(R-E-10~15), `suggestedText` 일치, `null`, `reason`은 무시
- 정규화(대소문자, 공백, 문장부호, `β(1→4)` ↔ `β1→4`)
- 찾음 1번, 중요도 "하나라도" 일치, 중복 지적 수, 대표 category
- 지표 합 불변식(R-E-30), 찾은 수 0일 때 중요도 일치 `null`
- 글자 못 읽는 쪽·강의록에 없는 쪽 표시
- 입력 오류(R-E-01~03)
- category 변동(정답 단위, 그 밖 단위, 비교 대상 없음)
- 비용(두 모델, 표에 없는 모델 → `null`)
- 개념 맞음(정답 일치·쪽 불일치로 맞음, 찾음 후보만으로는 아님, 1번만 셈, R-E-62의 우선순위 예)과 불변식 R-E-31
- category별 틀린 지적 후보(R-E-13만 셈, 세 키 항상 있음, 합 = 틀린 지적 후보 수)
- 처리 시간 기준(120초 이내·정각·초과, 쪽수와 무관)
- 반복 실행 요약(최소·최대·평균·n, `null` 제외, 빈 입력·모두 `null` → `null`, 인자 불변)

- 정답별 횟수 `answerTallies`(R-E-106): 3실행에서 찾음·개념 맞음 횟수, 정답 순서, 빈 입력 → `[]`, 인자 불변

`--vision`의 렌더링·입력 조립(R-E-100~105, 107)은 실제 PDF가 필요하므로 단위 테스트하지 않는다. `npm run eval -- --dry-run --vision on` 출력으로 사람이 확인한다. 렌더러 로직은 `tests/render-pages.test.ts`(render-pages.md 6절)가 확인한다.

### 6.1 실행 흐름 테스트 (`tests/eval-run.test.ts`)

가짜 `check` 함수를 `runAllSections`에 넣는다. 실제 API, 테스트 세트 파일, `eval.md`는 쓰지 않는다.
- `evalAbortReason`: billing·auth·config, 그 밖 → `null` (R-E-93)
- 첫 단원에서 `ClaudeUnavailableError(billing)` → 호출 1번, `EvalAbortError(billing)`로 거부 (R-E-90)
- 단원 5개 중 3번째에서 `ClaudeUnavailableError(auth)` → 그 뒤 새 단원 호출이 시작되지 않음 (R-E-90)
- `ClaudeConfigError` → 재시도 없이 `EvalAbortError(config)` (R-E-90)
- `EvalAbortError.message`에 원래 오류 메시지가 없음, `abortLine`이 정해진 한 줄 (R-E-92·94)
- 회귀: 일반 오류는 그 단원만 1번 재시도, `ClaudeRefusalError`·`CheckInputError`는 재시도 없이 그 단원 실패, 결과는 입력 순서
- 스크립트의 R-E-91(기록 안 함)은 `runOnce`가 거부되면 기록 단계에 가지 않는 구조로 보장한다. 단위 테스트 대상이 아니다.

## 7. 변경 이력

| 날짜 | 내용 |
|---|---|
| 2026-12-10 | 초안 작성, 승인 |
| 2026-12-10 | 2.1절 공개 인터페이스 추가 (Red 단계 껍데기 `scripts/eval/score.ts`의 export를 옮겨 적음. 동작 규칙은 바뀌지 않음) |
| 2026-12-10 | 지표 추가: 개념 맞음(4.7), category별 틀린 지적 후보(4.8), 처리 시간 기준 120초(4.9), 반복 실행 요약(4.10). R-E-31 불변식, 5.3절 출력·`eval.md` 열 추가, 승인 |
| 2026-12-10 | 5.3절 `요약` 행 평균 규칙에 "비용은 소수 셋째 자리" 추가 (다른 비용 칸과 자릿수를 맞춤) |
| 2026-12-10 | 4.11절 추가(R-E-90~94): 크레딧·인증(`ClaudeUnavailableError`)·설정(`ClaudeConfigError`) 오류면 재시도 없이 전체 중단, 그 실행과 그 세트의 요약·변동은 기록하지 않음, 콘솔은 원인 한 줄. 5.2절 7단계 수정. 단원 실행을 `scripts/eval/run.ts`로 옮겨 2.2절 인터페이스·6.1절 테스트 추가. 승인 |
| 2026-12-10 | 4.12절 비전 입력 추가(R-E-100~109): `--vision on\|off`(기본 off), 세트마다 한 번 Node 렌더링해 모든 실행·단원에 같은 이미지 재사용, `eval.md`에 `이미지 쪽`·`이미지 토큰` 칸(`강의록 쪽` 뒤), 정답별 횟수 `answerTallies`. 4.13절 판정 기준(`vision.md` 표 그대로, 사람이 판정). 1절 범위 문장 수정. 승인 |
| 2026-12-10 | 승인 시 수정: 비전 입력이 이미지 없는 요청을 바꾸지 않으므로 4.13절 비교 기준을 기존 v.5 기록으로 바꿈. `PROMPT_VERSION` 칸은 `log.promptVersion`(이미지가 있으면 `+vision`)으로 씀(R-E-109). 승인 |
