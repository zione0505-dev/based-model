-- start_check, use_check_section의 search_path를 고정하고 함수 안의 이름에 스키마를 붙인다. 담당: C 이유경
-- Supabase 대시보드 → SQL Editor에 이 파일 전체를 붙여 넣고 한 번 실행한다.
-- 20261210000000_checks_quota.sql(최신본)을 이미 실행한 DB에 쓴다. 그 파일은 고치지 않는다.
--
-- 바뀌는 것
--   * 두 함수 모두 SET search_path = '' (SECURITY DEFINER 함수가 호출자의 search_path에 있는
--     같은 이름의 표·함수를 대신 쓰지 않게 한다).
--   * 표는 public., 로그인 사용자는 auth.uid(), 내장 함수는 pg_catalog.를 붙인다.
--     (search_path가 ''이어도 pg_catalog는 항상 먼저 찾지만, 이름만 봐도 어디 것인지 알게 적는다.
--      연산자(||, >=)와 AT TIME ZONE 같은 SQL 문법은 pg_catalog 것만 쓰이므로 그대로 둔다.)
--   * 인자·반환 형식·동작은 그대로다. CREATE OR REPLACE라서 기존 실행 권한도 유지되고,
--     아래에서 권한을 한 번 더 같은 값으로 맞춘다. 여러 번 실행해도 결과가 같다.
--
-- 실행 뒤 확인 (두 행 모두 config에 search_path=""가 보여야 한다):
--   select p.oid::regprocedure as fn, p.prosecdef as security_definer, p.proconfig as config
--   from pg_catalog.pg_proc p
--   where p.pronamespace = 'public'::regnamespace and p.proname in ('start_check', 'use_check_section');

begin;

-- 최신본 첫 SQL이 실행된 DB인지 확인한다. 옛 버전(start_check(uuid, integer, integer))만 있으면
-- 여기서 멈추고 아무것도 바꾸지 않는다.
do $$
begin
  if pg_catalog.to_regclass('public.checks') is null
     or pg_catalog.to_regclass('public.unlimited_users') is null
     or pg_catalog.to_regclass('public.check_section_calls') is null then
    raise exception '20261210000000_checks_quota.sql 최신본을 먼저 실행하세요 (checks, unlimited_users, check_section_calls 표가 없습니다).';
  end if;
  if pg_catalog.to_regprocedure('public.start_check(integer)') is null
     or pg_catalog.to_regprocedure('public.use_check_section(uuid, text, integer)') is null then
    raise exception '20261210000000_checks_quota.sql 최신본을 먼저 실행하세요 (start_check(integer), use_check_section(uuid, text, integer) 함수가 없습니다).';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- start_check: 하루 횟수 세기 + checks 행 넣기 (POST /api/check/start). 동작 설명은 첫 마이그레이션 참고.
-- ---------------------------------------------------------------------------
create or replace function public.start_check(p_section_count integer)
returns table (allowed boolean, check_id uuid, used integer, daily_limit integer, reset_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  c_daily_limit constant integer := 5;
  v_uid       uuid := auth.uid();
  v_limit     integer;
  v_day_start timestamptz := pg_catalog.date_trunc('day', pg_catalog.now() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul';
  v_reset_at  timestamptz := v_day_start + interval '1 day';
  v_used      integer;
  v_id        uuid;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  if p_section_count is null or p_section_count not between 1 and 30 then
    raise exception 'section_count must be between 1 and 30' using errcode = '22023';
  end if;

  v_limit := case when exists (select 1 from public.unlimited_users u where u.user_id = v_uid)
                  then null else c_daily_limit end;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('start_check:' || v_uid::text, 0));

  select pg_catalog.count(*)::integer into v_used
  from public.checks c
  where c.user_id = v_uid and c.created_at >= v_day_start;

  if v_limit is not null and v_used >= v_limit then
    return query select false, null::uuid, v_used, v_limit, v_reset_at;
    return;
  end if;

  insert into public.checks (user_id, section_count)
  values (v_uid, p_section_count)
  returning id into v_id;

  return query select true, v_id, v_used + 1, v_limit, v_reset_at;
end;
$$;

revoke all on function public.start_check(integer) from public, anon, service_role;
grant execute on function public.start_check(integer) to authenticated;

-- ---------------------------------------------------------------------------
-- use_check_section: /api/check 한 번마다 부른다 (lib/db/checks.ts의 verifyCheck). 동작 설명은 첫 마이그레이션 참고.
-- ---------------------------------------------------------------------------
create or replace function public.use_check_section(p_check_id uuid, p_section_id text, p_outline_length integer default null)
returns table (status text, section_count integer, calls integer)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  c_max_calls constant integer := 3;
  c_ttl       constant interval := interval '24 hours';
  v_uid     uuid := auth.uid();
  v_check   public.checks%rowtype;
  v_section integer;
  v_calls   integer;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;

  select * into v_check from public.checks c where c.id = p_check_id and c.user_id = v_uid;
  if not found then
    return query select 'not_found'::text, null::integer, null::integer;
    return;
  end if;
  if v_check.created_at <= pg_catalog.now() - c_ttl then
    return query select 'expired'::text, v_check.section_count, null::integer;
    return;
  end if;

  v_section := (pg_catalog.substring(p_section_id, '^s([0-9]{2,})$'))::integer;
  if v_section is null or v_section < 1 or v_section > v_check.section_count then
    return query select 'out_of_range'::text, v_check.section_count, null::integer;
    return;
  end if;
  if p_outline_length is not null and p_outline_length <> v_check.section_count then
    return query select 'outline_mismatch'::text, v_check.section_count, null::integer;
    return;
  end if;

  insert into public.check_section_calls as t (check_id, user_id, section_id, calls)
  values (p_check_id, v_uid, p_section_id, 1)
  on conflict (check_id, section_id) do update
    set calls = t.calls + 1, last_at = pg_catalog.now()
    where t.calls < c_max_calls
  returning t.calls into v_calls;

  if v_calls is null then
    return query select 'retry_limit'::text, v_check.section_count, c_max_calls;
    return;
  end if;
  return query select 'ok'::text, v_check.section_count, v_calls;
end;
$$;

revoke all on function public.use_check_section(uuid, text, integer) from public, anon, service_role;
grant execute on function public.use_check_section(uuid, text, integer) to authenticated;

commit;
