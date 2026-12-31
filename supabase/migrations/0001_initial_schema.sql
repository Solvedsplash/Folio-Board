-- FolioBoard Initial Schema Migration
-- Enforces strict Row Level Security (RLS), server-only encrypted token storage,
-- last-admin protection, single active sync run, and optimistic note locking.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- 1. USERS (app-level invite allowlist & roles; preserves notes on removal)
-- ---------------------------------------------------------------------------
create table public.users (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid unique references auth.users(id) on delete set null,
  email text not null unique check (email = lower(email) and position('@' in email) > 1),
  display_name text,
  role text not null default 'viewer' check (role in ('admin', 'viewer')),
  status text not null default 'invited' check (status in ('invited', 'active', 'removed')),
  link_preference text not null default 'ask' check (link_preference in ('ask', 'desktop', 'browser')),
  invited_by uuid references public.users(id) on delete set null,
  removed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index idx_users_status_role on public.users (status, role);

-- Updated-at helper
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger trg_users_updated_at
  before update on public.users
  for each row execute function public.set_updated_at();

-- Prevent deleting, removing, or demoting the last non-removed admin
create or replace function public.prevent_last_admin_loss()
returns trigger
language plpgsql
as $$
declare
  remaining_admins integer;
begin
  if tg_op = 'DELETE' then
    if old.role = 'admin' and old.status <> 'removed' then
      select count(*) into remaining_admins
      from public.users
      where role = 'admin' and status <> 'removed' and id <> old.id;
      if remaining_admins = 0 then
        raise exception 'Cannot delete the last admin account.'
          using errcode = 'check_violation';
      end if;
    end if;
    return old;
  end if;

  -- UPDATE: check if leaving active/invited admin state
  if old.role = 'admin' and old.status <> 'removed'
     and (new.role <> 'admin' or new.status = 'removed') then
    select count(*) into remaining_admins
    from public.users
    where role = 'admin' and status <> 'removed' and id <> old.id;
    if remaining_admins = 0 then
      raise exception 'Cannot demote or remove the last admin account.'
        using errcode = 'check_violation';
    end if;
  end if;

  if old.status <> 'removed' and new.status = 'removed' and new.removed_at is null then
    new.removed_at := now();
  elsif new.status <> 'removed' then
    new.removed_at := null;
  end if;

  return new;
end;
$$;

create trigger trg_prevent_last_admin_loss
  before update or delete on public.users
  for each row execute function public.prevent_last_admin_loss();

-- ---------------------------------------------------------------------------
-- 2. AUTH HELPER FUNCTIONS (SECURITY DEFINER for safe RLS checks)
-- ---------------------------------------------------------------------------
create or replace function public.current_app_user_id()
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select id from public.users
  where auth_user_id = auth.uid()
    and status = 'active'
  limit 1;
$$;

create or replace function public.is_active_user()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.users
    where auth_user_id = auth.uid()
      and status = 'active'
  );
$$;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.users
    where auth_user_id = auth.uid()
      and status = 'active'
      and role = 'admin'
  );
$$;

-- ---------------------------------------------------------------------------
-- 3. FIGMA CONNECTIONS (SERVER-ONLY — encrypted PATs never leave server)
-- ---------------------------------------------------------------------------
create table public.figma_connections (
  id uuid primary key default gen_random_uuid(),
  admin_user_id uuid not null references public.users(id) on delete cascade,
  label text not null check (char_length(label) between 1 and 120),
  team_id text not null check (team_id ~ '^[0-9]+$'),
  encrypted_token text not null,
  token_fingerprint text not null,
  token_expires_at date not null,
  token_status text not null default 'active' check (token_status in ('active', 'expired', 'invalid', 'revoked')),
  last_error text,
  last_checked_at timestamptz,
  last_synced_at timestamptz,
  rate_limit_reset_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (admin_user_id, team_id)
);

create trigger trg_figma_connections_updated_at
  before update on public.figma_connections
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- 4. FOLDERS (deduplicated by Figma folder ID)
-- ---------------------------------------------------------------------------
create table public.folders (
  id uuid primary key default gen_random_uuid(),
  figma_folder_id text not null unique,
  team_id text not null,
  parent_folder_id uuid references public.folders(id) on delete set null,
  parent_figma_folder_id text,
  root_folder_id uuid references public.folders(id) on delete set null,
  depth integer not null default 0 check (depth >= 0 and depth <= 20),
  name text not null,
  sharing_audience_control text,
  is_selected boolean not null default false,
  is_visible boolean not null default false,
  sort_order integer not null default 0,
  figma_created_at timestamptz,
  last_synced_at timestamptz,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index idx_folders_visible_order on public.folders (is_visible, archived_at, sort_order);
create index idx_folders_parent on public.folders (parent_folder_id);
create index idx_folders_root on public.folders (root_folder_id);
create index idx_folders_team on public.folders (team_id);

create trigger trg_folders_updated_at
  before update on public.folders
  for each row execute function public.set_updated_at();

-- Tracks which admin connections can see each folder (multi-admin failover)
create table public.folder_connections (
  folder_id uuid not null references public.folders(id) on delete cascade,
  connection_id uuid not null references public.figma_connections(id) on delete cascade,
  team_id text not null,
  has_access boolean not null default true,
  last_access_error text,
  last_seen_at timestamptz not null default now(),
  primary key (folder_id, connection_id)
);

-- ---------------------------------------------------------------------------
-- 5. FILES (keyed by Figma file_key — renames & moves preserve notes)
-- ---------------------------------------------------------------------------
create table public.files (
  id uuid primary key default gen_random_uuid(),
  file_key text not null unique,
  folder_id uuid references public.folders(id) on delete set null,
  figma_folder_id text not null,
  name text not null,
  editor_type text not null default 'design' check (editor_type in ('design', 'figjam', 'slides', 'unknown')),
  thumbnail_url text,
  thumbnail_storage_path text,
  thumbnail_updated_at timestamptz,
  last_modified timestamptz,
  sort_order integer not null default 0,
  is_branch boolean not null default false,
  parent_file_key text,
  last_synced_at timestamptz,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index idx_files_folder_order on public.files (folder_id, archived_at, sort_order);
create index idx_files_archived on public.files (archived_at) where archived_at is not null;
create index idx_files_figma_folder_id on public.files (figma_folder_id);

create trigger trg_files_updated_at
  before update on public.files
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- 6. NOTES (app-only, tied to Figma IDs / file keys, optimistic locking)
-- ---------------------------------------------------------------------------
create table public.notes (
  id uuid primary key default gen_random_uuid(),
  target_type text not null check (target_type in ('folder', 'file')),
  target_figma_id text not null check (char_length(target_figma_id) between 1 and 200),
  author_id uuid not null references public.users(id) on delete restrict,
  body text not null check (char_length(body) between 1 and 10000),
  version integer not null default 1 check (version >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index idx_notes_target on public.notes (target_type, target_figma_id, created_at desc);
create index idx_notes_author on public.notes (author_id);

create or replace function public.enforce_note_version()
returns trigger
language plpgsql
as $$
begin
  -- Clients/API must supply the current version; bump by 1 on successful update
  if new.version <> old.version + 1 then
    raise exception 'Note version conflict: note was modified by someone else.'
      using errcode = 'serialization_failure';
  end if;
  new.updated_at := now();
  new.created_at := old.created_at;
  new.author_id := old.author_id;
  new.target_type := old.target_type;
  new.target_figma_id := old.target_figma_id;
  return new;
end;
$$;

create trigger trg_notes_version
  before update on public.notes
  for each row execute function public.enforce_note_version();

-- ---------------------------------------------------------------------------
-- 7. SYNC RUNS & RESUMABLE TASK QUEUE
-- ---------------------------------------------------------------------------
create table public.sync_runs (
  id uuid primary key default gen_random_uuid(),
  status text not null default 'queued'
    check (status in ('queued', 'running', 'waiting_rate_limit', 'paused', 'completed', 'completed_with_errors', 'failed')),
  triggered_by uuid references public.users(id) on delete set null,
  trigger_source text not null default 'manual' check (trigger_source in ('manual', 'cron', 'connection_test')),
  total_tasks integer not null default 0,
  completed_tasks integer not null default 0,
  failed_tasks integer not null default 0,
  items_synced integer not null default 0,
  items_archived integer not null default 0,
  next_retry_at timestamptz,
  progress jsonb not null default '{}'::jsonb,
  errors jsonb not null default '[]'::jsonb,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  lease_expires_at timestamptz,
  created_at timestamptz not null default now()
);

-- Enforce at most one active sync at a time across all serverless instances
create unique index one_active_sync_run
  on public.sync_runs ((1))
  where status in ('queued', 'running', 'waiting_rate_limit', 'paused');

create index idx_sync_runs_started_at on public.sync_runs (started_at desc);

create table public.sync_tasks (
  id uuid primary key default gen_random_uuid(),
  sync_run_id uuid not null references public.sync_runs(id) on delete cascade,
  task_type text not null check (task_type in ('list_team_folders', 'list_subfolders', 'list_folder_files', 'cache_thumbnail')),
  target_id text not null,
  parent_figma_folder_id text,
  root_figma_folder_id text,
  depth integer not null default 0,
  preferred_connection_id uuid references public.figma_connections(id) on delete set null,
  attempted_connection_ids uuid[] not null default '{}',
  status text not null default 'pending' check (status in ('pending', 'running', 'done', 'failed', 'skipped')),
  attempts integer not null default 0,
  max_attempts integer not null default 5,
  available_at timestamptz not null default now(),
  last_error text,
  last_status_code integer,
  result_meta jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (sync_run_id, task_type, target_id)
);

create index idx_sync_tasks_queue on public.sync_tasks (sync_run_id, status, available_at);

create trigger trg_sync_tasks_updated_at
  before update on public.sync_tasks
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- 8. ROW LEVEL SECURITY (enable & force on EVERY table)
-- ---------------------------------------------------------------------------
alter table public.users enable row level security;
alter table public.users force row level security;

alter table public.figma_connections enable row level security;
alter table public.figma_connections force row level security;

alter table public.folder_connections enable row level security;
alter table public.folder_connections force row level security;

alter table public.folders enable row level security;
alter table public.folders force row level security;

alter table public.files enable row level security;
alter table public.files force row level security;

alter table public.notes enable row level security;
alter table public.notes force row level security;

alter table public.sync_runs enable row level security;
alter table public.sync_runs force row level security;

alter table public.sync_tasks enable row level security;
alter table public.sync_tasks force row level security;

-- USERS policies
create policy users_select_active on public.users
  for select to authenticated
  using (public.is_active_user() or auth_user_id = auth.uid());

create policy users_update_self_prefs on public.users
  for update to authenticated
  using (auth_user_id = auth.uid() and status = 'active')
  with check (
    auth_user_id = auth.uid()
    and status = 'active'
    and role = (select u.role from public.users u where u.id = users.id)
    and email = (select u.email from public.users u where u.id = users.id)
  );

-- Note: Admin user invites/role changes/removals go through verified server routes
-- using the service role key so auth.admin banning happens atomically too.

-- FIGMA_CONNECTIONS, FOLDER_CONNECTIONS, SYNC_TASKS:
-- Intentionally NO policies for anon/authenticated -> default DENY all client access.
-- Only the server-side service role client can read/write these tables.

-- FOLDERS policies
create policy folders_select_visible on public.folders
  for select to authenticated
  using (
    public.is_admin()
    or (public.is_active_user() and (is_visible = true or archived_at is not null))
  );

create policy folders_update_admin on public.folders
  for update to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- FILES policies
create policy files_select_visible on public.files
  for select to authenticated
  using (
    public.is_admin()
    or (
      public.is_active_user()
      and (
        archived_at is not null
        or exists (
          select 1 from public.folders f
          where f.id = files.folder_id
            and f.is_visible = true
        )
      )
    )
  );

create policy files_update_admin on public.files
  for update to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- NOTES policies
create policy notes_select_all_active on public.notes
  for select to authenticated
  using (public.is_active_user());

create policy notes_insert_own on public.notes
  for insert to authenticated
  with check (
    public.is_active_user()
    and author_id = public.current_app_user_id()
  );

create policy notes_update_own on public.notes
  for update to authenticated
  using (
    public.is_active_user()
    and author_id = public.current_app_user_id()
  )
  with check (
    public.is_active_user()
    and author_id = public.current_app_user_id()
  );

create policy notes_delete_own_or_admin on public.notes
  for delete to authenticated
  using (
    public.is_active_user()
    and (author_id = public.current_app_user_id() or public.is_admin())
  );

-- SYNC_RUNS policies (read-only sanitized status for active users)
create policy sync_runs_select_active on public.sync_runs
  for select to authenticated
  using (public.is_active_user());

-- ---------------------------------------------------------------------------
-- 9. PRIVATE STORAGE BUCKET FOR CACHED THUMBNAILS (served via auth route)
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'thumbnails',
  'thumbnails',
  false,
  2097152,
  array['image/png', 'image/jpeg', 'image/webp', 'image/gif']
)
on conflict (id) do nothing;

-- Revoke public/anon execution on helper functions where not needed
revoke all on function public.prevent_last_admin_loss() from public, anon, authenticated;
revoke all on function public.enforce_note_version() from public, anon, authenticated;
revoke all on function public.set_updated_at() from public, anon, authenticated;
