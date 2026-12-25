-- ConcentradosGR / TiendaControl · WhatsApp official Meta Cloud API support
--
-- This migration adds the official Cloud API provider alongside the existing
-- Baileys bridge. It creates whatsapp_config (singleton row), template cache,
-- inbound-message metadata and the provider fields on whatsapp_logs.
--
-- Secrets are stored encrypted by the Next.js server (AES-256-GCM with
-- ENCRYPTION_KEY). They are never selected by the browser; only service-role
-- server routes decrypt them.

create table public.whatsapp_config (
  id text primary key default 'default' check (id = 'default'),
  mode text not null default 'baileys' check (mode in ('baileys', 'meta')),

  meta_phone_number_id text,
  meta_waba_id text,
  meta_access_token_encrypted text,
  meta_app_secret_encrypted text,
  meta_verify_token_encrypted text,
  meta_business_phone_e164 text,
  meta_display_phone text,
  meta_verified_name text,
  meta_configured_at timestamptz,
  meta_last_checked_at timestamptz,
  meta_last_error text,

  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users (id) on delete set null,

  constraint whatsapp_config_meta_phone_e164_chk
    check (meta_business_phone_e164 is null or meta_business_phone_e164 ~ '^[+][0-9]{8,15}$')
);

insert into public.whatsapp_config (id) values ('default') on conflict (id) do nothing;

create table public.whatsapp_templates (
  id text primary key,
  waba_id text not null,
  name text not null,
  language text not null,
  category text not null check (category in ('UTILITY', 'MARKETING', 'AUTHENTICATION')),
  status text not null,
  purpose text check (purpose in ('ticket_venta', 'pedido_proveedor', 'cmr_recepcion', 'recordatorio_pago', 'otro')),
  components_json jsonb not null default '[]'::jsonb,
  rejected_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (waba_id, name, language)
);

create table public.whatsapp_inbound_messages (
  id text primary key,
  from_e164 text not null check (from_e164 ~ '^[+][0-9]{8,15}$'),
  contact_name text,
  body text,
  message_type text,
  meta_message_id text,
  received_at timestamptz not null,
  raw_payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

alter table public.contacts add column if not exists last_inbound_at timestamptz;

alter table public.whatsapp_logs add column if not exists provider text not null default 'baileys';
alter table public.whatsapp_logs add column if not exists purpose text;
alter table public.whatsapp_logs add column if not exists meta_message_id text;
alter table public.whatsapp_logs add column if not exists template_name text;
alter table public.whatsapp_logs add column if not exists template_category text;
alter table public.whatsapp_logs add column if not exists delivery_status text;

alter table public.whatsapp_logs drop constraint if exists whatsapp_logs_provider_chk;
alter table public.whatsapp_logs
  add constraint whatsapp_logs_provider_chk check (provider in ('baileys', 'meta'));

alter table public.whatsapp_logs drop constraint if exists whatsapp_logs_delivery_status_chk;
alter table public.whatsapp_logs
  add constraint whatsapp_logs_delivery_status_chk
  check (delivery_status is null or delivery_status in ('unknown', 'queued', 'sent', 'delivered', 'read', 'failed'));

create index whatsapp_logs_provider_idx on public.whatsapp_logs (provider);
create index whatsapp_logs_meta_message_id_idx on public.whatsapp_logs (meta_message_id);
create index whatsapp_templates_waba_status_idx on public.whatsapp_templates (waba_id, status);
create index whatsapp_templates_purpose_idx on public.whatsapp_templates (purpose);
create index whatsapp_inbound_messages_from_received_idx
  on public.whatsapp_inbound_messages (from_e164, received_at desc);
create index whatsapp_inbound_messages_received_idx on public.whatsapp_inbound_messages (received_at desc);

alter table public.whatsapp_config enable row level security;
alter table public.whatsapp_templates enable row level security;
alter table public.whatsapp_inbound_messages enable row level security;

-- The PWA reads configuration through authenticated server routes that only
-- return public fields. Direct client access is intentionally denied so the
-- encrypted secrets and the complete configuration row never reach a browser.
create policy whatsapp_templates_staff_read on public.whatsapp_templates
  for select to authenticated using (public.current_app_role() is not null);

create policy whatsapp_inbound_messages_admin_read on public.whatsapp_inbound_messages
  for select to authenticated using (public.current_app_role() = 'ADMIN');

revoke all on public.whatsapp_config from anon, authenticated;
revoke all on public.whatsapp_templates from anon, authenticated;
revoke all on public.whatsapp_inbound_messages from anon, authenticated;

grant select on public.whatsapp_templates to authenticated;
grant select on public.whatsapp_inbound_messages to authenticated;

-- The webhook, config API and dispatcher use service_role on the server.
grant all on public.whatsapp_config, public.whatsapp_templates, public.whatsapp_inbound_messages to service_role;
grant select, insert, update on public.contacts to service_role;
grant select, insert, update on public.whatsapp_logs to service_role;

notify pgrst, 'reload schema';
