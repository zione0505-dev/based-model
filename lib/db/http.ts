// API 오류 응답 만들기. body는 { error, code } (+ 필요한 값).

import { NextResponse } from "next/server";
import type { ApiErrorBody } from "../auth/require-user";

export function apiError<T extends object = object>(
  status: number,
  code: string,
  error: string,
  extra?: T,
): NextResponse<ApiErrorBody & T> {
  return NextResponse.json({ error, code, ...(extra as T) }, { status });
}
