// 저장 API(save·rating·feedback) 공통: 요청 본문 읽기, checkId 확인, 글자 단위 자르기. 담당: C 이유경

import type { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ApiErrorBody } from "../auth/require-user";
import { apiError } from "./http";

/** 요청 본문 최대 크기 (4 MiB). 넘으면 413 payload_too_large */
export const MAX_BODY_BYTES = 4 * 1024 * 1024;

/** DB의 source_quote·target_text 길이 제한 (char_length, 코드 포인트 단위) */
export const MAX_QUOTE_CHARS = 200;

type Fail = { ok: false; response: NextResponse<ApiErrorBody> };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

/**
 * 글자(코드 포인트) 단위로 max자까지 자른다. DB의 char_length와 같은 단위라 이모지(서로게이트 쌍)가 반으로 갈리지 않는다.
 * JS의 s.length·slice는 UTF-16 단위라 이모지를 2자로 세고 반쪽을 남길 수 있어 쓰지 않는다.
 */
export function truncateChars(value: string, max = MAX_QUOTE_CHARS): string {
  return [...value].slice(0, max).join("");
}

/** 글자(코드 포인트) 수 */
export function charLength(value: string): number {
  return [...value].length;
}

export function badRequest(message: string, code = "invalid_request"): Fail {
  return { ok: false, response: apiError(400, code, message) };
}

/**
 * 본문을 MAX_BODY_BYTES까지만 읽어 JSON으로 바꾼다.
 * Content-Length가 크면 읽지 않고 413, 헤더가 없거나 틀려도 읽는 도중 한도를 넘으면 413.
 * JSON이 아니면 400 invalid_request.
 */
export async function readJsonBody(request: Request, maxBytes = MAX_BODY_BYTES): Promise<{ ok: true; body: unknown } | Fail> {
  const tooLarge = (): Fail => ({
    ok: false,
    response: apiError(413, "payload_too_large", `요청이 너무 큽니다 (최대 ${Math.floor(maxBytes / 1024 / 1024)}MB).`),
  });

  const declared = Number(request.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) return tooLarge();

  if (!request.body) return badRequest("요청 본문이 없습니다.");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => {});
      return tooLarge();
    }
    chunks.push(value);
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    bytes.set(c, offset);
    offset += c.byteLength;
  }
  try {
    return { ok: true, body: JSON.parse(new TextDecoder().decode(bytes)) };
  } catch {
    return badRequest("요청 본문이 올바른 JSON이 아닙니다.");
  }
}

/**
 * checkId가 로그인한 사용자의 검사인지 확인한다. RLS가 본인 행만 보여 주므로 남의 검사는 "없음"으로 보인다.
 *   400 invalid_check_id, 404 check_not_found (없는 검사와 남의 검사를 구분하지 않는다), 500 db_error
 */
export async function requireOwnCheck(supabase: SupabaseClient, checkId: unknown): Promise<{ ok: true; checkId: string } | Fail> {
  if (!isUuid(checkId)) {
    return badRequest("checkId 형식이 올바르지 않습니다. /api/check/start에서 받은 값을 쓰세요.", "invalid_check_id");
  }
  const { data, error } = await supabase.from("checks").select("id").eq("id", checkId).maybeSingle();
  if (error) return { ok: false, response: apiError(500, "db_error", "검사 정보를 확인하지 못했습니다.") };
  if (!data) return { ok: false, response: apiError(404, "check_not_found", "검사를 찾을 수 없습니다.") };
  return { ok: true, checkId };
}
