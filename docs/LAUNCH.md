# Launch checklist

State on 4 December 2026. The new site is live at https://101caststone-theta.vercel.app. The real
address, 101caststone.com, still shows the old Wix site: it is not attached to the Vercel project yet.

## What was checked, and what it showed

| What | How | Result |
| --- | --- | --- |
| Every page in the sitemap (36), as a phone, on the live site | crawl with a real browser | all answer 200; no console errors; no broken links, anchors or pictures |
| Search basics | same crawl | every title unique; one main heading per page; every canonical points at 101caststone.com; structured data parses on every page (business on 36, product on 26, FAQ on 1) |
| Speed and quality, six key pages, throttled phone | Lighthouse | performance 94 to 99; accessibility 100; best practices 100; SEO 100; no layout shift; largest picture in about 2.1 s |
| Page weight | crawl | median 244 KB; heaviest is `/works` at 1.2 MB of photos |
| The wall tool on the live site | end-to-end, nothing submitted | 19/19, and 7/7 for the three newest pieces |
| Database (the pilot, inside the shared `slbk-platform` project) | Supabase's own status and security report | healthy; row-level security on all four tables; no warnings for this site's schema |
| Everything else | `docs/BACKEND.md` has the commands | unit tests 97/97; browser checks 52/52; intake and portal 17/17; 0 accessibility findings; nothing cut off at 23 screen sizes |

Not checked: a real phone. The camera view has only been tested as far as the files it hands a phone.

## Before the domain moves

Each line: who, what, and how we know it is done.

1. **An inquiry must reach a person. Today it does not.** A visitor's inquiry is saved to the
   database and the visitor is thanked, but nobody is told: no alert email is set up, and the staff
   list is empty, so nobody can sign in to the portal to read it.
   - **Portal sign-in for Clark.** Owner: Shane supplies the address. Action: `docs/BACKEND.md`,
     steps 4 and 5 (create the account in Supabase, add the address to `caststone.staff_emails`).
     Done when: Clark signs in at `/portal` on his phone and sees the inquiry list.
   - **Alert emails.** Owner: Shane (it needs the Vercel and Resend dashboards; the connection used
     to build this site is refused when it tries to read or set Vercel's environment variables).
     Action: in Resend, add and verify `101caststone.com` (today only `vinedr.com` is verified
     there), create an API key; in Vercel, project `101caststone`, Settings, Environment Variables,
     set `RESEND_API_KEY`, `INQUIRY_FROM_EMAIL` and `INQUIRY_TO_EMAIL` (`.env.example` describes
     them); redeploy. Done when: a test inquiry sent from the live form arrives in that inbox.
2. **Facts only the owner can confirm** (full list in `docs/FABLE_REPORT.md`). Owner: Clark.
   - Founding year: the header says "Est. 2001"; the old About page said "summer of 2006".
   - Phone: this site shows (805) 610-9278; the old site's showroom line was (805) 460-6060.
   - Whether anyone reads info@101caststone.com. It is on every page.
   - The promises "we typically respond within 1 to 2 business days" and "2 to 3 weeks" lead time.
   Done when: each is confirmed or corrected in `src/data/company.ts` and the pages that quote it.
3. **A look at the camera view on a real phone.** Owner: Shane. Action: on an iPhone, open
   `/on-your-wall`, type an opening width, "Size it for the camera", "Open the camera", point at a
   wall; then "Open with size buttons". Done when: the piece hangs flat and upright and the buttons
   answer taps. If it sticks out like a shelf or is upside down, the fix is one mapping in
   `src/lib/wall-usdz.ts` (`scripts/wall/README.md` says where).
4. **A privacy page.** The form collects names, contact details and photos, and the site has no
   privacy notice. Owner: Clark, with whoever advises the business. Sites that collect personal
   details from Californians are generally expected to post one; confirm before launch.

## Moving the domain

Owner: whoever holds the 101caststone.com registration (it is on Wix today).

1. In Vercel: project `101caststone`, Settings, Domains: add `101caststone.com` and `www.101caststone.com`.
2. At the domain's DNS host, change only the two web records Vercel then shows (the apex record and
   `www`). **Leave the mail records (MX, and any TXT for mail) exactly as they are**, or email to
   the domain stops.
3. Done when https://101caststone.com shows the new site with a valid certificate, and the old
   addresses land on their new pages:

   ```sh
   for p in /heritage /tangled-arched /door-trims /daou /gallery /about-us /fireplace-mantels-1; do
     curl -s -o /dev/null -w "%{http_code} %{redirect_url}  $p\n" "https://101caststone.com$p"
   done
   ```

   Each should answer 308 with the new address.
4. In Google Search Console: verify the domain and submit `https://101caststone.com/sitemap.xml`.

## Decisions that can wait until after launch

- **Visitor counts.** Nothing measures visits. Vercel Web Analytics is the simplest (no cookies); it
  needs one package and a switch in the Vercel dashboard.
- **The database's home.** The pilot shares a Supabase project with other sites: sign-ins are one
  pool, and a project on the free plan pauses after about a week without activity, during which
  the form falls back to handing the inquiry to the visitor's email app. `docs/BACKEND.md` says how
  to move it to a project of its own.
- **Six mantels have no picture in the wall tool** (Cambridge, Chateau, Genoa, Heritage, Provence,
  Santa Barbara). Each needs one front-on photo; `scripts/wall/README.md` says what kind.
- **One test inquiry** from the pilot check (4 December, "Heritage") is in the live table. Keep it as
  a sample for Clark's first sign-in, then remove it.
- **The live database's access rules** were tested on a local copy of the same schema (46 checks),
  not on the live database itself: `supabase/tests/access.sql` expects an empty table. Making it
  count from where the table starts would let it run there; it rolls back and leaves nothing.

## Small things, not applied and not blocking

- **Response headers.** Only HSTS is sent. To add the usual four, in `next.config.js`:

  ```js
  poweredByHeader: false,
  async headers() {
    return [{ source: "/(.*)", headers: [
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      { key: "Content-Security-Policy", value: "frame-ancestors 'self'" },
      { key: "Permissions-Policy", value: "camera=(self), microphone=(self), geolocation=()" },
    ] }];
  },
  ```

  Untested here. Afterwards run `scripts/qa/portal-flows.mjs` (the portal records with the camera)
  and `scripts/qa/flows.mjs` (the camera view).
- **`/favicon.ico` answers 404.** Browsers use `/icon.png`, which is there; some tools ask for the
  `.ico` by name. A `src/app/favicon.ico` made from the icon fixes it.
- **Eight page descriptions run past about 170 characters** and will be cut short in search
  results (`/process` is the longest at 211).
- **Shared links show the same picture for every page.** A mantel's own photo on its own page would
  read better in a text message.
- **Supabase sign-in hardening.** "Leaked password protection" is off for the whole shared project.
