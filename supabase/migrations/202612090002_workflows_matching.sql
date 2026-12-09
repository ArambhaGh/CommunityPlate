create or replace function public.can_view_donor_profile(p_donor_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_donor_id=(select auth.uid()) or (select public.is_admin()) or exists(
    select 1 from public.matches m join public.donations d on d.id=m.donation_id
    where d.donor_id=p_donor_id and m.recipient_id=(select auth.uid()) and m.status='accepted'
  )
$$;
create or replace function public.can_view_match(p_donation_id uuid,p_recipient_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select p_recipient_id=(select auth.uid()) or (select public.is_admin()) or exists(
    select 1 from public.donations d where d.id=p_donation_id and d.donor_id=(select auth.uid())
  )
$$;
create or replace function public.can_access_donation(p_donation_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists(select 1 from public.donations d where d.id=p_donation_id and (
    d.donor_id=(select auth.uid()) or (select public.is_admin()) or exists(
      select 1 from public.matches m where m.donation_id=d.id and m.recipient_id=(select auth.uid())
    )
  ))
$$;
drop policy "public donation browse" on public.donations;
create policy "public donation browse" on public.donations for select to anon,authenticated using (
  (lifecycle_status in ('pending','matched') and pickup_end_time>now()) or public.can_access_donation(id)
);
drop policy "matches visible to parties" on public.matches;
create policy "matches visible to parties" on public.matches for select to authenticated using (public.can_view_match(donation_id,recipient_id));
drop policy "pickup visible to parties" on public.pickups;
create policy "pickup visible to parties" on public.pickups for select to authenticated using (
  exists(select 1 from public.matches m where m.id=match_id and public.can_view_match(m.donation_id,m.recipient_id))
);
drop policy "history visible to parties" on public.donation_status_history;
create policy "history visible to parties" on public.donation_status_history for select to authenticated using (public.can_access_donation(donation_id));
create policy "donor contact shared after acceptance" on public.donor_profiles for select to authenticated using (public.can_view_donor_profile(user_id));

create or replace function public.get_donor_leaderboard()
returns table(donor_name text,completed_donations bigint,meals_recovered numeric)
language sql stable security definer set search_path = '' as $$
  select dp.business_name,count(d.id),coalesce(sum(case when d.quantity_unit='meals' then d.quantity_value else 0 end),0)
  from public.donor_profiles dp join public.donations d on d.donor_id=dp.user_id
  where d.lifecycle_status='completed'
  group by dp.user_id,dp.business_name order by count(d.id) desc,sum(case when d.quantity_unit='meals' then d.quantity_value else 0 end) desc limit 20
$$;
revoke all on function public.get_donor_leaderboard() from public;
grant execute on function public.get_donor_leaderboard() to anon,authenticated;
create or replace function public.get_public_donations(p_donation_id uuid default null)
returns table(id uuid,description text,donor_name text,category text,quantity_value numeric,quantity_unit text,contains_nuts boolean,contains_dairy boolean,diet_type text,storage_condition text,pickup_start_time timestamptz,pickup_end_time timestamptz,expires_at timestamptz,lifecycle_status public.donation_status,approx_latitude double precision,approx_longitude double precision)
language sql stable security definer set search_path = '' as $$
  select d.id,d.description,dp.business_name,fc.name,d.quantity_value,d.quantity_unit,d.contains_nuts,d.contains_dairy,d.diet_type,d.storage_condition,d.pickup_start_time,d.pickup_end_time,d.expires_at,d.lifecycle_status,
    round(dp.latitude::numeric,2)::double precision,round(dp.longitude::numeric,2)::double precision
  from public.donations d join public.donor_profiles dp on dp.user_id=d.donor_id left join public.food_categories fc on fc.id=d.food_category_id
  where d.lifecycle_status in ('pending','matched') and d.pickup_end_time>now()
    and least(d.pickup_end_time,coalesce(d.expires_at,d.pickup_end_time))>now() and (p_donation_id is null or d.id=p_donation_id)
  order by d.pickup_end_time limit 100
$$;
revoke all on function public.get_public_donations(uuid) from public;
grant execute on function public.get_public_donations(uuid) to anon,authenticated;
create or replace function public.get_private_donation_details(p_donation_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare result jsonb; allowed boolean;
begin
  select exists(select 1 from public.donations d where d.id=p_donation_id and
    (d.donor_id=(select auth.uid()) or (select public.is_admin()) or exists(
      select 1 from public.matches m where m.donation_id=d.id and m.recipient_id=(select auth.uid()) and m.status='accepted'
    ))) into allowed;
  if not allowed then raise exception 'Private donation details are available only to the donor, an accepted recipient, or an administrator' using errcode='42501'; end if;
  select jsonb_build_object('address',dp.address,'latitude',dp.latitude,'longitude',dp.longitude,'pickup_instructions',d.pickup_instructions)
    into result from public.donations d join public.donor_profiles dp on dp.user_id=d.donor_id where d.id=p_donation_id;
  return result;
end $$;
revoke all on function public.get_private_donation_details(uuid) from public,anon;
grant execute on function public.get_private_donation_details(uuid) to authenticated;
create policy "recipient admin manage" on public.recipients for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "donation admin manage" on public.donations for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "flags admin delete" on public.flags for delete to authenticated using ((select public.is_admin()));
create or replace function public.protect_recipient_verification_fields() returns trigger
language plpgsql set search_path = '' as $$
begin
  if not public.is_admin() and (new.is_verified is distinct from old.is_verified or new.is_active is distinct from old.is_active) then
    raise exception 'Only an administrator can change organisation verification or account status' using errcode='42501';
  end if;
  return new;
end $$;
create trigger protect_recipient_verification before update on public.recipients
for each row execute function public.protect_recipient_verification_fields();

create or replace function public.generate_matches(p_donation_id uuid)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  donation_row public.donations%rowtype;
  donor_row public.donor_profiles%rowtype;
  total integer := 0;
  active_ml boolean := false;
  ml_count integer := 0;
  w_distance numeric := .30; w_timeliness numeric := .25; w_capacity numeric := .20;
  w_compatibility numeric := .15; w_reliability numeric := .10;
  distance_reference numeric := 15; assumed_speed numeric := 20;
  reliability_prior numeric := .70; reliability_strength numeric := 5;
begin
  if not public.is_admin() then raise exception 'Administrator access required' using errcode='42501'; end if;
  select * into donation_row from public.donations where id=p_donation_id;
  if not found then raise exception 'Donation not found'; end if;
  update public.matches set status='expired',responded_at=now() where donation_id=p_donation_id and status='suggested';
  select * into donor_row from public.donor_profiles where user_id=donation_row.donor_id;
  select count(*) into ml_count from public.ml_outcomes;
  select coalesce(max(config_value),0)=1 into active_ml from public.matching_config where config_key='ml_active';
  active_ml := active_ml and ml_count >= 20;
  select coalesce(max(config_value) filter(where config_key='w_distance'),.30),coalesce(max(config_value) filter(where config_key='w_timeliness'),.25),
    coalesce(max(config_value) filter(where config_key='w_capacity'),.20),coalesce(max(config_value) filter(where config_key='w_compatibility'),.15),
    coalesce(max(config_value) filter(where config_key='w_reliability'),.10),coalesce(max(config_value) filter(where config_key='distance_reference_km'),15),
    coalesce(max(config_value) filter(where config_key='assumed_speed_kmph'),20),coalesce(max(config_value) filter(where config_key='reliability_prior'),.70),
    coalesce(max(config_value) filter(where config_key='reliability_prior_strength'),5)
  into w_distance,w_timeliness,w_capacity,w_compatibility,w_reliability,distance_reference,assumed_speed,reliability_prior,reliability_strength
  from public.matching_config;
  with candidates as (
    select r.user_id recipient_id,
      (6371 * acos(least(1.0,greatest(-1.0,
        cos(radians(donor_row.latitude))*cos(radians(r.latitude))*cos(radians(r.longitude)-radians(donor_row.longitude))+
        sin(radians(donor_row.latitude))*sin(radians(r.latitude)))))) distance_km,
      greatest(0.0,1.0-(6371 * acos(least(1.0,greatest(-1.0,
        cos(radians(donor_row.latitude))*cos(radians(r.latitude))*cos(radians(r.longitude)-radians(donor_row.longitude))+
        sin(radians(donor_row.latitude))*sin(radians(r.latitude))))))/distance_reference) distance_factor,
      greatest(0.0,least(1.0,
        (extract(epoch from(least(donation_row.pickup_end_time,coalesce(donation_row.expires_at,donation_row.pickup_end_time))-now()))/3600.0-
        (6371 * acos(least(1.0,greatest(-1.0,cos(radians(donor_row.latitude))*cos(radians(r.latitude))*
        cos(radians(r.longitude)-radians(donor_row.longitude))+sin(radians(donor_row.latitude))*sin(radians(r.latitude))))))/assumed_speed)
        / nullif(extract(epoch from(least(donation_row.pickup_end_time,coalesce(donation_row.expires_at,donation_row.pickup_end_time))-now()))/3600.0,0))) timeliness_factor,
      case when donation_row.quantity_unit='meals' and donation_row.quantity_value is not null
        then greatest(0.0,least(1.0,r.capacity_meals/nullif(donation_row.quantity_value,0))) else 0.5 end capacity_factor,
      case when r.preferred_category_id is null or donation_row.food_category_id is null then 0.6
           when r.preferred_category_id=donation_row.food_category_id then 1.0 else 0.3 end compatibility_factor,
      coalesce((select ((count(*) filter(where o.outcome))::numeric + reliability_prior*reliability_strength) /
                (count(*) + reliability_strength) from public.matches mx join public.ml_outcomes o on o.match_id=mx.id
                 where mx.recipient_id=r.user_id),reliability_prior) reliability_factor
    from public.recipients r
    where r.is_verified and r.is_active and r.latitude is not null and donor_row.latitude is not null
      and (donation_row.quantity_unit<>'meals' or donation_row.quantity_value is null or r.capacity_meals>=1)
      and (r.diet_requirement='any' or (r.diet_requirement='vegetarian' and donation_row.diet_type in ('vegan','vegetarian')) or (r.diet_requirement='vegan' and donation_row.diet_type='vegan'))
      and not(r.requires_nut_free and donation_row.contains_nuts)
      and not(r.requires_dairy_free and donation_row.contains_dairy)
  ), safe as (
    select c.* from candidates c
    where c.distance_km <= (select r2.max_radius_km from public.recipients r2 where r2.user_id=c.recipient_id)
      and donation_row.pickup_end_time>now()
      and least(donation_row.pickup_end_time,coalesce(donation_row.expires_at,donation_row.pickup_end_time))>now()
      and extract(epoch from(least(donation_row.pickup_end_time,coalesce(donation_row.expires_at,donation_row.pickup_end_time))-now()))/3600.0 > c.distance_km/assumed_speed
      and c.distance_km <= (select r3.max_radius_km from public.recipients r3 where r3.user_id=c.recipient_id)
  ), scored as (
    select s.*,
      jsonb_build_object('distance',jsonb_build_object('value',distance_factor),
        'timeliness',jsonb_build_object('value',timeliness_factor),
        'capacity',jsonb_build_object('value',capacity_factor),
        'compatibility',jsonb_build_object('value',compatibility_factor),
        'reliability',jsonb_build_object('value',reliability_factor)) features,
      (distance_factor*w_distance+timeliness_factor*w_timeliness+capacity_factor*w_capacity+compatibility_factor*w_compatibility+reliability_factor*w_reliability)
        / nullif(w_distance+w_timeliness+w_capacity+w_compatibility+w_reliability,0)*100 base_score
    from safe s
  ), ranked as (
    select *, case when active_ml then 100.0/(1.0+exp(-greatest(-30.0,least(30.0,
      coalesce((select max(config_value) from public.matching_config where config_key='ml_bias'),-2.0)+
      (select coalesce(max(config_value),0) from public.matching_config where config_key='ml_distance')*coalesce((features->'distance'->>'value')::numeric,0)+
      (select coalesce(max(config_value),0) from public.matching_config where config_key='ml_timeliness')*coalesce((features->'timeliness'->>'value')::numeric,0)+
      (select coalesce(max(config_value),0) from public.matching_config where config_key='ml_capacity')*coalesce((features->'capacity'->>'value')::numeric,0)+
      (select coalesce(max(config_value),0) from public.matching_config where config_key='ml_compatibility')*coalesce((features->'compatibility'->>'value')::numeric,0)+
      (select coalesce(max(config_value),0) from public.matching_config where config_key='ml_reliability')*coalesce((features->'reliability'->>'value')::numeric,0))))) else base_score end final_score
    from scored
  ), inserted as (
    insert into public.matches(donation_id,recipient_id,status,rank_position,score,distance_km,score_breakdown)
    select p_donation_id,recipient_id,'suggested',row_number() over(order by final_score desc,base_score desc)::smallint,round(final_score,2),round(distance_km,2),
      jsonb_build_object('factors',features,'method',case when active_ml then 'learned_logistic_ranking' else 'explainable_weighted_score' end)
    from ranked order by final_score desc limit 10
    on conflict(donation_id,recipient_id) do update set status='suggested',rank_position=excluded.rank_position,score=excluded.score,distance_km=excluded.distance_km,score_breakdown=excluded.score_breakdown
    returning id,recipient_id,score_breakdown
  ), sent as (
    insert into public.notifications(owner_id,type,message,link)
    select recipient_id,'new_match','A food donation matching your organisation is available.','/dashboard' from inserted
    returning id
  ) select count(*) into total from inserted;
  update public.donations set lifecycle_status=case when total>0 then 'matched'::public.donation_status else 'pending'::public.donation_status end,updated_at=now()
    where id=p_donation_id and lifecycle_status in ('created','pending','matched');
  if (total>0 and donation_row.lifecycle_status in ('created','pending')) or (total=0 and donation_row.lifecycle_status='matched') then
    insert into public.donation_status_history(donation_id,from_status,to_status,actor_id,actor_role,note)
    values(p_donation_id,donation_row.lifecycle_status,case when total>0 then 'matched'::public.donation_status else 'pending'::public.donation_status end,(select auth.uid()),'admin','Matching recommendations refreshed');
  end if;
  return total;
end $$;

create or replace function public.transition_donation(p_donation_id uuid,p_action text,p_scheduled_at timestamptz default null,p_note text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare uid uuid := auth.uid(); role_value text; d public.donations%rowtype; m public.matches%rowtype; target public.donation_status; prior public.donation_status; owner_id uuid; match_id uuid;
begin
  if uid is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if public.is_admin() then role_value := 'admin'; else select role::text into role_value from public.profiles where id=uid; end if;
  select * into d from public.donations where id=p_donation_id for update;
  if not found then raise exception 'Donation not found'; end if;
  prior := d.lifecycle_status;
  case p_action
    when 'approve' then if role_value<>'admin' or prior<>'created' then raise exception 'Not allowed'; end if; target:='pending';
    when 'reject' then if role_value<>'admin' or prior<>'created' then raise exception 'Not allowed'; end if; target:='rejected';
    when 'accept' then
      if role_value<>'recipient' or prior not in ('pending','matched') then raise exception 'Not allowed'; end if;
      if not exists(select 1 from public.recipients where user_id=uid and is_verified and is_active) then raise exception 'Organisation is not verified'; end if;
      select * into m from public.matches where donation_id=p_donation_id and recipient_id=uid and status='suggested' for update;
      if not found then raise exception 'Matching suggestion not found'; end if;
      update public.matches set status='accepted',responded_at=now() where id=m.id;
      update public.matches set status='expired',responded_at=now() where donation_id=p_donation_id and id<>m.id and status='suggested';
      match_id:=m.id; target:='accepted';
    when 'decline' then
      if role_value<>'recipient' then raise exception 'Not allowed'; end if;
      update public.matches set status='rejected',responded_at=now() where donation_id=p_donation_id and recipient_id=uid and status='suggested';
      if not found then raise exception 'Matching suggestion not found'; end if;
      insert into public.ml_outcomes(match_id,outcome,features) select id,false,coalesce(score_breakdown->'factors','{}') from public.matches where donation_id=p_donation_id and recipient_id=uid on conflict(match_id) do nothing;
      return jsonb_build_object('ok',true,'status',prior);
    when 'schedule-pickup' then
      if role_value<>'recipient' or prior<>'accepted' or p_scheduled_at is null or p_scheduled_at<=now() then raise exception 'Choose a future pickup time'; end if;
      select id into match_id from public.matches where donation_id=p_donation_id and recipient_id=uid and status='accepted';
      if match_id is null then raise exception 'Accepted assignment not found'; end if;
      insert into public.pickups(match_id,scheduled_at) values(match_id,p_scheduled_at) on conflict(match_id) do update set scheduled_at=excluded.scheduled_at;
      target:='pickup_scheduled';
    when 'picked-up' then
      if role_value not in ('donor','recipient') or prior<>'pickup_scheduled' then raise exception 'Not allowed'; end if;
      if role_value='donor' and d.donor_id<>uid then raise exception 'Not allowed'; end if;
      select m.id into match_id from public.matches m where m.donation_id=p_donation_id and m.status='accepted' and (role_value='donor' or m.recipient_id=uid);
      update public.pickups set picked_up_at=now() where pickups.match_id=match_id;
      target:='picked_up';
    when 'delivered' then
      if role_value<>'recipient' or prior<>'picked_up' then raise exception 'Not allowed'; end if;
      select m.id into match_id from public.matches m where m.donation_id=p_donation_id and m.status='accepted' and m.recipient_id=uid;
      update public.pickups set delivered_at=now() where pickups.match_id=match_id;
      target:='delivered';
    when 'complete' then
      if role_value not in ('donor','admin') or prior<>'delivered' or (role_value='donor' and d.donor_id<>uid) then raise exception 'Not allowed'; end if;
      target:='completed';
      insert into public.ml_outcomes(match_id,outcome,features) select id,true,coalesce(score_breakdown->'factors','{}') from public.matches where donation_id=p_donation_id and status='accepted' on conflict(match_id) do update set outcome=true;
    when 'cancel' then
      if role_value not in ('donor','admin') or prior not in ('created','pending','matched','accepted','pickup_scheduled') or (role_value='donor' and d.donor_id<>uid) then raise exception 'Not allowed'; end if;
      update public.matches set status='cancelled',responded_at=now() where donation_id=p_donation_id and status in ('suggested','accepted');target:='cancelled';
    when 'withdraw' then
      if role_value<>'recipient' or prior not in ('accepted','pickup_scheduled') then raise exception 'Not allowed'; end if;
      update public.matches set status='withdrawn',responded_at=now() where donation_id=p_donation_id and recipient_id=uid and status='accepted';
      if not found then raise exception 'Accepted assignment not found'; end if;
      insert into public.ml_outcomes(match_id,outcome,features) select id,false,coalesce(score_breakdown->'factors','{}') from public.matches where donation_id=p_donation_id and recipient_id=uid on conflict(match_id) do nothing;
      target:='cancelled';
    when 'rematch' then if role_value<>'admin' or prior not in ('pending','matched') then raise exception 'Not allowed'; end if; return jsonb_build_object('ok',true,'matches',public.generate_matches(p_donation_id));
    else raise exception 'Unknown workflow action';
  end case;
  update public.donations set lifecycle_status=target,updated_at=now() where id=p_donation_id;
  insert into public.donation_status_history(donation_id,from_status,to_status,actor_id,actor_role,note) values(p_donation_id,prior,target,uid,role_value,p_note);
  owner_id := d.donor_id;
  if role_value='recipient' then insert into public.notifications(owner_id,type,message,link) values(owner_id,'donation_update','A recipient updated your donation to '||target::text||'.','/dashboard');
  elsif match_id is not null then insert into public.notifications(owner_id,type,message,link) values((select recipient_id from public.matches where id=match_id),'donation_update','Donation status changed to '||target::text||'.','/dashboard'); end if;
  if p_action='approve' then return jsonb_build_object('ok',true,'matches',public.generate_matches(p_donation_id)); end if;
  return jsonb_build_object('ok',true,'status',target);
end $$;

create or replace function public.sweep_workflows()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare expired_count integer := 0; matches_expired integer := 0;
begin
  if not public.is_admin() then raise exception 'Administrator access required' using errcode='42501'; end if;
  with targets as materialized (
    select id,lifecycle_status prior_status,donor_id from public.donations
    where lifecycle_status in ('created','pending','matched') and least(pickup_end_time,coalesce(expires_at,pickup_end_time))<=now()
    for update
  ), updated as (
    update public.donations d set lifecycle_status='expired',updated_at=now() from targets t where d.id=t.id returning d.id
  ), history as (
    insert into public.donation_status_history(donation_id,from_status,to_status,actor_role,note)
    select t.id,t.prior_status,'expired','system','Expired by administrator workflow sweep' from targets t join updated u on u.id=t.id
    returning id
  ), notified as (
    insert into public.notifications(owner_id,type,message,link)
    select donor_id,'donation_expired','A food donation expired before pickup.','/dashboard' from targets returning id
  ) select count(*) into expired_count from updated;
  with stale as materialized (
    select m.id,m.score_breakdown from public.matches m join public.donations d on d.id=m.donation_id
    where m.status='suggested' and d.lifecycle_status='expired' for update of m
  ), changed as (
    update public.matches m set status='expired',responded_at=now() from stale s where m.id=s.id returning m.id
  ), outcomes as (
    insert into public.ml_outcomes(match_id,outcome,features)
    select s.id,false,coalesce(s.score_breakdown->'factors','{}') from stale s join changed c on c.id=s.id on conflict(match_id) do nothing returning id
  ) select count(*) into matches_expired from changed;
  return jsonb_build_object('donations_expired',expired_count,'suggestions_expired',matches_expired);
end $$;

revoke all on function public.generate_matches(uuid) from public, anon;
revoke all on function public.transition_donation(uuid,text,timestamptz,text) from public, anon;
revoke all on function public.sweep_workflows() from public, anon;
grant execute on function public.generate_matches(uuid) to authenticated;
grant execute on function public.transition_donation(uuid,text,timestamptz,text) to authenticated;
grant execute on function public.sweep_workflows() to authenticated;
