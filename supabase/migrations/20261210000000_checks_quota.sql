-- based-model 저장 표 + 하루 검사 횟수 제한. 담당: C 이유경
-- Supabase 대시보드 → SQL Editor에 이 파일 전체를 붙여 넣고 한 번 실행한다.
--
-- 원칙
--   * 모든 표에 RLS를 켜고, 로그인한 사용자는 user_id = auth.uid()인 행에만 접근한다.
--   * user_id는 기본값 auth.uid()로 채운다. 요청 본문 값을 믿지 않는다.
--   * checks에는 사용자 INSERT/DELETE 권한을 주지 않는다. 행을 직접 넣거나 지워 하루 횟수를 우회하지 못하게,
--     발급은 start_check() 함수로만 한다. 이 함수는 service_role(서버 전용 secret key)만 부를 수 있다.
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
-- start_check: 하루 횟수 세기 + checks 행 넣기를 한 번에 (POST /api/check/start)
--
--   p_user_id       서버가 getUser()로 확인한 사용자 id
--   p_section_count 1~30
--   p_daily_limit   하루 한도. null이면 무제한(UNLIMITED_EMAILS)
--
-- 같은 사용자의 호출은 트랜잭션 advisory lock으로 한 줄로 세운다. 두 탭에서 동시에 눌러도
-- 뒤에 온 호출은 앞 호출이 커밋한 행까지 센 뒤에 판단하므로 한도를 넘지 않는다.
-- 하루는 한국 시간(Asia/Seoul) 자정부터 다음 자정 전까지다.
-- ---------------------------------------------------------------------------
create function public.start_check(p_user_id uuid, p_section_count integer, p_daily_limit integer)
returns table (allowed boolean, check_id uuid, used integer, reset_at timestamptz)
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_day_start timestamptz := date_trunc('day', now() at time zone 'Asia/Seoul') at time zone 'Asia/Seoul';
  v_reset_at  timestamptz := v_day_start + interval '1 day';
  v_used      integer;
  v_id        uuid;
begin
  if p_user_id is null then
    raise exception 'p_user_id is required' using errcode = '22004';
  end if;
  if p_section_count is null or p_section_count not between 1 and 30 then
    raise exception 'section_count must be between 1 and 30' using errcode = '22023';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('start_check:' || p_user_id::text, 0));

  select count(*)::integer into v_used
  from public.checks c
  where c.user_id = p_user_id and c.created_at >= v_day_start;

  if p_daily_limit is not null and v_used >= p_daily_limit then
    return query select false, null::uuid, v_used, v_reset_at;
    return;
  end if;

  insert into public.checks (user_id, section_count)
  values (p_user_id, p_section_count)
  returning id into v_id;

  return query select true, v_id, v_used + 1, v_reset_at;
end;
$$;

-- Supabase는 새 함수에 anon·authenticated 실행 권한을 기본으로 준다. 서버 전용으로 막는다.
revoke all on function public.start_check(uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.start_check(uuid, integer, integer) to service_role;

commit;
