-- Access rules for the intake form and the staff portal, checked the way the API reaches the
-- database: as the anon role (the public website), as a signed-in user who is not staff, and as staff.
-- Everything runs in one transaction that is rolled back, so it leaves nothing behind.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/access.sql
--
-- Any failed expectation raises an exception whose message starts with "TEST FAILED".

begin;

-- ------------------------------------------------------------------ fixtures (as the owner)
insert into auth.users (id, email, email_confirmed_at) values
  ('00000000-0000-4000-8000-000000000001', 'Staff@Example.test', now()),      -- on the list, confirmed
  ('00000000-0000-4000-8000-000000000002', 'stranger@example.test', now()),   -- confirmed, not on the list
  ('00000000-0000-4000-8000-000000000003', 'pending@example.test', null);     -- on the list, never confirmed
insert into public.staff_emails (email) values ('staff@example.test'), ('pending@example.test');

-- ------------------------------------------------------------------ the public (anon)
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);

do $$
declare
  result jsonb;
begin
  -- Reading or writing the table directly is refused.
  begin
    perform 1 from public.inquiries;
    raise exception 'TEST FAILED: anon can read inquiries';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.inquiries (name, email, message) values ('x', 'x@example.test', 'direct insert');
    raise exception 'TEST FAILED: anon can insert inquiries directly';
  exception when insufficient_privilege then null;
  end;
  begin
    perform 1 from public.staff_emails;
    raise exception 'TEST FAILED: anon can read the staff list';
  exception when insufficient_privilege then null;
  end;
  begin
    perform 1 from public.pieces;
    raise exception 'TEST FAILED: anon can read pieces';
  exception when insufficient_privilege then null;
  end;
  begin
    perform 1 from public.piece_media;
    raise exception 'TEST FAILED: anon can read piece media';
  exception when insufficient_privilege then null;
  end;

  if public.is_staff() then
    raise exception 'TEST FAILED: anon counts as staff';
  end if;

  -- The one thing the public can do: submit an inquiry.
  result := public.submit_inquiry(jsonb_build_object(
    'name', '  Jane Doe ', 'email', 'Jane@Example.test', 'phone', '805 555 0100', 'company', 'Doe Design',
    'role', 'Architect or designer', 'projectType', 'Fireplace mantel', 'product', 'Provence',
    'location', 'Paso Robles', 'timeline', '3–6 months', 'installation', 'Not sure yet',
    'fireboxWidth', '42.5', 'fireboxHeight', '30', 'message', 'A Provence mantel for a 42 inch firebox.'));
  if result ->> 'id' is null or result ->> 'upload_key' is null then
    raise exception 'TEST FAILED: submit_inquiry returned %', result;
  end if;
  perform set_config('test.inquiry_id', result ->> 'id', true);
  perform set_config('test.upload_key', result ->> 'upload_key', true);

  -- Input the website would have refused is refused here too.
  begin
    perform public.submit_inquiry('{"name": "", "email": "a@example.test", "message": "no name"}');
    raise exception 'TEST FAILED: empty name accepted';
  exception when check_violation then null;
  end;
  begin
    perform public.submit_inquiry('{"name": "A", "email": "not-an-email", "message": "bad email"}');
    raise exception 'TEST FAILED: malformed email accepted';
  exception when check_violation then null;
  end;
  begin
    perform public.submit_inquiry(jsonb_build_object('name', 'A', 'email', 'a@example.test', 'message', repeat('x', 5001)));
    raise exception 'TEST FAILED: over-long message accepted';
  exception when check_violation then null;
  end;
  begin
    perform public.submit_inquiry('{"name": "A", "email": "a@example.test", "message": "m", "fireboxWidth": "-3"}');
    raise exception 'TEST FAILED: negative firebox width accepted';
  exception when check_violation then null;
  end;
  begin
    perform public.submit_inquiry('{"name": "A", "email": "a@example.test", "message": "m", "fireboxWidth": "wide"}');
    raise exception 'TEST FAILED: non-numeric firebox width accepted';
  exception when invalid_text_representation then null;
  end;
end
$$;

-- Attachments: only into the folder the submission returned, only for a while, only a few files.
do $$
declare
  key text := current_setting('test.upload_key');
begin
  for n in 1..6 loop
    insert into storage.objects (bucket_id, name) values ('inquiry-files', key || '/photo-' || n || '.jpg');
  end loop;
  begin
    insert into storage.objects (bucket_id, name) values ('inquiry-files', key || '/photo-7.jpg');
    raise exception 'TEST FAILED: a seventh attachment was accepted';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into storage.objects (bucket_id, name) values ('inquiry-files', gen_random_uuid() || '/photo.jpg');
    raise exception 'TEST FAILED: upload into an unknown folder accepted';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into storage.objects (bucket_id, name) values ('inquiry-files', 'photo.jpg');
    raise exception 'TEST FAILED: upload outside any folder accepted';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into storage.objects (bucket_id, name) values ('piece-media', key || '/video.mp4');
    raise exception 'TEST FAILED: anon upload into piece-media accepted';
  exception when insufficient_privilege then null;
  end;
  if exists (select 1 from storage.objects) then
    raise exception 'TEST FAILED: anon can list stored files';
  end if;
end
$$;

reset role;

-- The rows landed as submitted (checked as the owner): trimmed, numbers parsed, status new.
do $$
declare
  saved public.inquiries;
begin
  select * into saved from public.inquiries where id = current_setting('test.inquiry_id')::uuid;
  if saved.name <> 'Jane Doe' or saved.email <> 'Jane@Example.test' or saved.status <> 'new'
     or saved.firebox_width_in <> 42.5 or saved.firebox_height_in <> 30 or saved.company <> 'Doe Design'
     or saved.project_type <> 'Fireplace mantel' or saved.staff_notes <> '' then
    raise exception 'TEST FAILED: saved inquiry differs: %', row_to_json(saved);
  end if;
  if (select count(*) from public.inquiries) <> 1 then
    raise exception 'TEST FAILED: rejected submissions left rows behind';
  end if;
end
$$;

-- A nested path under the right folder is refused too (needs a fresh inquiry: the first one is full).
do $$
declare
  result jsonb;
begin
  set local role anon;
  result := public.submit_inquiry('{"name": "Nested", "email": "nested@example.test", "message": "m"}');
  begin
    insert into storage.objects (bucket_id, name) values ('inquiry-files', (result ->> 'upload_key') || '/deeper/photo.jpg');
    raise exception 'TEST FAILED: upload into a nested folder accepted';
  exception when insufficient_privilege then null;
  end;
  insert into storage.objects (bucket_id, name) values ('inquiry-files', (result ->> 'upload_key') || '/plan.pdf');
  reset role;

  -- After half an hour the folder closes.
  update public.inquiries set created_at = now() - interval '31 minutes' where id = (result ->> 'id')::uuid;
  set local role anon;
  begin
    insert into storage.objects (bucket_id, name) values ('inquiry-files', (result ->> 'upload_key') || '/late.jpg');
    raise exception 'TEST FAILED: upload accepted after the window closed';
  exception when insufficient_privilege then null;
  end;
  reset role;
end
$$;

-- Flood limits: five an hour from one address, forty an hour in all.
do $$
begin
  set local role anon;
  for n in 1..5 loop
    perform public.submit_inquiry(jsonb_build_object('name', 'Repeat', 'email', 'Repeat@example.test', 'message', 'message ' || n));
  end loop;
  begin
    perform public.submit_inquiry('{"name": "Repeat", "email": "repeat@EXAMPLE.test", "message": "one too many"}');
    raise exception 'TEST FAILED: sixth submission from one address accepted';
  exception when raise_exception then
    if sqlerrm <> 'rate_limited' then raise; end if;
  end;
  reset role;

  insert into public.inquiries (name, email, message)
  select 'Filler', 'filler' || n || '@example.test', 'm' from generate_series(1, 40) n;
  set local role anon;
  begin
    perform public.submit_inquiry('{"name": "Late", "email": "late@example.test", "message": "over the hourly total"}');
    raise exception 'TEST FAILED: submission accepted over the hourly total';
  exception when raise_exception then
    if sqlerrm <> 'rate_limited' then raise; end if;
  end;
  reset role;
  delete from public.inquiries where name in ('Filler', 'Repeat');
end
$$;

-- Age every row's updated_at (with the trigger off) so the staff section can see the trigger set it.
alter table public.inquiries disable trigger inquiries_touch_updated_at;
update public.inquiries set updated_at = now() - interval '1 day';
alter table public.inquiries enable trigger inquiries_touch_updated_at;

-- ------------------------------------------------------------------ signed in, but not staff
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-000000000002","role":"authenticated"}', true);

do $$
declare
  touched int;
begin
  if public.is_staff() then
    raise exception 'TEST FAILED: a user who is not on the list counts as staff';
  end if;
  if exists (select 1 from public.inquiries) then
    raise exception 'TEST FAILED: non-staff user can read inquiries';
  end if;
  update public.inquiries set status = 'closed';
  get diagnostics touched = row_count;
  if touched <> 0 then
    raise exception 'TEST FAILED: non-staff user changed % inquiries', touched;
  end if;
  begin
    insert into public.pieces (name) values ('Not allowed');
    raise exception 'TEST FAILED: non-staff user created a piece';
  exception when insufficient_privilege then null;
  end;
  if exists (select 1 from public.pieces) or exists (select 1 from public.piece_media) or exists (select 1 from storage.objects) then
    raise exception 'TEST FAILED: non-staff user can read pieces, media or files';
  end if;
  begin
    insert into storage.objects (bucket_id, name) values ('piece-media', 'x/video.mp4');
    raise exception 'TEST FAILED: non-staff user uploaded piece media';
  exception when insufficient_privilege then null;
  end;
end
$$;

-- On the list but never confirmed the address: not staff either.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-000000000003","role":"authenticated"}', true);
do $$
begin
  if public.is_staff() then
    raise exception 'TEST FAILED: an unconfirmed account counts as staff';
  end if;
  if exists (select 1 from public.inquiries) then
    raise exception 'TEST FAILED: an unconfirmed account can read inquiries';
  end if;
end
$$;

-- ------------------------------------------------------------------ staff
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-000000000001","role":"authenticated"}', true);

do $$
declare
  inquiry_id uuid := current_setting('test.inquiry_id')::uuid;
  piece public.pieces;
  media_id uuid;
begin
  if not public.is_staff() then
    raise exception 'TEST FAILED: listed, confirmed user is not staff (address case must not matter)';
  end if;

  -- Inquiries: read everything, change only the status and the notes.
  if (select count(*) from public.inquiries) <> 2 then
    raise exception 'TEST FAILED: staff see % inquiries, expected 2', (select count(*) from public.inquiries);
  end if;
  update public.inquiries set status = 'quoted', staff_notes = 'Called; sending a quote.' where id = inquiry_id;
  if (select status || '|' || staff_notes from public.inquiries where id = inquiry_id) <> 'quoted|Called; sending a quote.' then
    raise exception 'TEST FAILED: staff update did not stick';
  end if;
  if (select updated_at from public.inquiries where id = inquiry_id) < now() - interval '1 minute' then
    raise exception 'TEST FAILED: updated_at was not refreshed by the update';
  end if;
  begin
    update public.inquiries set message = 'rewritten' where id = inquiry_id;
    raise exception 'TEST FAILED: staff rewrote the customer''s message';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.inquiries set status = 'archived' where id = inquiry_id;
    raise exception 'TEST FAILED: unknown status accepted';
  exception when check_violation then null;
  end;
  begin
    delete from public.inquiries where id = inquiry_id;
    raise exception 'TEST FAILED: staff deleted an inquiry';
  exception when insufficient_privilege then null;
  end;
  begin
    perform 1 from public.staff_emails;
    raise exception 'TEST FAILED: staff can read the staff list through the API';
  exception when insufficient_privilege then null;
  end;
  if (select count(*) from storage.objects where bucket_id = 'inquiry-files') <> 7 then
    raise exception 'TEST FAILED: staff cannot see the inquiry attachments';
  end if;

  -- Pieces and their media.
  insert into public.pieces (name, category, width_in, height_in, depth_in, notes)
  values ('Heritage mantel, showroom', 'Fireplace Mantels', 72, 54.5, 12, 'By the front window')
  returning * into piece;
  if piece.created_by <> '00000000-0000-4000-8000-000000000001' or piece.status <> 'draft' then
    raise exception 'TEST FAILED: new piece has created_by % and status %', piece.created_by, piece.status;
  end if;
  update public.pieces set status = 'ready', color = 'Limestone' where id = piece.id;
  begin
    update public.pieces set status = 'published' where id = piece.id;
    raise exception 'TEST FAILED: unknown piece status accepted';
  exception when check_violation then null;
  end;
  begin
    delete from public.pieces where id = piece.id;
    raise exception 'TEST FAILED: staff deleted a piece (pieces are archived, not deleted)';
  exception when insufficient_privilege then null;
  end;

  insert into storage.objects (bucket_id, name) values ('piece-media', piece.id || '/clip.mp4');
  insert into public.piece_media (piece_id, kind, storage_path, mime_type, size_bytes, duration_seconds)
  values (piece.id, 'video', piece.id || '/clip.mp4', 'video/mp4', 31000000, 42.5)
  returning id into media_id;
  begin
    insert into public.piece_media (piece_id, kind, storage_path, mime_type, size_bytes)
    values (piece.id, 'photo', gen_random_uuid() || '/other.jpg', 'image/jpeg', 1000);
    raise exception 'TEST FAILED: media path outside the piece''s own folder accepted';
  exception when check_violation then null;
  end;
  begin
    insert into public.piece_media (piece_id, kind, storage_path, mime_type, size_bytes)
    values (piece.id, 'audio', piece.id || '/note.m4a', 'audio/mp4', 1000);
    raise exception 'TEST FAILED: unknown media kind accepted';
  exception when check_violation then null;
  end;
  delete from public.piece_media where id = media_id;
  delete from storage.objects where bucket_id = 'piece-media' and name = piece.id || '/clip.mp4';
  if exists (select 1 from storage.objects where bucket_id = 'piece-media') then
    raise exception 'TEST FAILED: staff could not remove a stored file';
  end if;
end
$$;

reset role;
rollback;

select 'access tests passed' as result;
