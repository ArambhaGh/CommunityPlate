create extension if not exists pgcrypto;

create type public.account_role as enum ('donor', 'recipient');
create type public.donation_status as enum ('created','pending','matched','accepted','pickup_scheduled','picked_up','delivered','completed','rejected','cancelled','expired');

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  role public.account_role not null,
  display_name text not null check (length(display_name) between 1 and 255),
  email text not null,
  phone text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table public.admin_roles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
create table public.donor_profiles (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  business_name text not null,
  address text not null,
  latitude double precision,
  longitude double precision,
  constraint donor_location_pair check ((latitude is null) = (longitude is null)),
  constraint donor_lat_range check (latitude is null or latitude between -90 and 90),
  constraint donor_lng_range check (longitude is null or longitude between -180 and 180)
);
create table public.recipients (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  organization_name text not null,
  address text not null,
  latitude double precision,
  longitude double precision,
  capacity_meals integer not null default 0 check (capacity_meals between 0 and 1000000),
  max_radius_km numeric(5,1) not null default 15 check (max_radius_km > 0 and max_radius_km <= 200),
  diet_requirement text not null default 'any' check (diet_requirement in ('any','vegetarian','vegan')),
  requires_nut_free boolean not null default false,
  requires_dairy_free boolean not null default false,
  is_verified boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  constraint recipient_location_pair check ((latitude is null) = (longitude is null)),
  constraint recipient_lat_range check (latitude is null or latitude between -90 and 90),
  constraint recipient_lng_range check (longitude is null or longitude between -180 and 180)
);
create table public.food_categories (
  id smallint generated always as identity primary key,
  name text not null unique,
  is_active boolean not null default true
);
alter table public.recipients add column preferred_category_id smallint references public.food_categories(id) on delete set null;
insert into public.food_categories(name) values
 ('Cooked meals'),('Bakery and bread'),('Fruits and vegetables'),('Packaged food'),('Dairy'),('Beverages'),('Other')
on conflict (name) do nothing;

create table public.donations (
  id uuid primary key default gen_random_uuid(),
  donor_id uuid not null references public.donor_profiles(user_id) on delete restrict,
  description text not null check (length(description) between 1 and 2000),
  food_category_id smallint references public.food_categories(id) on delete set null,
  quantity_value numeric(10,2) check (quantity_value is null or quantity_value between 0.01 and 100000),
  quantity_unit text check (quantity_unit is null or quantity_unit in ('meals','kg','items','litres')),
  contains_nuts boolean not null default false,
  contains_dairy boolean not null default false,
  diet_type text check (diet_type is null or diet_type in ('vegan','vegetarian','non_vegetarian','mixed')),
  storage_condition text check (storage_condition is null or storage_condition in ('room_temp','refrigerated','frozen','hot')),
  pickup_start_time timestamptz not null,
  pickup_end_time timestamptz not null,
  expires_at timestamptz,
  pickup_instructions text,
  lifecycle_status public.donation_status not null default 'created',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint donation_quantity_pair check ((quantity_value is null) = (quantity_unit is null)),
  constraint donation_window check (pickup_end_time > pickup_start_time),
  constraint donation_expiry check (expires_at is null or expires_at > pickup_start_time)
);
create index donations_public_status_end_idx on public.donations(lifecycle_status, pickup_end_time);
create index donations_donor_created_idx on public.donations(donor_id, created_at desc);

create table public.matches (
  id uuid primary key default gen_random_uuid(),
  donation_id uuid not null references public.donations(id) on delete cascade,
  recipient_id uuid not null references public.recipients(user_id) on delete cascade,
  origin text not null default 'algorithm' check (origin in ('algorithm','recipient_request')),
  status text not null default 'suggested' check (status in ('suggested','accepted','rejected','withdrawn','cancelled','expired')),
  rank_position smallint,
  score numeric(5,2) not null check (score between 0 and 100),
  distance_km numeric(7,2) not null check (distance_km >= 0),
  score_breakdown jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  unique(donation_id, recipient_id)
);
create unique index matches_single_accepted_idx on public.matches(donation_id) where status='accepted';
create index matches_recipient_status_idx on public.matches(recipient_id, status);
create table public.pickups (
  id uuid primary key default gen_random_uuid(),
  match_id uuid not null unique references public.matches(id) on delete cascade,
  scheduled_at timestamptz not null,
  picked_up_at timestamptz,
  delivered_at timestamptz,
  created_at timestamptz not null default now(),
  constraint pickup_order check (delivered_at is null or (picked_up_at is not null and delivered_at >= picked_up_at))
);
create table public.donation_status_history (
  id bigint generated always as identity primary key,
  donation_id uuid not null references public.donations(id) on delete cascade,
  from_status public.donation_status,
  to_status public.donation_status not null,
  actor_id uuid references auth.users(id) on delete set null,
  actor_role text not null check (actor_role in ('admin','donor','recipient','system')),
  note text,
  created_at timestamptz not null default now()
);
create index donation_history_lookup_idx on public.donation_status_history(donation_id, created_at);
create table public.notifications (
  id bigint generated always as identity primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  type text not null,
  message text not null check (length(message) <= 300),
  link text,
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);
create index notifications_owner_idx on public.notifications(owner_id, is_read, created_at desc);
create table public.flags (
  id bigint generated always as identity primary key,
  reporter_id uuid references auth.users(id) on delete set null,
  reporter_type text not null default 'anonymous' check (reporter_type in ('recipient','donor','anonymous')),
  flagged_type text not null check (flagged_type in ('donation','donor','recipient')),
  flagged_id uuid not null,
  reason text not null check (length(reason) between 1 and 2000),
  status text not null default 'pending' check (status in ('pending','reviewed','resolved')),
  created_at timestamptz not null default now()
);
create table public.matching_config (
  config_key text primary key,
  config_value numeric(12,4) not null check (config_value >= 0 and (config_key not in ('w_distance','w_timeliness','w_capacity','w_compatibility','w_reliability','distance_reference_km','assumed_speed_kmph','reliability_prior_strength') or config_value > 0) and (config_key <> 'reliability_prior' or config_value <= 1)),
  description text not null
);
insert into public.matching_config values
 ('w_distance',.3,'Distance score weight'),('w_timeliness',.25,'Time remaining score weight'),
 ('w_capacity',.2,'Capacity score weight'),('w_compatibility',.15,'Food compatibility score weight'),
 ('w_reliability',.1,'Historical fulfillment score weight'),('distance_reference_km',15,'Distance at which proximity score reaches zero'),
 ('assumed_speed_kmph',20,'Estimated road speed used for urgency'),('reliability_prior',.7,'Prior completion rate for new recipients'),
 ('reliability_prior_strength',5,'Prior strength in historical reliability'),('persist_top_n',10,'Maximum suggestions per donation')
on conflict (config_key) do nothing;

create table public.ml_outcomes (
  id bigint generated always as identity primary key,
  match_id uuid not null unique references public.matches(id) on delete cascade,
  outcome boolean not null,
  features jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create or replace function public.is_admin() returns boolean language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.admin_roles where user_id = (select auth.uid()))
$$;
create or replace function public.handle_new_user() returns trigger language plpgsql security definer set search_path = '' as $$
declare role_value text := coalesce(new.raw_user_meta_data->>'role','donor');
begin
  if role_value not in ('donor','recipient') then raise exception 'Invalid account role'; end if;
  insert into public.profiles(id, role, display_name, email, phone)
  values(new.id, role_value::public.account_role, coalesce(new.raw_user_meta_data->>'name','Community member'), new.email, new.raw_user_meta_data->>'phone');
  if role_value = 'donor' then
    insert into public.donor_profiles(user_id,business_name,address,latitude,longitude)
    values(new.id, coalesce(new.raw_user_meta_data->>'name','Donor'), coalesce(new.raw_user_meta_data->>'address',''), nullif(new.raw_user_meta_data->>'latitude','')::double precision, nullif(new.raw_user_meta_data->>'longitude','')::double precision);
  else
    insert into public.recipients(user_id,organization_name,address,latitude,longitude,capacity_meals,max_radius_km,diet_requirement,requires_nut_free,requires_dairy_free,preferred_category_id)
    values(new.id, coalesce(new.raw_user_meta_data->>'name','Organisation'), coalesce(new.raw_user_meta_data->>'address',''), nullif(new.raw_user_meta_data->>'latitude','')::double precision, nullif(new.raw_user_meta_data->>'longitude','')::double precision, coalesce(nullif(new.raw_user_meta_data->>'capacity_meals','')::integer,0), coalesce(nullif(new.raw_user_meta_data->>'max_radius_km','')::numeric,15), coalesce(new.raw_user_meta_data->>'diet_requirement','any'), coalesce((new.raw_user_meta_data->>'requires_nut_free')::boolean,false), coalesce((new.raw_user_meta_data->>'requires_dairy_free')::boolean,false), nullif(new.raw_user_meta_data->>'preferred_category_id','')::smallint);
  end if;
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();

alter table public.profiles enable row level security;
alter table public.admin_roles enable row level security;
alter table public.donor_profiles enable row level security;
alter table public.recipients enable row level security;
alter table public.food_categories enable row level security;
alter table public.donations enable row level security;
alter table public.matches enable row level security;
alter table public.pickups enable row level security;
alter table public.donation_status_history enable row level security;
alter table public.notifications enable row level security;
alter table public.flags enable row level security;
alter table public.matching_config enable row level security;
alter table public.ml_outcomes enable row level security;

create policy "profiles read own or admin" on public.profiles for select to authenticated using (id = (select auth.uid()) or (select public.is_admin()));
create policy "profiles update own" on public.profiles for update to authenticated using (id = (select auth.uid())) with check (id = (select auth.uid()));
create policy "admin roles self check only" on public.admin_roles for select to authenticated using (user_id = (select auth.uid()) or (select public.is_admin()));
create policy "donor profile own or admin" on public.donor_profiles for select to authenticated using (user_id = (select auth.uid()) or (select public.is_admin()));
create policy "donor profile update own" on public.donor_profiles for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "recipient private profile" on public.recipients for select to authenticated using (user_id = (select auth.uid()) or (select public.is_admin()));
create policy "recipient update own" on public.recipients for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "categories readable" on public.food_categories for select to anon, authenticated using (is_active or (select public.is_admin()));
create policy "categories admin manage" on public.food_categories for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "public donation browse" on public.donations for select to anon, authenticated using (lifecycle_status in ('pending','matched') and pickup_end_time > now() or donor_id = (select auth.uid()) or (select public.is_admin()) or exists(select 1 from public.matches m where m.donation_id=id and m.recipient_id=(select auth.uid())));
create policy "donors create own donations" on public.donations for insert to authenticated with check (donor_id = (select auth.uid()) and (select role from public.profiles where id=(select auth.uid()))='donor');
create policy "donors update own new donations" on public.donations for update to authenticated using (donor_id = (select auth.uid()) and lifecycle_status in ('created','pending','matched')) with check (donor_id = (select auth.uid()));
create policy "matches visible to parties" on public.matches for select to authenticated using (recipient_id=(select auth.uid()) or exists(select 1 from public.donations d where d.id=donation_id and d.donor_id=(select auth.uid())) or (select public.is_admin()));
create policy "matches admin manage" on public.matches for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "pickup visible to parties" on public.pickups for select to authenticated using (exists(select 1 from public.matches m join public.donations d on d.id=m.donation_id where m.id=match_id and (m.recipient_id=(select auth.uid()) or d.donor_id=(select auth.uid()))) or (select public.is_admin()));
create policy "history visible to parties" on public.donation_status_history for select to authenticated using (exists(select 1 from public.donations d where d.id=donation_id and (d.donor_id=(select auth.uid()) or (select public.is_admin()))) or exists(select 1 from public.matches m where m.donation_id=donation_id and m.recipient_id=(select auth.uid())));
create policy "notifications own" on public.notifications for select to authenticated using (owner_id=(select auth.uid()));
create policy "notifications own update" on public.notifications for update to authenticated using (owner_id=(select auth.uid())) with check (owner_id=(select auth.uid()));
create policy "authenticated can report" on public.flags for insert to anon, authenticated with check (reporter_id is null or reporter_id=(select auth.uid()));
create policy "flags admin only" on public.flags for select to authenticated using ((select public.is_admin()));
create policy "flags admin update" on public.flags for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "config readable" on public.matching_config for select to authenticated using (true);
create policy "config admin manage" on public.matching_config for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "outcomes admin only" on public.ml_outcomes for select to authenticated using ((select public.is_admin()));

grant usage on schema public to anon, authenticated;
grant select on public.food_categories, public.donations to anon;
grant insert, update, delete on public.food_categories to authenticated;
grant select, update(display_name,phone) on public.profiles to authenticated;
grant select, update on public.donor_profiles, public.recipients to authenticated;
grant select, update(is_read) on public.notifications to authenticated;
revoke all on public.donations from anon, authenticated;
grant select (id,description,food_category_id,quantity_value,quantity_unit,contains_nuts,contains_dairy,diet_type,storage_condition,pickup_start_time,pickup_end_time,expires_at,lifecycle_status,created_at) on public.donations to anon;
grant select (id,donor_id,description,food_category_id,quantity_value,quantity_unit,contains_nuts,contains_dairy,diet_type,storage_condition,pickup_start_time,pickup_end_time,expires_at,lifecycle_status,created_at,updated_at) on public.donations to authenticated;
grant insert (donor_id,description,food_category_id,quantity_value,quantity_unit,contains_nuts,contains_dairy,diet_type,storage_condition,pickup_start_time,pickup_end_time,expires_at,pickup_instructions) on public.donations to authenticated;
grant update (description,food_category_id,quantity_value,quantity_unit,diet_type,storage_condition,pickup_start_time,pickup_end_time,expires_at,pickup_instructions) on public.donations to authenticated;
grant select on public.matches, public.pickups, public.donation_status_history, public.matching_config, public.admin_roles, public.ml_outcomes to authenticated;
grant insert, update, delete on public.matching_config to authenticated;
grant select, insert, update on public.flags to anon, authenticated;
