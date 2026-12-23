-- Run with the project owner role against a populated database. No changes persist.
begin;
do $$
declare
 example public.ml_outcomes%rowtype;
 initial_count integer;
 initial_score float8;
 declined_score float8;
 flat jsonb;
begin
 perform pg_advisory_xact_lock(21730015);
 select * into strict example from public.ml_outcomes where match_id is not null
   and features ? 'distance' order by id limit 1;
 select config_value into strict initial_count from public.matching_config where config_key='ml_trained_examples';
 select jsonb_object_agg(key,value->'value') into flat from jsonb_each(example.features);
 initial_score:=public.match_probability(example.features);
 if initial_score is null or abs(initial_score-public.match_probability(flat))>0.000001 then
   raise exception 'Flat and nested features must give the same probability';
 end if;
 insert into public.ml_outcomes(match_id,outcome,features) values(example.match_id,false,example.features);
 declined_score:=public.match_probability(flat);
 if declined_score>=initial_score then raise exception 'Decline did not lower score'; end if;
 insert into public.ml_outcomes(match_id,outcome,features) values(example.match_id,true,example.features);
 if public.match_probability(flat)<=declined_score then raise exception 'Completion did not raise score'; end if;
 perform public.collect_listing_results(d,0) from public.practice_donations d;
 if (select config_value from public.matching_config where config_key='ml_trained_examples')<>initial_count+2 then
   raise exception 'Replaying listing history changed the example count';
 end if;
end $$;
rollback;
