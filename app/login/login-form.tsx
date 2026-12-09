"use client";

// 이메일 → 6자리 코드 → 로그인. 링크 방식은 쓰지 않는다.

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { createSupabaseBrowserClient } from "@/lib/auth/client";
import { isValidEmail, isValidOtp, normalizeOtp, OTP_LENGTH } from "@/lib/auth";

type Step = "email" | "code";

export function LoginForm({ next }: { next: string }) {
  const router = useRouter();
  const [step, setStep] = useState<Step>("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  async function sendCode() {
    setError(null);
    setInfo(null);
    const trimmed = email.trim();
    if (!isValidEmail(trimmed)) {
      setError("이메일 형식을 확인하세요.");
      return;
    }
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
      setPending(false);
    }
  }

  async function verifyCode() {
    setError(null);
    if (!isValidOtp(code)) {
      setError(`${OTP_LENGTH}자리 숫자를 입력하세요.`);
      return;
    }
    setPending(true);
    try {
      const { error } = await createSupabaseBrowserClient().auth.verifyOtp({ email, token: code, type: "email" });
      if (error) {
        setError(toKoreanError(error.message));
        return;
      }
      router.replace(next);
      router.refresh();
    } finally {
      setPending(false);
    }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (pending) return;
    void (step === "email" ? sendCode() : verifyCode());
  }

  return (
    <form onSubmit={onSubmit} className="space-y-3">
      {step === "email" ? (
        <label className="block">
          <span className="mb-1 block text-sm">이메일</span>
          <input
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="w-full rounded border px-3 py-2"
          />
        </label>
      ) : (
        <label className="block">
          <span className="mb-1 block text-sm">{OTP_LENGTH}자리 코드</span>
          <input
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={OTP_LENGTH + 2}
            required
            value={code}
            onChange={(e) => setCode(normalizeOtp(e.target.value))}
            className="w-full rounded border px-3 py-2 tracking-widest"
          />
        </label>
      )}

      {info && <p className="text-sm text-gray-600">{info}</p>}
      {error && (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      )}

      <button type="submit" disabled={pending} className="w-full rounded bg-black px-3 py-2 text-white disabled:opacity-50">
        {pending ? "처리 중…" : step === "email" ? "코드 받기" : "로그인"}
      </button>

      {step === "code" && (
        <div className="flex justify-between text-sm">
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

function toKoreanError(message: string): string {
  const m = message.toLowerCase();
  if (m.includes("expired") || m.includes("invalid")) return "코드가 틀렸거나 만료되었습니다. 다시 받아 주세요.";
  if (m.includes("rate limit") || m.includes("security purposes") || m.includes("too many"))
    return "요청이 너무 잦습니다. 잠시 후 다시 시도하세요.";
  if (m.includes("signups not allowed")) return "가입이 허용되지 않은 이메일입니다.";
  return `로그인 중 오류가 났습니다: ${message}`;
}
