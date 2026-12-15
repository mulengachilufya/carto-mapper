# CartoMapper — setup guide

Creating, editing, and previewing maps is free. Each saved map uses its existing
`map_jobs.id` UUID. A single $3.99 USD purchase unlocks PDF, SVG, PNG and JPEG
exports on that UUID, including later edits and re-downloads.

---

## 1. Run it locally (no keys needed)

```powershell
cd "C:\Users\Mapalo L. Moonze\Documents\carto-mapper-repo"
npm run dev
```

Open http://localhost:3000. Without Supabase keys the site runs **open**: no sign-in, no
saved projects or checkout, and the map designer uses the built-in rules engine unless
`ANTHROPIC_API_KEY` is set. Add the keys below to try accounts locally (`.env.local`).

---

## 2. Services

| Service | Why | Needed to launch? |
|---|---|---|
| [Netlify](https://netlify.com) | hosting | **Yes** |
| [Supabase](https://supabase.com) | accounts, saved maps, and export entitlements | **Yes** — a **new** project for CartoMapper, not the Lenga Maps one |
| [Anthropic](https://console.anthropic.com) | the AI cartographer | Recommended (the rules engine works without it) |
| [Resend](https://resend.com) | the welcome email | Recommended (sign-up works without it) |

---

## 3. Supabase (accounts and saved maps)

1. Create a new Supabase project for CartoMapper.
2. **SQL editor** → paste and run `supabase/schema.sql`. It creates `profiles` (filled from
   the sign-up form by a trigger) and `map_jobs` (each saved map, owned by a user), with
   row-level security on and no public policies — only the server touches them. Safe to
   re-run; it also upgrades a database from the old paid version.
3. **Authentication → Sign In / Providers → Email**: enabled. The *Confirm email* setting
   doesn't matter: CartoMapper creates accounts itself, already confirmed, so people are
   signed in the moment they register and Supabase never emails them.
4. **Authentication → URL Configuration**:
   - *Site URL*: `https://cartomapper.online`
   - *Redirect URLs*: add `https://cartomapper.online/auth/callback`
     (and `http://localhost:3000/auth/callback` for local testing). Deploy previews:
     `https://*--cartomapper.netlify.app/auth/callback`.
5. No custom SMTP needed: sign-up sends nothing from Supabase, and password recovery is a
   6-digit code emailed by CartoMapper through Resend (below). Only if Resend isn't set up
   does the site fall back to Supabase's own reset-link email.
6. **Project Settings → API**: copy the URL, the `anon` key and the `service_role` key
   into the environment variables below.

**Emails from CartoMapper** (`lib/email.ts`): the welcome email and the password-reset
code. Every new account gets one welcome email, sent by
the site through [Resend](https://resend.com) (the same service Lenga Maps uses). In
Resend: **Domains → Add domain** → `cartomapper.online`, add the DNS records it shows,
then **API Keys → Create** and set `RESEND_API_KEY` in Netlify. The sender defaults to
`CartoMapper <hello@cartomapper.online>` (override with `RESEND_FROM`). Without the key,
sign-up still works; the welcome email is just skipped.

### Selar checkout and admin review

CartoMapper uses the existing map UUID and server-only `map_jobs` fields to track
checkout requests, approvals, and distinct Selar order IDs. The product is
[CartoMapper Online on Selar](https://selar.com/90w51y7970), priced at $3.99 USD.
Use `https://cartomapper.online/editor/return?payment=success` as the product
return URL if Selar offers it. The buyer can also reopen the map and choose
**I’ve paid**. That sends the map to the approval queue.

The account `cmulenga672@gmail.com` can access `/admin` after authenticating with
a recent Supabase email sign-in link. Deployment operators can alternatively pin
the known, independently verified Supabase user UUID in `CMO_ADMIN_USER_ID`.
The **Pending downloads** tab shows the checkout email and map ID. Confirm the
settled sale in Selar and enter its unique transaction or order ID to approve.
The buyer’s open editor checks for approval and starts the PDF and SVG download.
The approved map can be edited and exported again without a new checkout.

#### Optional automatic approval

With a merchant-controlled verifier connected, the editor can check payment in
the background. Configure `SELAR_VERIFIER_URL` and the server-only
`SELAR_VERIFIER_TOKEN`. `SELAR_PRODUCT_ID` can override the public product slug
if the merchant source identifies it differently. Set `SELAR_RECEIPT_INBOX` to
a controlled plus-addressed mailbox if using per-map receipt aliases. Verify
that Selar preserves the full alias and delivers a completed-order receipt
before turning it on.

The verifier receives a bearer-authenticated POST with `reference`, `productId`,
`receiptEmail`, and `since`. It must independently verify the exact map or
receipt alias, vendor, order ID, amount, currency, and settled status using a
merchant-controlled source. While waiting, it returns HTTP 202 or 404. A
confirmed response has this shape:

```json
{
  "status": "paid",
  "reference": "the exact CartoMapper checkout UUID",
  "productId": "the configured Selar product identifier",
  "orderReference": "the immutable Selar order identifier",
  "amountMinor": 399,
  "currency": "USD"
}
```

Manual review remains available if automatic verification is delayed or absent.

---

## 4. Deploy to Netlify

1. Netlify → **Add new site → Import an existing project** → `mulengachilufya/carto-mapper`.
2. Build command `npm run build` (already in `netlify.toml`).
3. **Site configuration → Environment variables**:
   - `NEXT_PUBLIC_APP_URL` = your live URL
   - `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`
     — all three switch accounts on; with any missing the site runs open
   - `ANTHROPIC_API_KEY` *(recommended)*
   - `RESEND_API_KEY` *(for the welcome email)*
4. **Deploy.** Old `STRIPE_*` variables can be deleted.

### The AI designer and time limits

With `ANTHROPIC_API_KEY` set, the AI designer drafts each map, then looks at a render of it
and refines it (each look is its own short request, so no single request runs long). Facts on
the map are checked against the customer's data; anything unsupported is removed. If the AI
is slow, busy or declines, the rulebook's map is kept and the preview says why.

How long the AI may work depends on the host. On Vercel (detected automatically) a request can
run for up to 300 seconds; on Netlify the limit is about 60, so the designer gets 48. These
optional variables change the defaults:

| Variable | Default | What it does |
|---|---|---|
| `CARTOMAPPER_DESIGN_BUDGET_SECONDS` | 250 on Vercel, 48 elsewhere | seconds the designer may use per request |
| `CARTOMAPPER_DESIGN_REVIEWS` | 2 | times it looks at the render and refines (0 to 4) |
| `CARTOMAPPER_DESIGN_EFFORT` | medium | how hard it thinks: low, medium, high, xhigh or max |

Previews are free, so each account has an AI allowance (in `lib/rate-limit.ts`): 30 maps an
hour and 100 a day, with matching limits for the designer's steps and for reading attached
files. Past it, the rulebook still makes maps and the preview says why. The limits use the
`rate_hit` function in `supabase/schema.sql`, the same one sign-up uses; without it they are
not enforced and the server logs that.

---

## 5. PDF export (client-side)

PDFs are built **in the browser** (`jsPDF` + `svg2pdf.js`) from the map's SVG, terrain
included — no server rendering. An SVG download is offered alongside for designers.
