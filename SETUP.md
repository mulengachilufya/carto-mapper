# CartoMapper — setup guide

Creating, editing, and previewing maps is free. Each saved map uses its existing
`map_jobs.id` UUID. A single $2 USD purchase unlocks high-resolution PDF and SVG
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

### Selar checkout without webhooks

Before production, apply the export entitlement and checkout migration in
`supabase/migrations` to the CartoMapper Supabase project. Keep existing
`map_jobs` and ownership records.

Add a one-time $2 USD digital product in Selar. The buyer can use a prefilled
receipt alias unique to that map. Set `SELAR_RECEIPT_INBOX` to a dedicated mailbox
that receives plus-addressed email and that the merchant verifier is authorized
to read. Confirm that Selar preserves the full address and delivers its receipt
there in a completed test order. If the mailbox mode is omitted, use an
explicit CartoMapper Reference field and verify that it appears in a merchant
sale record. Selar's documented checkout prefill covers the email field.
Where the product supports a fixed return link, use
`https://cartomapper.online/editor/return?payment=success` (or include that link in
the digital product's delivery instructions). The return page restores the map ID
from the same browser session; users can also reopen the map from My maps and
check the payment there.

The CMO server pulls evidence from a merchant-controlled verifier over HTTPS.
Configure `SELAR_CHECKOUT_URL`, `SELAR_PRODUCT_ID`, `SELAR_VERIFIER_URL`, and a
secret `SELAR_VERIFIER_TOKEN` on Netlify only after the verifier is available.
The verifier receives a bearer-authenticated POST with `reference`,
`productId`, and `since` (the checkout creation time), plus `receiptEmail` in
mailbox mode. It returns HTTP 202 or
404 while waiting. For a settled matching order it returns:

```json
{
  "status": "paid",
  "reference": "the exact CMO checkout UUID",
  "productId": "the configured Selar product ID",
  "orderReference": "the immutable Selar order identifier",
  "amountMinor": 200,
  "currency": "USD"
}
```

In mailbox mode the verifier must authenticate Selar as the sender and confirm
that the full alias was the recipient. In reference mode it must use a trusted
merchant-side source and confirm the exact checkout reference. In both modes
it must check the product, order status, amount, currency and time independently
of the browser. Do not expose the shared credential to the client. CMO uses a
unique constraint on the provider order to prevent reuse. Keep production
checkout off until you have verified a return, unlock, repeat download, and a
mismatched receipt against a real seller record.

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

---

## 5. PDF export (client-side)

PDFs are built **in the browser** (`jsPDF` + `svg2pdf.js`) from the map's SVG, terrain
included — no server rendering. An SVG download is offered alongside for designers.
