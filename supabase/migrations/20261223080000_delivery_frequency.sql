begin;
alter table public.donations add column delivery_frequency text not null default 'once' check(delivery_frequency in ('once','daily','weekly'));
alter table public.practice_donations add column delivery_frequency text not null default 'once' check(delivery_frequency in ('once','daily','weekly'));

-- Set frequency on selected project examples only.
alter table public.practice_donations disable trigger practice_transition;
alter table public.practice_donations disable trigger record_result;
update public.practice_donations set delivery_frequency=case when id in (15,32,81,89,91) then 'daily' else 'weekly' end
where id in (15,32,81,89,91,18,52,86,92);
update public.practice_donations set stage=9,history=history||jsonb_build_array(jsonb_build_object('stage',9,'role','system','at',now()))
where stage=1 and delivery_frequency='once' and history @> '[{"stage":2}]';
alter table public.practice_donations enable trigger record_result;
alter table public.practice_donations enable trigger practice_transition;

create function public.enforce_offer_frequency() returns trigger language plpgsql set search_path='' as $$
begin
 if old.stage=1 and new.stage=2 and old.delivery_frequency='once' and old.history @> '[{"stage":2}]' then
   raise exception 'One-time donation already offered';
 end if;
 if old.stage=2 and new.stage=1 and old.delivery_frequency='once' then
   new.stage:=9;
   new.history:=jsonb_set(new.history,'{-1,stage}','9');
 elsif old.stage=2 and new.stage=8 and old.delivery_frequency<>'once' then
   new.stage:=1;new.partner:=null;
   new.history:=new.history||jsonb_build_array(jsonb_build_object('stage',1,'role','system','at',now()));
 end if;
 return new;
end $$;
create trigger z_offer_frequency before update on public.practice_donations for each row execute function public.enforce_offer_frequency();

create function public.submit_donation(
 p_description text,p_food_category_id smallint,p_quantity_value numeric,p_quantity_unit text,
 p_contains_nuts boolean,p_contains_dairy boolean,p_diet_type text,p_storage_condition text,
 p_pickup_start_time timestamptz,p_pickup_end_time timestamptz,p_expires_at timestamptz,p_pickup_instructions text,p_frequency text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
 result:=public.create_donation(p_description,p_food_category_id,p_quantity_value,p_quantity_unit,p_contains_nuts,p_contains_dairy,p_diet_type,p_storage_condition,p_pickup_start_time,p_pickup_end_time,p_expires_at,p_pickup_instructions);
 update public.donations set delivery_frequency=p_frequency where id=(result->>'id')::uuid and donor_id=auth.uid();
 if not found then raise exception 'Donation unavailable';end if;
 return result;
end $$;
revoke all on function public.submit_donation from public,anon;
grant execute on function public.submit_donation to authenticated;

alter function public.generate_matches(uuid) rename to rank_donation_candidates;
revoke all on function public.rank_donation_candidates(uuid) from public,anon,authenticated;
create function public.generate_matches(p_donation_id uuid) returns integer language plpgsql security definer set search_path='' as $$
declare d public.donations%rowtype;
begin
 if not public.is_admin() then raise exception 'Administrator access required';end if;
 select * into d from public.donations where id=p_donation_id for update;
 if d.lifecycle_status='matched' or (d.delivery_frequency='once' and exists(select from public.matches where donation_id=d.id)) then
   return 0;
 end if;
 return public.rank_donation_candidates(p_donation_id);
end $$;
revoke all on function public.generate_matches(uuid) from public,anon;
grant execute on function public.generate_matches(uuid) to authenticated;
commit;
