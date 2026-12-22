-- Only fictional catalogue information, never login details or event history.
grant select(id,listing,stage,pickup_start) on public.practice_donations to anon;
create policy catalog_public on public.practice_donations for select to anon using (stage in (1,2,7));
