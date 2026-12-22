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
      select * into v_match from public.matches where donation_id=p_donation_id and recipient_id=uid and status='suggested' for update;
      if not found then raise exception 'Matching suggestion not found'; end if;
      update public.matches set status='accepted',responded_at=now() where id=v_match.id;
      update public.matches set status='expired',responded_at=now() where donation_id=p_donation_id and id<>v_match.id and status='suggested';
      v_match_id:=v_match.id; target:='accepted';
    when 'decline' then
      if role_value<>'recipient' then raise exception 'Not allowed'; end if;
      update public.matches set status='rejected',responded_at=now() where donation_id=p_donation_id and recipient_id=uid and status='suggested';
      if not found then raise exception 'Matching suggestion not found'; end if;
      insert into public.ml_outcomes(match_id,outcome,features) select id,false,coalesce(score_breakdown->'factors','{}') from public.matches where donation_id=p_donation_id and recipient_id=uid on conflict(match_id) do nothing;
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
