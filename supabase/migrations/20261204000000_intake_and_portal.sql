-- 101 Cast Stone: project inquiries (the public intake form) and the staff portal (pieces and their media).
--
-- Access model, enforced here rather than in the website:
--   * The public (API role anon) can do two things: call submit_inquiry(), and add a few files to the
--     storage folder that call hands back. It cannot read anything.
--   * Staff are signed-in users with a confirmed address that is listed in staff_emails. They read
--     inquiries, change an inquiry's status and notes, and manage pieces and their media.
--   * A signed-in user who is not on the list sees nothing.
-- supabase/tests/access.sql checks each of these.

-- ============================================================================ staff

create table public.staff_emails (
  email text primary key check (email = lower(btrim(email)) and email like '%_@_%'),
  added_at timestamptz not null default now()
);
comment on table public.staff_emails is
  'Addresses allowed into the portal. Create the account first (Authentication > Users), then add its address here.';

alter table public.staff_emails enable row level security;
revoke all on table public.staff_emails from anon, authenticated;

-- Used by every policy below. Security definer because it reads auth.users and the staff list,
-- which the API roles cannot.
create function public.is_staff()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from auth.users u
    join public.staff_emails s on s.email = lower(u.email)
    where u.id = (select auth.uid())
      and u.email_confirmed_at is not null
  );
$$;

revoke all on function public.is_staff() from public;
grant execute on function public.is_staff() to anon, authenticated, service_role;

create function public.touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

revoke all on function public.touch_updated_at() from public, anon, authenticated;

-- ============================================================================ inquiries

create table public.inquiries (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  status text not null default 'new' check (status in ('new', 'contacted', 'quoted', 'won', 'closed')),
  name text not null check (char_length(name) between 1 and 120),
  email text not null check (char_length(email) <= 254 and email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'),
  phone text not null default '' check (char_length(phone) <= 40),
  company text not null default '' check (char_length(company) <= 120),
  role text not null default '' check (char_length(role) <= 60),
  project_type text not null default '' check (char_length(project_type) <= 60),
  product text not null default '' check (char_length(product) <= 120),
  location text not null default '' check (char_length(location) <= 120),
  timeline text not null default '' check (char_length(timeline) <= 60),
  installation text not null default '' check (char_length(installation) <= 60),
  firebox_width_in numeric(6, 2) check (firebox_width_in > 0),
  firebox_height_in numeric(6, 2) check (firebox_height_in > 0),
  message text not null check (char_length(message) between 1 and 5000),
  staff_notes text not null default '' check (char_length(staff_notes) <= 5000),
  -- Folder in the inquiry-files bucket. Handed back to the submitter so their attachments can follow.
  upload_key uuid not null unique default gen_random_uuid()
);

create index inquiries_created_at_idx on public.inquiries (created_at desc);

create trigger inquiries_touch_updated_at
  before update on public.inquiries
  for each row execute function public.touch_updated_at();

alter table public.inquiries enable row level security;

-- Staff read every column but can change only the two that are theirs: the customer's words stay as sent.
revoke all on table public.inquiries from anon, authenticated;
grant select on table public.inquiries to authenticated;
grant update (status, staff_notes) on table public.inquiries to authenticated;

create policy "Staff read inquiries" on public.inquiries
  for select to authenticated
  using ((select public.is_staff()));

create policy "Staff update inquiries" on public.inquiries
  for update to authenticated
  using ((select public.is_staff()))
  with check ((select public.is_staff()));

-- The public's only way in. The website's /api/inquiry route validates first; the column checks above
-- and the limits below are the backstop for anyone posting straight to the API with the public key.
create function public.submit_inquiry(inquiry jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := btrim(coalesce(inquiry ->> 'email', ''));
  v_saved public.inquiries;
begin
  if (select count(*) from public.inquiries where created_at > now() - interval '1 hour') >= 40
     or (select count(*) from public.inquiries
         where lower(email) = lower(v_email) and created_at > now() - interval '1 hour') >= 5 then
    raise exception 'rate_limited';
  end if;

  insert into public.inquiries (
    name, email, phone, company, role, project_type, product, location, timeline, installation,
    firebox_width_in, firebox_height_in, message
  ) values (
    btrim(coalesce(inquiry ->> 'name', '')),
    v_email,
    btrim(coalesce(inquiry ->> 'phone', '')),
    btrim(coalesce(inquiry ->> 'company', '')),
    btrim(coalesce(inquiry ->> 'role', '')),
    btrim(coalesce(inquiry ->> 'projectType', '')),
    btrim(coalesce(inquiry ->> 'product', '')),
    btrim(coalesce(inquiry ->> 'location', '')),
    btrim(coalesce(inquiry ->> 'timeline', '')),
    btrim(coalesce(inquiry ->> 'installation', '')),
    nullif(btrim(coalesce(inquiry ->> 'fireboxWidth', '')), '')::numeric,
    nullif(btrim(coalesce(inquiry ->> 'fireboxHeight', '')), '')::numeric,
    btrim(coalesce(inquiry ->> 'message', ''))
  )
  returning * into v_saved;

  return jsonb_build_object('id', v_saved.id, 'upload_key', v_saved.upload_key);
end;
$$;

revoke all on function public.submit_inquiry(jsonb) from public;
grant execute on function public.submit_inquiry(jsonb) to anon, authenticated, service_role;

-- True while an inquiry's attachment folder is open: for 30 minutes after it was submitted, up to 6 files.
create function public.inquiry_upload_open(folder text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
      select 1 from public.inquiries i
      where i.upload_key::text = folder
        and i.created_at > now() - interval '30 minutes'
    )
    and (
      select count(*) from storage.objects o
      where o.bucket_id = 'inquiry-files' and starts_with(o.name, folder || '/')
    ) < 6;
$$;

revoke all on function public.inquiry_upload_open(text) from public;
grant execute on function public.inquiry_upload_open(text) to anon, authenticated, service_role;

-- ============================================================================ pieces

create table public.pieces (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  status text not null default 'draft' check (status in ('draft', 'ready', 'archived')),
  name text not null check (char_length(name) between 1 and 120),
  -- A collection title from the website's catalogue (src/data/products.ts), or free text.
  category text not null default '' check (char_length(category) <= 60),
  -- The catalogue design this piece is an example of, when it is one (a slug from src/data/products.ts).
  product_slug text not null default '' check (char_length(product_slug) <= 80),
  width_in numeric(7, 2) check (width_in > 0),
  height_in numeric(7, 2) check (height_in > 0),
  depth_in numeric(7, 2) check (depth_in > 0),
  color text not null default '' check (char_length(color) <= 60),
  texture text not null default '' check (char_length(texture) <= 60),
  location text not null default '' check (char_length(location) <= 120),
  notes text not null default '' check (char_length(notes) <= 5000)
);

create index pieces_created_at_idx on public.pieces (created_at desc);

create trigger pieces_touch_updated_at
  before update on public.pieces
  for each row execute function public.touch_updated_at();

alter table public.pieces enable row level security;

-- No delete: a piece is archived, so its videos are never orphaned by a slip of the thumb.
revoke all on table public.pieces from anon, authenticated;
grant select, insert, update on table public.pieces to authenticated;

create policy "Staff read pieces" on public.pieces
  for select to authenticated
  using ((select public.is_staff()));

create policy "Staff add pieces" on public.pieces
  for insert to authenticated
  with check ((select public.is_staff()));

create policy "Staff update pieces" on public.pieces
  for update to authenticated
  using ((select public.is_staff()))
  with check ((select public.is_staff()));

create table public.piece_media (
  id uuid primary key default gen_random_uuid(),
  piece_id uuid not null references public.pieces (id) on delete cascade,
  created_at timestamptz not null default now(),
  kind text not null check (kind in ('video', 'photo')),
  -- Object names in the piece-media bucket, always inside the piece's own folder.
  storage_path text not null unique,
  thumb_path text,
  mime_type text not null check (char_length(mime_type) <= 100),
  size_bytes bigint not null check (size_bytes > 0),
  duration_seconds numeric(8, 2) check (duration_seconds >= 0),
  width_px integer check (width_px > 0),
  height_px integer check (height_px > 0),
  check (starts_with(storage_path, piece_id::text || '/')),
  check (thumb_path is null or starts_with(thumb_path, piece_id::text || '/'))
);

create index piece_media_piece_id_idx on public.piece_media (piece_id, created_at);

alter table public.piece_media enable row level security;

revoke all on table public.piece_media from anon, authenticated;
grant select, insert, delete on table public.piece_media to authenticated;

create policy "Staff read piece media" on public.piece_media
  for select to authenticated
  using ((select public.is_staff()));

create policy "Staff add piece media" on public.piece_media
  for insert to authenticated
  with check ((select public.is_staff()));

create policy "Staff remove piece media" on public.piece_media
  for delete to authenticated
  using ((select public.is_staff()));

-- ============================================================================ storage

-- Both buckets are private: files are only ever served through short-lived signed links made by staff.
-- piece-media's 50 MB limit is the Supabase Free plan's ceiling per file; on a paid plan raise it here
-- and in Storage settings, and raise NEXT_PUBLIC_MAX_MEDIA_MB in the website to match.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types) values
  (
    'inquiry-files', 'inquiry-files', false, 15 * 1024 * 1024,
    array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'application/pdf']
  ),
  (
    'piece-media', 'piece-media', false, 50 * 1024 * 1024,
    array['video/mp4', 'video/quicktime', 'video/webm', 'image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif']
  )
on conflict (id) do nothing;

create policy "Submitters add files to their own inquiry" on storage.objects
  for insert to anon, authenticated
  with check (
    bucket_id = 'inquiry-files'
    and array_length(storage.foldername(name), 1) = 1
    and public.inquiry_upload_open((storage.foldername(name))[1])
  );

create policy "Staff read inquiry files" on storage.objects
  for select to authenticated
  using (bucket_id = 'inquiry-files' and (select public.is_staff()));

create policy "Staff read piece media files" on storage.objects
  for select to authenticated
  using (bucket_id = 'piece-media' and (select public.is_staff()));

create policy "Staff add piece media files" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'piece-media' and (select public.is_staff()));

create policy "Staff update piece media files" on storage.objects
  for update to authenticated
  using (bucket_id = 'piece-media' and (select public.is_staff()))
  with check (bucket_id = 'piece-media' and (select public.is_staff()));

create policy "Staff remove piece media files" on storage.objects
  for delete to authenticated
  using (bucket_id = 'piece-media' and (select public.is_staff()));
