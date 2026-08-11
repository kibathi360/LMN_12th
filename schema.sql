-- ============================================================
-- LMN PPMS — Supabase schema
-- Run this entire script in Supabase → SQL Editor → New query
-- ============================================================

-- Roles enum
create type public.user_role as enum ('staff', 'technician', 'contractor');

-- Profiles (extends auth.users)
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  full_name text,
  role public.user_role not null default 'technician',
  company text,
  phone text,
  active boolean default true,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

-- Departments
create table public.departments (
  id text primary key,
  name text not null,
  icon text
);

insert into public.departments (id, name, icon) values
  ('kitchen', 'Kitchen', '🔥'),
  ('gazebo', 'Gazebo & Restaurants', '🍽️'),
  ('housekeeping', 'Housekeeping', '🧺'),
  ('ops', 'Operations & Maintenance', '⚙️'),
  ('admin', 'Administration', '💼'),
  ('rooms', 'Rooms & Conferences', '🛏️'),
  ('pool', 'Pool & Gym', '🏊'),
  ('security', 'Security', '🛡️'),
  ('garden', 'Garden & Construction', '🌿');

-- Equipment / assets
create table public.equipment (
  id uuid primary key default gen_random_uuid(),
  code text unique,                    -- e.g. k01
  dept_id text references public.departments(id),
  name text not null,
  qty numeric default 1,
  power text,
  cycle text not null,                 -- Monthly, Quarterly, etc.
  last_serviced date,
  next_service date,
  remarks text,
  estimated_cost numeric default 0,    -- KES
  active boolean default true,
  created_by uuid references public.profiles(id),
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create index equipment_next_service_idx on public.equipment (next_service);
create index equipment_dept_idx on public.equipment (dept_id);

-- Utilities / recurring OPEX
create table public.utilities (
  id uuid primary key default gen_random_uuid(),
  category text not null,              -- Electricity, Water, Gas, Diesel, Renewable, Motor Vehicles, Other
  name text not null,
  unit text,
  cycle text,
  last_reading numeric,
  prev_reading numeric,
  rate numeric,
  last_cost numeric,
  last_date date,
  next_due date,
  notes text,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

-- Work orders (auto-created from PPM cycles + manual)
create type public.wo_status as enum ('open', 'assigned', 'in_progress', 'completed', 'cancelled');

create table public.work_orders (
  id uuid primary key default gen_random_uuid(),
  wo_number text unique,
  equipment_id uuid references public.equipment(id),
  title text not null,
  description text,
  status public.wo_status default 'open',
  priority text default 'normal',      -- low, normal, high, critical
  due_date date,
  assigned_to uuid references public.profiles(id),
  created_by uuid references public.profiles(id),
  completed_at timestamptz,
  completion_notes text,
  source text default 'manual',        -- manual | ppm_auto
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create index work_orders_status_idx on public.work_orders (status);
create index work_orders_assigned_idx on public.work_orders (assigned_to);

-- Tasks under a work order
create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  work_order_id uuid references public.work_orders(id) on delete cascade,
  title text not null,
  done boolean default false,
  done_at timestamptz,
  done_by uuid references public.profiles(id),
  sort_order int default 0,
  created_at timestamptz default now()
);

-- Invoices (raised by technicians / contractors)
create type public.invoice_status as enum ('draft', 'submitted', 'approved', 'rejected', 'paid');

create table public.invoices (
  id uuid primary key default gen_random_uuid(),
  invoice_number text unique,
  work_order_id uuid references public.work_orders(id),
  raised_by uuid references public.profiles(id) not null,
  amount numeric not null default 0,
  currency text default 'KES',
  description text,
  status public.invoice_status default 'draft',
  approved_by uuid references public.profiles(id),
  approved_at timestamptz,
  rejection_reason text,
  created_at timestamptz default now(),
  updated_at timestamptz default now()
);

create table public.invoice_lines (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid references public.invoices(id) on delete cascade,
  description text not null,
  quantity numeric default 1,
  unit_price numeric not null,
  line_total numeric generated always as (quantity * unit_price) stored
);

-- ============================================================
-- Auto-create profile on sign-up
-- ============================================================
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = public
as $$
begin
  insert into public.profiles (id, email, full_name, role)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email, '@', 1)),
    coalesce((new.raw_user_meta_data->>'role')::public.user_role, 'technician')
  );
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

-- ============================================================
-- Work order number generator
-- ============================================================
create or replace function public.next_wo_number()
returns text
language plpgsql
as $$
declare
  n int;
begin
  select count(*) + 1 into n from public.work_orders;
  return 'WO-' || to_char(now(), 'YYYYMM') || '-' || lpad(n::text, 4, '0');
end;
$$;

create or replace function public.next_invoice_number()
returns text
language plpgsql
as $$
declare
  n int;
begin
  select count(*) + 1 into n from public.invoices;
  return 'INV-' || to_char(now(), 'YYYYMM') || '-' || lpad(n::text, 4, '0');
end;
$$;

-- ============================================================
-- PPM auto work-order creator (call via Edge Function / cron)
-- Creates an open WO for every asset due/overdue with no open WO
-- ============================================================
create or replace function public.generate_ppm_work_orders()
returns int
language plpgsql
security definer
as $$
declare
  r record;
  created int := 0;
  new_id uuid;
begin
  for r in
    select e.*
    from public.equipment e
    where e.active = true
      and e.next_service is not null
      and e.next_service <= current_date
      and not exists (
        select 1 from public.work_orders w
        where w.equipment_id = e.id
          and w.status in ('open', 'assigned', 'in_progress')
      )
  loop
    insert into public.work_orders (
      wo_number, equipment_id, title, description, status, priority, due_date, source
    ) values (
      public.next_wo_number(),
      r.id,
      'PPM: ' || r.name,
      'Auto-generated from service cycle (' || r.cycle || '). Last serviced: ' || coalesce(r.last_serviced::text, 'n/a'),
      'open',
      case when r.next_service < current_date then 'critical' else 'normal' end,
      r.next_service,
      'ppm_auto'
    ) returning id into new_id;

    insert into public.tasks (work_order_id, title, sort_order) values
      (new_id, 'Inspect and service equipment', 1),
      (new_id, 'Record findings and parts used', 2),
      (new_id, 'Update next service date', 3);

    created := created + 1;
  end loop;
  return created;
end;
$$;

-- ============================================================
-- Row Level Security
-- ============================================================
alter table public.profiles enable row level security;
alter table public.equipment enable row level security;
alter table public.utilities enable row level security;
alter table public.work_orders enable row level security;
alter table public.tasks enable row level security;
alter table public.invoices enable row level security;
alter table public.invoice_lines enable row level security;
alter table public.departments enable row level security;

-- Helper: current user's role
create or replace function public.current_role()
returns public.user_role
language sql stable security definer
as $$
  select role from public.profiles where id = auth.uid();
$$;

-- Departments: everyone authenticated can read
create policy "departments_read" on public.departments for select to authenticated using (true);

-- Profiles
create policy "profiles_read_own_or_staff" on public.profiles for select to authenticated
  using (id = auth.uid() or public.current_role() = 'staff');
create policy "profiles_update_own" on public.profiles for update to authenticated
  using (id = auth.uid());
create policy "profiles_staff_all" on public.profiles for all to authenticated
  using (public.current_role() = 'staff');

-- Equipment
create policy "equipment_read" on public.equipment for select to authenticated using (true);
create policy "equipment_staff_write" on public.equipment for insert to authenticated
  with check (public.current_role() = 'staff');
create policy "equipment_staff_update" on public.equipment for update to authenticated
  using (public.current_role() = 'staff');
create policy "equipment_staff_delete" on public.equipment for delete to authenticated
  using (public.current_role() = 'staff');

-- Utilities: staff full, others read
create policy "utilities_read" on public.utilities for select to authenticated using (true);
create policy "utilities_staff_write" on public.utilities for all to authenticated
  using (public.current_role() = 'staff');

-- Work orders
create policy "wo_read" on public.work_orders for select to authenticated
  using (
    public.current_role() = 'staff'
    or assigned_to = auth.uid()
    or created_by = auth.uid()
  );
create policy "wo_staff_insert" on public.work_orders for insert to authenticated
  with check (public.current_role() = 'staff' or true);  -- auto + staff
create policy "wo_update" on public.work_orders for update to authenticated
  using (
    public.current_role() = 'staff'
    or assigned_to = auth.uid()
  );

-- Tasks
create policy "tasks_read" on public.tasks for select to authenticated using (true);
create policy "tasks_update" on public.tasks for update to authenticated using (true);
create policy "tasks_insert" on public.tasks for insert to authenticated with check (true);

-- Invoices
create policy "inv_read" on public.invoices for select to authenticated
  using (
    public.current_role() = 'staff'
    or raised_by = auth.uid()
  );
create policy "inv_raise" on public.invoices for insert to authenticated
  with check (
    raised_by = auth.uid()
    and public.current_role() in ('technician', 'contractor', 'staff')
  );
create policy "inv_update_own_or_staff" on public.invoices for update to authenticated
  using (
    public.current_role() = 'staff'
    or (raised_by = auth.uid() and status = 'draft')
  );

create policy "inv_lines_read" on public.invoice_lines for select to authenticated using (true);
create policy "inv_lines_write" on public.invoice_lines for all to authenticated using (true);

-- ============================================================
-- Done. Next:
-- 1. Authentication → Providers → enable Email, Google, Azure (Microsoft)
-- 2. Paste Project URL + anon key into config.js
-- 3. Redeploy frontend
-- ============================================================
