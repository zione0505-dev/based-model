// 공용 타입. 변경 시 3명 합의 후 docs/api-contract.md와 함께 수정한다.

export type Category = "essential" | "supplement" | "optional";

export type CheckStatus = "done" | "failed";

// ---- POST /api/check/start (검사 시작, checkId 발급) ----

export interface CheckStartRequest {
  /** 이번 검사의 목차 수 (1~30) */
  sectionCount: number;
}

export interface CheckStartResponse {
  checkId: string;
  /** 오늘 남은 횟수. 무제한 사용자(unlimited_users)는 null */
  remaining: number | null;
  /** 하루 한도(5). 무제한 사용자(unlimited_users)는 null */
  limit: number | null;
}

/** 하루 한도를 넘었을 때 429 body */
export interface DailyLimitError {
  error: string;
  code: "daily_limit";
  remaining: 0;
  /** 다음 한국 시간 자정 (ISO 8601, UTC 표기) */
  resetAt: string;
}

// ---- POST /api/check 요청 (목차 하나, 텍스트만. 원본 파일은 보내지 않는다) ----

export type NoteFormat = "docx" | "pdf" | "txt";

export interface NoteParagraph {
  /** shared/ 공통 함수로 만든 ID, p001부터. docx는 모든 <w:p>(빈 문단 포함) 순서, PDF/TXT는 빈 줄 기준 문단 순서 */
  id: string;
  text: string;
}

export interface LecturePage {
  /** 강의록 PDF 페이지 번호 (1부터) */
  page: number;
  text: string;
}

export interface CheckRequest {
  /** POST /api/check/start가 발급한다. 모든 목차 호출에 같은 값 */
  checkId: string;
  section: { id: string; title: string };
  /** 정리본 전체 목차 목록(문서 순서). 같은 검사의 모든 호출에서 같아야 한다(프롬프트 캐싱) */
  outline: { id: string; title: string }[];
  /** paragraphs에는 이 목차에 속한 문단만 넣는다 */
  note: { fileName: string; format: NoteFormat; paragraphs: NoteParagraph[] };
  lecture: { fileName: string; pages: LecturePage[] };
}

// ---- 검사 결과 ----

export interface Issue {
  /** 목차 id 접두 (예: s01-1) */
  id: string;
  section: string;
  concept: string;
  category: Category;
  reason: string;
  /** 강의록 PDF 페이지 번호 */
  sourcePage: number;
  /** 강의록 원문 인용. 지어내지 않는다. */
  sourceQuote: string;
  /** 추가 제안 문장. 제안할 수 없으면 null */
  suggestedText: string | null;
  /** 메모를 달 기존 정리본 문단 ID (p001 형식) */
  targetParagraphId: string;
  /** 해당 문단의 원문. 메모를 달기 전에 이 값으로 문단을 한 번 더 확인한다 (수정하지 않는다) */
  targetText: string;
}

export interface CheckSummary {
  essential: number;
  supplement: number;
  optional: number;
}

/** 브라우저가 목차별 결과를 합친 전체 결과 */
export interface CheckResult {
  checkId: string;
  status: CheckStatus;
  summary: CheckSummary;
  issues: Issue[];
}

/** POST /api/save 요청. 서버는 sourceQuote·targetText를 200자 이내로 잘라 저장한다. user_id는 세션에서 정한다 */
export interface SaveRequest {
  checkId: string;
  issues: Issue[];
  acceptedIssueIds: string[];
}

/** POST /api/check 응답 (목차 하나의 결과) */
export interface SectionCheckResult extends CheckResult {
  sectionId: string;
}
