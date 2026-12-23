begin;
-- A match can be offered again. Keep an observation per response, including
-- partial declines, even when a later round reuses the same match UUID.
drop trigger if exists ignore_demo_ml_outcomes on public.ml_outcomes;
alter table public.ml_outcomes
  alter column match_id drop not null,
  drop constraint ml_outcomes_match_id_key,
  add column listing_id integer,
  add column history_seq bigint,
  add unique (listing_id,history_seq),
  add check ((match_id is not null and listing_id is null and history_seq is null)
          or (match_id is null and listing_id is not null and history_seq>0 and history_seq is not null));
create index ml_outcomes_match_idx on public.ml_outcomes(match_id);
-- transition_donation locks the donation and validates the current offer before writing.
do $$
declare src text:=pg_get_functiondef('public.transition_donation(uuid,text,timestamptz,text)'::regprocedure);
begin
 src:=replace(replace(src,'on conflict(match_id) do nothing',''),'on conflict(match_id) do update set outcome=true','');
 if src ~* 'insert into public[.]ml_outcomes[^;]+on conflict' then raise exception 'Unexpected outcome writer'; end if;
 execute src;
end $$;

create function public.collect_listing_results(d public.practice_donations, prior_length int)
returns void language sql set search_path='' as $$
 insert into public.ml_outcomes(listing_id,history_seq,outcome,features,created_at)
 select d.id,seq,h->>'stage'='7',
   (select jsonb_object_agg(key,jsonb_build_object('value',value)) from jsonb_each(opt->'features')),
   coalesce((h->>'at')::timestamptz,now())
 from jsonb_array_elements(d.history) with ordinality entries(h,seq)
 join lateral jsonb_array_elements(d.listing->'options') opt
   on opt->>'name'=coalesce(h->>'organisation',d.partner)
 where seq>prior_length and (h->>'stage' in ('7','8')
    or (h->>'stage'='2' and h->>'organisation' is not null))
 on conflict(listing_id,history_seq) do nothing
$$;
revoke all on function public.collect_listing_results(public.practice_donations,int) from public,anon,authenticated;
do $$ begin perform public.collect_listing_results(d,0) from public.practice_donations d; end $$;
create function public.observe_listing_results() returns trigger language plpgsql security definer set search_path='' as $$
begin
 perform public.collect_listing_results(new,case when tg_op='INSERT' then 0 else jsonb_array_length(old.history) end);
 return new;
end $$;
create trigger observe_results after insert or update on public.practice_donations
 for each row execute function public.observe_listing_results();

-- Full batch L2-regularised logistic regression. Serialize fits so concurrent
-- responses cannot overwrite a newer snapshot with older coefficients.
create function public.fit_matches() returns boolean language plpgsql security definer set search_path='' as $$
declare
 x float8[][]; y int[]; n int; pos int; ready boolean;
 w float8[]:=array_fill(0::float8,array[5]); g float8[]; b float8; gb float8;
 z float8; err float8;
begin
 perform pg_advisory_xact_lock(21730015);
 select array_agg(f order by id),array_agg(outcome::int order by id),count(*),count(*) filter(where outcome)
 into x,y,n,pos from (
   select id,outcome,array[(features#>>'{distance,value}')::float8,(features#>>'{timeliness,value}')::float8,
     (features#>>'{capacity,value}')::float8,(features#>>'{compatibility,value}')::float8,
     (features#>>'{reliability,value}')::float8] f from public.ml_outcomes
 ) samples where 0<=all(f) and 1>=all(f);
 ready:=n>=20 and pos>=5 and n-pos>=5;
 b:=0;
 if ready then
   b:=ln(pos::float8/(n-pos));
   for epoch in 1..500 loop
     g:=array_fill(0::float8,array[5]); gb:=0;
     for i in 1..n loop
       z:=b;
       for j in 1..5 loop z:=z+w[j]*x[i][j]; end loop;
       err:=1/(1+exp(-greatest(-30,least(30,z))))-y[i];
       gb:=gb+err;
       for j in 1..5 loop g[j]:=g[j]+err*x[i][j]; end loop;
     end loop;
     b:=b-0.25*gb/n;
     for j in 1..5 loop w[j]:=w[j]-0.25*(g[j]/n+0.02*w[j]); end loop;
   end loop;
 end if;
 insert into public.matching_config(config_key,config_value,description)
 select k,v,'Shared donation ranking model' from (values
 ('ml_active',ready::int),('ml_trained_examples',n),('ml_positive_examples',pos),
 ('ml_negative_examples',n-pos),('ml_bias',b),('ml_distance',w[1]),('ml_timeliness',w[2]),
 ('ml_capacity',w[3]),('ml_compatibility',w[4]),('ml_reliability',w[5])) m(k,v)
 on conflict(config_key) do update set config_value=excluded.config_value;
 return ready;
end $$;
revoke all on function public.fit_matches() from public,anon,authenticated;
create function public.retrain_matches() returns boolean language plpgsql security definer set search_path='' as $$
begin
 if public.is_admin() is not true then raise exception 'Administrator required'; end if;
 return public.fit_matches();
end $$;
revoke all on function public.retrain_matches() from public,anon;
grant execute on function public.retrain_matches() to authenticated;
create function public.learn_from_results() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if exists(select from new_results) then perform public.fit_matches(); end if;
 return null;
end $$;
create trigger learn_on_result after insert on public.ml_outcomes referencing new table as new_results
 for each statement execute function public.learn_from_results();

create function public.match_probability(f jsonb) returns float8 language sql stable set search_path='' as $$
 select 1/(1+exp(-greatest(-30,least(30,sum(config_value::float8 *
   case when config_key='ml_bias' then 1 else coalesce(f->substr(config_key,4)->>'value',f->>substr(config_key,4))::float8 end)))))
 from public.matching_config where config_key in ('ml_bias','ml_distance','ml_timeliness','ml_capacity','ml_compatibility','ml_reliability')
$$;
-- Compute the actual order server-side before practice_transition splits it into rounds.
create function public.order_listing_offers() returns trigger language plpgsql security definer set search_path='' as $$
begin
 new.offers:=array(select o->>'name' from jsonb_array_elements(old.listing->'options') o
   where (o->>'capacity')::int >= (old.listing->>'portions')::int
   order by public.match_probability(o->'features') desc,o->>'name');
 return new;
end $$;
create trigger order_listing_offers before update on public.practice_donations for each row
 when (old.stage in (0,1) and new.stage=2) execute function public.order_listing_offers();

-- Preserve the existing eligibility, locking, notifications and fallback rules.
do $$
declare src text:=pg_get_functiondef('public.rank_donation_candidates(uuid)'::regprocedure);
begin
 src:=regexp_replace(src,'select count\(\*\) into ml_count.*?;','','s');
 src:=replace(src,'active_ml := active_ml and ml_count >= 20;','');
 src:=regexp_replace(src,'case when active_ml then 100\.0/.*?else base_score end final_score',
   'case when active_ml then 100.0*public.match_probability(features) else base_score end final_score','s');
 if src like '%into ml_count%' or src not like '%public.match_probability(features)%' then raise exception 'Unexpected ranking function'; end if;
 execute src;
end $$;
select public.fit_matches();
commit;
