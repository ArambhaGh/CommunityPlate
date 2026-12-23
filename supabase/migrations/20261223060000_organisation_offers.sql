begin;
-- An immutable account binding. Display names and user metadata are editable.
create table public.listing_partners(
 user_id uuid primary key references public.recipients(user_id) on delete cascade,
 partner text unique not null
);
alter table public.listing_partners enable row level security;
revoke all on public.listing_partners from public,anon,authenticated;
insert into public.listing_partners
 select r.user_id,u.raw_app_meta_data->>'plate_partner'
 from public.recipients r join auth.users u on u.id=r.user_id
 where u.raw_app_meta_data->>'plate_partner' in ('Ananda Shelter','Bridge Youth Centre','Cedar House','Lotus Community Hall','Open Table Kitchen','Southside Food Bank');
alter policy practice_read on public.practice_donations using
 (public.is_admin() or exists(select from public.profiles where id=auth.uid() and role='donor'));
alter policy practice_change on public.practice_donations using
 (public.is_admin() or exists(select from public.profiles where id=auth.uid() and role='donor'))
 with check (public.is_admin() or exists(select from public.profiles where id=auth.uid() and role='donor'));
alter policy "matches visible to parties" on public.matches using
 (public.can_view_match(donation_id,recipient_id) and (not queued or public.is_admin() or recipient_id<>auth.uid()));

create function public.my_listing_offers() returns setof jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object('id',d.id,'stage',d.stage,'partner',d.partner,'pickup_start',d.pickup_start,
 'listing',jsonb_set(d.listing,'{options}',jsonb_build_array(opt)),
 'offers',case when d.stage=2 then array[p.partner] else '{}'::text[] end,
 'waiting','[]'::jsonb,'respond_by',d.respond_by,
 'history',coalesce((select jsonb_agg(h-'others') from jsonb_array_elements(d.history) h
 where h->>'organisation' is null or h->>'organisation'=p.partner),'[]'::jsonb))
 from public.listing_partners p join public.recipients r on r.user_id=p.user_id
 join public.practice_donations d on (d.stage=2 and p.partner=any(d.offers) and d.respond_by>now())
 or (d.stage between 3 and 7 and d.partner=p.partner)
 cross join lateral jsonb_array_elements(d.listing->'options') opt
 where p.user_id=auth.uid() and r.is_verified and r.is_active and opt->>'name'=p.partner
 order by d.id
$$;
create function public.answer_listing(p_id integer,p_from integer,p_stage integer,p_partner text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare mine text; d public.practice_donations%rowtype;
begin
 select p.partner into mine from public.listing_partners p join public.recipients r using(user_id)
 where p.user_id=auth.uid() and r.is_verified and r.is_active;
 if mine is null or (p_partner is not null and p_partner<>mine) then raise exception 'Offer unavailable' using errcode='42501';end if;
 select * into d from public.practice_donations where id=p_id and stage=p_from for update;
 if not found or not (
 (p_from=2 and p_stage in (3,8) and mine=any(d.offers) and d.respond_by>now())
 or (d.partner=mine and ((p_from=3 and p_stage=4) or (p_from=5 and p_stage=6)))
 ) then raise exception 'Offer unavailable' using errcode='42501';end if;
 update public.practice_donations set stage=p_stage,partner=mine where id=p_id;
 if p_stage=8 then return jsonb_build_object('declined',true);end if;
 return (select v from public.my_listing_offers() v where (v->>'id')::integer=p_id);
end $$;
revoke all on function public.my_listing_offers(),public.answer_listing(integer,integer,integer,text) from public,anon;
grant execute on function public.my_listing_offers(),public.answer_listing(integer,integer,integer,text) to authenticated;

-- Keep the full round for admin review when the first acceptance closes other offers.
create function public.record_offer_result() returns trigger language plpgsql set search_path='' as $$
begin
 if old.stage=2 then
   new.history:=jsonb_set(new.history,'{-1,others}',to_jsonb(old.offers));
 end if;
 return new;
end $$;
create trigger record_result before update on public.practice_donations for each row execute function public.record_offer_result();
commit;
