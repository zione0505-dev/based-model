// 근거 검증 (R-A-01, 팀 가이드 16절). 명세: docs/specs/check-claude.md §5.5
// "인용 근거가 지정 페이지에 존재하지 않으면 지적을 숨긴다."

/** R-C1-40: NFC → 연속 공백(\s)을 스페이스 1개로 → 앞뒤 제거 */
export function normalizeForQuote(s: string): string {
  return s.normalize("NFC").replace(/\s+/g, " ").trim();
}

/** R-C1-41~44: 지정 쪽 텍스트 안에 정규화한 인용이 그대로 있으면 true */
export function verifyQuote(quote: string, pageText: string): boolean {
  const q = normalizeForQuote(quote);
  if (q === "") return false; // R-C1-42
  return normalizeForQuote(pageText).includes(q);
}
