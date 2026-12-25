-- ConcentradosGR · Supabase/Postgres schema
-- Single-store deployment: one Supabase project belongs to one business.
-- The app talks to these tables directly through PostgREST; every row has a
-- client-generated text id, so retries are idempotent at the row level.
--
-- The kardex is the source of truth for inventory. Products.stock_* and
-- products.avg_cost_base_cents are projections maintained by the trigger below;
-- clients never send those four columns during sync.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Enums
-- ---------------------------------------------------------------------------
create type public.app_role as enum ('ADMIN', 'CASHIER', 'WAREHOUSE');
create type public.base_unit as enum ('kg', 'lb', 'unit');
create type public.presentation_kind as enum ('SACK', 'BULK');
create type public.movement_type as enum (
  'RECEPCION',
  'VENTA_BULTO',
  'VENTA_GRANEL',
  'APERTURA_BULTO',
  'AJUSTE_POSITIVO',
  'AJUSTE_NEGATIVO',
  'MERMA_GRANEL',
  'DEVOLUCION'
);
create type public.order_status as enum ('DRAFT', 'SENT', 'PARTIALLY_RECEIVED', 'RECEIVED', 'CLOSED', 'CANCELLED');
create type public.payment_method as enum ('CASH', 'TRANSFER', 'CREDIT');
create type public.cash_session_status as enum ('OPEN', 'CLOSED');
create type public.cash_movement_type as enum ('SALE', 'CASH_IN', 'CASH_OUT');
create type public.supplier_invoice_status as enum ('PENDING', 'PARTIAL', 'PAID');
create type public.sack_lot_status as enum ('SEALED', 'OPENED', 'SOLD', 'CONSUMED');
create type public.receipt_source as enum ('ORDER', 'OCR', 'MANUAL');

-- ---------------------------------------------------------------------------
-- Profiles and role helper
-- ---------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text,
  role public.app_role not null default 'CASHIER',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function public.current_app_role()
returns public.app_role
language sql
stable
security definer
set search_path = public
as $$
  select role from public.profiles where id = auth.uid();
$$;

revoke all on function public.current_app_role() from public;
grant execute on function public.current_app_role() to authenticated;

-- New Supabase Auth users start as CASHIER. Promote the owner explicitly:
--   update public.profiles set role = 'ADMIN' where id = '<auth-user-uuid>';
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, full_name, role)
  values (
    new.id,
    coalesce(nullif(new.raw_user_meta_data ->> 'full_name', ''), new.email),
    'CASHIER'::public.app_role
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Catalog
-- ---------------------------------------------------------------------------
create table public.categories (
  id text primary key,
  name text not null,
  color text not null default '#0F5C4A',
  created_at timestamptz not null default now()
);

create table public.suppliers (
  id text primary key,
  name text not null,
  contact_name text,
  phone text,
  email text,
  address text,
  notes text,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.products (
  id text primary key,
  name text not null,
  sku text not null,
  barcode text,
  category_id text not null references public.categories (id),
  location text,
  base_unit public.base_unit not null default 'kg',
  sack_weight_nominal numeric(18, 6),
  -- Projections. Server trigger on kardex_movements is authoritative.
  stock_sacks_closed integer not null default 0,
  stock_closed_base numeric(18, 6) not null default 0,
  stock_bulk_base numeric(18, 6) not null default 0,
  min_stock_base numeric(18, 6) not null default 0,
  avg_cost_base_cents numeric(18, 4) not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  deleted_at timestamptz
);

create unique index products_sku_lower_uidx on public.products (lower(sku));
create unique index products_barcode_uidx on public.products (lower(barcode)) where barcode is not null;
create index products_category_idx on public.products (category_id);
create index products_active_idx on public.products (active) where deleted_at is null;

create table public.presentations (
  id text primary key,
  product_id text not null references public.products (id) on delete cascade,
  kind public.presentation_kind not null,
  name text not null,
  factor numeric(18, 6) not null check (factor > 0),
  sale_price_cents bigint not null default 0 check (sale_price_cents >= 0),
  markup_percent numeric(10, 4),
  is_default boolean not null default false,
  active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index presentations_product_idx on public.presentations (product_id);
create index presentations_product_kind_idx on public.presentations (product_id, kind);

-- ---------------------------------------------------------------------------
-- Cash sessions
-- ---------------------------------------------------------------------------
create table public.cash_sessions (
  id text primary key,
  number text not null,
  status public.cash_session_status not null default 'OPEN',
  opened_at timestamptz not null,
  opened_by text not null,
  opened_by_name text not null,
  opening_float_cents bigint not null default 0,
  notes text,
  closed_at timestamptz,
  closed_by text,
  closed_by_name text,
  expected_cash_cents bigint,
  counted_cash_cents bigint,
  difference_cents bigint,
  close_notes text
);
create index cash_sessions_status_idx on public.cash_sessions (status);
create unique index cash_sessions_number_uidx on public.cash_sessions (number);

-- ---------------------------------------------------------------------------
-- Purchase orders (supplier orders)
-- ---------------------------------------------------------------------------
create table public.purchase_orders (
  id text primary key,
  number text not null,
  supplier_id text not null references public.suppliers (id),
  supplier_name text not null,
  status public.order_status not null default 'DRAFT',
  order_date timestamptz not null,
  expected_date timestamptz,
  notes text,
  total_cents bigint not null default 0,
  created_by text not null,
  created_by_name text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  sent_at timestamptz,
  closed_at timestamptz,
  closed_by text,
  version integer not null default 1
);
create unique index purchase_orders_number_uidx on public.purchase_orders (number);
create index purchase_orders_supplier_idx on public.purchase_orders (supplier_id);
create index purchase_orders_status_idx on public.purchase_orders (status);

create table public.purchase_order_items (
  id text primary key,
  order_id text not null references public.purchase_orders (id) on delete cascade,
  product_id text not null references public.products (id),
  product_name text not null,
  sack_presentation_id text references public.presentations (id),
  sack_presentation_name text,
  sack_factor numeric(18, 6),
  sacks integer not null default 0,
  bulk_base numeric(18, 6) not null default 0,
  requested_base numeric(18, 6) not null default 0,
  unit_cost_base_cents numeric(18, 4) not null default 0,
  total_cents bigint not null default 0,
  notes text,
  sort_order integer not null default 0,
  received_sacks integer not null default 0,
  received_bulk_base numeric(18, 6) not null default 0,
  received_base numeric(18, 6) not null default 0
);
create index purchase_order_items_order_idx on public.purchase_order_items (order_id);
create index purchase_order_items_product_idx on public.purchase_order_items (product_id);

-- ---------------------------------------------------------------------------
-- Receipts (CMR) and supplier invoices
-- ---------------------------------------------------------------------------
create table public.receipts (
  id text primary key,
  number text not null,
  order_id text references public.purchase_orders (id),
  supplier_id text not null references public.suppliers (id),
  supplier_name text not null,
  invoice_number text not null,
  invoice_date timestamptz not null,
  due_date timestamptz,
  received_at timestamptz not null,
  notes text,
  attachment_id text,
  attachment_name text,
  source public.receipt_source not null default 'MANUAL',
  inventory_value_cents bigint not null default 0,
  invoice_total_cents bigint not null default 0,
  created_by text not null,
  created_by_name text not null,
  created_at timestamptz not null default now()
);
create unique index receipts_number_uidx on public.receipts (number);
create index receipts_order_idx on public.receipts (order_id);
create index receipts_supplier_idx on public.receipts (supplier_id);
create index receipts_created_idx on public.receipts (created_at);

create table public.receipt_items (
  id text primary key,
  receipt_id text not null references public.receipts (id) on delete cascade,
  order_item_id text references public.purchase_order_items (id),
  kind text not null check (kind in ('ORDERED', 'EXTRA')),
  product_id text not null references public.products (id),
  product_name text not null,
  sack_presentation_id text references public.presentations (id),
  sack_presentation_name text,
  expected_base numeric(18, 6),
  closed_sacks integer not null default 0,
  actual_weight_per_sack_base numeric(18, 6) not null default 0,
  damaged_sacks integer not null default 0,
  damaged_weight_base numeric(18, 6) not null default 0,
  bulk_base numeric(18, 6) not null default 0,
  total_base numeric(18, 6) not null default 0,
  unit_cost_base_cents numeric(18, 4) not null default 0,
  total_cents bigint not null default 0,
  notes text
);
create index receipt_items_receipt_idx on public.receipt_items (receipt_id);
create index receipt_items_order_item_idx on public.receipt_items (order_item_id);
create index receipt_items_product_idx on public.receipt_items (product_id);

create table public.supplier_invoices (
  id text primary key,
  number text not null,
  supplier_id text not null references public.suppliers (id),
  supplier_name text not null,
  order_id text references public.purchase_orders (id),
  receipt_id text references public.receipts (id),
  invoice_date timestamptz not null,
  due_date timestamptz,
  total_cents bigint not null default 0,
  paid_cents bigint not null default 0,
  status public.supplier_invoice_status not null default 'PENDING',
  attachment_id text,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index supplier_invoices_supplier_idx on public.supplier_invoices (supplier_id);
create index supplier_invoices_order_idx on public.supplier_invoices (order_id);
create index supplier_invoices_receipt_idx on public.supplier_invoices (receipt_id);
create index supplier_invoices_status_idx on public.supplier_invoices (status);
create index supplier_invoices_due_idx on public.supplier_invoices (due_date);

-- ---------------------------------------------------------------------------
-- Sales (POS)
-- ---------------------------------------------------------------------------
create table public.sales (
  id text primary key,
  number text not null,
  cash_session_id text not null references public.cash_sessions (id),
  customer_name text,
  customer_phone text,
  customer_doc text,
  subtotal_cents bigint not null default 0,
  discount_cents bigint not null default 0,
  total_cents bigint not null default 0,
  paid_cents bigint not null default 0,
  credit_cents bigint not null default 0,
  change_cents bigint not null default 0,
  payment_status text not null default 'PAID' check (payment_status in ('PAID', 'CREDIT')),
  notes text,
  status text not null default 'COMPLETED',
  created_by text not null,
  created_by_name text not null,
  created_at timestamptz not null default now()
);
create unique index sales_number_uidx on public.sales (number);
create index sales_cash_session_idx on public.sales (cash_session_id);
create index sales_created_idx on public.sales (created_at);
create index sales_payment_status_idx on public.sales (payment_status);

create table public.sale_items (
  id text primary key,
  sale_id text not null references public.sales (id) on delete cascade,
  product_id text not null references public.products (id),
  product_name text not null,
  sku text not null,
  presentation_id text not null references public.presentations (id),
  presentation_name text not null,
  presentation_kind public.presentation_kind not null,
  quantity numeric(18, 6) not null,
  factor numeric(18, 6) not null,
  unit_price_cents bigint not null,
  gross_cents bigint not null,
  discount_cents bigint not null default 0,
  net_cents bigint not null,
  qty_base numeric(18, 6) not null,
  unit_cost_base_cents numeric(18, 4) not null,
  cost_cents bigint not null,
  profit_cents bigint not null,
  margin_percent numeric(12, 4)
);
create index sale_items_sale_idx on public.sale_items (sale_id);
create index sale_items_product_idx on public.sale_items (product_id);
create index sale_items_sale_kind_idx on public.sale_items (sale_id, presentation_kind);

create table public.sale_payments (
  id text primary key,
  sale_id text not null references public.sales (id) on delete cascade,
  method public.payment_method not null,
  amount_cents bigint not null,
  reference text,
  created_at timestamptz not null default now()
);
create index sale_payments_sale_idx on public.sale_payments (sale_id);

-- ---------------------------------------------------------------------------
-- Physical sack lots: one row per closed bag, with its real weight
-- ---------------------------------------------------------------------------
create table public.sack_lots (
  id text primary key,
  product_id text not null references public.products (id),
  presentation_id text not null references public.presentations (id),
  weight_base numeric(18, 6) not null check (weight_base > 0),
  remaining_weight_base numeric(18, 6) not null default 0,
  unit_cost_base_cents numeric(18, 4) not null default 0,
  received_at timestamptz not null,
  receipt_id text references public.receipts (id),
  status public.sack_lot_status not null default 'SEALED',
  created_at timestamptz not null default now(),
  opened_at timestamptz,
  consumed_by_sale_id text references public.sales (id)
);
create index sack_lots_product_status_idx on public.sack_lots (product_id, status);
create index sack_lots_product_presentation_status_idx on public.sack_lots (product_id, presentation_id, status);
create index sack_lots_receipt_idx on public.sack_lots (receipt_id);

-- ---------------------------------------------------------------------------
-- Kardex (append-only, source of truth for stock and weighted average cost)
-- ---------------------------------------------------------------------------
create table public.kardex_movements (
  id text primary key,
  sequence bigint not null,
  product_id text not null references public.products (id),
  type public.movement_type not null,
  qty_base numeric(18, 6) not null default 0,
  sacks_delta integer not null default 0,
  bulk_delta numeric(18, 6) not null default 0,
  unit_cost_base_cents numeric(18, 4) not null default 0,
  total_cost_cents bigint not null default 0,
  avg_cost_after_cents numeric(18, 4) not null default 0,
  balance_sacks_closed integer not null default 0,
  balance_closed_base numeric(18, 6) not null default 0,
  balance_bulk_base numeric(18, 6) not null default 0,
  balance_total_base numeric(18, 6) not null default 0,
  reference_type text,
  reference_id text,
  notes text,
  user_id text not null,
  user_name text not null,
  created_at timestamptz not null default now()
);
create index kardex_product_created_idx on public.kardex_movements (product_id, created_at);
create index kardex_product_sequence_idx on public.kardex_movements (product_id, sequence);
create index kardex_type_idx on public.kardex_movements (type);
create index kardex_reference_idx on public.kardex_movements (reference_id);

-- ---------------------------------------------------------------------------
-- Cash movements and audit trail
-- ---------------------------------------------------------------------------
create table public.cash_movements (
  id text primary key,
  cash_session_id text not null references public.cash_sessions (id),
  type public.cash_movement_type not null,
  amount_cents bigint not null,
  reason text,
  reference_id text,
  created_at timestamptz not null default now(),
  created_by text not null,
  created_by_name text not null
);
create index cash_movements_session_idx on public.cash_movements (cash_session_id);
create index cash_movements_created_idx on public.cash_movements (created_at);

create table public.audit_logs (
  id text primary key,
  action text not null,
  entity text not null,
  entity_id text not null,
  actor_id text not null,
  actor_name text not null,
  role public.app_role not null,
  details text not null,
  created_at timestamptz not null default now(),
  device_id text
);
create index audit_logs_created_idx on public.audit_logs (created_at);
create index audit_logs_entity_idx on public.audit_logs (entity, entity_id);

-- ---------------------------------------------------------------------------
-- Attachments (metadata). The binary lives in Supabase Storage bucket "invoices".
-- ---------------------------------------------------------------------------
create table public.attachments (
  id text primary key,
  name text not null,
  mime_type text not null,
  size_bytes bigint not null default 0,
  storage_path text,
  owner_id uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create index attachments_owner_idx on public.attachments (owner_id);

-- ---------------------------------------------------------------------------
-- Inventory trigger: products projections always follow the kardex
-- ---------------------------------------------------------------------------
create or replace function public.apply_kardex_movement()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  p public.products%rowtype;
  old_base numeric;
  old_avg numeric;
  new_avg numeric;
  new_closed numeric;
  new_bulk numeric;
begin
  select * into p
  from public.products
  where id = new.product_id
  for update;

  if not found then
    raise exception 'Kardex product % does not exist', new.product_id;
  end if;

  old_base := coalesce(p.stock_closed_base, 0) + coalesce(p.stock_bulk_base, 0);
  old_avg := coalesce(p.avg_cost_base_cents, 0);
  new_avg := old_avg;

  -- Incoming stock: weighted average includes the actual cost of this entry.
  if new.qty_base > 0 and new.type in ('RECEPCION', 'AJUSTE_POSITIVO', 'DEVOLUCION') then
    if old_base + new.qty_base > 0.0000001 then
      new_avg := (old_base * old_avg + coalesce(new.total_cost_cents, 0)) / (old_base + new.qty_base);
    else
      new_avg := new.unit_cost_base_cents;
    end if;
  end if;

  -- Outgoing stock uses the server-side average cost. This keeps the ledger
  -- consistent even if another device synchronized a receipt after this sale
  -- was prepared offline.
  if new.type in ('VENTA_BULTO', 'VENTA_GRANEL', 'AJUSTE_NEGATIVO', 'MERMA_GRANEL') then
    new.unit_cost_base_cents := old_avg;
    new.total_cost_cents := round(old_avg * new.qty_base)::bigint;
  elsif new.type = 'APERTURA_BULTO' then
    new.unit_cost_base_cents := old_avg;
    new.total_cost_cents := 0;
  end if;

  new_closed := coalesce(p.stock_closed_base, 0) + (new.qty_base - new.bulk_delta);
  new_bulk := coalesce(p.stock_bulk_base, 0) + new.bulk_delta;

  update public.products
  set stock_sacks_closed = coalesce(stock_sacks_closed, 0) + new.sacks_delta,
      stock_closed_base = new_closed,
      stock_bulk_base = new_bulk,
      avg_cost_base_cents = new_avg,
      updated_at = now()
  where id = new.product_id
  returning * into p;

  new.avg_cost_after_cents := new_avg;
  new.balance_sacks_closed := p.stock_sacks_closed;
  new.balance_closed_base := p.stock_closed_base;
  new.balance_bulk_base := p.stock_bulk_base;
  new.balance_total_base := round(p.stock_closed_base + p.stock_bulk_base, 6);
  return new;
end;
$$;

drop trigger if exists apply_kardex_movement_before_insert on public.kardex_movements;
create trigger apply_kardex_movement_before_insert
  before insert on public.kardex_movements
  for each row execute function public.apply_kardex_movement();

-- ---------------------------------------------------------------------------
-- Row Level Security
-- Reads are open to authenticated staff of the store so every device can build
-- its offline snapshot. Writes are role-restricted. For stricter field-level
-- confidentiality, route reads through RPCs/views or separate Supabase projects.
-- ---------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.categories enable row level security;
alter table public.suppliers enable row level security;
alter table public.products enable row level security;
alter table public.presentations enable row level security;
alter table public.cash_sessions enable row level security;
alter table public.purchase_orders enable row level security;
alter table public.purchase_order_items enable row level security;
alter table public.receipts enable row level security;
alter table public.receipt_items enable row level security;
alter table public.supplier_invoices enable row level security;
alter table public.sales enable row level security;
alter table public.sale_items enable row level security;
alter table public.sale_payments enable row level security;
alter table public.sack_lots enable row level security;
alter table public.kardex_movements enable row level security;
alter table public.cash_movements enable row level security;
alter table public.audit_logs enable row level security;
alter table public.attachments enable row level security;

-- Profiles: each user sees their own row; ADMIN sees all.
create policy profiles_select_own on public.profiles
  for select to authenticated
  using (id = auth.uid() or public.current_app_role() = 'ADMIN');
-- Only ADMIN can change profiles/roles; a user must never be able to promote
-- themselves through the REST API.
create policy profiles_update_admin on public.profiles
  for update to authenticated
  using (public.current_app_role() = 'ADMIN')
  with check (public.current_app_role() = 'ADMIN');

-- Shared read policies for synchronized operations.
create policy categories_staff_read on public.categories for select to authenticated using (public.current_app_role() is not null);
create policy suppliers_staff_read on public.suppliers for select to authenticated using (public.current_app_role() is not null);
create policy products_staff_read on public.products for select to authenticated using (public.current_app_role() is not null);
create policy presentations_staff_read on public.presentations for select to authenticated using (public.current_app_role() is not null);
create policy cash_sessions_staff_read on public.cash_sessions for select to authenticated using (public.current_app_role() is not null);
create policy purchase_orders_staff_read on public.purchase_orders for select to authenticated using (public.current_app_role() is not null);
create policy purchase_order_items_staff_read on public.purchase_order_items for select to authenticated using (public.current_app_role() is not null);
create policy receipts_staff_read on public.receipts for select to authenticated using (public.current_app_role() is not null);
create policy receipt_items_staff_read on public.receipt_items for select to authenticated using (public.current_app_role() is not null);
create policy supplier_invoices_staff_read on public.supplier_invoices for select to authenticated using (public.current_app_role() is not null);
create policy sales_staff_read on public.sales for select to authenticated using (public.current_app_role() is not null);
create policy sale_items_staff_read on public.sale_items for select to authenticated using (public.current_app_role() is not null);
create policy sale_payments_staff_read on public.sale_payments for select to authenticated using (public.current_app_role() is not null);
create policy sack_lots_staff_read on public.sack_lots for select to authenticated using (public.current_app_role() is not null);
create policy kardex_staff_read on public.kardex_movements for select to authenticated using (public.current_app_role() is not null);
create policy cash_movements_staff_read on public.cash_movements for select to authenticated using (public.current_app_role() is not null);
create policy audit_logs_staff_read on public.audit_logs for select to authenticated using (public.current_app_role() is not null);
create policy attachments_staff_read on public.attachments for select to authenticated using (public.current_app_role() is not null);

-- Catalog writes: owner and warehouse.
create policy categories_staff_write on public.categories
  for insert to authenticated with check (public.current_app_role() in ('ADMIN', 'WAREHOUSE'));
create policy categories_staff_update on public.categories
  for update to authenticated using (public.current_app_role() in ('ADMIN', 'WAREHOUSE')) with check (public.current_app_role() in ('ADMIN', 'WAREHOUSE'));
create policy suppliers_staff_write on public.suppliers
  for insert to authenticated with check (public.current_app_role() in ('ADMIN', 'WAREHOUSE'));
create policy suppliers_staff_update on public.suppliers
  for update to authenticated using (public.current_app_role() in ('ADMIN', 'WAREHOUSE')) with check (public.current_app_role() in ('ADMIN', 'WAREHOUSE'));
create policy products_staff_write on public.products
  for insert to authenticated with check (public.current_app_role() in ('ADMIN', 'WAREHOUSE'));
create policy products_staff_update on public.products
  for update to authenticated using (public.current_app_role() in ('ADMIN', 'WAREHOUSE')) with check (public.current_app_role() in ('ADMIN', 'WAREHOUSE'));
create policy presentations_staff_write on public.presentations
  for insert to authenticated with check (public.current_app_role() in ('ADMIN', 'WAREHOUSE'));
create policy presentations_staff_update on public.presentations
  for update to authenticated using (public.current_app_role() in ('ADMIN', 'WAREHOUSE')) with check (public.current_app_role() in ('ADMIN', 'WAREHOUSE'));

-- Purchases, receipts and supplier invoices.
create policy purchase_orders_staff_write on public.purchase_orders
  for insert to authenticated with check (public.current_app_role() in ('ADMIN', 'WAREHOUSE'));
create policy purchase_orders_staff_update on public.purchase_orders
  for update to authenticated using (public.current_app_role() in ('ADMIN', 'WAREHOUSE')) with check (public.current_app_role() in ('ADMIN', 'WAREHOUSE'));
create policy purchase_order_items_staff_write on public.purchase_order_items
  for insert to authenticated with check (public.current_app_role() in ('ADMIN', 'WAREHOUSE'));
create policy purchase_order_items_staff_update on public.purchase_order_items
  for update to authenticated using (public.current_app_role() in ('ADMIN', 'WAREHOUSE')) with check (public.current_app_role() in ('ADMIN', 'WAREHOUSE'));
create policy receipts_staff_write on public.receipts
  for insert to authenticated with check (public.current_app_role() in ('ADMIN', 'WAREHOUSE'));
create policy receipt_items_staff_write on public.receipt_items
  for insert to authenticated with check (public.current_app_role() in ('ADMIN', 'WAREHOUSE'));
create policy supplier_invoices_staff_write on public.supplier_invoices
  for insert to authenticated with check (public.current_app_role() in ('ADMIN', 'WAREHOUSE'));
create policy supplier_invoices_staff_update on public.supplier_invoices
  for update to authenticated using (public.current_app_role() in ('ADMIN', 'WAREHOUSE')) with check (public.current_app_role() in ('ADMIN', 'WAREHOUSE'));

-- Inventory: every sale role may append kardex rows and update sack lots;
-- the trigger (security definer) updates product projections.
create policy sack_lots_staff_write on public.sack_lots
  for insert to authenticated with check (public.current_app_role() in ('ADMIN', 'WAREHOUSE', 'CASHIER'));
create policy sack_lots_staff_update on public.sack_lots
  for update to authenticated using (public.current_app_role() in ('ADMIN', 'WAREHOUSE', 'CASHIER')) with check (public.current_app_role() in ('ADMIN', 'WAREHOUSE', 'CASHIER'));
create policy kardex_staff_write on public.kardex_movements
  for insert to authenticated with check (public.current_app_role() in ('ADMIN', 'WAREHOUSE', 'CASHIER'));

-- Sales and cash: owner and cashier.
create policy sales_staff_write on public.sales
  for insert to authenticated with check (public.current_app_role() in ('ADMIN', 'CASHIER'));
create policy sale_items_staff_write on public.sale_items
  for insert to authenticated with check (public.current_app_role() in ('ADMIN', 'CASHIER'));
create policy sale_payments_staff_write on public.sale_payments
  for insert to authenticated with check (public.current_app_role() in ('ADMIN', 'CASHIER'));
create policy cash_sessions_staff_write on public.cash_sessions
  for insert to authenticated with check (public.current_app_role() in ('ADMIN', 'CASHIER'));
create policy cash_sessions_staff_update on public.cash_sessions
  for update to authenticated using (public.current_app_role() in ('ADMIN', 'CASHIER')) with check (public.current_app_role() in ('ADMIN', 'CASHIER'));
create policy cash_movements_staff_write on public.cash_movements
  for insert to authenticated with check (public.current_app_role() in ('ADMIN', 'CASHIER'));

-- Audit and attachment metadata.
create policy audit_logs_staff_write on public.audit_logs
  for insert to authenticated with check (public.current_app_role() in ('ADMIN', 'WAREHOUSE', 'CASHIER'));
create policy attachments_staff_write on public.attachments
  for insert to authenticated with check (public.current_app_role() in ('ADMIN', 'WAREHOUSE'));
create policy attachments_staff_update on public.attachments
  for update to authenticated using (public.current_app_role() in ('ADMIN', 'WAREHOUSE')) with check (public.current_app_role() in ('ADMIN', 'WAREHOUSE'));

-- Base table privileges. RLS still gates every row.
grant usage on schema public to authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
revoke all on all tables in schema public from anon;

-- ---------------------------------------------------------------------------
-- Supabase Storage: original supplier invoices (photos/PDFs)
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('invoices', 'invoices', false, 10485760, array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
on conflict (id) do nothing;

alter table storage.objects enable row level security;

drop policy if exists "invoices_staff_read" on storage.objects;
create policy "invoices_staff_read" on storage.objects
  for select to authenticated
  using (bucket_id = 'invoices' and public.current_app_role() is not null);

drop policy if exists "invoices_buyer_insert" on storage.objects;
create policy "invoices_buyer_insert" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'invoices' and public.current_app_role() in ('ADMIN', 'WAREHOUSE'));

drop policy if exists "invoices_buyer_update" on storage.objects;
create policy "invoices_buyer_update" on storage.objects
  for update to authenticated
  using (bucket_id = 'invoices' and public.current_app_role() in ('ADMIN', 'WAREHOUSE'))
  with check (bucket_id = 'invoices' and public.current_app_role() in ('ADMIN', 'WAREHOUSE'));

notify pgrst, 'reload schema';
