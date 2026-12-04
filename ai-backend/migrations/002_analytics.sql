-- Visitor analytics for the owner dashboard (/dashboard).
-- Safe to re-run: every statement is idempotent.
--
-- Privacy model: visitors are identified only by a random ID their browser makes
-- (no IP address, no raw user agent, no name or email). Browsers that send
-- Global Privacy Control or Do Not Track are not tracked at all.
-- RLS is enabled with no policies: only the backend (service role) can read or write.

-- ---------------------------------------------------------------------------
-- Page events: one row per page view / section seen / project opened / chat opened.
-- ---------------------------------------------------------------------------
create table if not exists public.site_events (
  id            bigint generated always as identity primary key,
  visitor_id    uuid        not null,
  session_id    uuid        not null,
  event         text        not null check (event in ('pageview', 'section', 'project', 'chat_open', 'resume', 'contact')),
  path          text        check (char_length(path) <= 200),
  label         text        check (char_length(label) <= 120),
  referrer_host text        check (char_length(referrer_host) <= 120),
  country       text        check (char_length(country) <= 2),
  device        text        check (device in ('desktop', 'tablet', 'mobile')),
  browser       text        check (char_length(browser) <= 30),
  created_at    timestamptz not null default now()
);

create index if not exists site_events_created_idx on public.site_events (created_at desc);
create index if not exists site_events_visitor_idx on public.site_events (visitor_id, created_at);

alter table public.site_events enable row level security;
revoke all on table public.site_events from anon, authenticated;

-- ---------------------------------------------------------------------------
-- Chat analytics: who (anonymous visitor ID) asked, how, and whether it was answered.
-- ---------------------------------------------------------------------------
alter table public.chat_messages add column if not exists visitor_id uuid;
alter table public.chat_messages add column if not exists session_id uuid;
alter table public.chat_messages add column if not exists route text;
alter table public.chat_messages add column if not exists input_mode text;
alter table public.chat_messages add column if not exists answered boolean not null default true;

do $$ begin
  alter table public.chat_messages add constraint chat_messages_input_mode_chk check (input_mode in ('text', 'voice'));
exception when duplicate_object then null; end $$;

create index if not exists chat_messages_created_idx on public.chat_messages (created_at desc);
create index if not exists chat_messages_visitor_idx on public.chat_messages (visitor_id);

-- ---------------------------------------------------------------------------
-- Dashboard summary for [p_from, p_to), bucketed by day in the owner's time zone.
-- ---------------------------------------------------------------------------
create or replace function public.analytics_summary(p_from timestamptz, p_to timestamptz, p_tz text default 'UTC')
returns jsonb
language sql stable
set search_path = public
as $$
with
  ev  as (select * from site_events   where created_at >= p_from and created_at < p_to),
  ch  as (select * from chat_messages where created_at >= p_from and created_at < p_to),
  pev as (select * from site_events   where created_at >= p_from - (p_to - p_from) and created_at < p_from),
  pch as (select * from chat_messages where created_at >= p_from - (p_to - p_from) and created_at < p_from),
  firsts as (
    select s.visitor_id, min(s.created_at) as first_seen
    from site_events s where s.visitor_id in (select visitor_id from ev)
    group by s.visitor_id
  ),
  days as (
    select d::date as day
    from generate_series(date_trunc('day', p_from at time zone p_tz), date_trunc('day', (p_to - interval '1 second') at time zone p_tz), interval '1 day') d
  ),
  ev_day as (
    select (created_at at time zone p_tz)::date as day, count(distinct visitor_id) as visitors, count(distinct session_id) as visits,
           count(*) filter (where event = 'pageview') as page_views
    from ev group by 1
  ),
  ch_day as (select (created_at at time zone p_tz)::date as day, count(*) as questions from ch group by 1)
select jsonb_build_object(
  'totals', jsonb_build_object(
    'unique_visitors',    (select count(distinct visitor_id) from ev),
    'visits',             (select count(distinct session_id) from ev),
    'page_views',         (select count(*) from ev where event = 'pageview'),
    'new_visitors',       (select count(*) from firsts where first_seen >= p_from),
    'returning_visitors', (select count(*) from firsts where first_seen < p_from),
    'questions',          (select count(*) from ch),
    'chat_visitors',      (select count(distinct visitor_id) from ch where visitor_id is not null),
    'conversations',      (select count(distinct conversation_id) from ch),
    'unanswered',         (select count(*) from ch where not answered),
    'voice_questions',    (select count(*) from ch where input_mode = 'voice'),
    'project_opens',      (select count(*) from ev where event = 'project'),
    'resume_downloads',   (select count(*) from ev where event = 'resume')
  ),
  'previous', jsonb_build_object(
    'unique_visitors', (select count(distinct visitor_id) from pev),
    'visits',          (select count(distinct session_id) from pev),
    'page_views',      (select count(*) from pev where event = 'pageview'),
    'questions',       (select count(*) from pch)
  ),
  'daily', (
    select coalesce(jsonb_agg(jsonb_build_object('day', d.day, 'visitors', coalesce(e.visitors, 0), 'visits', coalesce(e.visits, 0),
                                                 'page_views', coalesce(e.page_views, 0), 'questions', coalesce(c.questions, 0)) order by d.day), '[]'::jsonb)
    from days d left join ev_day e using (day) left join ch_day c using (day)
  ),
  'sections',  (select coalesce(jsonb_agg(x order by x.count desc), '[]'::jsonb) from (select label as name, count(distinct session_id) as count from ev where event = 'section' and label is not null group by label order by 2 desc limit 12) x),
  'projects',  (select coalesce(jsonb_agg(x order by x.count desc), '[]'::jsonb) from (select label as name, count(*) as count from ev where event = 'project' and label is not null group by label order by 2 desc limit 12) x),
  'referrers', (select coalesce(jsonb_agg(x order by x.count desc), '[]'::jsonb) from (select coalesce(referrer_host, 'Direct') as name, count(distinct session_id) as count from ev where event = 'pageview' group by 1 order by 2 desc limit 10) x),
  'countries', (select coalesce(jsonb_agg(x order by x.count desc), '[]'::jsonb) from (select coalesce(country, '??') as name, count(distinct visitor_id) as count from ev group by 1 order by 2 desc limit 10) x),
  'devices',   (select coalesce(jsonb_agg(x order by x.count desc), '[]'::jsonb) from (select coalesce(device, 'unknown') as name, count(distinct visitor_id) as count from ev group by 1 order by 2 desc) x),
  'browsers',  (select coalesce(jsonb_agg(x order by x.count desc), '[]'::jsonb) from (select coalesce(browser, 'Other') as name, count(distinct visitor_id) as count from ev group by 1 order by 2 desc limit 8) x),
  'routes',    (select coalesce(jsonb_agg(x order by x.count desc), '[]'::jsonb) from (select coalesce(route, 'unknown') as name, count(*) as count from ch group by 1 order by 2 desc) x),
  'top_questions', (
    select coalesce(jsonb_agg(x order by x.count desc, x.last_asked desc), '[]'::jsonb) from (
      select min(question) as question, count(*) as count, max(created_at) as last_asked, bool_and(answered) as answered
      from ch group by lower(regexp_replace(trim(question), '[[:space:][:punct:]]+', ' ', 'g'))
      order by 2 desc, 3 desc limit 10) x
  ),
  'unanswered_questions', (
    select coalesce(jsonb_agg(x order by x.created_at desc), '[]'::jsonb) from (
      select question, created_at, visitor_id, conversation_id from ch where not answered order by created_at desc limit 25) x
  )
);
$$;

-- Conversations in a period, newest first, with who asked (anonymous visitor ID).
create or replace function public.analytics_conversations(p_from timestamptz, p_to timestamptz, p_limit int default 50)
returns jsonb
language sql stable
set search_path = public
as $$
select coalesce(jsonb_agg(x order by x.last_at desc), '[]'::jsonb) from (
  select c.conversation_id,
         (array_agg(c.visitor_id order by c.created_at) filter (where c.visitor_id is not null))[1] as visitor_id,
         min(c.created_at) as started_at,
         max(c.created_at) as last_at,
         count(*) as questions,
         count(*) filter (where not c.answered) as unanswered,
         bool_or(c.input_mode = 'voice') as used_voice,
         (array_agg(c.question order by c.created_at))[1] as first_question
  from chat_messages c
  where c.created_at >= p_from and c.created_at < p_to
  group by c.conversation_id
  order by max(c.created_at) desc
  limit least(greatest(p_limit, 1), 200)
) x;
$$;

revoke all on function public.analytics_summary(timestamptz, timestamptz, text) from public, anon, authenticated;
grant execute on function public.analytics_summary(timestamptz, timestamptz, text) to service_role;
revoke all on function public.analytics_conversations(timestamptz, timestamptz, int) from public, anon, authenticated;
grant execute on function public.analytics_conversations(timestamptz, timestamptz, int) to service_role;
