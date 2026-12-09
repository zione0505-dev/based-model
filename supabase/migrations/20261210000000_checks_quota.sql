-- based-model 저장 표 + 하루 검사 횟수 제한. 담당: C 이유경
-- Supabase 대시보드 → SQL Editor에 이 파일 전체를 붙여 넣고 한 번 실행한다.
--
-- 원칙
--   * 모든 표에 RLS를 켜고, 로그인한 사용자는 user_id = auth.uid()인 행에만 접근한다.
--   * user_id는 기본값 auth.uid()로 채운다. 요청 본문 값을 믿지 않는다.
--   * checks·check_section_calls에는 사용자 INSERT/UPDATE/DELETE 권한을 주지 않는다. 행을 직접 넣거나 지워
--     하루 횟수·단원 호출 횟수를 우회하지 못하게, 쓰기는 SECURITY DEFINER 함수(start_check, use_check_section)로만 한다.
--     두 함수는 authenticated만 실행할 수 있고 함수 안에서 auth.uid()로 본인 행만 세고 넣는다.
--     사용자가 브라우저에서 함수를 직접 불러도 자기 횟수만 줄어든다. 서버 전용 secret key는 쓰지 않는다.
--   * 강의록·정리본 원문 전체는 저장하지 않는다. source_quote·target_text는 200자(글자 단위) 이내만 받는다.

begin;

-- ---------------------------------------------------------------------------
-- checks: 검사 1회 = 행 1개. 하루 횟수는 이 표의 행 수로 센다.
-- ---------------------------------------------------------------------------
create table public.checks (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null default auth.uid() references auth.users (id) on delete cascade,
  section_count integer not null check (section_count between 1 and 30),
  summary       jsonb,
  saved_at      timestamptz,
  created_at    timestamptz not null default now(),
  -- 다른 표가 (check_id, user_id)로 참조해 남의 검사에 행을 붙이지 못하게 한다
  unique (id, user_id)
);
create index checks_user_created_idx on public.checks (user_id, created_at desc);

alter table public.checks enable row level security;

create policy "checks: 본인 조회" on public.checks
  for select to authenticated using (user_id = (select auth.uid()));
create policy "checks: 본인 수정" on public.checks
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

-- 수정은 저장 결과 칸만 (section_count·user_id·created_at은 못 바꾼다)
revoke insert, update, delete, truncate on public.checks from anon, authenticated;
grant update (summary, saved_at) on public.checks to authenticated;

-- ---------------------------------------------------------------------------
-- issues: 저장한 검사 결과의 이슈
-- ---------------------------------------------------------------------------
create table public.issues (
  id                  bigint generated always as identity primary key,
  check_id            uuid not null,
  user_id             uuid not null default auth.uid() references auth.users (id) on delete cascade,
  issue_id            text not null,                 -- 예: s01-1
  section             text not null,
  concept             text not null,
  category            text not null check (category in ('essential', 'supplement', 'optional')),
  reason              text not null,
  source_page         integer not null check (source_page >= 1),
  source_quote        text not null check (char_length(source_quote) <= 200),
  suggested_text      text,
  target_paragraph_id text not null,
  target_text         text not null check (char_length(target_text) <= 200),
  accepted            boolean not null default false,
  created_at          timestamptz not null default now(),
  unique (check_id, issue_id),
  foreign key (check_id, user_id) references public.checks (id, user_id) on delete cascade
);
create index issues_user_idx on public.issues (user_id);

alter table public.issues enable row level security;

create policy "issues: 본인 조회" on public.issues
  for select to authenticated using (user_id = (select auth.uid()));
create policy "issues: 본인 추가" on public.issues
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy "issues: 본인 수정" on public.issues
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "issues: 본인 삭제" on public.issues
  for delete to authenticated using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- ratings: 이슈별 정확도 평가 (이슈 하나에 하나, 다시 누르면 덮어쓴다)
-- ---------------------------------------------------------------------------
create table public.ratings (
  id         bigint generated always as identity primary key,
  check_id   uuid not null,
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  issue_id   text not null,
  rating     text not null check (rating in ('up', 'down')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, check_id, issue_id),
  foreign key (check_id, user_id) references public.checks (id, user_id) on delete cascade
);
create index ratings_check_idx on public.ratings (check_id);

alter table public.ratings enable row level security;

create policy "ratings: 본인 조회" on public.ratings
  for select to authenticated using (user_id = (select auth.uid()));
create policy "ratings: 본인 추가" on public.ratings
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy "ratings: 본인 수정" on public.ratings
  for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "ratings: 본인 삭제" on public.ratings
  for delete to authenticated using (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- feedback: 서비스 전반 피드백 (검사와 무관할 수 있어 check_id는 비워도 된다)
-- ---------------------------------------------------------------------------
create table public.feedback (
  id         bigint generated always as identity primary key,
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  check_id   uuid,
  message    text not null check (char_length(message) between 1 and 2000),
  created_at timestamptz not null default now(),
  foreign key (check_id, user_id) references public.checks (id, user_id) on delete cascade
);
create index feedback_user_idx on public.feedback (user_id);

alter table public.feedback enable row level security;

create policy "feedback: 본인 조회" on public.feedback
  for select to authenticated using (user_id = (select auth.uid()));
create policy "feedback: 본인 추가" on public.feedback
  for insert to authenticated with check (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- events: 사용 기록 (화면 이벤트 등). 원문·파일 내용은 넣지 않는다.
-- ---------------------------------------------------------------------------
create table public.events (
  id         bigint generated always as identity primary key,
  user_id    uuid not null default auth.uid() references auth.users (id) on delete cascade,
  check_id   uuid,
  name       text not null check (char_length(name) between 1 and 100),
  props      jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  foreign key (check_id, user_id) references public.checks (id, user_id) on delete cascade
);
create index events_user_created_idx on public.events (user_id, created_at desc);

alter table public.events enable row level security;

create policy "events: 본인 조회" on public.events
  for select to authenticated using (user_id = (select auth.uid()));
create policy "events: 본인 추가" on public.events
  for insert to authenticated with check (user_id = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- unlimited_users: 하루 횟수 제한에서 뺄 사용자(팀원). 사용자는 읽기·쓰기 모두 못 한다.
-- RLS를 켜고 정책을 하나도 만들지 않으며 권한도 뺀다. start_check()(SECURITY DEFINER)만 읽는다.
--
-- 팀원 추가 (SQL Editor에서, 해당 이메일로 한 번 로그인해 auth.users에 행이 생긴 뒤):
--   insert into public.unlimited_users (user_id, note)
--   select id, '팀원 강지원' from auth.users where email = 'teammate@korea.ac.kr'
--   on conflict (user_id) do nothing;
-- 확인:
--   select u.email, x.note, x.created_at
--   from public.unlimited_users x join auth.users u on u.id = x.user_id;
-- 빼기:
--   delete from public.unlimited_users
--   where user_id = (select id from auth.users where email = 'teammate@korea.ac.kr');
-- ---------------------------------------------------------------------------
create table public.unlimited_users (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  note       text,
  created_at timestamptz not null default now()
);

alter table public.unlimited_users enable row level security;
revoke all on public.unlimited_users from anon, authenticated;

-- ---------------------------------------------------------------------------
-- check_section_calls: 단원(section)별 /api/check 호출 횟수. 재시도 포함 단원당 최대 3번.
-- 사용자는 자기 행을 읽기만 한다. 올리는 일은 use_check_section()만 한다.
-- ---------------------------------------------------------------------------
create table public.check_section_calls (
  check_id   uuid not null,
  user_id    uuid not null references auth.users (id) on delete cascade,
  section_id text not null check (section_id ~ '^s[0-9]{2,}$'),
  calls      integer not null check (calls between 1 and 3),
  first_at   timestamptz not null default now(),
  last_at    timestamptz not null default now(),
  primary key (check_id, section_id),
  foreign key (check_id, user_id) references public.checks (id, user_id) on delete cascade
);

alter table public.check_section_calls enable row level security;

create policy "check_section_calls: 본인 조회" on public.check_section_calls
  for select to authenticated using (user_id = (select auth.uid()));

revoke insert, update, delete, truncate on public.check_section_calls from anon, authenticated;

-- ---------------------------------------------------------------------------
-- start_check: 하루 횟수 세기 + checks 행 넣기를 한 번에 (POST /api/check/start)
--
--   p_section_count 1~30
--   돌려줌: allowed, check_id(거절이면 null), used(이번 것 포함 오늘 횟수),
--           daily_limit(5, 무제한이면 null), reset_at(다음 한국 자정)
--
-- 사용자는 auth.uid()로만 정한다 (인자로 받지 않는다). 한도 5와 무제한 여부도 함수 안에서 정한다.
-- 같은 사용자의 호출은 트랜잭션 advisory lock으로 한 줄로 세운다. 두 탭에서 동시에 눌러도
-- 뒤에 온 호출은 앞 호출이 커밋한 행까지 센 뒤에 판단하므로 한도를 넘지 않는다.
-- 하루는 한국 시간(Asia/Seoul) 자정부터 다음 자정 전까지다.
-- ---------------------------------------------------------------------------
create function public.start_check(p_section_count integer)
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
  v_day_start timestamptz := date_trunc('day', now() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul';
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

  perform pg_advisory_xact_lock(hashtextextended('start_check:' || v_uid::text, 0));

  select count(*)::integer into v_used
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
-- use_check_section: /api/check 한 번마다 부른다 (lib/db/checks.ts의 verifyCheck).
-- 본인 검사인지, 만든 지 24시간 안인지, 단원 번호가 범위 안인지 확인하고
-- 통과하면 그 단원의 호출 횟수를 1 올린다. 이미 3번이면 올리지 않고 거절한다.
--
--   p_section_id      s01 형식
--   p_outline_length  요청의 outline 길이 (null이면 확인 안 함)
--   돌려줌: status, section_count, calls
--     status: ok | not_found | expired | out_of_range | outline_mismatch | retry_limit
--     (not_found는 없는 검사와 남의 검사를 구분하지 않는다)
-- 형식·범위가 틀린 요청은 횟수를 올리지 않는다. 같은 단원 동시 호출도 행 잠금으로 3번을 넘지 않는다.
-- ---------------------------------------------------------------------------
create function public.use_check_section(p_check_id uuid, p_section_id text, p_outline_length integer default null)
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
  if v_check.created_at <= now() - c_ttl then
    return query select 'expired'::text, v_check.section_count, null::integer;
    return;
  end if;

  v_section := (substring(p_section_id from '^s([0-9]{2,})$'))::integer;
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
    set calls = t.calls + 1, last_at = now()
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
