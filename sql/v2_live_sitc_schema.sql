-- SITC JIAXIANG · P1/P2 Live iLog Data Schema (PostgreSQL / Supabase)
-- Strictly separates:
--   A. Planned schedule (voyages + voyage_port_calls)
--   B. Actual port events (ata / atd / call_status, nullable when API does not supply)
--   C. Real-time AIS vessel positions (vessel_positions, disabled until AIS feed is authorized)

create table if not exists public.ports (
  port_code text primary key,
  port_name text not null,
  port_name_cn text,
  country_code text not null,
  region text not null check (region in ('SEA', 'CN', 'JP', 'KR', 'OTHER')),
  subregion text,
  latitude double precision,
  longitude double precision,
  coordinate_source text,
  coordinate_verified boolean not null default false,
  source text not null default 'sitc_ilog_cities',
  last_updated_at timestamptz not null default now()
);

create index if not exists idx_ports_region_country on public.ports (region, country_code);

create table if not exists public.vessels (
  vessel_key text primary key,
  vessel_code text,
  vessel_name text not null,
  imo_number text,
  mmsi text,
  vessel_metadata jsonb not null default '{}'::jsonb,
  source text not null default 'sitc_ilog_ships',
  last_updated_at timestamptz not null default now()
);

create index if not exists idx_vessels_name on public.vessels (vessel_name);
create unique index if not exists uq_vessels_imo on public.vessels (imo_number) where imo_number is not null;

create table if not exists public.voyages (
  voyage_id text primary key, -- deterministic: upper(ship_name) || '|' || upper(voy_no)
  vessel_key text references public.vessels(vessel_key) on update cascade,
  vessel_code text,
  vessel_name text not null,
  voyage_number text not null,
  carrier_name text,
  etd timestamptz,
  eta timestamptz,
  status text not null default 'planned' check (status in ('planned', 'active', 'completed', 'cancelled', 'changed')),
  raw_hash text,
  source text not null default 'sitc_ilog_voyages',
  fetched_at timestamptz not null default now(),
  last_updated_at timestamptz not null default now(),
  unique (vessel_name, voyage_number)
);

create index if not exists idx_voyages_etd on public.voyages (etd, eta);
create index if not exists idx_voyages_status on public.voyages (status);

create table if not exists public.voyage_port_calls (
  id bigserial primary key,
  voyage_id text not null references public.voyages(voyage_id) on delete cascade,
  port_code text not null references public.ports(port_code) on update cascade,
  port_name text,
  item_no integer not null check (item_no >= 0),
  eta timestamptz,
  etd timestamptz,
  -- Actual event columns: MUST remain NULL unless verified API provides real ATA/ATD
  ata timestamptz,
  atd timestamptz,
  call_status text not null default 'planned' check (call_status in ('planned', 'arrived', 'berthed', 'departed', 'skipped', 'cancelled')),
  actual_source text,
  last_updated_at timestamptz not null default now(),
  unique (voyage_id, item_no, port_code)
);

create index if not exists idx_port_calls_port_etd on public.voyage_port_calls (port_code, etd);
create index if not exists idx_port_calls_voyage_item on public.voyage_port_calls (voyage_id, item_no);

-- Real-time AIS vessel positions table (P2+ ONLY: remains empty / inactive until authorized AIS feed exists)
create table if not exists public.vessel_positions (
  id bigserial primary key,
  vessel_key text not null references public.vessels(vessel_key) on delete cascade,
  vessel_code text,
  latitude double precision not null,
  longitude double precision not null,
  speed double precision,
  course double precision,
  nav_status text,
  position_time timestamptz not null,
  source text not null,
  received_at timestamptz not null default now(),
  unique (vessel_key, position_time, source)
);

create index if not exists idx_vessel_positions_latest on public.vessel_positions (vessel_key, position_time desc);

create table if not exists public.sync_runs (
  id bigserial primary key,
  sync_type text not null,
  status text not null check (status in ('running', 'success', 'partial', 'error')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  ports_count integer default 0,
  vessels_count integer default 0,
  voyages_count integer default 0,
  error_message text
);
