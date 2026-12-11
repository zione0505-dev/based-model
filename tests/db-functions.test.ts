// supabase/migrations의 SQL을 PGlite(브라우저·Node용 Postgres)에서 실제로 실행해
// start_check, use_check_section이 search_path = ''인 상태에서도 동작하는지 확인한다. 네트워크·운영 DB를 쓰지 않는다.
//
// Supabase 흉내: anon·authenticated·service_role 역할, auth.users 표,
// auth.uid()(request.jwt.claim.sub 설정값을 읽음), public 스키마 기본 권한.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite, type Transaction } from "@electric-sql/pglite";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { truncateChars } from "../lib/db/request";

const MIGRATIONS = join(__dirname, "..", "supabase", "migrations");
const FIRST = readFileSync(join(MIGRATIONS, "20261210000000_checks_quota.sql"), "utf8");
const SEARCH_PATH = readFileSync(join(MIGRATIONS, "20261210010000_functions_search_path.sql"), "utf8");

const ALICE = "11111111-1111-4111-8111-111111111111";
const BOB = "22222222-2222-4222-8222-222222222222";
const TEAM = "33333333-3333-4333-8333-333333333333";

const SUPABASE_STUB = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin;

  grant usage on schema public to anon, authenticated, service_role;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant all on sequences to anon, authenticated, service_role;
  alter default privileges in schema public grant execute on functions to anon, authenticated, service_role;

  create schema auth;
  grant usage on schema auth to anon, authenticated, service_role;
  create table auth.users (id uuid primary key, email text);
  create function auth.uid() returns uuid language sql stable as $$
    select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
  $$;
`;

async function freshDb(): Promise<PGlite> {
  const db = await PGlite.create();
  await db.exec(SUPABASE_STUB);
  return db;
}

type StartRow = { allowed: boolean; check_id: string | null; used: number; daily_limit: number | null; reset_at: Date };
type SectionRow = { status: string; section_count: number | null; calls: number | null };

let db: PGlite;

/** 로그인 사용자(authenticated 역할) 한 명으로 트랜잭션 하나를 돌린다. searchPath로 호출자 search_path를 바꿔 본다. */
async function asUser<T>(uid: string | null, fn: (tx: Transaction) => Promise<T>, searchPath?: string): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.exec("set local role authenticated");
    await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [uid ?? ""]);
    if (searchPath) await tx.exec(`set local search_path = ${searchPath}`);
    return fn(tx);
  });
}

const startCheck = (uid: string | null, sections = 3, searchPath?: string) =>
  asUser(uid, async (tx) => (await tx.query<StartRow>("select * from public.start_check($1)", [sections])).rows[0], searchPath);

const useSection = (uid: string, checkId: string, sectionId: string, outline: number | null = null, searchPath?: string) =>
  asUser(
    uid,
    async (tx) =>
      (await tx.query<SectionRow>("select * from public.use_check_section($1, $2, $3)", [checkId, sectionId, outline])).rows[0],
    searchPath,
  );

beforeAll(async () => {
  db = await freshDb();
  await db.exec(FIRST);
  await db.exec(SEARCH_PATH);
  await db.query("insert into auth.users (id, email) values ($1, 'a@x'), ($2, 'b@x'), ($3, 't@x')", [ALICE, BOB, TEAM]);
  await db.query("insert into public.unlimited_users (user_id, note) values ($1, '팀원')", [TEAM]);
}, 60_000);

afterAll(async () => {
  await db?.close();
});

describe("새 마이그레이션 적용 결과", () => {
  it("두 함수 모두 SECURITY DEFINER + search_path=\"\"", async () => {
    const { rows } = await db.query<{ fn: string; prosecdef: boolean; proconfig: string[] }>(
      `select p.oid::regprocedure::text as fn, p.prosecdef, p.proconfig
       from pg_catalog.pg_proc p
       where p.pronamespace = 'public'::regnamespace and p.proname in ('start_check', 'use_check_section')
       order by 1`,
    );
    expect(rows).toEqual([
      { fn: "start_check(integer)", prosecdef: true, proconfig: ['search_path=""'] },
      { fn: "use_check_section(uuid,text,integer)", prosecdef: true, proconfig: ['search_path=""'] },
    ]);
  });

  it("실행 권한은 authenticated만 (anon·service_role·public 없음)", async () => {
    const { rows } = await db.query<{ fn: string; role: string; ok: boolean }>(
      `select f.fn, r.role, has_function_privilege(r.role, f.fn, 'execute') as ok
       from (values ('public.start_check(integer)'), ('public.use_check_section(uuid, text, integer)')) f(fn)
       cross join (values ('anon'), ('authenticated'), ('service_role')) r(role)`,
    );
    for (const r of rows) expect(r.ok, `${r.role} → ${r.fn}`).toBe(r.role === "authenticated");
  });

  it("두 번 실행해도 같은 결과 (CREATE OR REPLACE)", async () => {
    await expect(db.exec(SEARCH_PATH)).resolves.toBeDefined();
  });

  it("첫 마이그레이션 없이 실행하면 아무것도 바꾸지 않고 멈춘다", async () => {
    const empty = await freshDb();
    try {
      await expect(empty.exec(SEARCH_PATH)).rejects.toThrow(/20261210000000_checks_quota\.sql 최신본을 먼저 실행하세요/);
      await empty.exec("rollback"); // 파일의 begin이 열어 둔 (실패한) 트랜잭션을 닫는다
      const { rows } = await empty.query("select 1 from pg_catalog.pg_proc where proname = 'start_check'");
      expect(rows).toHaveLength(0);
    } finally {
      await empty.close();
    }
  });
});

describe("호출자 search_path를 바꿔도 public 것만 쓴다", () => {
  beforeAll(async () => {
    // 같은 이름의 가짜 표·함수를 evil 스키마에 만들고, 호출자가 evil을 먼저 찾게 한다
    await db.exec(`
      create schema evil;
      grant usage on schema evil to authenticated;
      create table evil.checks (like public.checks including all);
      create table evil.unlimited_users (user_id uuid primary key);
      create table evil.check_section_calls (like public.check_section_calls including all);
      grant all on all tables in schema evil to authenticated;
      create function evil.now() returns timestamptz language sql as $$ select timestamptz '2000-01-01' $$;
      create function evil.count(anyelement) returns bigint language sql as $$ select 0::bigint $$;
      grant execute on all functions in schema evil to authenticated;
    `);
    await db.query("insert into evil.unlimited_users values ($1)", [BOB]); // 가짜 무제한 등록
  });

  for (const searchPath of ["evil, public", "evil", "''"]) {
    it(`search_path = ${searchPath}`, async () => {
      const before = (await db.query<{ n: number }>("select count(*)::int as n from public.checks where user_id = $1", [BOB]))
        .rows[0].n;
      const started = await startCheck(BOB, 2, searchPath);
      expect(started.allowed).toBe(true);
      expect(started.daily_limit).toBe(5); // evil.unlimited_users는 무시된다
      expect(started.used).toBe(before + 1);
      expect(started.reset_at.getTime()).toBeGreaterThan(Date.now()); // evil.now()(2000년)를 쓰지 않았다

      const section = await useSection(BOB, started.check_id!, "s01", 2, searchPath);
      expect(section).toEqual({ status: "ok", section_count: 2, calls: 1 });

      const evilRows = await db.query<{ n: number }>(
        "select (select count(*) from evil.checks)::int + (select count(*) from evil.check_section_calls)::int as n",
      );
      expect(evilRows.rows[0].n).toBe(0);
    });
  }

  afterAll(async () => {
    await db.exec("drop schema evil cascade; delete from public.checks where user_id = '" + BOB + "'");
  });
});

describe("start_check", () => {
  it("로그인 안 하면 거절 (28000)", async () => {
    await expect(startCheck(null)).rejects.toMatchObject({ code: "28000" });
  });

  it("section_count 범위 밖이면 거절 (22023)", async () => {
    await expect(startCheck(ALICE, 0)).rejects.toMatchObject({ code: "22023" });
    await expect(startCheck(ALICE, 31)).rejects.toMatchObject({ code: "22023" });
  });

  it("하루 5회까지, 6번째는 allowed=false이고 행을 넣지 않는다", async () => {
    for (let i = 1; i <= 5; i++) {
      const r = await startCheck(ALICE);
      expect(r).toMatchObject({ allowed: true, used: i, daily_limit: 5 });
      expect(r.check_id).toMatch(/^[0-9a-f-]{36}$/);
    }
    const sixth = await startCheck(ALICE);
    expect(sixth).toMatchObject({ allowed: false, check_id: null, used: 5, daily_limit: 5 });
    const { rows } = await db.query<{ n: number }>("select count(*)::int as n from public.checks where user_id = $1", [ALICE]);
    expect(rows[0].n).toBe(5);
  });

  it("reset_at은 다음 한국 자정 (UTC 15:00)", async () => {
    const r = await startCheck(TEAM);
    expect(r.reset_at.getUTCHours()).toBe(15);
    expect(r.reset_at.getUTCMinutes()).toBe(0);
    const hoursLeft = (r.reset_at.getTime() - Date.now()) / 3_600_000;
    expect(hoursLeft).toBeGreaterThan(0);
    expect(hoursLeft).toBeLessThanOrEqual(24);
  });

  it("unlimited_users는 제한 없음 (daily_limit null)", async () => {
    for (let i = 0; i < 6; i++) {
      const r = await startCheck(TEAM);
      expect(r).toMatchObject({ allowed: true, daily_limit: null });
    }
  });

  it("사용자가 checks에 직접 넣을 수 없다", async () => {
    await expect(
      asUser(ALICE, (tx) => tx.query("insert into public.checks (section_count) values (1)")),
    ).rejects.toThrow(/permission denied/);
  });
});

describe("use_check_section", () => {
  let checkId: string;

  beforeAll(async () => {
    const r = await startCheck(TEAM, 3);
    checkId = r.check_id!;
  });

  it("같은 단원은 3번까지, 4번째는 retry_limit", async () => {
    expect(await useSection(TEAM, checkId, "s01", 3)).toEqual({ status: "ok", section_count: 3, calls: 1 });
    expect(await useSection(TEAM, checkId, "s01", 3)).toEqual({ status: "ok", section_count: 3, calls: 2 });
    expect(await useSection(TEAM, checkId, "s01", 3)).toEqual({ status: "ok", section_count: 3, calls: 3 });
    expect(await useSection(TEAM, checkId, "s01", 3)).toEqual({ status: "retry_limit", section_count: 3, calls: 3 });
    expect(await useSection(TEAM, checkId, "s02")).toEqual({ status: "ok", section_count: 3, calls: 1 });
  });

  it("범위 밖·형식 오류·outline 길이 불일치는 횟수를 올리지 않는다", async () => {
    expect(await useSection(TEAM, checkId, "s04")).toMatchObject({ status: "out_of_range" });
    expect(await useSection(TEAM, checkId, "s00")).toMatchObject({ status: "out_of_range" });
    expect(await useSection(TEAM, checkId, "x1")).toMatchObject({ status: "out_of_range" });
    expect(await useSection(TEAM, checkId, "s03", 2)).toMatchObject({ status: "outline_mismatch" });
    const { rows } = await db.query("select 1 from public.check_section_calls where check_id = $1 and section_id = 's03'", [
      checkId,
    ]);
    expect(rows).toHaveLength(0);
  });

  it("남의 검사·없는 검사는 not_found", async () => {
    expect(await useSection(ALICE, checkId, "s03")).toEqual({ status: "not_found", section_count: null, calls: null });
    expect(await useSection(TEAM, "00000000-0000-4000-8000-000000000000", "s01")).toMatchObject({ status: "not_found" });
  });

  it("만든 지 24시간이 지나면 expired", async () => {
    const old = await startCheck(TEAM, 1);
    await db.query("update public.checks set created_at = now() - interval '25 hours' where id = $1", [old.check_id]);
    expect(await useSection(TEAM, old.check_id!, "s01")).toEqual({ status: "expired", section_count: 1, calls: null });
  });

  it("로그인 안 하면 거절 (28000)", async () => {
    await expect(
      asUser(null, (tx) => tx.query("select * from public.use_check_section($1, 's01')", [checkId])),
    ).rejects.toMatchObject({ code: "28000" });
  });
});

describe("저장 API(/api/save·rating·feedback)가 쓰는 SQL이 RLS·제약 안에서 동작한다", () => {
  let mine: string;
  let others: string;

  beforeAll(async () => {
    mine = (await startCheck(TEAM, 2)).check_id!;
    others = (await startCheck(BOB, 1)).check_id!;
  });

  const issueSql = `
    insert into public.issues as t (check_id, user_id, issue_id, section, concept, category, reason, source_page,
                                    source_quote, suggested_text, target_paragraph_id, target_text, accepted)
    values ($1, $2, $3, '[예시]', '[예시]', 'essential', '[예시]', 1, $4, null, 'p001', $5, false)
    on conflict (check_id, issue_id) do update
      set source_quote = excluded.source_quote, target_text = excluded.target_text, accepted = excluded.accepted`;

  it("이모지 200자(truncateChars 결과)는 char_length 200 제약을 통과하고, 201자는 막힌다", async () => {
    const quote = truncateChars("😀".repeat(250));
    await asUser(TEAM, (tx) => tx.query(issueSql, [mine, TEAM, "s01-1", quote, truncateChars("a" + "🩺".repeat(250))]));
    const { rows } = await db.query<{ n: number; len: number }>(
      "select char_length(source_quote) as n, octet_length(source_quote) as len from public.issues where check_id = $1",
      [mine],
    );
    expect(rows).toEqual([{ n: 200, len: 800 }]);
    await expect(
      asUser(TEAM, (tx) => tx.query(issueSql, [mine, TEAM, "s01-2", "😀".repeat(201), "x"])),
    ).rejects.toMatchObject({ code: "23514" });
  });

  it("같은 (check_id, issue_id)로 다시 넣으면 덮어쓰고, 오래된 issue_id는 지울 수 있다", async () => {
    await asUser(TEAM, async (tx) => {
      await tx.query(issueSql, [mine, TEAM, "s01-1", "바뀐 인용", "x"]);
      await tx.query(issueSql, [mine, TEAM, "s02-1", "새 인용", "x"]);
      await tx.query("delete from public.issues where check_id = $1 and issue_id = any($2)", [mine, ["s02-1"]]);
      await tx.query("update public.checks set summary = $2, saved_at = now() where id = $1", [mine, { essential: 1 }]);
    });
    const { rows } = await db.query("select issue_id, source_quote from public.issues where check_id = $1", [mine]);
    expect(rows).toEqual([{ issue_id: "s01-1", source_quote: "바뀐 인용" }]);
    const saved = await db.query<{ saved: boolean }>("select saved_at is not null as saved from public.checks where id = $1", [mine]);
    expect(saved.rows[0].saved).toBe(true);
  });

  it("남의 검사에는 issues·ratings·feedback을 붙일 수 없고, 남의 checks는 보이지 않는다", async () => {
    await expect(asUser(TEAM, (tx) => tx.query(issueSql, [others, TEAM, "s01-1", "q", "x"]))).rejects.toMatchObject({
      code: "23503",
    });
    await expect(asUser(TEAM, (tx) => tx.query(issueSql, [others, BOB, "s01-1", "q", "x"]))).rejects.toThrow(
      /row-level security/,
    );
    await expect(
      asUser(TEAM, (tx) =>
        tx.query("insert into public.ratings (check_id, user_id, issue_id, rating) values ($1, $2, 's01-1', 'up')", [others, TEAM]),
      ),
    ).rejects.toMatchObject({ code: "23503" });
    await expect(
      asUser(TEAM, (tx) => tx.query("insert into public.feedback (check_id, user_id, message) values ($1, $2, 'x')", [others, TEAM])),
    ).rejects.toMatchObject({ code: "23503" });
    const seen = await asUser(TEAM, (tx) => tx.query("select id from public.checks where id = $1", [others]));
    expect(seen.rows).toHaveLength(0);
  });

  it("ratings는 (user_id, check_id, issue_id) upsert로 덮어쓰고, feedback은 check_id 없이도 들어간다", async () => {
    const rateSql = `insert into public.ratings (check_id, user_id, issue_id, rating, updated_at) values ($1, $2, 's01-1', $3, now())
      on conflict (user_id, check_id, issue_id) do update set rating = excluded.rating, updated_at = excluded.updated_at`;
    await asUser(TEAM, async (tx) => {
      await tx.query(rateSql, [mine, TEAM, "up"]);
      await tx.query(rateSql, [mine, TEAM, "down"]);
      await tx.query("insert into public.feedback (check_id, user_id, message) values (null, $1, '좋아요')", [TEAM]);
    });
    const r = await db.query("select rating from public.ratings where check_id = $1", [mine]);
    expect(r.rows).toEqual([{ rating: "down" }]);
    const f = await db.query("select check_id from public.feedback where user_id = $1", [TEAM]);
    expect(f.rows).toEqual([{ check_id: null }]);
  });
});
