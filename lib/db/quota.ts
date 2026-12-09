// 목차 수·호출 횟수 제한. 담당: C 이유경 (팀 합의 2026-12-10)
// 하루 5회·단원당 3번·24시간 만료는 DB 함수(supabase/migrations)가 판단한다. 여기 값은 안내 문구용이며 SQL과 같아야 한다.

/** 검사 한 번의 최대 목차 수 (shared/sections.ts의 MAX_SECTIONS, SQL start_check와 같아야 한다) */
export const MAX_SECTION_COUNT = 30;

/** 단원 하나당 /api/check 최대 호출 수, 재시도 포함 (SQL use_check_section의 c_max_calls) */
export const MAX_SECTION_CALLS = 3;

/** checkId 유효 시간 (SQL use_check_section의 c_ttl) */
export const CHECK_TTL_HOURS = 24;

export function isValidSectionCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= MAX_SECTION_COUNT;
}
