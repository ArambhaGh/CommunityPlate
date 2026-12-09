CREATE OR REPLACE FUNCTION public.generate_matches(p_donation_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  select count(*) into ml_count
  from public.ml_outcomes o
  join public.matches mx on mx.id=o.match_id
  join public.donations d on d.id=mx.donation_id
  join auth.users demo_owner on demo_owner.id=d.donor_id
  where coalesce((demo_owner.raw_user_meta_data->>'is_demo')::boolean,false)
      = coalesce((select (u.raw_user_meta_data->>'is_demo')::boolean from auth.users u where u.id=donation_row.donor_id),false);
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
      and coalesce((select (u.raw_user_meta_data->>'is_demo')::boolean from auth.users u where u.id=r.user_id),false)
          = coalesce((select (u.raw_user_meta_data->>'is_demo')::boolean from auth.users u where u.id=donation_row.donor_id),false)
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
    select p_donation_id,recipient_id,'suggested',row_number() over(order by final_score desc,base_score desc)::smallint,round(final_score::numeric,2),round(distance_km::numeric,2),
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
end $function$

