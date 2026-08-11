-- ============================================================
-- LMN PPMS — Schema v2 (run after schema.sql)
-- Vendors, assignments, rate offers, invoice workflow
-- ============================================================

-- Profile refinements: technicians = individuals, contractors = companies
alter table public.profiles
  add column if not exists account_type text check (account_type in ('individual', 'company')),
  add column if not exists company_name text,
  add column if not exists privileges jsonb default '{}'::jsonb;
  -- privileges example for staff: {"manage_users":true,"manage_vendors":true,"approve_invoices":true,"delete_vendors":true}

-- Backfill account_type from role
update public.profiles set account_type = 'company' where role = 'contractor' and account_type is null;
update public.profiles set account_type = 'individual' where role = 'technician' and account_type is null;
update public.profiles set account_type = 'individual' where role = 'staff' and account_type is null;

-- Vendors (companies — can be linked to contractor profiles or standalone)
create table if not exists public.vendors (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  contact_person text,
  email text,
  phone text,
  specialties text[],
  contractor_profile_id uuid references public.profiles(id),
  active boolean default true,
  created_by uuid references public.profiles(id),
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

-- Assign vendor (and/or tech/contractor profile) to equipment
alter table public.equipment
  add column if not exists vendor_id uuid references public.vendors(id),
  add column if not exists assigned_profile_id uuid references public.profiles(id);

create index if not exists equipment_vendor_idx on public.equipment (vendor_id);
create index if not exists equipment_assigned_idx on public.equipment (assigned_profile_id);

-- Competitive rate offers (tech/contractor quotes on any equipment)
create table if not exists public.rate_offers (
  id uuid primary key default gen_random_uuid(),
  equipment_id uuid references public.equipment(id) on delete cascade,
  offered_by uuid references public.profiles(id) not null,
  amount numeric not null,
  currency text default 'KES',
  cycle_note text,              -- e.g. "per monthly service"
  notes text,
  status text default 'pending' check (status in ('pending', 'accepted', 'rejected', 'withdrawn')),
  reviewed_by uuid references public.profiles(id),
  reviewed_at timestamptz,
  created_at timestamptz default now()
);

-- Work tickets (alias / extension of work_orders — ensure ticket fields)
alter table public.work_orders
  add column if not exists ticket_type text default 'maintenance',
  add column if not exists raised_by_role text;

-- Invoice amend support
alter table public.invoices
  add column if not exists amended_amount numeric,
  add column if not exists staff_notes text,
  add column if not exists amendment_history jsonb default '[]'::jsonb;

-- ============================================================
-- RLS for new tables
-- ============================================================
alter table public.vendors enable row level security;
alter table public.rate_offers enable row level security;

drop policy if exists "vendors_read" on public.vendors;
create policy "vendors_read" on public.vendors for select to authenticated using (true);

drop policy if exists "vendors_staff_write" on public.vendors;
create policy "vendors_staff_write" on public.vendors for all to authenticated
  using (public.current_role() = 'staff');

drop policy if exists "rate_offers_read" on public.rate_offers;
create policy "rate_offers_read" on public.rate_offers for select to authenticated
  using (
    public.current_role() = 'staff'
    or offered_by = auth.uid()
  );

drop policy if exists "rate_offers_insert" on public.rate_offers;
create policy "rate_offers_insert" on public.rate_offers for insert to authenticated
  with check (
    offered_by = auth.uid()
    and public.current_role() in ('technician', 'contractor', 'staff')
  );

drop policy if exists "rate_offers_update" on public.rate_offers;
create policy "rate_offers_update" on public.rate_offers for update to authenticated
  using (
    public.current_role() = 'staff'
    or offered_by = auth.uid()
  );

-- Tighten equipment visibility for non-staff (assigned only) — optional soft filter in app
-- Staff still see all via existing equipment_read policy

-- ============================================================
-- Done v2
-- ============================================================
