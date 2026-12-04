# Intake form and staff portal: backend

The project inquiry form (`/contact`, short link `/intake`) and the staff portal (`/portal`) keep their
data in one Supabase project: a Postgres database, file storage and sign-in. Without that project the
site still works as before: the form emails the studio (or hands off to the visitor's email app) and
`/portal` says it is not connected.

## What is stored, and who can touch it

| Thing | Where | The public | Staff |
| --- | --- | --- | --- |
| Inquiries | table `inquiries` | submit only, through `submit_inquiry()` | read; change `status` and `staff_notes` only |
| Inquiry attachments | bucket `inquiry-files` (private) | add up to 6 photos/PDFs of 15 MB to their own inquiry, for 30 minutes | view through hour-long signed links |
| Pieces | table `pieces` | nothing | read, add, edit, archive (no delete) |
| Piece videos and photos | table `piece_media`, bucket `piece-media` (private) | nothing | read, add, remove |
| Staff list | table `staff_emails` | nothing | nothing through the website (edit it in the Supabase dashboard) |

"Staff" means a signed-in account with a confirmed address that is listed in `staff_emails`. Every
rule above is enforced by the database itself (`supabase/migrations`), not by the website, and
`supabase/tests/access.sql` checks each one. The two values the website needs (`NEXT_PUBLIC_SUPABASE_URL`
and the publishable key) are public by design; no secret key is used anywhere.

Flood limits on the form, also in the database: 5 inquiries an hour from one email address, 40 an hour in all.

## Setting it up (once)

1. **Create the Supabase project** (any region near California, e.g. `us-west-1`).
2. **Apply the schema**: run `supabase/migrations/20261204000000_intake_and_portal.sql` once, in the
   dashboard's SQL editor or with `supabase db push`.
3. **Tell the website**: in Vercel, project `101caststone`, add for Production and Preview
   - `NEXT_PUBLIC_SUPABASE_URL` = the project URL (`https://<ref>.supabase.co`)
   - `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` = the publishable key (`sb_publishable_…`)

   then redeploy. (Connecting the project through Vercel's Supabase integration sets these for you; the
   legacy name `NEXT_PUBLIC_SUPABASE_ANON_KEY` is read too.) For the pilot the values are in `.env.production`
   instead, because the build could not be given them in Vercel; whatever is set in Vercel wins over that file.
   If the shared project's publishable key is ever rotated, change it there or in that file.
4. **Create the staff accounts**: Supabase dashboard → Authentication → Users → Add user → Create new
   user, with "Auto Confirm User" ticked. One per person.
5. **Put them on the staff list** (SQL editor), after their accounts exist:

   ```sql
   insert into public.staff_emails (email) values ('clark@example.com'), ('shane@example.com');
   ```

   To remove someone: `delete from public.staff_emails where email = '…';` (takes effect at once).
6. **Recommended**: Authentication → Sign In / Providers → turn off "Allow new users to sign up". The
   portal has no sign-up page, and with this off nobody can create an account through the API either.
   Leave "Confirm email" on.
7. **Email alerts for new inquiries** (optional but worth doing): set `RESEND_API_KEY` and
   `INQUIRY_FROM_EMAIL` as described in `.env.example`. Until then a new inquiry appears in the portal
   and nowhere else, so someone has to look.

## In a project shared with other sites

When the site has no Supabase project of its own, it can live inside one that other sites use, under a name
of its own (the pilot does: project `slbk-platform`, name `caststone`). Its tables and functions go in a schema
of that name instead of `public`, its two buckets become `<name>-inquiry-files` and `<name>-piece-media`, and
its storage policies carry the name. Nothing of the other sites is touched, and tools that manage `public`
(Prisma there) never see it.

```bash
node supabase/tools/shared-install.mjs caststone            # the install: run its output once (SQL editor)
node supabase/tools/shared-install.mjs caststone tests      # the access tests for that install; they roll back
node supabase/tools/shared-install.mjs caststone teardown   # removes it whole (empty the two buckets first)
supabase/tests/run-local.sh caststone                       # all three on a local Postgres
```

Then steps 3 to 7 above, with one more variable in step 3: `NEXT_PUBLIC_SUPABASE_SCHEMA=caststone`. In step 5
the table is `caststone.staff_emails`.

What sharing means: logins are one pool for every site in the project (an account made for this portal exists
for the others too, though each site's own rules decide what it may see), and storage and transfer limits are
the organization's, shared by all of them. To move to a project of its own later: run the plain migration there,
copy the rows and files across, change the three variables, then run the teardown here.

## Limits to know about

- **File size.** The `piece-media` bucket accepts 50 MB per file, the Supabase Free plan's ceiling.
  Videos recorded inside the portal are capped at a fixed bitrate (5 Mbps) and stop at 1:14, so they
  always fit. A video shot with the phone's own camera app is usually larger and is refused with an
  explanation. On a paid plan raise the limit in three places: Storage settings (global limit), the
  bucket (`update storage.buckets set file_size_limit = … where id = 'piece-media'`), and
  `NEXT_PUBLIC_MAX_MEDIA_MB` in Vercel (the portal then allows recordings up to five minutes).
- **Total storage.** Free plan: 1 GB for the whole organization, about 20 full-length portal recordings.
- **Pausing.** Supabase pauses Free plan projects after about a week of low activity. While paused, the
  form falls back to email and the portal cannot sign anyone in. Paid plans are not paused.
- **Passwords.** There is no "forgot password" screen (Supabase's built-in mailer only writes to the
  project's own team). Reset a password in the dashboard: Authentication → Users → the user → Reset password.
- **Uploads live in the tab.** A video that has not finished uploading exists only in that browser
  tab. The portal warns before the tab is closed, resumes after a dropped connection, and offers
  "Try again" on a failure; a closed tab means recording again.

## Working on it

```sh
npm test                                   # unit tests (form rules, upload rules, portal helpers)
supabase/tests/run-local.sh                # the access rules, on a plain local Postgres

# Public site, no database configured. The empty value matters: .env.production carries the pilot database's
# address, and without it these checks would file their test inquiries there (flows.mjs refuses to start).
NEXT_PUBLIC_SUPABASE_URL= npx next build && npx next start -p 3000 &
node scripts/qa/flows.mjs http://localhost:3000 ./qa-out
node scripts/qa/audit.mjs http://localhost:3000 ./qa-out          # needs: npm install --no-save axe-core@4.10.2
node scripts/qa/layout-scan.mjs http://localhost:3000             # ten minutes: anything cut off, covered or unreachable at 23 screen sizes

# Intake saving, attachments (the wall preview's picture among them) and the portal, against the in-memory
# stand-in (scripts/qa/supabase-stub.mjs). The empty schema matters for the same reason: without it the build
# takes the pilot's schema name from .env.production and the stand-in, which answers as "public", refuses it.
NEXT_PUBLIC_SUPABASE_URL=http://localhost:54321 NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_stub NEXT_PUBLIC_SUPABASE_SCHEMA= npx next build
npx next start -p 3000 &
node scripts/qa/portal-flows.mjs http://localhost:3000 ./qa-out   # needs ffmpeg; records with Chrome's stand-in camera
```

The stand-in imitates the handful of Supabase endpoints the site calls. It is good for checking the
screens and the upload pipeline; it is not proof that the site and a real Supabase project agree. For
that, run the same flows against a deployment that points at the real project:

```sh
QA_STAFF_EMAIL=… QA_STAFF_PASSWORD=… node scripts/qa/portal-flows.mjs https://<deployment-url> ./qa-out
```

and run `supabase/tests/access.sql` against the real database (it rolls everything back).

`src/lib/database.types.ts` is written by hand to mirror the migration. After changing the schema,
regenerate it (`supabase gen types typescript`) or edit both together.

## Where things are

- `supabase/migrations/` — tables, functions, buckets, access rules. `supabase/tests/` — their tests.
- `src/app/api/inquiry/route.ts` — receives the form; saves, then emails.
- `src/components/InquiryForm.tsx` — the form, including attachments. `src/lib/inquiry.ts`, `src/lib/uploads.ts` — its rules.
- `src/app/portal/`, `src/components/portal/` — the portal. `PortalShell` decides who gets in;
  `UploadProvider` is the upload queue; `VideoRecorder` is the in-page camera.
- `src/lib/backend.ts` — the two settings and the upload size limit.
