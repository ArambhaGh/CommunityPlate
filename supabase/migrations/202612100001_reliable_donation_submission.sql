-- Make the donation row and its first timeline event one atomic, owner-checked operation.
-- This preserves existing rows and lets the API avoid direct history writes that RLS blocks.
create or replace function public.create_donation(
  p_description text,
  p_food_category_id smallint,
  p_quantity_value numeric,
  p_quantity_unit text,
  p_contains_nuts boolean,
  p_contains_dairy boolean,
  p_diet_type text,
  p_storage_condition text,
  p_pickup_start_time timestamptz,
  p_pickup_end_time timestamptz,
  p_expires_at timestamptz,
  p_pickup_instructions text
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  role_value public.account_role;
  created public.donations%rowtype;
begin
  if uid is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  select p.role into role_value from public.profiles p where p.id = uid;
  if role_value is distinct from 'donor'::public.account_role then
    raise exception 'Only donor accounts can create donations' using errcode = '42501';
  end if;
  if p_description is null or length(trim(p_description)) not between 1 and 2000 then
    raise exception 'Enter a food description between 1 and 2000 characters' using errcode = '22023';
  end if;
  if p_pickup_start_time is null or p_pickup_end_time is null or p_pickup_end_time <= p_pickup_start_time then
    raise exception 'Pickup end must be after pickup start' using errcode = '22023';
  end if;
  if p_expires_at is not null and p_expires_at <= p_pickup_start_time then
    raise exception 'Safe-until time must be after pickup starts' using errcode = '22023';
  end if;
  if (p_quantity_value is null) <> (p_quantity_unit is null) then
    raise exception 'Quantity and unit must be provided together' using errcode = '22023';
  end if;
  if not exists (select 1 from public.donor_profiles dp where dp.user_id = uid) then
    raise exception 'Donor profile is missing. Complete your donor profile before listing food' using errcode = '23503';
  end if;

  insert into public.donations (
    donor_id,description,food_category_id,quantity_value,quantity_unit,
    contains_nuts,contains_dairy,diet_type,storage_condition,
    pickup_start_time,pickup_end_time,expires_at,pickup_instructions
  ) values (
    uid,trim(p_description),p_food_category_id,p_quantity_value,p_quantity_unit,
    coalesce(p_contains_nuts,false),coalesce(p_contains_dairy,false),p_diet_type,p_storage_condition,
    p_pickup_start_time,p_pickup_end_time,p_expires_at,nullif(trim(p_pickup_instructions), '')
  ) returning * into created;

  insert into public.donation_status_history(donation_id,to_status,actor_id,actor_role,note)
  values(created.id,'created',uid,'donor','Donation submitted');

  return jsonb_build_object('ok',true,'id',created.id,'status',created.lifecycle_status);
end;
$$;

revoke all on function public.create_donation(text,smallint,numeric,text,boolean,boolean,text,text,timestamptz,timestamptz,timestamptz,text) from public, anon;
grant execute on function public.create_donation(text,smallint,numeric,text,boolean,boolean,text,text,timestamptz,timestamptz,timestamptz,text) to authenticated;

notify pgrst, 'reload schema';
