-- LostLink database schema (Supabase Postgres)
-- Row Level Security rules are in docs/security.md. Write the policies in step 3.

create type item_type as enum ('lost', 'found');
create type item_status as enum ('pending', 'approved', 'claimed', 'resolved', 'rejected');
create type claim_status as enum ('pending', 'verified', 'denied', 'withdrawn');
create type user_role as enum ('user', 'admin');

create table profiles (
  id uuid primary key references auth.users on delete cascade,
  full_name text not null,
  email text not null unique,
  role user_role not null default 'user',
  account_type text not null default 'student' check (account_type in ('student', 'faculty')),
  active boolean not null default true,
  college text not null default 'CAST' check (college in ('CAST', 'CVMAS', 'CBMA', 'COED')),
  -- Degree program code chosen at registration (e.g. 'BSCS', 'DVM').
  -- Nullable: admins, staff, and accounts created before this column have NULL.
  program text,
  -- Student-specific fields: Student ID and Year Level (null for faculty and admin)
  student_id text,
  year_level text,
  -- Set when the Security Office issues a temporary password. The student is
  -- forced to /reset-password until they choose a new one.
  must_change_password boolean not null default false,
  created_at timestamptz default now()
);

-- Migrations for databases created before these columns existed:
alter table profiles add column if not exists account_type text not null default 'student';
alter table profiles add column if not exists college text not null default 'CAST';
alter table profiles add column if not exists must_change_password boolean not null default false;
alter table profiles add column if not exists program text;
alter table profiles add column if not exists student_id text;
alter table profiles add column if not exists year_level text;

-- Enforce strict unique constraint and official DLSAU format for Student IDs
create unique index if not exists profiles_student_id_unique on profiles (student_id) where student_id is not null;
alter table profiles drop constraint if exists profiles_student_id_format_check;
alter table profiles add constraint profiles_student_id_format_check check (student_id is null or student_id ~ '^[0-9]{4}-00-[0-9]{6}$');

create table items (
  id uuid primary key default gen_random_uuid(),
  type item_type not null,
  name text not null,
  category text not null,
  location text not null,
  event_date date not null default current_date check (event_date <= current_date),
  description text not null check (char_length(description) >= 10),
  images text[] not null default '{}',
  photo_path text,
  status item_status not null default 'pending',
  custody_note text not null default '',
  reject_reason text,
  reference_code text unique,                  -- LL-xxxx reference code
  hide_photo boolean not null default false,   -- true for "IDs, Cards & Wallets" or shielded photos
  reporter_id uuid not null references profiles(id),
  created_at timestamptz default now(),
  -- Unclaimed Items Review: the custody clock runs from created_at. A grace
  -- extension pushes the deadline out, donation turnover closes the case.
  custody_extended_until timestamptz,
  donation_turnover boolean not null default false
);

alter table items add column if not exists images text[] not null default '{}';
alter table items add column if not exists custody_note text not null default '';
alter table items add column if not exists reject_reason text;
alter table items add column if not exists custody_extended_until timestamptz;
alter table items add column if not exists donation_turnover boolean not null default false;

create index items_unclaimed_review
  on items (created_at)
  where type = 'found' and status = 'approved' and donation_turnover = false;

create table claims (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references items(id) on delete cascade,
  claimant_id uuid not null references profiles(id),
  proof_description text not null check (char_length(proof_description) >= 20),
  denial_reason text,
  status claim_status not null default 'pending',
  created_at timestamptz default now()
);

alter table claims add column if not exists denial_reason text;

-- one pending claim per user per item
create unique index claims_one_pending_per_user
  on claims (item_id, claimant_id) where status = 'pending';

create table notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles(id) on delete cascade,
  message text not null,
  link text,
  read boolean not null default false,
  created_at timestamptz default now()
);

create table if not exists broadcasts (
  id uuid primary key default gen_random_uuid(),
  tier text not null default 'Info' check (tier in ('Info', 'Warning', 'Alert')),
  message text not null,
  active boolean not null default true,
  created_at timestamptz default now()
);

create table admin_log (
  id uuid primary key default gen_random_uuid(),
  admin_id uuid not null references profiles(id),
  action text not null,
  target_label text not null default '',
  detail text not null default '',
  item_id uuid references items(id) on delete set null,
  claim_id uuid references claims(id) on delete set null,
  created_at timestamptz default now()
);

alter table admin_log add column if not exists target_label text not null default '';
alter table admin_log add column if not exists detail text not null default '';

-- User Login Activity Logging
create table if not exists login_activity (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references profiles(id) on delete cascade,
  ip_address text,
  user_agent text,
  device_summary text,
  auth_method text not null default 'password',
  created_at timestamptz default now()
);

create index if not exists login_activity_user_idx on login_activity (user_id, created_at desc);
create index if not exists login_activity_created_idx on login_activity (created_at desc);

create extension if not exists pg_trgm;
create index items_name_trgm on items using gin (name gin_trgm_ops);

-- ==============================================================================
-- ROW LEVEL SECURITY (RLS) POLICIES
-- ==============================================================================

-- Enable and Force RLS on all tables
alter table profiles enable row level security;
alter table items enable row level security;
alter table claims enable row level security;
alter table notifications enable row level security;
alter table broadcasts enable row level security;
alter table admin_log enable row level security;
alter table login_activity enable row level security;

alter table profiles force row level security;
alter table items force row level security;
alter table claims force row level security;
alter table notifications force row level security;
alter table broadcasts force row level security;
alter table admin_log force row level security;
alter table login_activity force row level security;

-- Admin helper function with isolated search_path
create or replace function public.is_admin(user_id uuid)
returns boolean
language sql
security definer
set search_path = public, auth, pg_temp
stable
as $$
  select exists (
    select 1 from public.profiles
    where id = user_id and role = 'admin' and active = true
  );
$$;

revoke execute on function public.is_admin(uuid) from public;
grant execute on function public.is_admin(uuid) to authenticated;

-- PROFILES
-- Read: users read own profile; admins read all
create policy "profiles_read"
  on profiles for select
  to authenticated
  using (id = auth.uid() or public.is_admin(auth.uid()));

-- Insert: users create their own profile on registration (always role = 'user')
create policy "profiles_insert_own"
  on profiles for insert
  to authenticated
  with check (id = auth.uid() and role = 'user');

-- Update: users update own profile, but cannot change role or id
create policy "profiles_update_own"
  on profiles for update
  to authenticated
  using (id = auth.uid())
  with check (id = auth.uid() and role = (select role from profiles where id = auth.uid()));

-- Admin update: DO Admins can update account roles, active flags, or temp password flags
create policy "profiles_admin_update"
  on profiles for update
  to authenticated
  using (public.is_admin(auth.uid()))
  with check (public.is_admin(auth.uid()));

-- ITEMS
-- Read: approved items (public/authenticated), reporter reads own, or admins read all
create policy "items_read"
  on items for select
  to authenticated, anon
  using (
    status = 'approved' or
    (auth.uid() is not null and reporter_id = auth.uid()) or
    public.is_admin(auth.uid())
  );

-- Insert: authenticated users can insert own report (found items start 'pending'; lost alerts or admin logs start 'approved')
create policy "items_insert"
  on items for insert
  to authenticated
  with check (
    reporter_id = auth.uid() and
    (status = 'pending' or (type = 'lost' and status = 'approved') or public.is_admin(auth.uid()))
  );

-- Update: owner can update content while pending or rejected (not status/reporter_id/reference_code)
create policy "items_update_owner"
  on items for update
  to authenticated
  using (
    reporter_id = auth.uid() and
    status in ('pending', 'rejected')
  )
  with check (
    reporter_id = auth.uid() and
    status in ('pending', 'rejected')
  );

-- Update status: admins only
create policy "items_admin_update"
  on items for update
  to authenticated
  using (public.is_admin(auth.uid()))
  with check (public.is_admin(auth.uid()));

-- Delete: owner while pending, or DO Admin for spam/invalid items
create policy "items_delete_owner"
  on items for delete
  to authenticated
  using (
    (reporter_id = auth.uid() and status = 'pending') or
    public.is_admin(auth.uid())
  );

-- CLAIMS
-- Read: claimant reads own; admins read all
create policy "claims_read"
  on claims for select
  to authenticated
  using (
    claimant_id = auth.uid() or
    public.is_admin(auth.uid())
  );

-- Insert: claimant can insert for approved found items they did not report
create policy "claims_insert"
  on claims for insert
  to authenticated
  with check (
    claimant_id = auth.uid() and
    status = 'pending' and
    exists (
      select 1 from items
      where id = item_id and status = 'approved' and type = 'found' and reporter_id <> auth.uid()
    )
  );

-- Update by claimant: only to set status 'withdrawn' while pending
create policy "claims_withdraw_claimant"
  on claims for update
  to authenticated
  using (
    claimant_id = auth.uid() and
    status = 'pending'
  )
  with check (
    claimant_id = auth.uid() and
    status = 'withdrawn'
  );

-- Admin update: admins update claims (verify/deny)
create policy "claims_admin_update"
  on claims for update
  to authenticated
  using (public.is_admin(auth.uid()))
  with check (public.is_admin(auth.uid()));

-- NOTIFICATIONS
-- Read & Update (mark read): users only for their own notifications
create policy "notifications_read"
  on notifications for select
  to authenticated
  using (user_id = auth.uid());

create policy "notifications_insert"
  on notifications for insert
  to authenticated
  with check (auth.uid() is not null);

create policy "notifications_update_read"
  on notifications for update
  to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- BROADCASTS
-- Read: all users; Write/Delete: DO Admins only
create policy "broadcasts_read"
  on broadcasts for select
  to authenticated, anon
  using (true);

create policy "broadcasts_admin_write"
  on broadcasts for all
  to authenticated
  using (public.is_admin(auth.uid()))
  with check (public.is_admin(auth.uid()));

-- ADMIN_LOG
-- Read & append-only insert: DO Admins only (no update or delete policies = immutable audit trail)
create policy "admin_log_read"
  on admin_log for select
  to authenticated
  using (public.is_admin(auth.uid()));

create policy "admin_log_insert"
  on admin_log for insert
  to authenticated
  with check (admin_id = auth.uid() and public.is_admin(auth.uid()));

-- LOGIN_ACTIVITY
-- Read: users read their own login activity; admins read all
create policy "login_activity_read_own"
  on login_activity for select
  to authenticated
  using (
    user_id = auth.uid() or
    public.is_admin(auth.uid())
  );

-- DO_MESSAGES (Direct chat between verified campus users and the Discipline Office)
create table if not exists public.do_messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  sender_id uuid not null references public.profiles(id) on delete cascade,
  sender_role public.user_role not null,
  item_id uuid references public.items(id) on delete set null,
  body text not null check (char_length(btrim(body)) between 1 and 2000),
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists do_messages_user_created_idx
  on public.do_messages (user_id, created_at asc);

create index if not exists do_messages_unread_idx
  on public.do_messages (user_id, sender_role)
  where read_at is null;

create index if not exists do_messages_sender_id_idx
  on public.do_messages (sender_id);

create index if not exists do_messages_item_id_idx
  on public.do_messages (item_id)
  where item_id is not null;

alter table public.do_messages enable row level security;
alter table public.do_messages force row level security;

revoke all on table public.do_messages from anon, public;
grant select, insert, update on table public.do_messages to authenticated;

create policy do_messages_select
  on public.do_messages for select to authenticated
  using (user_id = (select auth.uid()) or private.is_admin());

create policy do_messages_insert
  on public.do_messages for insert to authenticated
  with check (
    sender_id = (select auth.uid())
    and private.is_active_user()
    and read_at is null
    and (
      (sender_role = 'user'::public.user_role and user_id = (select auth.uid()) and not private.is_admin())
      or (sender_role = 'admin'::public.user_role and private.is_admin())
    )
  );

create policy do_messages_update
  on public.do_messages for update to authenticated
  using (
    (user_id = (select auth.uid()) and sender_role = 'admin'::public.user_role and not private.is_admin())
    or (private.is_admin() and sender_role = 'user'::public.user_role)
  )
  with check (
    (user_id = (select auth.uid()) and sender_role = 'admin'::public.user_role and not private.is_admin())
    or (private.is_admin() and sender_role = 'user'::public.user_role)
  );


