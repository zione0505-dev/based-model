// 하루 검사 횟수와 목차 수 제한. 담당: C 이유경 (팀 합의 2026-12-10)

/** 사용자별 하루 검사 횟수 (한국 시간 자정 기준, checkId 발급 수로 센다) */
export const DAILY_CHECK_LIMIT = 5;

/** 검사 한 번의 최대 목차 수 (shared/sections.ts의 MAX_SECTIONS와 같아야 한다) */
export const MAX_SECTION_COUNT = 30;

export function isValidSectionCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= MAX_SECTION_COUNT;
}

/**
 * UNLIMITED_EMAILS(쉼표 구분)에 있는 이메일이면 true. 대소문자·앞뒤 공백은 무시한다.
 * 팀원 테스트용. 서버 환경변수라 브라우저에서는 알 수 없다.
 */
export function isUnlimitedEmail(
  email: string | null | undefined,
  list: string | undefined = process.env.UNLIMITED_EMAILS,
): boolean {
  if (!email || !list) return false;
  const target = email.trim().toLowerCase();
  return list
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .some((e) => e !== "" && e === target);
}
