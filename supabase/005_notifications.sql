-- Run once in the Supabase SQL editor (the project all the apps share). Safe to run twice.
-- 1. Which apps each admin message goes to. Messages already sent stay Lesson Planner only.
alter table public.broadcasts add column if not exists apps text[] not null default '{planner}';

-- 2. The Questions app (Assessment Studio) keeps its own read, removed and device lists.
create table if not exists public.questions_notif_state (
  user_id text primary key,
  read_all_at timestamptz not null default 'epoch',
  read_ids jsonb not null default '[]'::jsonb,
  hidden jsonb not null default '[]'::jsonb
);
create table if not exists public.questions_push_subs (
  endpoint text primary key,
  user_id text not null,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);
create index if not exists questions_push_subs_user_idx on public.questions_push_subs (user_id);
alter table public.questions_notif_state enable row level security;
alter table public.questions_push_subs enable row level security;
grant select, insert, update, delete on table public.questions_notif_state to service_role;
grant select, insert, update, delete on table public.questions_push_subs to service_role;
