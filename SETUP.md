# LMN PPMS — Go-live setup (Supabase + Netlify)

This turns the demo into a real multi-user system with:

- Account creation (email + Google + Microsoft)
- Role-based access (staff / technician / contractor)
- Staff can add equipment
- Technicians & contractors raise invoices
- Auto work orders from PPM service cycles

---

## 1. Create Supabase project (5 min)

1. Go to [https://supabase.com](https://supabase.com) → **New project**
2. Choose a password for the database (save it)
3. Wait for the project to finish provisioning

## 2. Run the database schema

1. In Supabase: **SQL Editor** → **New query**
2. Open the file `schema.sql` from this package
3. Paste the entire contents → **Run**
4. Confirm no errors

This creates:

- `profiles` (linked to Auth users + role)
- `equipment`, `utilities`
- `work_orders`, `tasks`
- `invoices`, `invoice_lines`
- Row Level Security by role
- Function `generate_ppm_work_orders()` for auto PPM jobs

## 3. Enable auth providers

**Authentication → Providers**

- **Email** — enabled by default
- **Google** — enable and add Client ID / Secret from Google Cloud Console
- **Azure (Microsoft)** — enable for Microsoft accounts

Optional: under **Authentication → URL configuration**, set Site URL to your Netlify URL  
`https://lmn-cmss-pmss.netlify.app`

## 4. Connect the frontend

1. Supabase → **Project Settings → API**
2. Copy:
   - **Project URL**
   - **anon public** key
3. Open `config.js` and paste:

```js
window.LMN_CONFIG = {
  SUPABASE_URL: 'https://YOUR_PROJECT.supabase.co',
  SUPABASE_ANON_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...',
  APP_NAME: 'LMN PPMS',
  COMPANY: 'Lastmile Networks',
  DEMO_MODE: true  // will auto-switch to false when keys are set
};
```

4. Redeploy to Netlify (drag-and-drop the folder, or git push)

## 5. First staff user

1. Open your Netlify site
2. **Create account** → choose role **Staff / Operations**
3. Confirm email if required
4. Sign in → you have full access

Invite technicians/contractors the same way (or later add an invite flow).

## 6. Auto work orders (PPM cycles)

Call this daily (Supabase Edge Function, cron, or Supabase scheduled trigger):

```sql
select public.generate_ppm_work_orders();
```

It creates an open work order + 3 tasks for every asset that is due/overdue and has no open WO.

---

## What works in DEMO mode (no keys)

Everything you already have: role picker, finance, utilities, sample emails, local edits.

## What unlocks in LIVE mode (keys + schema)

| Feature | Status after setup |
|---------|-------------------|
| Real sign-up / sign-in | Ready |
| Google / Microsoft OAuth | Ready (after provider config) |
| Profiles + roles in DB | Ready |
| Equipment CRUD (staff) | Schema ready — UI wiring next |
| Invoices by tech/contractor | Schema ready — UI wiring next |
| Auto PPM work orders | Function ready — schedule next |

---

## After you paste the keys

Reply with confirmation (no need to send the secret `service_role` key).  
I will then wire:

1. Staff “Add equipment” form → Supabase  
2. Work orders list + complete flow  
3. Invoice raise / approve UI  
4. Button or scheduled call for `generate_ppm_work_orders()`

---

**Security note:** Only the **anon** key goes in the frontend. Never commit or paste the **service_role** key into the browser app.
