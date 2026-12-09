// 로그인 관련 순수 함수 (서버·브라우저 공용). 담당: C 이유경

/** 로그인하지 않으면 /login으로 보내는 경로 */
export const PROTECTED_PREFIXES = ["/check", "/results"] as const;

export const LOGIN_PATH = "/login";
export const DEFAULT_AFTER_LOGIN = "/check";
export const OTP_LENGTH = 6;

export function isProtectedPath(pathname: string): boolean {
  return PROTECTED_PREFIXES.some((p) => pathname === p || pathname.startsWith(p + "/"));
}

/**
 * ?next= 값을 안전한 내부 경로로 바꾼다. 외부 주소(//evil.com, https://…)나
 * /login 자체는 막고 기본 경로로 보낸다.
 */
export function safeNextPath(raw: string | null | undefined, fallback: string = DEFAULT_AFTER_LOGIN): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) return fallback;
  try {
    const base = "http://internal.invalid";
    const url = new URL(raw, base);
    if (url.origin !== base) return fallback;
    if (url.pathname === LOGIN_PATH || url.pathname.startsWith(LOGIN_PATH + "/")) return fallback;
    return url.pathname + url.search + url.hash;
  } catch {
    return fallback;
  }
}

export function loginRedirectPath(nextPath: string): string {
  return `${LOGIN_PATH}?next=${encodeURIComponent(nextPath)}`;
}

/** 입력값에서 숫자만 남기고 6자리까지 자른다 (붙여넣기 "123 456" 대응) */
export function normalizeOtp(input: string): string {
  return input.replace(/\D/g, "").slice(0, OTP_LENGTH);
}

export function isValidOtp(code: string): boolean {
  return new RegExp(`^\\d{${OTP_LENGTH}}$`).test(code);
}

export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}
