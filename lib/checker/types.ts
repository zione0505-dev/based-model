// 검사 엔진 내부 타입. 명세: docs/specs/check-claude.md §3
import type { CheckRequest } from "../../shared/types";
import type { ClaudeUsage } from "./claudeClient";

/** 계약에서 outline은 필수지만(별도 PR), 통합 기간에는 화면이 아직 보내지 않을 수 있어 엔진은 선택으로 받는다 (R-C1-05) */
export type CheckSectionInput = Omit<CheckRequest, "outline" | "lecture"> & {
  outline?: { id: string; title: string }[];
  /** images는 비전 입력 1-a의 내부 확장. 1-b에서 shared/types.ts와 맞춘다 (R-C1-06, R-C1-18) */
  lecture: CheckRequest["lecture"] & { images?: LecturePageImage[] };
};

/** 강의록 쪽 하나를 렌더링한 이미지 (render-pages.md §4) */
export interface LecturePageImage {
  /** lecture.pages의 page 값 */
  page: number;
  mediaType: "image/jpeg";
  /** 표준 base64. "data:" 접두사, 줄바꿈 없음 */
  data: string;
}

export type DropReason =
  | "missing_field"
  | "invalid_category"
  | "unknown_paragraph"
  | "page_out_of_range"
  | "quote_not_found";

export const DROP_REASONS: readonly DropReason[] = [
  "missing_field",
  "invalid_category",
  "unknown_paragraph",
  "page_out_of_range",
  "quote_not_found",
];

export interface CheckLog {
  promptVersion: string;
  /** Claude 호출 횟수 (0: 호출하지 않음, 1, 2) */
  attempts: 0 | 1 | 2;
  /** 호출하지 않고 끝낸 이유. 호출했으면 null */
  skipped: "no_paragraphs" | null;
  outlineMissing: boolean;
  /** 모델 응답의 issues 배열 길이 */
  received: number;
  kept: number;
  dropped: Record<DropReason, number>;
  optionalSuggestedNulled: number;
  quoteOver200: number;
  extraFieldsIgnored: number;
  /** 실제로 응답한 모델(마지막 응답 기준). 호출하지 않았거나 알려 주지 않으면 null (R-C1-65) */
  model: string | null;
  /** 모든 시도의 토큰 사용량 합. 호출하지 않았으면 모두 0 (R-C1-64) */
  usage: ClaudeUsage;
  /** cachedContext에 넣은 이미지 수. 이미지가 없거나 호출하지 않았으면 0 (R-C1-66) */
  images: number;
}
