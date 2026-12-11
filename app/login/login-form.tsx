"use client";

// 이메일 → 6자리 코드 → 로그인. 링크 방식은 쓰지 않는다.

import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import { createSupabaseBrowserClient } from "@/lib/auth/client";
import { isValidEmail, isValidOtp, normalizeOtp, OTP_LENGTH } from "@/lib/auth";

type Step = "email" | "code";

// 초록 주 버튼. 테마(components/theme.css)에 초록이 없어 로그인 화면에만 임의값으로 둔다.
// #15803d 위 흰 글자 대비 약 5:1 (WCAG AA).
const PRIMARY_BUTTON =
  "flex min-h-control w-full items-center justify-center rounded-card bg-[#15803d] px-control-x py-tight text-center text-body font-semibold text-on-ink transition-colors hover:bg-[#166534] disabled:cursor-not-allowed disabled:bg-line-strong disabled:text-subtle";

export function LoginForm({ next }: { next: string }) {
  const router = useRouter();
  const [step, setStep] = useState<Step>("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  // state는 다음 렌더에야 바뀌므로, 같은 순간 두 번 보내는 것(자동 제출 + Enter 등)은 ref로 막는다.
  const inFlight = useRef(false);

  async function sendCode() {
    if (inFlight.current) return;
    setError(null);
    setInfo(null);
    const trimmed = email.trim();
    if (!isValidEmail(trimmed)) {
      setError("이메일 형식을 확인하세요.");
      return;
    }
    inFlight.current = true;
    setPending(true);
    try {
      const { error } = await createSupabaseBrowserClient().auth.signInWithOtp({
        email: trimmed,
        options: { shouldCreateUser: true },
      });
      if (error) {
        setError(toKoreanError(error.message));
        return;
      }
      setEmail(trimmed);
      setCode("");
      setStep("code");
      setInfo(`${trimmed}로 ${OTP_LENGTH}자리 코드를 보냈습니다. 메일함(스팸함 포함)을 확인하세요.`);
    } finally {
      inFlight.current = false;
      setPending(false);
    }
  }

  async function verifyCode(token: string) {
    if (inFlight.current) return;
    setError(null);
    if (!isValidOtp(token)) {
      setError(`${OTP_LENGTH}자리 숫자를 입력하세요.`);
      return;
    }
    inFlight.current = true;
    setPending(true);
    let ok = false;
    try {
      const { error } = await createSupabaseBrowserClient().auth.verifyOtp({ email, token, type: "email" });
      if (error) {
        setError(toKoreanError(error.message));
        return;
      }
      ok = true;
      router.replace(next);
      router.refresh();
    } finally {
      // 성공하면 화면을 떠나는 중이므로 잠금을 풀지 않는다(이동 중 다시 제출 방지).
      if (!ok) {
        inFlight.current = false;
        setPending(false);
      }
    }
  }

  function onCodeChange(raw: string) {
    const value = normalizeOtp(raw); // 붙여넣은 "123 456", "123-456"도 숫자만 남긴다
    setCode(value);
    if (value.length === OTP_LENGTH) void verifyCode(value);
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    void (step === "email" ? sendCode() : verifyCode(code));
  }

  return (
    <form onSubmit={onSubmit} className="space-y-3">
      {step === "email" ? (
        <label className="block">
          <span className="mb-1 block text-small">이메일</span>
          <input
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="w-full rounded-card border border-line-strong px-3 py-2 text-body"
          />
        </label>
      ) : (
        <label className="block">
          <span className="mb-1 block text-small">{OTP_LENGTH}자리 코드</span>
          <OtpInput value={code} onChange={onCodeChange} disabled={pending} />
        </label>
      )}

      {info && <p className="text-small text-muted">{info}</p>}
      {error && (
        <p role="alert" className="text-small text-danger">
          {error}
        </p>
      )}

      <button type="submit" disabled={pending} className={PRIMARY_BUTTON}>
        {pending ? "처리 중…" : step === "email" ? "코드 받기" : "로그인"}
      </button>

      {step === "code" && (
        <div className="flex justify-between text-small">
          <button type="button" onClick={() => void sendCode()} disabled={pending} className="underline">
            코드 다시 받기
          </button>
          <button
            type="button"
            onClick={() => {
              setStep("email");
              setCode("");
              setError(null);
              setInfo(null);
            }}
            className="underline"
          >
            이메일 다시 입력
          </button>
        </div>
      )}
    </form>
  );
}

/**
 * 6칸으로 보이는 코드 입력. 실제 입력은 input 하나라서 붙여넣기·문자 자동 채우기(one-time-code)가 그대로 된다.
 * 칸은 그림일 뿐이다(aria-hidden).
 *
 * 쌓는 순서: input(아래) → 6칸(위, pointer-events-none).
 * - 누르기는 칸을 지나 아래 input에 닿으므로 어디를 눌러도 입력된다.
 * - 칸이 위에 있으므로 브라우저 자동 채우기(:autofill)가 input 바탕을 칠해도 숫자가 가려지지 않는다.
 * 숫자 색은 text-ink(#000)로 고정한다. 물려받는 body 색(--foreground)은 다크 모드에서 #ededed라
 * 흰 칸(bg-surface) 위에서 숫자가 안 보였다.
 */
function OtpInput({ value, onChange, disabled }: { value: string; onChange: (v: string) => void; disabled: boolean }) {
  const [focused, setFocused] = useState(false);
  const active = Math.min(value.length, OTP_LENGTH - 1);

  return (
    <div className="relative">
      <div aria-hidden="true" className="pointer-events-none relative z-10 grid grid-cols-6 gap-2">
        {Array.from({ length: OTP_LENGTH }, (_, i) => (
          <div
            key={i}
            data-otp-slot={i}
            className={`flex h-14 items-center justify-center rounded-card border-2 text-title font-semibold text-ink tabular-nums ${
              focused && i === active ? "border-ink" : "border-line-strong"
            } ${disabled ? "bg-surface-hover" : "bg-surface"}`}
          >
            {value[i] ?? ""}
          </div>
        ))}
      </div>
      <input
        type="text"
        inputMode="numeric"
        autoComplete="one-time-code"
        required
        value={value}
        readOnly={disabled} // disabled면 포커스가 빠지므로 확인 중에는 readOnly로 막는다
        onChange={(e) => onChange(e.target.value)}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        // 숫자는 위 칸에 그리므로 input 글자·커서는 투명하게. 16px 이상이라 iOS가 확대하지 않는다.
        className="absolute inset-0 z-0 h-full w-full bg-transparent text-body text-transparent caret-transparent outline-none selection:bg-transparent"
      />
    </div>
  );
}

function toKoreanError(message: string): string {
  const m = message.toLowerCase();
  if (m.includes("expired") || m.includes("invalid")) return "코드가 틀렸거나 만료되었습니다. 다시 받아 주세요.";
  if (m.includes("rate limit") || m.includes("security purposes") || m.includes("too many"))
    return "요청이 너무 잦습니다. 잠시 후 다시 시도하세요.";
  if (m.includes("signups not allowed")) return "가입이 허용되지 않은 이메일입니다.";
  return `로그인 중 오류가 났습니다: ${message}`;
}
