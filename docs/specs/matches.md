# 명세: 정리본 문단 ↔ 강의록 쪽 연결 (`shared/matches.ts`)

- 상태: 승인됨 (2026-12-11). 6.3.1절·R-MT-27·54·R-MT-50 ② 여유 정의 포함
- 관련: `docs/specs/sections.md`(단원 입력), `docs/specs/extract-pages.md`(강의록 쪽 입력), `docs/specs/paragraphs.md`(문단 ID), `shared/types.ts`의 `Issue.targetParagraphId`·`sourcePage`
- 형식: EARS (Ubiquitous / When / While / If-Then / Where)
- 요구사항 ID: 모듈 `R-MT-xx`, 평가 스크립트 `R-MV-xx` (`R-M-`은 merge-results가 쓴다)

## 1. 목적

화면(B)이 정리본(왼쪽)과 강의록(오른쪽)을 나란히 보여 줄 때 쓸 **연결 정보**를 브라우저에서 만든다.

- API를 부르지 않는다(비용 0). 용어 겹침(BM25)으로만 계산한다.
- 검사 엔진(`lib/checker`)과 `/api/check`, `/api/save`의 요청·응답은 바꾸지 않는다. 결과는 서버·DB에 보내지 않는다.
- 연결은 **추정**이다. 근거(`sourceQuote`·`sourcePage`)가 아니며, 화면에서 근거와 섞어 보여 주지 않는다.

## 2. 공개 인터페이스

```ts
/** splitSections 결과의 목차를 그대로 넣는다. 문단은 id·text만 쓴다 */
export type MatchSection = { id: string; paragraphs: { id: string; text: string }[] };
export type MatchPage = { page: number; text: string };

export type PageLink = {
  page: number;
  /** 0~1. 4.4절(문단) 또는 4.6절(단원) 점수 */
  score: number;
  /** 4.5절 기준을 넘는 믿을 만한 연결인지 */
  confident: boolean;
};
export type ParagraphLink = { paragraphId: string; score: number };
export type SectionMatch = {
  sectionId: string;
  /** 단원 점수 상위 쪽, 최대 SECTION_TOP_PAGES개 */
  pages: PageLink[];
  /** 단원 점수가 몰린 연속 쪽 범위. 계산할 수 없으면 null */
  range: { from: number; to: number } | null;
};
export type MatchResult = {
  version: string;                          // MATCHES_VERSION
  byParagraph: Record<string, PageLink[]>;  // 입력의 모든 문단 id가 키. 연결 없음은 []
  byPage: Record<number, ParagraphLink[]>;  // 입력의 모든 쪽 번호가 키. 연결 없음은 []
  bySection: SectionMatch[];                // 입력 단원 순서
  weakPages: { page: number; coverage: number }[];  // v0 화면에서는 쓰지 않는다 (R-MT-60)
};

/** confident 기준값 (R-MT-50·51) */
export type ConfidenceThresholds = { minScore: number; minMargin: number };
/** 평가·테스트용. 화면은 넘기지 않는다 (R-MT-54) */
export type MatchOptions = { confidence?: ConfidenceThresholds; sectionConfidence?: ConfidenceThresholds };

export class MatchInputError extends Error {}
export const MATCHES_VERSION: string;       // 예: "matches/2026-12-11.1"
export const DEFAULT_CONFIDENCE: ConfidenceThresholds;          // { CONF_MIN_SCORE, CONF_MIN_MARGIN }
export const DEFAULT_SECTION_CONFIDENCE: ConfidenceThresholds;  // { SEC_CONF_MIN_SCORE, SEC_CONF_MIN_MARGIN }
export function computeMatches(sections: MatchSection[], pages: MatchPage[], options?: MatchOptions): MatchResult;
/** 테스트·평가용 */
export function tokenize(text: string): string[];
export function stripRepeatedLines(pages: MatchPage[]): MatchPage[];
/** 3절 "쓸 수 있는 문단"인지 */
export function isUsable(text: string): boolean;
```

사용 예 (브라우저):
```ts
const { sections } = splitSections(paras);
const lecture = await extractLecturePages(pdfFile);
const matches = computeMatches(
  sections.map((s) => ({ id: s.id, paragraphs: s.paragraphs.map(({ id, text }) => ({ id, text })) })),
  lecture.pages,
);
```

### 2.1 상수 (`shared/matches.ts`에서 export한다)

목록 상수 `JOSA`(조사), `KO_STOPWORDS`, `EN_STOPWORDS`, `UNITS`(단위)도 export하며, 최소 구성원은 R-MT-27이 정한다.

| 이름 | 처음 값 | 정하는 방법 |
|---|---|---|
| `K1`, `B` | 1.2, 0.75 | 고정 |
| `TOP_PAGES` | 3 | 고정 |
| `TOP_PARAGRAPHS` | 5 | 고정 |
| `SECTION_TOP_PAGES` | 5 | 고정 |
| `CONTEXT_WINDOW` | 2 | 평가(R-MV-20)로 확인 |
| `MIN_TOKENS` | 2 | 고정 |
| `HEADER_RATIO`, `HEADER_MIN_PAGES` | 0.5, 3 | 고정 |
| `DF_CUT_RATIO`, `DF_CUT_MIN_PAGES` | 0.5, 4 | 고정 |
| `LINK_MIN_SCORE`, `LINK_REL_MIN` | 0.05, 0.5 | 평가로 정함 |
| `CONF_MIN_SCORE`, `CONF_MIN_MARGIN` | 평가 전에는 1, 1 (아무것도 confident 아님) | 6.3절 절차로 정함 |
| `SEC_CONF_MIN_SCORE`, `SEC_CONF_MIN_MARGIN` | 평가 전에는 1, 1 | 6.3절 절차로 정함 |
| `RANGE_MASS` | 0.6 | 평가(R-MV-23)로 정함 |

상수를 바꾸면 `MATCHES_VERSION`을 올리고, 그 평가 결과를 `docs/plans/matches-eval.md`에 남긴다.

## 3. 용어

- **단어 토큰**: `tokenize`가 낸 토큰 중 `#`로 시작하지 않는 것(한글 2-gram이 아닌 것).
- **쓸 수 있는 문단**: 단어 토큰이 `MIN_TOKENS`개 이상인 문단. 빈 문단과 짧은 문단(예: `-`, `①`)은 쓸 수 없는 문단이다.
- **단독 점수 n_p[x]**: 문단 p와 쪽 x의 BM25 점수를 상한으로 나눈 값(4.3절). 0 이상 1 미만.
- **문맥 점수 c_p[x]**: 같은 단원 앞뒤 문단의 단독 점수를 가중 평균한 값(4.4절). 0~1.
- **단원 점수 S_s[x]**: 단원 s에서 쓸 수 있는 문단들의 단독 점수 평균(4.6절). 0~1.
- **여유(margin)**: 어떤 쪽의 점수 a와, 그 쪽을 뺀 **다른 모든 쪽 중 가장 높은 점수** b(다른 쪽이 없으면 0)로 `(a − b) / a`. 1위가 아닌 쪽은 b ≥ a라서 여유가 0 이하이므로, 기준 여유가 0보다 크면 1위만 confident가 될 수 있다(동점 1위끼리는 여유 0).
- **쪽 순서**: 입력 `pages`를 `page` 오름차순으로 늘어놓은 순서. 쪽 번호에 빈 곳이 있어도 된다.

## 4. 요구사항

### 4.1 공통

| ID | 유형 | 요구사항 |
|---|---|---|
| R-MT-01 | Ubiquitous | 모듈은 2절의 타입·상수·함수를 `shared/matches.ts`에서 export해야 한다. |
| R-MT-02 | Ubiquitous | 모듈은 브라우저와 Node 양쪽에서 동작해야 한다. DOM, `fs`, `Buffer`를 쓰지 않고, 새 패키지를 쓰지 않는다. 네트워크를 쓰지 않는다. |
| R-MT-03 | Ubiquitous | 시스템은 같은 입력에 대해 항상 완전히 같은 결과를 반환해야 한다. 시각·난수에 의존하지 않는다. |
| R-MT-04 | Ubiquitous | 시스템은 입력 배열과 원소를 바꾸지 않아야 한다. |
| R-MT-05 | If-Then | 문단 id가 단원들 사이에서 겹치거나 쪽 번호가 겹치면 시스템은 `MatchInputError`를 던져야 한다. |
| R-MT-06 | If-Then | `pages`가 빈 배열이면 시스템은 모든 문단을 `[]`, 모든 단원을 `{ pages: [], range: null }`, `byPage`와 `weakPages`를 비운 결과를 반환해야 한다. |
| R-MT-07 | Ubiquitous | `byParagraph`에는 입력의 모든 문단 id가, `byPage`에는 입력의 모든 쪽 번호가, `bySection`에는 입력의 모든 단원이 입력 순서대로 들어 있어야 한다. |
| R-MT-08 | Ubiquitous | 모든 `score`는 0 이상 1 이하의 유한한 수여야 한다. |
| R-MT-09 | Ubiquitous | 점수가 같으면 쪽은 번호 오름차순, 문단은 입력 순서(단원 순서, 단원 안 순서)로 정렬해야 한다. |
| R-MT-10 | Ubiquitous | 1,000문단 × 90쪽(합성 입력, 글자 수 약 50,000)을 Node에서 200ms 안에 계산해야 한다. 이 기준이면 브라우저 메인 스레드에서 돌려도 되며 Web Worker는 쓰지 않는다. |

### 4.2 토큰화 (`tokenize`)

| ID | 유형 | 요구사항 |
|---|---|---|
| R-MT-20 | Ubiquitous | `tokenize`는 입력을 NFKC로 정규화한 뒤 토큰을 만들어야 한다. |
| R-MT-21 | Ubiquitous | 영어·그리스 문자 단어(라틴 문자 또는 그리스 문자로 시작하고, 글자·숫자가 이어지며, 중간에 `-`나 `'`로 이어진 부분을 포함함. 예: `α-helix`, `H2O`, `pKa`)는 토큰 하나다. 소문자로 바꾼다. |
| R-MT-22 | Ubiquitous | 원래 모양이 대문자·숫자로만 된 2자 이상 단어(약어, 예: `ATP`, `NADH`)는 소문자로만 바꾸고 다른 변형을 하지 않는다. 그 밖의 영어 단어는 5자 이상이고 `s`로 끝나되 `ss`로 끝나지 않으면 끝의 `s`를 뗀다. 1자 단어와 영어 불용어는 버린다. |
| R-MT-23 | Ubiquitous | 숫자+단위(단위 목록 상수에 있는 것. 예: `5 mM`, `37°C`)는 공백을 지우고 소문자로 바꾼 토큰 하나를 더한다. 단위가 없는 숫자는 토큰이 아니다(쪽 번호·번호 매기기 잡음을 막는다). |
| R-MT-24 | Ubiquitous | 한글 어절(이어진 `가-힣`)은 3자 이상이면 조사 목록 상수 중 끝에 맞는 가장 긴 것 하나를 뗀다. 뗀 결과가 2자 미만이거나 한글 불용어면 버린다. |
| R-MT-25 | Ubiquitous | R-MT-24에서 남은 한글 토큰이 3자 이상이면, 그 토큰에 더해 연속 두 글자마다 `"#" + 두 글자` 토큰을 더한다(복합 명사의 일부를 맞추기 위함). |
| R-MT-26 | Ubiquitous | 토큰은 원문에 나온 순서대로 반환한다. 중복을 없애지 않는다. 2-gram은 그 한글 토큰 바로 뒤에 앞에서부터 놓는다. 숫자+단위 토큰의 위치는 정하지 않는다(테스트는 포함 여부만 본다). |
| R-MT-27 | Ubiquitous | 목록 상수는 최소한 다음을 포함해야 한다. `JOSA`: 은 는 이 가 을 를 의 에 에서 으로 로 와 과 도 만. `KO_STOPWORDS`: 및 또는 등 것 수 경우. `EN_STOPWORDS`: the a an of and or to in is are. `UNITS`: mg g kg mL L mM μM nm kDa % °C. |

### 4.3 강의록 쪽 준비와 단독 점수

| ID | 유형 | 요구사항 |
|---|---|---|
| R-MT-30 | Ubiquitous | `stripRepeatedLines`는 앞뒤 공백을 지운 빈 줄이 아닌 줄이 `max(HEADER_MIN_PAGES, ⌈N × HEADER_RATIO⌉)`쪽 이상에 나오면(한 쪽에서는 한 번만 셈) 그 줄을 모든 쪽에서 지워야 한다. N은 쪽 수다. 정리본 문단에는 적용하지 않는다. |
| R-MT-31 | Ubiquitous | 시스템은 R-MT-30을 적용한 쪽 글자를 토큰화해 BM25(`K1`, `B`) 색인을 만들어야 한다. idf는 `ln(1 + (N − n + 0.5) / (n + 0.5))`이다(n은 그 토큰이 나온 쪽 수). |
| R-MT-32 | Where | N ≥ `DF_CUT_MIN_PAGES`이면 시스템은 `n / N > DF_CUT_RATIO`인 토큰(과목명·교수명 같은 공통어)을 점수 계산에서 빼야 한다. |
| R-MT-33 | Ubiquitous | 문단 p의 단독 점수는 `n_p[x] = raw_p[x] / UB_p`다. raw는 문단의 서로 다른 토큰마다 BM25 항을 더한 값이고, `UB_p = Σ idf(t) × (K1 + 1)`이다. UB_p는 R-MT-32로 빠지지 않은 서로 다른 토큰 t 전부로 계산하며, 강의록에 없는 토큰은 n = 0의 idf를 쓴다. 따라서 강의록에 없는 용어가 많은 문단일수록 점수가 낮다. |
| R-MT-34 | If-Then | 쓸 수 없는 문단이거나 UB_p가 0이면 그 문단의 단독 점수는 모든 쪽에서 0이다. |

### 4.4 문단별 연결 (`byParagraph`, `byPage`)

| ID | 유형 | 요구사항 |
|---|---|---|
| R-MT-40 | Ubiquitous | 쓸 수 있는 문단 p의 문맥 점수는 `c_p[x] = Σ w_d · n_{q_d}[x] / Σ w_d`다. q_d는 **같은 단원 안**의 쓸 수 있는 문단 중 p에서 d칸 떨어진 문단이다(쓸 수 없는 문단은 칸 수에 세지 않는다). `|d| ≤ CONTEXT_WINDOW`이고 `w_0 = 1`, `w_d = 0.5 / |d|`이다. 없는 이웃은 분자와 분모 모두에서 뺀다. |
| R-MT-41 | Ubiquitous | `byParagraph[p]`는 `c_p[x] > 0`, `c_p[x] ≥ LINK_MIN_SCORE`, `c_p[x] ≥ LINK_REL_MIN × (c_p의 최댓값)`을 모두 만족하는 쪽을 점수 내림차순으로 최대 `TOP_PAGES`개 담아야 한다. `score`는 `c_p[x]`다. |
| R-MT-42 | If-Then | 쓸 수 없는 문단이면 `byParagraph[p]`는 `[]`이다. 억지로 연결하지 않는다. |
| R-MT-43 | Ubiquitous | `byPage[x]`는 `byParagraph`에서 쪽 x를 가리키는 모든 연결을 `{ paragraphId, score }`로 모아 점수 내림차순으로 최대 `TOP_PARAGRAPHS`개 담아야 한다. `byParagraph`에 없는 연결을 새로 만들지 않는다. confident와 상관없이 모은다. |

### 4.5 믿을 만한 연결 (`confident`)

| ID | 유형 | 요구사항 |
|---|---|---|
| R-MT-50 | Ubiquitous | 문단 연결의 `confident`는 다음을 모두 만족할 때만 `true`다. ① `score ≥ CONF_MIN_SCORE` ② 여유 ≥ `CONF_MIN_MARGIN`(다른 쪽은 R-MT-41 조건과 상관없이 모든 쪽의 c_p에서 고름) ③ 단독 점수 `n_p[x] > 0`(이웃 문단 덕분에만 생긴 연결은 confident가 아니다). |
| R-MT-51 | Ubiquitous | 단원 연결(`bySection[].pages`)의 `confident`는 단원 점수 S_s와 그 순위로 R-MT-50 ①②를 `SEC_CONF_MIN_SCORE`, `SEC_CONF_MIN_MARGIN`으로 적용한다. |
| R-MT-52 | Ubiquitous | 판정 방식(①~③)은 명세로 고정하고, 기준값(상수)은 6.3절 절차로만 고른다. 평가 전 기본값은 아무 연결도 confident로 만들지 않는 값(1, 1)이다. |
| R-MT-53 | Ubiquitous | `confident`는 `score`와 순위를 바꾸지 않는다. confident가 아닌 연결도 결과에 남긴다(화면에서 고른다). |
| R-MT-54 | Where | `options.confidence`·`options.sectionConfidence`가 있으면 시스템은 상수 대신 그 기준값으로 confident를 판정해야 한다. 없으면 `DEFAULT_CONFIDENCE`·`DEFAULT_SECTION_CONFIDENCE`를 쓴다. `options`는 confident 말고 다른 출력을 바꾸지 않는다. |

### 4.6 단원별 연결 (`bySection`)

| ID | 유형 | 요구사항 |
|---|---|---|
| R-MT-55 | Ubiquitous | 단원 s의 단원 점수는 `S_s[x] = (1/m) Σ n_p[x]`다(p는 s의 쓸 수 있는 문단, m은 그 수). 문맥 점수가 아니라 단독 점수를 쓴다(이웃을 겹쳐 세지 않기 위함). |
| R-MT-56 | Ubiquitous | `bySection[s].pages`는 `S_s[x] > 0`이고 `S_s[x] ≥ LINK_REL_MIN × (S_s의 최댓값)`인 쪽을 점수 내림차순으로 최대 `SECTION_TOP_PAGES`개 담아야 한다. `score`는 `S_s[x]`다. |
| R-MT-57 | Ubiquitous | `bySection[s].range`는 쪽 순서에서 연속한 구간 [a, b] 중 `Σ S_s ≥ RANGE_MASS × (S_s의 전체 합)`을 만족하는 가장 짧은 구간(쪽 수 기준, 같으면 앞쪽 구간)이며, `{ from: a의 쪽 번호, to: b의 쪽 번호 }`다. |
| R-MT-58 | If-Then | 단원에 쓸 수 있는 문단이 없거나 S_s의 합이 0이면 `pages`는 `[]`, `range`는 `null`이다. |

### 4.7 연결 약한 쪽 (`weakPages`)

| ID | 유형 | 요구사항 |
|---|---|---|
| R-MT-59 | Ubiquitous | `weakPages`는 `byPage[x]`가 `[]`인 쪽을 쪽 번호 오름차순으로 담는다. `coverage`는 모든 문단의 `c_p[x]` 중 최댓값이다. |
| R-MT-60 | Ubiquitous | `weakPages`는 계산만 한다. **v0 화면에서는 쓰지 않는다.** 시험 평가에서 정답 개념을 잘 포함하지 못했으므로(set1 1/5, set2 2~3/5), "빠진 내용"으로 보여 주지 않는다. 화면에서 쓰려면 평가 결과를 보고 이 명세를 개정한다. |

## 5. 화면 사용 권장 (B 참고, 요구사항 아님)

- **좌우 연결의 기본 정보는 `bySection`이다.** 왼쪽에서 단원을 보면 오른쪽은 그 단원의 `range`로 이동한다. `range`가 `null`이면 이동하지 않는다.
- **문단 칩은 `confident`인 연결만 보여 줄 것을 권장한다.** confident가 아닌 연결은 숨기거나 펼쳤을 때만 보여 준다.
- 지적(issue)을 클릭하면 왼쪽은 `targetParagraphId`, 오른쪽은 `sourcePage`로 이동한다(엔진 출력 그대로). `byParagraph[targetParagraphId]`의 confident 칩은 "관련 쪽(추정)"으로 표시하고, 근거 인용과 섞지 않는다.
- `weakPages`는 v0에서 쓰지 않는다(R-MT-60).
- 결과 화면에 정리본 문단이 필요하다. 지금 `lib/client`는 강의록 쪽만 sessionStorage에 저장한다. 문단(`id`, `text`, 단원 id)을 함께 저장하는 것은 B·C가 정한다. 다시 계산해도 수 ms라 `MatchResult`를 저장하지 않아도 된다.

## 6. 평가 (`scripts/eval-matches.ts`, `scripts/eval/matchScore.ts`)

- `matchScore.ts`: 채점 **순수 함수**만 둔다. 파일을 읽지 않으며 단위 테스트 대상이다.
- `eval-matches.ts`: 파일 읽기, 짝짓기, 출력, 기록을 맡는다. API를 부르지 않으므로 `.env`가 필요 없다.
- 실행은 `npx tsx scripts/eval-matches.ts --set <set>`으로 한다. `package.json`에 스크립트를 추가하지 않는다.
- `docs/specs/eval-testsets.md`와 달리 이 스크립트는 `original.docx`와 `key.json`의 `removedText`, `keywords.json`을 읽는다. 그 값을 쓸 수 있는 곳은 6.1절로 제한한다.

### 6.1 자료 다루기

| ID | 유형 | 요구사항 |
|---|---|---|
| R-MV-01 | Ubiquitous | 정답 문단 짝짓기(`removedText`, `keywords.json`)는 `eval-matches.ts` 실행 중 메모리 안에서만 한다. 스크립트 소스, 테스트, `docs/`에 키워드·개념명·제목·인용문·정리본/강의록 문장을 쓰지 않는다. |
| R-MV-02 | Ubiquitous | 표준 출력과 `docs/plans/matches-eval.md`에는 숫자, 세트 이름, `MATCHES_VERSION`, 상수 값만 쓴다. |
| R-MV-03 | Ubiquitous | 자세한 보고서(`uploads/eval/<시각>-<set>-matches.json`, 커밋 안 됨)에는 문단 id, 쪽 번호, 점수, 정답 id(`k1` 등)만 쓴다. 글자 내용은 쓰지 않는다. |
| R-MV-04 | If-Then | 세트 폴더에 `original.docx`, `planted.docx`, `key.json`, PDF 하나 중 하나라도 없으면 스크립트는 다른 세트를 건드리지 않고 그 세트만 오류로 끝낸다. `keywords.json`은 없어도 된다. |

### 6.2 정답 만들기와 지표

| ID | 유형 | 요구사항 |
|---|---|---|
| R-MV-10 | Ubiquitous | 스크립트는 `original.docx`와 `planted.docx`를 `extractNoteParagraphs`로 읽고, 문단 `text`(앞뒤 공백 제거)를 LCS로 비교해 original에만 있는 빈 문단이 아닌 문단을 **지운 문단**으로 삼는다. |
| R-MV-11 | Ubiquitous | 비교 글자는 NFKC 정규화 후 소문자로 바꾸고 공백(`\s`)을 모두 지운 값이다. 지운 문단은 그 글자가 `removedText`와 서로 포함 관계인 정답 중 `answers` 순서로 첫 정답과 짝짓는다(`via: "removedText"`). 없으면 `keywords.json`의 키워드(같은 방법으로 정리)가 가장 많이 들어 있는 정답(1개 이상, 같으면 `answers` 순서로 앞)과 짝짓는다(`via: "keywords"`). 그래도 없으면 짝 없음으로 세고 채점에서 뺀다. 지운 문단의 글자가 빈 문자열이면 짝짓지 않는다. |
| R-MV-12 | Ubiquitous | 정답 쪽 범위는 `key.json`의 `sourcePage`(`p.20`, `p.12–13`)로 정한다. 적중은 쪽이 범위 안(양 끝 포함)에 있다는 뜻이다. |
| R-MV-13 | Ubiquitous | `computeMatches`는 **original 전체**를 `splitSections`로 나눈 단원과 강의록 쪽으로 한 번 돌린다. 정답 단원은 그 정답과 짝지은 지운 문단이 가장 많이 속한 단원이다(같으면 앞 단원). |
| R-MV-20 | Ubiquitous | 지표 A(문단): 짝지은 지운 문단 중 `byParagraph` 1위 쪽이 적중한 수, 상위 3쪽 안에 적중이 있는 수, `[]`인 수. 보조로 범위를 ±1쪽 넓혔을 때의 상위 3쪽 적중 수도 낸다. |
| R-MV-21 | Ubiquitous | 지표 B(정답 단위): 짝지은 문단 중 하나라도 상위 3쪽 안에 적중한 정답 수 / 짝이 있는 정답 수. |
| R-MV-22 | Ubiquitous | 지표 C(confident): ① 짝지은 지운 문단 중 1위 연결이 confident인 수와, 그중 적중한 수(**confident 정밀도** = 적중 / confident 수) ② original 전체에서 쓸 수 있는 문단 중 1위 연결이 confident인 수 / 쓸 수 있는 문단 수(화면에 칩이 뜨는 비율) ③ 단원 연결에도 같은 방식으로, 정답 단원의 `bySection.pages` 1위가 confident인 수와 그중 적중한 수. |
| R-MV-23 | Ubiquitous | 지표 D(단원 범위): ① **포함률**: 정답 쪽 범위 전체가 그 정답 단원의 `range` 안에 들어가는 정답 수 / 정답 단원이 있는 정답 수(`range`가 null이면 실패) ② 보조로 겹침률(범위가 한 쪽이라도 겹치면 적중) ③ 범위 폭: 모든 단원의 `(to − from + 1) / N`의 평균과 최댓값, null인 단원 수. 범위를 넓히기만 해서 포함률을 올리는 것을 막기 위해 ③을 항상 함께 기록한다. |
| R-MV-24 | Ubiquitous | 지표 E(기록만): planted로 같은 계산을 했을 때 `weakPages` 수와, 그 안에 정답 쪽 범위가 한 쪽이라도 든 정답 수. |
| R-MV-25 | Ubiquitous | 기록할 때마다 짝짓기 통계(지운 문단 수, 짝지은 수, 짝 없음 수)를 함께 쓴다. |

### 6.3 confident 기준 고르기 (`--tune`)

| ID | 유형 | 요구사항 |
|---|---|---|
| R-MV-30 | When | `--tune`으로 실행하면 스크립트는 `CONF_MIN_SCORE` ∈ {0.05, 0.10, …, 0.60}, `CONF_MIN_MARGIN` ∈ {0, 0.05, …, 0.50}의 모든 조합에서 지표 C①②를 계산해야 한다. 이때 `computeMatches`의 다른 출력은 바뀌지 않으므로 confident 판정만 다시 한다. |
| R-MV-31 | Ubiquitous | 고르는 규칙은 다음과 같다. 모든 세트를 합친 confident 정밀도가 **목표 정밀도 P**(팀이 정한다. 제안 0.8) 이상인 조합 중 confident 수가 가장 많은 조합을 고르고, 같으면 점수 하한이 높은 조합을 고른다. 그런 조합이 없으면 기본값(1, 1)을 유지한다. |
| R-MV-32 | Ubiquitous | 과적합을 확인하기 위해, 한 세트로 고른 조합을 다른 세트에 적용한 정밀도도 함께 기록한다(세트 2개면 양방향). 표본(현재 짝지은 문단 약 80개)이 작으므로 confident 수가 10 미만이면 표에 "표본 부족"이라고 표시한다. |
| R-MV-33 | Ubiquitous | 단원 기준(`SEC_CONF_*`)도 같은 방법으로 고르되, 정밀도는 지표 C③으로 계산한다. |
| R-MV-34 | Ubiquitous | `--tune`은 상수를 자동으로 바꾸지 않는다. 사람이 결과를 보고 `shared/matches.ts` 상수와 `MATCHES_VERSION`을 바꾸고, 그 실행 결과를 `docs/plans/matches-eval.md`에 남긴다. |

### 6.3.1 채점 함수 공개 인터페이스 (`scripts/eval/matchScore.ts`)

```ts
import type { ConfidenceThresholds, MatchResult, MatchSection } from "../../shared/matches";
import type { PageRange } from "./score";              // 쪽 범위 해석은 score.ts의 parsePageRange를 그대로 쓴다

export type NoteText = { id: string; text: string };
export type MatchAnswer = { id: string; removedText: string };
export type Pairing = { paragraphId: string; answerId: string; via: "removedText" | "keywords" };

/** R-MV-10: original에만 있는 빈 문단이 아닌 문단의 id (original 순서) */
export function findRemovedParagraphs(original: NoteText[], planted: NoteText[]): string[];
/** R-MV-11: removed는 findRemovedParagraphs로 고른 문단. unpaired는 짝 없는 문단 id (입력 순서) */
export function pairRemoved(removed: NoteText[], answers: MatchAnswer[], keywords?: Record<string, string[]>):
  { pairs: Pairing[]; unpaired: string[] };
/** R-MV-13: 정답 id → 정답 단원 id. 짝이 없는 정답은 키가 없다 */
export function answerSections(pairs: Pairing[], sections: MatchSection[]): Record<string, string>;

export type MatchEvalInput = {
  result: MatchResult;
  sections: MatchSection[];
  pairs: Pairing[];
  ranges: Record<string, PageRange>;   // 정답 id → 정답 쪽 범위
  usableParagraphIds: string[];        // R-MV-22② 분모 (isUsable로 고른 original 문단)
  pageCount: number;                   // R-MV-23③의 N
};
export type MatchScore = {
  paragraphs: { paired: number; top1: number; top3: number; empty: number; top3Loose: number };   // 지표 A
  answers: { withPairs: number; top3: number };                                                    // 지표 B
  confident: {                                                                                     // 지표 C
    pairedConfident: number; pairedHit: number; precision: number | null;                         // ①
    usable: number; usableConfident: number;                                                       // ②
    sectionAnswers: number; sectionConfident: number; sectionHit: number; sectionPrecision: number | null; // ③
  };
  ranges: { answers: number; contained: number; overlapped: number;                               // 지표 D
            meanWidth: number | null; maxWidth: number | null; nullSections: number };
};
export function scoreMatches(input: MatchEvalInput): MatchScore;
/** R-MV-24: weakPages 수와, 정답 범위에 weak 쪽이 하나라도 든 정답 수 */
export function weakPageScore(result: MatchResult, ranges: Record<string, PageRange>): { weakPages: number; answersHit: number };

export const MIN_CONFIDENT_SAMPLE = 10;
/** R-MV-30: minScore 오름차순, 같으면 minMargin 오름차순. 값은 소수 둘째 자리로 반올림 */
export function confidenceGrid(): ConfidenceThresholds[];
export type TuneRow = { thresholds: ConfidenceThresholds; confident: number; hits: number };
export type TuneChoice = { thresholds: ConfidenceThresholds | null; confident: number; hits: number;
                           precision: number | null; sampleShort: boolean };
/** R-MV-31·32 */
export function pickConfidence(rows: TuneRow[], targetPrecision: number): TuneChoice;
```

| ID | 유형 | 요구사항 |
|---|---|---|
| R-MV-35 | Ubiquitous | `scoreMatches`의 비율 값(`precision`, `sectionPrecision`)은 분모가 0이면 `null`이다. `meanWidth`·`maxWidth`는 `range`가 있는 단원이 없으면 `null`이다. 폭은 `(to − from + 1) / pageCount`다. |
| R-MV-36 | Ubiquitous | 지표 A의 "1위"·"상위 3쪽"은 `byParagraph[id]`의 앞 1개·앞 3개다(confident와 상관없음). `top3Loose`는 정답 범위를 양쪽으로 1쪽씩 넓혀 상위 3쪽을 본다. 지표 D의 정답은 `answerSections`에 키가 있는 정답이다. |
| R-MV-37 | Ubiquitous | `pickConfidence`는 `confident > 0`이고 `hits / confident ≥ targetPrecision`인 행 중 `confident`가 가장 큰 행을 고른다. 같으면 `minScore`가 큰 행, 그래도 같으면 `minMargin`이 큰 행을 고른다. 고른 행이 없으면 `thresholds: null`, `confident: 0`, `hits: 0`, `precision: null`이다. `sampleShort`는 결과의 `confident`가 `MIN_CONFIDENT_SAMPLE` 미만이면 `true`다. |

### 6.4 정답이 없는 정리본 (사람 확인, 예: `uploads/notes-sample`)

| ID | 유형 | 요구사항 |
|---|---|---|
| R-MV-40 | When | `--sample <n> --seed <s> --note <파일> --lecture <파일>`로 실행하면 스크립트는 쓸 수 있는 문단에서 단어 토큰 수(2~4, 5~9, 10 이상)와 confident 여부로 나눈 묶음마다 고르게, 시드로 정해진 n개(기본 20)를 뽑아야 한다. 더불어 `weakPages`에서 최대 10쪽을 뽑는다. |
| R-MV-41 | Ubiquitous | 뽑은 결과는 `uploads/eval/<시각>-sample.md`(커밋 안 됨)에만 쓴다. 문단 id, 문단 글자, 상위 3쪽 번호·점수·confident를 담고, 사람이 칸마다 `맞음 / 근처(±1) / 틀림 / 판단불가`를 적는 표 형식이다. 표준 출력에는 개수만 쓴다. |
| R-MV-42 | When | `--score-sample <파일>`로 실행하면 스크립트는 판단불가를 뺀 상위 1쪽 정밀도, 상위 3쪽 정밀도, confident만의 상위 1쪽 정밀도와 각 개수를 숫자로만 출력해야 한다. |

## 7. 단위 테스트 범위

- `tests/matches.test.ts`, `tests/eval-match-score.test.ts`에 둔다.
- 합성 문장만 쓴다. 실제 강의록·정리본 글자, 키워드는 쓰지 않는다.
- 구현 전에 테스트를 따로 커밋해 잠그고, 구현하는 동안 테스트를 고치지 않는다.

| ID | 확인 |
|---|---|
| R-MT-01·02 | export 존재. `shared/matches.ts`가 `fs`·`node:`·DOM을 import하지 않음(소스 검사) |
| R-MT-03·04 | 두 번 호출 결과 같음. 입력 deep copy와 비교해 바뀐 것 없음 |
| R-MT-05·06·07 | 중복 문단 id, 중복 쪽 번호 → 오류. 빈 pages → 빈 결과. 모든 키 존재 |
| R-MT-08·09 | 모든 score가 0~1. 동점일 때 정렬 순서 |
| R-MT-10 | 1,000 × 90 합성 입력이 200ms 이하 |
| R-MT-20~27 | NFKC, `α-helix`·`H2O`·`pKa`, 약어 보존, 복수형 떼기와 `ss` 예외, 숫자+단위, 단위 없는 숫자 무시, 조사 떼기(가장 긴 것), 2-gram, 순서 유지 |
| R-MT-30~34 | 반복 줄 제거 경계(3쪽), DF 컷과 N<4일 때 미적용, 강의록에 없는 용어가 많을수록 점수가 낮아짐, 짧은 문단은 0 |
| R-MT-40~43 | 문맥 창이 단원 경계를 넘지 않음, 쓸 수 없는 문단은 칸 수에서 빠짐, 임계값, `[]`, byPage가 byParagraph를 정확히 뒤집은 것 |
| R-MT-50~54 | ①②③ 각각을 하나만 어기면 false가 됨(기준값은 `options`로 줌), 옵션 없이 부른 결과 = `DEFAULT_*`를 넘긴 결과, `options`가 confident 말고는 바꾸지 않음 |
| R-MT-55~58 | 단원 점수 평균, 상위 N, 가장 짧은 구간(동점이면 앞쪽), 쪽 번호에 빈 곳이 있을 때, null |
| R-MT-59·60 | 연결 없는 쪽만 들어감, coverage 값 |
| R-MV-10~13 | 합성 문단 배열의 LCS로 지운 문단 찾기, 포함 관계 짝짓기, 키워드 대체 짝짓기, 짝 없음, `p.12–13` 해석, 정답 단원 고르기 |
| R-MV-20~25 | 작은 합성 MatchResult로 지표 A~E의 값 확인 |
| R-MV-30·35~37 | `confidenceGrid` 크기·순서·반올림, `pickConfidence` 고르기(동점, 조건을 만족하는 조합 없음, 표본 부족), null 규칙 |

`scripts/eval-matches.ts`(파일 읽기·출력)와 6.4절 도구는 단위 테스트하지 않는다.

## 8. 절차와 v0 범위

1. 이 명세의 합의를 받는다.
2. 테스트를 쓴다.
3. Red(테스트 실패)를 확인한다.
4. 테스트만 따로 커밋해 잠근다.
5. `shared/matches.ts`를 구현해 Green을 확인한다.
6. `npx tsx scripts/eval-matches.ts --set <set>`으로 기준선을 잰다. `package.json` 스크립트는 추가하지 않는다.
7. `npx tsx scripts/eval-matches.ts --tune`(모든 세트)으로 confident 기준을 고른다.
8. 상수와 `MATCHES_VERSION`을 확정하고 기록한다.

- **v0에 넣는 것**: 4절 전체(`weakPages`는 계산만), 6.1~6.3절.
- **v0 화면**: `bySection` 범위 이동, confident 문단 칩, 지적 클릭 시 양쪽 강조.
- **뒤로 미룸**: 6.4절 사람 확인 도구(먼저 손으로 해도 된다), 순서 보정(Viterbi), 한영 동의어 사전, 제목 가중치, Web Worker, `weakPages` 화면 표시.

## 9. 변경 이력

- 2026-12-11: 여유 정의를 "다음 순위"에서 "다른 쪽 중 최고 점수"로 바꿈(동점 1위는 confident가 아닌데 그 다음 쪽이 confident가 되는 문제).
- 2026-12-11: 승인. 실행은 `npx tsx scripts/eval-matches.ts`(package.json 스크립트 없음). 테스트 작성을 위해 `MatchOptions`·`isUsable`·목록 상수(R-MT-27·54)와 채점 함수 인터페이스(6.3.1절, R-MV-35~37)를 더했다.
- 2026-12-11: 초안. 시제품 측정(정규화 방식이 다름: 1위 점수로 나눔)을 바탕으로 썼다. R-MT-33 정규화로 바꿨으므로 기준선은 구현 후 다시 잰다.
