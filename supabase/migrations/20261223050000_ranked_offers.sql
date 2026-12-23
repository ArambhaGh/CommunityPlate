begin;
create extension if not exists pg_cron;
alter table public.matches add column queued boolean not null default false, add column respond_by timestamptz;
alter table public.practice_donations add column offers text[] not null default '{}', add column waiting text[] not null default '{}', add column respond_by timestamptz;
grant update(offers) on public.practice_donations to authenticated;
-- Serialise decisions on the donation row, including the scheduled sweep.
create function public.next_offers(did uuid) returns void language plpgsql security definer set search_path='' as $$
declare d public.donations%rowtype;
begin
 select * into d from public.donations where id=did for update;
 if d.lifecycle_status <> 'matched' or least(d.pickup_end_time,d.expires_at)<=now() then return; end if;
 update public.matches set status='expired',responded_at=now() where donation_id=did and status='suggested' and respond_by<=now();
 if exists(select from public.matches where donation_id=did and status='suggested') then return; end if;
 with sent as (
 update public.matches set status='suggested',queued=false,responded_at=null,respond_by=least(now()+interval '15 minutes',d.pickup_end_time,d.expires_at)
 where id in (select m.id from public.matches m join public.recipients r on r.user_id=m.recipient_id
 where m.donation_id=did and m.queued and r.is_verified and r.is_active order by m.rank_position limit 3)
 returning recipient_id)
 insert into public.notifications(owner_id,type,message,link) select recipient_id,'new_match','A donation is available for your organisation.','/dashboard' from sent;
 if not found then
 update public.donations set lifecycle_status='pending' where id=did;
 end if;
end $$;
revoke all on function public.next_offers(uuid) from public,anon,authenticated;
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
  select * into donation_row from public.donations where id=p_donation_id for update;
  if not found then raise exception 'Donation not found'; end if;
  if donation_row.lifecycle_status not in ('created','pending','matched') then raise exception 'Donation closed'; end if;
  update public.matches set queued=false where donation_id=p_donation_id and queued;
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
    insert into public.matches(donation_id,recipient_id,status,rank_position,score,distance_km,score_breakdown,queued,respond_by)
    select p_donation_id,recipient_id,case when pos<=3 then 'suggested' else 'expired' end,pos::smallint,round(final_score::numeric,2),round(distance_km::numeric,2),
      jsonb_build_object('factors',features,'method',case when active_ml then 'learned_logistic_ranking' else 'explainable_weighted_score' end)
,
      pos>3,case when pos<=3 then least(now()+interval '15 minutes',donation_row.pickup_end_time,donation_row.expires_at) end
    from (select ranked.*,row_number() over(order by final_score desc,base_score desc,recipient_id) pos from ranked) ordered order by pos
    on conflict(donation_id,recipient_id) do update set status=excluded.status,queued=excluded.queued,respond_by=excluded.respond_by,responded_at=null,rank_position=excluded.rank_position,score=excluded.score,distance_km=excluded.distance_km,score_breakdown=excluded.score_breakdown
    returning id,recipient_id,score_breakdown,queued
  ), sent as (
    insert into public.notifications(owner_id,type,message,link)
    select recipient_id,'new_match','A food donation matching your organisation is available.','/dashboard' from inserted where not queued
    returning id
  ) select count(*) into total from inserted;
  update public.donations set lifecycle_status=case when total>0 then 'matched'::public.donation_status else 'pending'::public.donation_status end,updated_at=now()
    where id=p_donation_id and lifecycle_status in ('created','pending','matched');
  if (total>0 and donation_row.lifecycle_status in ('created','pending')) or (total=0 and donation_row.lifecycle_status='matched') then
    insert into public.donation_status_history(donation_id,from_status,to_status,actor_id,actor_role,note)
    values(p_donation_id,donation_row.lifecycle_status,case when total>0 then 'matched'::public.donation_status else 'pending'::public.donation_status end,(select auth.uid()),'admin','Matching recommendations refreshed');
  end if;
  return total;
end $function$;
-- Keep RPC permissions and signatures intact. Distinguish local variables from column names.
CREATE OR REPLACE FUNCTION public.transition_donation(p_donation_id uuid, p_action text, p_scheduled_at timestamp with time zone DEFAULT NULL::timestamp with time zone, p_note text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare uid uuid := auth.uid(); role_value text; d public.donations%rowtype; v_match public.matches%rowtype; target public.donation_status; prior public.donation_status; owner_id uuid; v_match_id uuid;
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
      select * into v_match from public.matches where donation_id=p_donation_id and recipient_id=uid and status='suggested' and (respond_by is null or respond_by>now()) for update;
      if not found then raise exception 'Matching suggestion not found'; end if;
      update public.matches set status='accepted',responded_at=now() where id=v_match.id;
      update public.matches set status='expired',responded_at=now() where donation_id=p_donation_id and id<>v_match.id and status='suggested';
      update public.matches set queued=false where donation_id=p_donation_id and queued;
      v_match_id:=v_match.id; target:='accepted';
    when 'decline' then
      if role_value<>'recipient' then raise exception 'Not allowed'; end if;
      update public.matches set status='rejected',responded_at=now() where donation_id=p_donation_id and recipient_id=uid and status='suggested';
      if not found then raise exception 'Matching suggestion not found'; end if;
      insert into public.ml_outcomes(match_id,outcome,features) select id,false,coalesce(score_breakdown->'factors','{}') from public.matches where donation_id=p_donation_id and recipient_id=uid on conflict(match_id) do nothing;
      perform public.next_offers(p_donation_id);
      return jsonb_build_object('ok',true,'status',prior);
    when 'schedule-pickup' then
      if role_value<>'recipient' or prior<>'accepted' or p_scheduled_at is null or p_scheduled_at<=now() then raise exception 'Choose a future pickup time'; end if;
      select id into v_match_id from public.matches where donation_id=p_donation_id and recipient_id=uid and status='accepted';
      if v_match_id is null then raise exception 'Accepted assignment not found'; end if;
      insert into public.pickups(match_id,scheduled_at) values(v_match_id,p_scheduled_at) on conflict(match_id) do update set scheduled_at=excluded.scheduled_at;
      target:='pickup_scheduled';
    when 'picked-up' then
      if role_value not in ('donor','recipient') or prior<>'pickup_scheduled' then raise exception 'Not allowed'; end if;
      if role_value='donor' and d.donor_id<>uid then raise exception 'Not allowed'; end if;
      select m.id into v_match_id from public.matches m where m.donation_id=p_donation_id and m.status='accepted' and (role_value='donor' or m.recipient_id=uid);
      if v_match_id is null then raise exception 'Accepted assignment not found'; end if;
      update public.pickups set picked_up_at=now() where pickups.match_id=v_match_id;
      target:='picked_up';
    when 'delivered' then
      if role_value<>'recipient' or prior<>'picked_up' then raise exception 'Not allowed'; end if;
      select m.id into v_match_id from public.matches m where m.donation_id=p_donation_id and m.status='accepted' and m.recipient_id=uid;
      if v_match_id is null then raise exception 'Accepted assignment not found'; end if;
      update public.pickups set delivered_at=now() where pickups.match_id=v_match_id;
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
  elsif v_match_id is not null then insert into public.notifications(owner_id,type,message,link) values((select recipient_id from public.matches where id=v_match_id),'donation_update','Donation status changed to '||target::text||'.','/dashboard'); end if;
  if p_action='approve' then return jsonb_build_object('ok',true,'matches',public.generate_matches(p_donation_id)); end if;
  return jsonb_build_object('ok',true,'status',target);
end $function$;

create or replace function public.check_practice_transition() returns trigger
language plpgsql security invoker set search_path='' as $$
declare actor text; choice text;
begin
 if current_user='postgres' and old.stage=2 and old.respond_by<=now() then
   new.offers:=old.waiting[1:3]; new.waiting:=old.waiting[4:]; new.partner:=null;
   if cardinality(new.offers)=0 then new.stage:=1; new.respond_by:=null;
   else new.respond_by:=now()+interval '15 minutes'; end if;
   new.history:=old.history||jsonb_build_array(jsonb_build_object('role','system','stage',new.stage,'at',now()));
   return new;
 end if;
 if auth.uid() is null then raise exception 'Sign in required' using errcode='42501'; end if;
 if public.is_admin() then actor:='admin';
 else select role::text into actor from public.profiles where id=auth.uid(); end if;
 if actor is null or not (
  (actor='admin' and ((old.stage=0 and new.stage in (1,2,10)) or (old.stage=1 and new.stage=2))) or
  (actor='donor' and ((old.stage=4 and new.stage=5) or (old.stage=6 and new.stage=7))) or
  (actor='recipient' and ((old.stage=2 and new.stage in (3,8)) or (old.stage=3 and new.stage=4) or (old.stage=5 and new.stage=6))
    and exists(select 1 from public.recipients where user_id=auth.uid() and is_active and is_verified))
 ) then raise exception 'Stage change not allowed' using errcode='42501'; end if;

 if old.stage in (0,1) and new.stage=2 then
   if cardinality(new.offers)=0 or cardinality(new.offers)<>(select count(distinct x) from unnest(new.offers) x)
    or exists(select from unnest(new.offers) x where not exists(select from jsonb_array_elements(old.listing->'options') o where o->>'name'=x and (o->>'capacity')::int >= (old.listing->>'portions')::int))
    then raise exception 'Invalid ranking'; end if;
   new.waiting:=new.offers[4:];new.offers:=new.offers[1:3];new.partner:=null;new.respond_by:=now()+interval '15 minutes';
 elsif old.stage=2 then
   choice:=new.partner;
   if choice is null or not(choice=any(old.offers)) or old.respond_by<=now() then raise exception 'Offer closed';end if;
   new.offers:='{}';new.waiting:='{}';new.respond_by:=null;
   if new.stage=8 then
     new.offers:=array_remove(old.offers,choice);new.waiting:=old.waiting;new.respond_by:=old.respond_by;
     if cardinality(new.offers)=0 then
       new.offers:=old.waiting[1:3];new.waiting:=old.waiting[4:];new.respond_by:=now()+interval '15 minutes';
     end if;
     if cardinality(new.offers)>0 then new.stage:=2;new.partner:=null;else new.respond_by:=null;end if;
   end if;
 elsif new.partner is distinct from old.partner or new.offers is distinct from old.offers then raise exception 'Offer change not allowed';end if;
 new.history:=old.history||jsonb_build_array(jsonb_build_object('role',actor,'stage',new.stage,'at',now(),'organisation',choice));
 return new;
end $$;
alter table public.practice_donations disable trigger practice_transition;
with ranked as (select key::int id,array(select jsonb_array_elements_text(value)) names from jsonb_each($rank${"15": ["Lotus Community Hall", "Cedar House", "Southside Food Bank", "Open Table Kitchen", "Ananda Shelter", "Bridge Youth Centre"], "18": ["Cedar House", "Lotus Community Hall", "Bridge Youth Centre", "Ananda Shelter", "Southside Food Bank", "Open Table Kitchen"], "32": ["Ananda Shelter", "Open Table Kitchen", "Bridge Youth Centre", "Southside Food Bank", "Lotus Community Hall", "Cedar House"], "35": ["Lotus Community Hall", "Southside Food Bank", "Cedar House", "Ananda Shelter", "Open Table Kitchen", "Bridge Youth Centre"], "49": ["Lotus Community Hall", "Bridge Youth Centre", "Cedar House", "Open Table Kitchen", "Ananda Shelter", "Southside Food Bank"], "52": ["Ananda Shelter", "Open Table Kitchen", "Bridge Youth Centre", "Southside Food Bank", "Cedar House", "Lotus Community Hall"], "66": ["Bridge Youth Centre", "Cedar House", "Southside Food Bank", "Lotus Community Hall", "Ananda Shelter", "Open Table Kitchen"], "69": ["Lotus Community Hall", "Cedar House", "Bridge Youth Centre", "Open Table Kitchen", "Ananda Shelter", "Southside Food Bank"], "89": ["Lotus Community Hall", "Bridge Youth Centre", "Cedar House", "Open Table Kitchen", "Ananda Shelter", "Southside Food Bank"], "90": ["Open Table Kitchen", "Southside Food Bank", "Lotus Community Hall", "Cedar House"], "91": ["Southside Food Bank", "Open Table Kitchen", "Lotus Community Hall"], "92": ["Ananda Shelter", "Open Table Kitchen", "Bridge Youth Centre", "Southside Food Bank", "Cedar House", "Lotus Community Hall"]}$rank$::jsonb))
update public.practice_donations p set offers=names[1:3],waiting=names[4:],partner=null,respond_by=now()+interval '15 minutes' from ranked where p.id=ranked.id and stage=2;
alter table public.practice_donations enable trigger practice_transition;
select cron.schedule('community-plate-offers','* * * * *',$job$
 update public.practice_donations set partner=null where stage=2 and respond_by<=now();
 select public.next_offers(id) from public.donations where lifecycle_status='matched' and least(pickup_end_time,expires_at)>now() and id in(select donation_id from public.matches where status='suggested' and respond_by<=now());
$job$);
commit;
