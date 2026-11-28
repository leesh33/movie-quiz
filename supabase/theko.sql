-- ─────────────────────────────────────────────────────────────
-- 「더코」(Theko) — 멀티플레이 · 랭킹 · 접속자 통계 DB
-- 프로젝트: zdcdvjlssncsawpqsjwe (릴스핀 · 인생 한 턴 · 삼국 한 턴과 같은 Supabase)
-- ─────────────────────────────────────────────────────────────
-- Supabase 대시보드 → SQL Editor 에 이 파일을 통째로 붙여 넣고 Run 하면 됩니다.
-- (다시 실행해도 안전합니다 — `create ... if not exists` · `create or replace`)
--
--  · app_visits          기존 테이블에 앱 구분 'theko' 만 더합니다(제약을 넓히기만 함).
--  · theko_leaderboard   일반/서든데스 전체 랭킹 (기기당 보드별 한 줄 · 최고 기록만 남김)
--  · theko_challenges    도전장 짧은 코드(?c=xxxx) 저장 — 앱은 코드가 없으면 URL 압축본으로 동작
--  · theko_admin_key     /admin.html 접속 키 (한 줄짜리 테이블 · 직접 읽기 불가)
--
--  · 원칙: 이메일·IP·실명은 저장하지 않습니다. 닉네임과 기기가 만든 임의 visitor_id 만 남습니다.
--  · 앱은 anon(publishable) 키로만 동작하고, 테이블은 RLS + 정책 없음 → RPC 로만 접근합니다.
-- ─────────────────────────────────────────────────────────────

-- 1. 접속자 통계 — 앱 구분에 'theko' 추가 ───────────────────────
alter table public.app_visits drop constraint if exists app_visits_app_id_check;
alter table public.app_visits add  constraint app_visits_app_id_check
  check (app_id in ('reelpin', 'life-turn', 'samguk-han-turn', 'theko'));

comment on column public.app_visits.app_id is '앱 구분 — reelpin | life-turn | samguk-han-turn | theko';

create or replace function public.app_visit_track(p_app_id text, p_visitor_id text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_app     text    := lower(btrim(coalesce(p_app_id, '')));
  v_visitor text    := btrim(coalesce(p_visitor_id, ''));
  v_day     date    := (now() at time zone 'Asia/Seoul')::date;
  v_views   integer := 0;
begin
  if v_app not in ('reelpin', 'life-turn', 'samguk-han-turn', 'theko') then
    raise exception 'unknown app_id' using errcode = '22023';
  end if;
  if v_visitor !~ '^[A-Za-z0-9_-]{8,64}$' then
    raise exception 'invalid visitor_id' using errcode = '22023';
  end if;

  insert into public.app_visits as v (app_id, visit_date, visitor_id, views, first_seen, last_seen)
  values (v_app, v_day, v_visitor, 1, now(), now())
  on conflict (app_id, visit_date, visitor_id)
  do update set views = v.views + 1,
                last_seen = now()
  returning v.views into v_views;

  return jsonb_build_object('ok', true, 'app_id', v_app, 'date', v_day, 'views', v_views);
end;
$$;

revoke all on function public.app_visit_track(text, text) from public;
grant execute on function public.app_visit_track(text, text) to anon, authenticated;

create or replace function public.app_visit_stats(p_app_id text, p_days integer default 14)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_app            text    := lower(btrim(coalesce(p_app_id, '')));
  v_days           integer := greatest(1, least(coalesce(p_days, 14), 90));
  v_today          date    := (now() at time zone 'Asia/Seoul')::date;
  v_today_visitors integer := 0;
  v_today_views    integer := 0;
  v_total_visitors integer := 0;
  v_total_views    integer := 0;
  v_daily          jsonb   := '[]'::jsonb;
begin
  if not public.app_visit_is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if v_app not in ('reelpin', 'life-turn', 'samguk-han-turn', 'theko') then
    raise exception 'unknown app_id' using errcode = '22023';
  end if;

  select count(*)::int, coalesce(sum(views), 0)::int
    into v_today_visitors, v_today_views
  from public.app_visits
  where app_id = v_app and visit_date = v_today;

  select count(distinct visitor_id)::int, coalesce(sum(views), 0)::int
    into v_total_visitors, v_total_views
  from public.app_visits
  where app_id = v_app;

  select coalesce(
           jsonb_agg(
             jsonb_build_object('date', d.day, 'visitors', coalesce(a.visitors, 0), 'views', coalesce(a.views, 0))
             order by d.day
           ), '[]'::jsonb)
    into v_daily
  from (
    select generate_series(v_today - (v_days - 1), v_today, interval '1 day')::date as day
  ) d
  left join (
    select visit_date, count(*)::int as visitors, coalesce(sum(views), 0)::int as views
    from public.app_visits
    where app_id = v_app and visit_date between v_today - (v_days - 1) and v_today
    group by visit_date
  ) a on a.visit_date = d.day;

  return jsonb_build_object(
    'app_id', v_app,
    'today_visitors', v_today_visitors,
    'today_views', v_today_views,
    'total_visitors', v_total_visitors,
    'total_views', v_total_views,
    'days', v_days,
    'daily', v_daily,
    'generated_at', now()
  );
end;
$$;

revoke all on function public.app_visit_stats(text, integer) from public;
revoke all on function public.app_visit_stats(text, integer) from anon;
grant execute on function public.app_visit_stats(text, integer) to authenticated;

-- 2. 어드민 키 — /admin.html 한 줄짜리 게이트 ─────────────────────
create table if not exists public.theko_admin_key (
  id         boolean     primary key default true,
  admin_key  text        not null,
  updated_at timestamptz not null default now(),
  constraint theko_admin_key_single check (id)
);

comment on table public.theko_admin_key is '「더코」 어드민 접속 키 — 한 줄만 존재, 직접 읽기 불가(RPC 로만 검사)';

alter table public.theko_admin_key enable row level security;
revoke all on table public.theko_admin_key from public;
revoke all on table public.theko_admin_key from anon;
revoke all on table public.theko_admin_key from authenticated;

-- ⚠️ 실제 어드민 키는 이 파일(공개 저장소·공개 배포)에 적지 않습니다.
--    처음 만들 때는 아래 'CHANGE_ME_ADMIN' 을 원하는 키로 바꿔 실행하거나,
--    이미 키가 있다면 다음 한 줄로 바꿉니다.
--      update public.theko_admin_key set admin_key = '<새 키>', updated_at = now() where id;
insert into public.theko_admin_key (id, admin_key) values (true, 'CHANGE_ME_ADMIN')
on conflict (id) do nothing;

-- 3. 전체 랭킹 — 일반 / 서든데스 ───────────────────────────────────
create table if not exists public.theko_leaderboard (
  id         uuid         primary key default gen_random_uuid(),
  board      text         not null,                     -- 'solo' | 'sudden'
  visitor_id text         not null,                     -- 기기가 만든 임의 ID (개인정보 없음)
  nickname   text         not null,
  score      integer      not null default 0,           -- 10점 × 정답 수 (서든데스는 최대 1100)
  correct    integer      not null default 0,
  total      integer      not null default 10,
  streak     integer      not null default 0,           -- 최고 연속 정답
  seconds    numeric(7,2) not null default 0,           -- 라운드 소요 시간
  genre      text         not null default 'all',
  created_at timestamptz  not null default now(),
  updated_at timestamptz  not null default now()
);

comment on table  public.theko_leaderboard is '「더코」 일반·서든데스 전체 랭킹 — 기기당 보드별 최고 기록 한 줄';
comment on column public.theko_leaderboard.nickname is '랭킹에 보이는 이름(닉네임). 이메일·실명 없음';
comment on column public.theko_leaderboard.streak   is '최고 연속 정답 수 — 서든데스의 핵심 지표';

alter table public.theko_leaderboard drop constraint if exists theko_lb_visitor_chk;
alter table public.theko_leaderboard add  constraint theko_lb_visitor_chk
  check (visitor_id ~ '^[A-Za-z0-9_-]{8,64}$');
alter table public.theko_leaderboard drop constraint if exists theko_lb_nick_chk;
alter table public.theko_leaderboard add  constraint theko_lb_nick_chk
  check (char_length(nickname) between 1 and 16 and position('@' in nickname) = 0);
alter table public.theko_leaderboard drop constraint if exists theko_lb_score_chk;
alter table public.theko_leaderboard add  constraint theko_lb_score_chk
  check (score >= 0 and score <= 1200 and correct >= 0 and correct <= 120 and total >= 1 and total <= 120);
alter table public.theko_leaderboard drop constraint if exists theko_lb_streak_chk;
alter table public.theko_leaderboard add  constraint theko_lb_streak_chk
  check (streak >= 0 and streak <= 120);
alter table public.theko_leaderboard drop constraint if exists theko_lb_seconds_chk;
alter table public.theko_leaderboard add  constraint theko_lb_seconds_chk
  check (seconds >= 0 and seconds <= 7200);
alter table public.theko_leaderboard drop constraint if exists theko_lb_board_chk;
alter table public.theko_leaderboard add  constraint theko_lb_board_chk
  check (board in ('solo', 'sudden'));

create unique index if not exists theko_lb_unique_idx on public.theko_leaderboard (board, visitor_id);
create index if not exists theko_lb_rank_idx on public.theko_leaderboard (board, score desc, streak desc, seconds asc);

alter table public.theko_leaderboard enable row level security;
revoke all on table public.theko_leaderboard from public;
revoke all on table public.theko_leaderboard from anon;
revoke all on table public.theko_leaderboard from authenticated;

-- 닉네임 다듬기 (내부용)
create or replace function public.theko_lb_clean(p_text text)
returns text
language plpgsql
immutable
set search_path = public
as $$
declare
  v text := coalesce(p_text, '');
begin
  v := regexp_replace(v, '[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+', '', 'g');   -- 이메일 모양 제거
  v := regexp_replace(v, '[[:cntrl:]]', ' ', 'g');
  v := btrim(regexp_replace(v, '[[:space:]]+', ' ', 'g'));
  v := left(v, 16);
  if v = '' then v := '영화팬'; end if;
  return v;
end;
$$;
revoke all on function public.theko_lb_clean(text) from public;

-- 기록 올리기 — 비로그인 포함 누구나. 같은 기기·같은 보드는 더 좋은 기록일 때만 갱신.
create or replace function public.theko_lb_submit(
  p_board      text,
  p_visitor_id text,
  p_nickname   text,
  p_score      integer,
  p_correct    integer,
  p_total      integer,
  p_streak     integer,
  p_seconds    numeric,
  p_genre      text default 'all'
) returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_board   text    := lower(btrim(coalesce(p_board, '')));
  v_visitor text    := btrim(coalesce(p_visitor_id, ''));
  v_nick    text    := public.theko_lb_clean(p_nickname);
  v_score   integer := greatest(0, least(coalesce(p_score, 0), 1200));
  v_correct integer := greatest(0, least(coalesce(p_correct, 0), 120));
  v_total   integer := greatest(1, least(coalesce(p_total, 10), 120));
  v_streak  integer := greatest(0, least(coalesce(p_streak, 0), 120));
  v_secs    numeric := greatest(0, least(coalesce(p_seconds, 0), 7200));
  v_genre   text    := left(regexp_replace(lower(coalesce(p_genre, 'all')), '[^a-z0-9_-]', '', 'g'), 24);
  v_old     public.theko_leaderboard;
  v_saved   boolean := false;
  v_rank    integer := null;
begin
  if v_board not in ('solo', 'sudden') then
    raise exception 'unknown board' using errcode = '22023';
  end if;
  if v_visitor !~ '^[A-Za-z0-9_-]{8,64}$' then
    raise exception 'invalid visitor_id' using errcode = '22023';
  end if;
  if v_genre = '' then v_genre := 'all'; end if;

  select * into v_old from public.theko_leaderboard
  where board = v_board and visitor_id = v_visitor;

  if found then
    -- 더 좋은 기록일 때만 갱신: 점수 → 연속 정답 → 더 빠른 시간
    if (v_score > v_old.score)
       or (v_score = v_old.score and v_streak > v_old.streak)
       or (v_score = v_old.score and v_streak = v_old.streak and v_secs > 0 and (v_old.seconds = 0 or v_secs < v_old.seconds)) then
      update public.theko_leaderboard
         set nickname = v_nick, score = v_score, correct = v_correct, total = v_total,
             streak = v_streak, seconds = v_secs, genre = v_genre, updated_at = now()
       where id = v_old.id;
      v_saved := true;
    else
      -- 닉네임만 바꿔도 되게 (기록은 그대로)
      update public.theko_leaderboard set nickname = v_nick, updated_at = now() where id = v_old.id;
    end if;
  else
    insert into public.theko_leaderboard
      (board, visitor_id, nickname, score, correct, total, streak, seconds, genre)
    values
      (v_board, v_visitor, v_nick, v_score, v_correct, v_total, v_streak, v_secs, v_genre);
    v_saved := true;
  end if;

  select count(*)::int + 1 into v_rank
  from public.theko_leaderboard l
  where l.board = v_board
    and (l.score, l.streak, -l.seconds) > (v_score, v_streak, -v_secs);

  return jsonb_build_object(
    'ok', true,
    'saved', v_saved,
    'board', v_board,
    'rank', v_rank,
    'best', (select jsonb_build_object(
                'nickname', l.nickname, 'score', l.score, 'streak', l.streak,
                'correct', l.correct, 'total', l.total, 'seconds', l.seconds
             ) from public.theko_leaderboard l
             where l.board = v_board and l.visitor_id = v_visitor)
  );
end;
$$;

comment on function public.theko_lb_submit(text, text, text, integer, integer, integer, integer, numeric, text)
  is '🏆 더코 랭킹 등록 — 기기(visitor_id)당 보드별 한 줄, 더 좋은 기록일 때만 갱신';

revoke all on function public.theko_lb_submit(text, text, text, integer, integer, integer, integer, numeric, text) from public;
grant execute on function public.theko_lb_submit(text, text, text, integer, integer, integer, integer, numeric, text) to anon, authenticated;

-- 랭킹 읽기 — 누구나
create or replace function public.theko_lb_list(p_board text, p_limit integer default 20, p_visitor_id text default null)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_board  text := lower(btrim(coalesce(p_board, 'solo')));
  v_limit  integer := greatest(1, least(coalesce(p_limit, 20), 100));
  v_visitor text := btrim(coalesce(p_visitor_id, ''));
  v_rows   jsonb := '[]'::jsonb;
  v_me     jsonb := null;
  v_total  integer := 0;
begin
  if v_board not in ('solo', 'sudden') then
    raise exception 'unknown board' using errcode = '22023';
  end if;

  select coalesce(jsonb_agg(row_to_json(t) order by t.rank), '[]'::jsonb)
    into v_rows
  from (
    select row_number() over (order by score desc, streak desc, seconds asc, updated_at asc) as rank,
           nickname, score, correct, total, streak, round(seconds, 1) as seconds, genre
    from public.theko_leaderboard
    where board = v_board
    order by score desc, streak desc, seconds asc, updated_at asc
    limit v_limit
  ) t;

  select count(*)::int into v_total from public.theko_leaderboard where board = v_board;

  if v_visitor ~ '^[A-Za-z0-9_-]{8,64}$' then
    select jsonb_build_object(
             'rank', 1 + (select count(*)::int from public.theko_leaderboard x
                          where x.board = v_board
                            and (x.score, x.streak, -x.seconds, x.updated_at) > (l.score, l.streak, -l.seconds, l.updated_at)),
             'nickname', l.nickname, 'score', l.score, 'streak', l.streak,
             'correct', l.correct, 'total', l.total, 'seconds', round(l.seconds, 1))
      into v_me
    from public.theko_leaderboard l
    where l.board = v_board and l.visitor_id = v_visitor;
  end if;

  return jsonb_build_object('board', v_board, 'total', v_total, 'rows', v_rows, 'me', v_me);
end;
$$;

revoke all on function public.theko_lb_list(text, integer, text) from public;
grant execute on function public.theko_lb_list(text, integer, text) to anon, authenticated;

-- 4. 어드민 통계 RPC — 접속자 + 랭킹 현황 (키 필요) ────────────────
create or replace function public.theko_admin_stats(p_key text, p_days integer default 14)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_ok             boolean := false;
  v_days           integer := greatest(1, least(coalesce(p_days, 14), 90));
  v_today          date    := (now() at time zone 'Asia/Seoul')::date;
  v_today_visitors integer := 0;
  v_today_views    integer := 0;
  v_total_visitors integer := 0;
  v_total_views    integer := 0;
  v_daily          jsonb   := '[]'::jsonb;
  v_boards         jsonb   := '[]'::jsonb;
  v_challenges     integer := 0;
begin
  select (k.admin_key = btrim(coalesce(p_key, ''))) into v_ok
  from public.theko_admin_key k where k.id is true;
  if not coalesce(v_ok, false) then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  select count(*)::int, coalesce(sum(views), 0)::int
    into v_today_visitors, v_today_views
  from public.app_visits where app_id = 'theko' and visit_date = v_today;

  select count(distinct visitor_id)::int, coalesce(sum(views), 0)::int
    into v_total_visitors, v_total_views
  from public.app_visits where app_id = 'theko';

  select coalesce(
           jsonb_agg(jsonb_build_object('date', d.day, 'visitors', coalesce(a.visitors, 0), 'views', coalesce(a.views, 0)) order by d.day),
           '[]'::jsonb)
    into v_daily
  from (
    select generate_series(v_today - (v_days - 1), v_today, interval '1 day')::date as day
  ) d
  left join (
    select visit_date, count(*)::int as visitors, coalesce(sum(views), 0)::int as views
    from public.app_visits
    where app_id = 'theko' and visit_date between v_today - (v_days - 1) and v_today
    group by visit_date
  ) a on a.visit_date = d.day;

  select coalesce(jsonb_agg(jsonb_build_object(
             'board', b.board,
             'players', b.players,
             'best', b.best,
             'top', coalesce((
               select jsonb_agg(jsonb_build_object('nickname', t.nickname, 'score', t.score,
                                                   'streak', t.streak, 'seconds', t.seconds))
               from (
                 select nickname, score, streak, round(seconds, 1) as seconds
                 from public.theko_leaderboard l
                 where l.board = b.board
                 order by score desc, streak desc, seconds asc
                 limit 3
               ) t), '[]'::jsonb)
           ) order by b.board), '[]'::jsonb)
    into v_boards
  from (
    select board, count(*)::int as players, max(score)::int as best
    from public.theko_leaderboard group by board
  ) b;

  select count(*)::int into v_challenges from public.theko_challenges where expires_at > now();

  return jsonb_build_object(
    'today_visitors', v_today_visitors,
    'today_views', v_today_views,
    'total_visitors', v_total_visitors,
    'total_views', v_total_views,
    'days', v_days,
    'daily', v_daily,
    'boards', v_boards,
    'challenges', v_challenges,
    'generated_at', now()
  );
end;
$$;

comment on function public.theko_admin_stats(text, integer) is '📊 더코 어드민 — 접속자(오늘/누적/일별) + 랭킹·도전장 현황 (어드민 키 필요)';

revoke all on function public.theko_admin_stats(text, integer) from public;
grant execute on function public.theko_admin_stats(text, integer) to anon, authenticated;

-- 5. 도전장 짧은 코드 ─────────────────────────────────────────────
create table if not exists public.theko_challenges (
  code       text        primary key,
  payload    jsonb       not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '60 days'
);

comment on table public.theko_challenges is '「더코」 도전장 — ?c=짧은코드 → payload(닉네임·점수·문제 ID·정오표). 만료 60일';

alter table public.theko_challenges enable row level security;
revoke all on table public.theko_challenges from public;
revoke all on table public.theko_challenges from anon;
revoke all on table public.theko_challenges from authenticated;

create or replace function public.theko_challenge_create(p_payload jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_alphabet text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_code     text;
  v_try      integer := 0;
  v_len      integer;
  v_ans      integer;
begin
  if p_payload is null
     or jsonb_typeof(p_payload) <> 'object'
     or jsonb_typeof(p_payload -> 'de') <> 'array'
     or jsonb_typeof(p_payload -> 'an') <> 'array' then
    raise exception 'invalid payload' using errcode = '22023';
  end if;

  v_len := jsonb_array_length(p_payload -> 'de');
  v_ans := jsonb_array_length(p_payload -> 'an');
  if v_len < 1 or v_len > 10 or v_ans <> v_len then
    raise exception 'invalid payload length' using errcode = '22023';
  end if;
  if pg_column_size(p_payload) > 6000 then
    raise exception 'payload too large' using errcode = '22023';
  end if;

  loop
    v_try := v_try + 1;
    v_code := '';
    for i in 1..6 loop
      v_code := v_code || substr(v_alphabet, 1 + floor(random() * length(v_alphabet))::int, 1);
    end loop;
    begin
      insert into public.theko_challenges (code, payload) values (v_code, p_payload);
      return jsonb_build_object('ok', true, 'code', v_code);
    exception when unique_violation then
      if v_try >= 8 then
        raise exception 'code generation failed' using errcode = '23505';
      end if;
    end;
  end loop;
end;
$$;

revoke all on function public.theko_challenge_create(jsonb) from public;
grant execute on function public.theko_challenge_create(jsonb) to anon, authenticated;

create or replace function public.theko_challenge_get(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_code text := upper(btrim(coalesce(p_code, '')));
  v_row  public.theko_challenges;
begin
  if v_code !~ '^[A-Z0-9]{4,12}$' then
    raise exception 'invalid code' using errcode = '22023';
  end if;
  select * into v_row from public.theko_challenges
  where code = v_code and expires_at > now();
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'not_found');
  end if;
  return jsonb_build_object('ok', true, 'code', v_code, 'payload', v_row.payload, 'created_at', v_row.created_at);
end;
$$;

revoke all on function public.theko_challenge_get(text) from public;
grant execute on function public.theko_challenge_get(text) to anon, authenticated;

-- 6. PostgREST 스키마 캐시 새로 고침 ──────────────────────────────
notify pgrst, 'reload schema';
