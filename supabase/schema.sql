-- ============================================================
-- CHATLY — Supabase Authentication schema
--
-- Run this once in the Supabase dashboard:
--   SQL Editor → New query → paste this file → Run
--
-- It creates the public profiles table, a case-insensitive unique
-- username index, row-level security policies, a username
-- availability helper for the registration screen, and a trigger
-- that creates a profile whenever Supabase Auth creates a user.
-- ============================================================

-- ------------------------------------------------------------
-- 1. Public profile table
-- ------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  username text not null,
  full_name text not null default '',
  bio text not null default '',
  role text not null default '',
  company text not null default '',
  phone text not null default '',
  location text not null default '',
  timezone text not null default '',
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint profiles_username_format
    check (username = lower(username) and username ~ '^[a-z0-9._-]{2,24}$')
);

-- Usernames are compared case-insensitively, so "Riyad" and "riyad"
-- can never both be registered.
create unique index if not exists profiles_username_key
  on public.profiles (lower(username));

-- ------------------------------------------------------------
-- 2. Keep updated_at current
-- ------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = timezone('utc', now());
  return new;
end;
$$;

drop trigger if exists profiles_set_updated_at on public.profiles;
create trigger profiles_set_updated_at
  before update on public.profiles
  for each row
  execute function public.set_updated_at();

-- ------------------------------------------------------------
-- 3. Row-level security
--    A signed-in user can read and change only their own row.
-- ------------------------------------------------------------
alter table public.profiles enable row level security;

drop policy if exists "Profiles are readable by their owner" on public.profiles;
create policy "Profiles are readable by their owner"
  on public.profiles
  for select
  using (auth.uid() = id);

drop policy if exists "Users can insert their own profile" on public.profiles;
create policy "Users can insert their own profile"
  on public.profiles
  for insert
  with check (auth.uid() = id);

drop policy if exists "Users can update their own profile" on public.profiles;
create policy "Users can update their own profile"
  on public.profiles
  for update
  using (auth.uid() = id)
  with check (auth.uid() = id);

grant select, insert, update on public.profiles to authenticated;

-- ------------------------------------------------------------
-- 4. Registration-time username check
--    Exposes only a boolean, not profile rows, to anonymous users.
-- ------------------------------------------------------------
create or replace function public.username_available(
  candidate text,
  exclude_id uuid default null
)
returns boolean
language sql
security definer
set search_path = public
as $$
  select not exists (
    select 1
    from public.profiles
    where lower(username) = lower(trim(candidate))
      and (exclude_id is null or id <> exclude_id)
  );
$$;

revoke all on function public.username_available(text, uuid) from public;
grant execute on function public.username_available(text, uuid) to anon, authenticated;

-- ------------------------------------------------------------
-- 5. Create a profile automatically after signup
--    The metadata comes from supabase.auth.signUp() in js/main.js.
-- ------------------------------------------------------------
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  desired_username text;
begin
  desired_username := lower(
    coalesce(
      nullif(new.raw_user_meta_data ->> 'username', ''),
      nullif(split_part(coalesce(new.email, ''), '@', 1), ''),
      'user'
    )
  );

  desired_username := regexp_replace(desired_username, '[^a-z0-9._-]', '', 'g');
  desired_username := left(desired_username, 24);

  if length(desired_username) < 2 then
    desired_username := 'user';
  end if;

  insert into public.profiles (id, username, full_name)
  values (
    new.id,
    desired_username,
    coalesce(new.raw_user_meta_data ->> 'full_name', '')
  )
  on conflict (id) do nothing;

  return new;

exception
  when unique_violation then
    raise exception 'That username is already taken.' using errcode = '23505';
end;
$$;

revoke all on function public.handle_new_user() from public;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row
  execute function public.handle_new_user();

-- ------------------------------------------------------------
-- 6. One-to-one private conversations
--    Canonical ordering (user1_id < user2_id) prevents duplicates.
-- ------------------------------------------------------------
create table if not exists public.conversations (
  id uuid primary key default gen_random_uuid(),
  user1_id uuid not null references public.profiles (id) on delete cascade,
  user2_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default timezone('utc', now()),
  updated_at timestamptz not null default timezone('utc', now()),
  constraint conversations_distinct_users check (user1_id <> user2_id),
  constraint conversations_ordered_users check (user1_id < user2_id),
  constraint conversations_pair_unique unique (user1_id, user2_id)
);

create index if not exists conversations_user1_idx
  on public.conversations (user1_id, updated_at desc);

create index if not exists conversations_user2_idx
  on public.conversations (user2_id, updated_at desc);

drop trigger if exists conversations_set_updated_at on public.conversations;
create trigger conversations_set_updated_at
  before update on public.conversations
  for each row
  execute function public.set_updated_at();

alter table public.conversations enable row level security;

drop policy if exists "Users can view their own conversations" on public.conversations;
create policy "Users can view their own conversations"
  on public.conversations
  for select
  to authenticated
  using (auth.uid() = user1_id or auth.uid() = user2_id);

drop policy if exists "Users can create their own conversations" on public.conversations;
create policy "Users can create their own conversations"
  on public.conversations
  for insert
  to authenticated
  with check (
    (auth.uid() = user1_id or auth.uid() = user2_id)
    and user1_id < user2_id
  );

drop policy if exists "Users can update their own conversations" on public.conversations;
create policy "Users can update their own conversations"
  on public.conversations
  for update
  to authenticated
  using (auth.uid() = user1_id or auth.uid() = user2_id)
  with check (auth.uid() = user1_id or auth.uid() = user2_id);

grant select, insert, update on public.conversations to authenticated;

-- Allow signed-in users to read profiles of people they share a chat with.
drop policy if exists "Users can read profiles of conversation participants" on public.profiles;
create policy "Users can read profiles of conversation participants"
  on public.profiles
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.conversations c
      where (c.user1_id = auth.uid() and c.user2_id = profiles.id)
         or (c.user2_id = auth.uid() and c.user1_id = profiles.id)
    )
  );

-- ------------------------------------------------------------
-- 7. Messages table (text + optional private storage photo)
-- ------------------------------------------------------------
create table if not exists public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations (id) on delete cascade,
  sender_id uuid not null references public.profiles (id) on delete cascade,
  body text not null default '',
  image_path text,
  created_at timestamptz not null default timezone('utc', now())
);

alter table public.messages
  add column if not exists image_path text;

alter table public.messages
  alter column body set default '';

alter table public.messages
  drop constraint if exists messages_body_nonempty;

alter table public.messages
  drop constraint if exists messages_content_check;

alter table public.messages
  add constraint messages_content_check
    check (
      char_length(body) <= 4000
      and (
        char_length(btrim(body)) > 0
        or nullif(btrim(coalesce(image_path, '')), '') is not null
      )
    );

create index if not exists messages_conversation_created_idx
  on public.messages (conversation_id, created_at asc);

create or replace function public.touch_conversation_updated_at()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.conversations
  set updated_at = new.created_at
  where id = new.conversation_id;
  return new;
end;
$$;

revoke all on function public.touch_conversation_updated_at() from public;

drop trigger if exists messages_touch_conversation on public.messages;
create trigger messages_touch_conversation
  after insert on public.messages
  for each row
  execute function public.touch_conversation_updated_at();

alter table public.messages enable row level security;

drop policy if exists "Users can view messages in their conversations" on public.messages;
create policy "Users can view messages in their conversations"
  on public.messages
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.conversations c
      where c.id = messages.conversation_id
        and (c.user1_id = auth.uid() or c.user2_id = auth.uid())
    )
  );

drop policy if exists "Users can send messages in their conversations" on public.messages;
create policy "Users can send messages in their conversations"
  on public.messages
  for insert
  to authenticated
  with check (
    sender_id = auth.uid()
    and exists (
      select 1
      from public.conversations c
      where c.id = messages.conversation_id
        and (c.user1_id = auth.uid() or c.user2_id = auth.uid())
    )
  );

grant select, insert on public.messages to authenticated;

-- ------------------------------------------------------------
-- 8. RPC helpers: username search & opening a 1-to-1 chat
-- ------------------------------------------------------------
create or replace function public.search_users(
  search_query text,
  max_results integer default 12
)
returns table (
  id uuid,
  username text,
  full_name text,
  role text,
  company text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  clean_query text;
  escaped_query text;
begin
  if auth.uid() is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  clean_query := lower(regexp_replace(trim(coalesce(search_query, '')), '^@+', ''));
  if length(clean_query) < 1 then
    return;
  end if;

  escaped_query := replace(replace(replace(clean_query, '\', '\\'), '%', '\%'), '_', '\_');

  return query
  select p.id, p.username, p.full_name, p.role, p.company
  from public.profiles p
  where p.id <> auth.uid()
    and lower(p.username) like '%' || escaped_query || '%' escape '\'
  order by
    (lower(p.username) = clean_query) desc,
    (lower(p.username) like escaped_query || '%' escape '\') desc,
    lower(p.username) asc
  limit least(greatest(coalesce(max_results, 12), 1), 25);
end;
$$;

revoke all on function public.search_users(text, integer) from public;
grant execute on function public.search_users(text, integer) to authenticated;

create or replace function public.open_direct_conversation(
  other_user_id uuid
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid;
  u1 uuid;
  u2 uuid;
  conv_id uuid;
begin
  me := auth.uid();
  if me is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;

  if other_user_id is null or other_user_id = me then
    raise exception 'Select another user to start a chat.' using errcode = '22023';
  end if;

  if not exists (select 1 from public.profiles where id = other_user_id) then
    raise exception 'User not found.' using errcode = 'P0002';
  end if;

  u1 := least(me, other_user_id);
  u2 := greatest(me, other_user_id);

  insert into public.conversations (user1_id, user2_id)
  values (u1, u2)
  on conflict (user1_id, user2_id) do nothing;

  select id into conv_id
  from public.conversations
  where user1_id = u1 and user2_id = u2;

  return conv_id;
end;
$$;

revoke all on function public.open_direct_conversation(uuid) from public;
grant execute on function public.open_direct_conversation(uuid) to authenticated;

-- ------------------------------------------------------------
-- 9. Emoji reactions (one reaction per user per message)
-- ------------------------------------------------------------
create table if not exists public.message_reactions (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null references public.messages (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  emoji text not null,
  created_at timestamptz not null default timezone('utc', now()),
  constraint message_reactions_emoji_nonempty
    check (char_length(btrim(emoji)) > 0 and char_length(emoji) <= 16),
  constraint message_reactions_one_per_user unique (message_id, user_id)
);

create index if not exists message_reactions_message_idx
  on public.message_reactions (message_id);

alter table public.message_reactions replica identity full;
alter table public.message_reactions enable row level security;

drop policy if exists "Users can view reactions in their conversations" on public.message_reactions;
create policy "Users can view reactions in their conversations"
  on public.message_reactions
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.messages m
      join public.conversations c on c.id = m.conversation_id
      where m.id = message_reactions.message_id
        and (c.user1_id = auth.uid() or c.user2_id = auth.uid())
    )
  );

drop policy if exists "Users can add their own reactions" on public.message_reactions;
create policy "Users can add their own reactions"
  on public.message_reactions
  for insert
  to authenticated
  with check (
    user_id = auth.uid()
    and exists (
      select 1
      from public.messages m
      join public.conversations c on c.id = m.conversation_id
      where m.id = message_reactions.message_id
        and (c.user1_id = auth.uid() or c.user2_id = auth.uid())
    )
  );

drop policy if exists "Users can change their own reactions" on public.message_reactions;
create policy "Users can change their own reactions"
  on public.message_reactions
  for update
  to authenticated
  using (user_id = auth.uid())
  with check (
    user_id = auth.uid()
    and exists (
      select 1
      from public.messages m
      join public.conversations c on c.id = m.conversation_id
      where m.id = message_reactions.message_id
        and (c.user1_id = auth.uid() or c.user2_id = auth.uid())
    )
  );

drop policy if exists "Users can remove their own reactions" on public.message_reactions;
create policy "Users can remove their own reactions"
  on public.message_reactions
  for delete
  to authenticated
  using (user_id = auth.uid());

grant select, insert, update, delete on public.message_reactions to authenticated;

-- ------------------------------------------------------------
-- 10. Private Storage bucket & RLS for chat photos
--     Object key format: <conversation_id>/<sender_id>/<file>
-- ------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'chat-media',
  'chat-media',
  false,
  8388608,
  array['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif']
)
on conflict (id) do update
set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Conversation participants can view chat photos" on storage.objects;
create policy "Conversation participants can view chat photos"
  on storage.objects
  for select
  to authenticated
  using (
    bucket_id = 'chat-media'
    and exists (
      select 1
      from public.conversations c
      where c.id::text = (storage.foldername(name))[1]
        and (c.user1_id = auth.uid() or c.user2_id = auth.uid())
    )
  );

drop policy if exists "Conversation participants can upload chat photos" on storage.objects;
create policy "Conversation participants can upload chat photos"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'chat-media'
    and (storage.foldername(name))[2] = auth.uid()::text
    and exists (
      select 1
      from public.conversations c
      where c.id::text = (storage.foldername(name))[1]
        and (c.user1_id = auth.uid() or c.user2_id = auth.uid())
    )
  );

-- ------------------------------------------------------------
-- 11. Enable Supabase Realtime for conversations, messages & reactions
-- ------------------------------------------------------------
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'conversations'
    ) then
      alter publication supabase_realtime add table public.conversations;
    end if;

    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'messages'
    ) then
      alter publication supabase_realtime add table public.messages;
    end if;

    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime'
        and schemaname = 'public'
        and tablename = 'message_reactions'
    ) then
      alter publication supabase_realtime add table public.message_reactions;
    end if;
  end if;
end
$$;
