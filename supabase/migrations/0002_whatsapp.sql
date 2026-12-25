-- ConcentradosGR · WhatsApp linked-device integration (Baileys)
--
-- The bridge stores WhatsApp credentials ONLY on its persistent volume. This
-- migration stores the business contacts, the human-readable session metadata
-- and the delivery log that the PWA can display. The bridge token and the
-- Supabase service-role key never reach the browser.
--
-- Apply after 0001_init.sql.

create table public.contacts (
  id text primary key,
  phone_e164 text not null check (phone_e164 ~ '^[+][0-9]{8,15}$'),
  name text,
  type text not null check (type in ('customer', 'supplier')),
  whatsapp_opt_in boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (phone_e164, type)
);

create table public.whatsapp_logs (
  id text primary key,
  job_id text,
  user_id uuid references auth.users (id) on delete set null,
  user_name text,
  recipient_type text not null check (recipient_type in ('customer', 'supplier')),
  recipient_phone text not null check (recipient_phone ~ '^[+][0-9]{8,15}$'),
  recipient_name text,
  message_kind text not null check (message_kind in ('text', 'image', 'document')),
  related_entity_type text,
  related_entity_id text,
  status text not null default 'queued' check (status in ('queued', 'sent', 'delivered', 'failed')),
  attempts integer not null default 0,
  wa_message_id text,
  error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  sent_at timestamptz
);

create table public.wa_sessions (
  id text primary key,
  status text not null,
  phone_number text,
  push_name text,
  linked_at timestamptz,
  last_error text,
  updated_at timestamptz not null default now()
);

create index contacts_type_idx on public.contacts (type);
create index whatsapp_logs_created_at_idx on public.whatsapp_logs (created_at desc);
create index whatsapp_logs_status_idx on public.whatsapp_logs (status);
create index whatsapp_logs_job_id_idx on public.whatsapp_logs (job_id);
create index whatsapp_logs_user_id_idx on public.whatsapp_logs (user_id);
create index wa_sessions_updated_at_idx on public.wa_sessions (updated_at desc);

alter table public.contacts enable row level security;
alter table public.whatsapp_logs enable row level security;
alter table public.wa_sessions enable row level security;

-- Everyone on the staff can manage the contact opt-in used for sending. The
-- deterministic id + unique phone/type pair make upserts safe from any device.
create policy contacts_staff_read on public.contacts
  for select to authenticated using (true);

create policy contacts_staff_insert on public.contacts
  for insert to authenticated with check (true);

create policy contacts_staff_update on public.contacts
  for update to authenticated using (true) with check (true);

-- Staff see only their own delivery logs; the owner sees the whole history.
-- Inserts must be made on behalf of the authenticated user. The PWA upserts
-- with the current Supabase user's id, which keeps this compatible with the
-- offline-then-sync flow.
create policy whatsapp_logs_read_own_or_admin on public.whatsapp_logs
  for select to authenticated
  using (user_id = auth.uid() or public.current_app_role() = 'ADMIN');

create policy whatsapp_logs_insert_own on public.whatsapp_logs
  for insert to authenticated
  with check (user_id = auth.uid());

create policy whatsapp_logs_update_own_or_admin on public.whatsapp_logs
  for update to authenticated
  using (user_id = auth.uid() or public.current_app_role() = 'ADMIN')
  with check (user_id = auth.uid() or public.current_app_role() = 'ADMIN');

-- Session metadata is written by the bridge using the service-role key and
-- read only by the owner in the PWA. The browser never writes this table.
create policy wa_sessions_admin_read on public.wa_sessions
  for select to authenticated using (public.current_app_role() = 'ADMIN');

revoke all on public.contacts, public.whatsapp_logs, public.wa_sessions from anon;
grant select, insert, update on public.contacts to authenticated;
grant select, insert, update on public.whatsapp_logs to authenticated;
grant select on public.wa_sessions to authenticated;

-- The bridge uses service_role only to mirror wa_sessions. It bypasses RLS,
-- but explicit table privileges keep the deployment self-documenting.
grant select, insert, update, delete on public.contacts, public.whatsapp_logs, public.wa_sessions to service_role;

notify pgrst, 'reload schema';
