-- VBI NEW PRO: Supabase schema for managed users and single-device sessions
create extension if not exists pgcrypto;

create table if not exists public.vbi_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  display_name text,
  role text not null default 'user' check (role in ('admin','user')),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.vbi_device_sessions (
  user_id uuid primary key references auth.users(id) on delete cascade,
  session_token uuid not null,
  device_label text,
  last_seen timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create table if not exists public.vbi_login_history (
  id bigint generated always as identity primary key,
  user_id uuid references auth.users(id) on delete set null,
  email text,
  event text not null check (event in ('login_success','logout','session_rejected','account_locked')),
  device_label text,
  occurred_at timestamptz not null default now()
);

create index if not exists vbi_login_history_user_time_idx
  on public.vbi_login_history(user_id, occurred_at desc);

create or replace function public.vbi_on_auth_user_created()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  insert into public.vbi_profiles(user_id,email,display_name)
  values(new.id, coalesce(new.email,''), coalesce(new.raw_user_meta_data->>'display_name',''))
  on conflict(user_id) do update set email=excluded.email;
  return new;
end; $$;

drop trigger if exists vbi_auth_user_created on auth.users;
create trigger vbi_auth_user_created after insert on auth.users
for each row execute procedure public.vbi_on_auth_user_created();

create or replace function public.vbi_claim_device_session(p_session_token uuid, p_device_label text default 'Thiết bị')
returns jsonb language plpgsql security definer set search_path = public
as $$
declare
  u uuid := auth.uid();
  p public.vbi_profiles%rowtype;
  s public.vbi_device_sessions%rowtype;
begin
  if u is null then return jsonb_build_object('ok',false,'reason','not_authenticated'); end if;
  select * into p from public.vbi_profiles where user_id=u;
  if not found or not p.is_active then
    insert into public.vbi_login_history(user_id,email,event,device_label)
    values(u,p.email,'account_locked',p_device_label);
    return jsonb_build_object('ok',false,'reason','account_locked');
  end if;

  perform pg_advisory_xact_lock(hashtext(u::text)::bigint);
  select * into s from public.vbi_device_sessions where user_id=u for update;
  if found and s.session_token <> p_session_token and s.last_seen > now() - interval '90 seconds' then
    insert into public.vbi_login_history(user_id,email,event,device_label)
    values(u,p.email,'session_rejected',p_device_label);
    return jsonb_build_object('ok',false,'reason','another_device_active');
  end if;

  insert into public.vbi_device_sessions(user_id,session_token,device_label,last_seen,created_at)
  values(u,p_session_token,p_device_label,now(),now())
  on conflict(user_id) do update set session_token=excluded.session_token,
    device_label=excluded.device_label,last_seen=now(),created_at=case
      when public.vbi_device_sessions.session_token=excluded.session_token
      then public.vbi_device_sessions.created_at else now() end;

  insert into public.vbi_login_history(user_id,email,event,device_label)
  values(u,p.email,'login_success',p_device_label);
  return jsonb_build_object('ok',true,'role',p.role,'display_name',p.display_name);
end; $$;

create or replace function public.vbi_touch_device_session(p_session_token uuid)
returns jsonb language plpgsql security definer set search_path = public
as $$
declare u uuid := auth.uid(); p public.vbi_profiles%rowtype;
begin
  if u is null then return jsonb_build_object('ok',false); end if;
  select * into p from public.vbi_profiles where user_id=u;
  if not found or not p.is_active then return jsonb_build_object('ok',false,'reason','account_locked'); end if;
  update public.vbi_device_sessions set last_seen=now()
    where user_id=u and session_token=p_session_token;
  if not found then return jsonb_build_object('ok',false,'reason','session_replaced'); end if;
  return jsonb_build_object('ok',true,'role',p.role);
end; $$;

create or replace function public.vbi_release_device_session(p_session_token uuid)
returns boolean language plpgsql security definer set search_path = public
as $$
declare u uuid := auth.uid(); e text;
begin
  if u is null then return false; end if;
  select email into e from public.vbi_profiles where user_id=u;
  delete from public.vbi_device_sessions where user_id=u and session_token=p_session_token;
  insert into public.vbi_login_history(user_id,email,event) values(u,e,'logout');
  return true;
end; $$;

alter table public.vbi_profiles enable row level security;
alter table public.vbi_device_sessions enable row level security;
alter table public.vbi_login_history enable row level security;

drop policy if exists "users read own profile" on public.vbi_profiles;
create policy "users read own profile" on public.vbi_profiles
for select to authenticated using (user_id=auth.uid());

drop policy if exists "users read own login history" on public.vbi_login_history;
create policy "users read own login history" on public.vbi_login_history
for select to authenticated using (user_id=auth.uid());

revoke all on public.vbi_device_sessions from anon, authenticated;
revoke insert, update, delete on public.vbi_profiles from anon, authenticated;
revoke insert, update, delete on public.vbi_login_history from anon, authenticated;
grant select on public.vbi_profiles, public.vbi_login_history to authenticated;
grant execute on function public.vbi_claim_device_session(uuid,text) to authenticated;
grant execute on function public.vbi_touch_device_session(uuid) to authenticated;
grant execute on function public.vbi_release_device_session(uuid) to authenticated;
revoke all on function public.vbi_claim_device_session(uuid,text) from public, anon;
revoke all on function public.vbi_touch_device_session(uuid) from public, anon;
revoke all on function public.vbi_release_device_session(uuid) from public, anon;
grant execute on function public.vbi_claim_device_session(uuid,text) to authenticated;
grant execute on function public.vbi_touch_device_session(uuid) to authenticated;
grant execute on function public.vbi_release_device_session(uuid) to authenticated;

-- Create the first admin in Supabase Authentication, then run:
-- update public.vbi_profiles set role='admin' where email='YOUR_ADMIN_EMAIL';
