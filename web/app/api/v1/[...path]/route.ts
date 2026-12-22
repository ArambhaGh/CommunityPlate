import { NextRequest, NextResponse } from 'next/server';
import type { User } from '@supabase/supabase-js';
import { requestSupabase } from '../../../../src/lib/supabase';
import { modelStatus, train } from '../../../../src/lib/outcome-model';
import { DEMO_DONATIONS, DEMO_FLAGS, DEMO_LEADERBOARD, DEMO_ORGANISATIONS, demoApprovalResult, publicDemoDonation } from '../../../../src/lib/demo-workspace';

// Run API calls close to the project's Mumbai database.
export const preferredRegion = 'bom1';

type Actor = { id: string; role: 'donor'|'recipient'|'admin'; name: string; email: string };
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
const fail = (message: string, status = 400) => json({ error: message }, status);
function tokenOf(req: NextRequest) { return req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') || ''; }
async function actor(req: NextRequest): Promise<{ client: ReturnType<typeof requestSupabase>; user: User; actor: Actor } | null> {
  const token = tokenOf(req); if (!token) return null;
  const client = requestSupabase(token);
  const { data: { user }, error } = await client.auth.getUser(token);
  if (error || !user) return null;
  const { data: profile } = await client.from('profiles').select('role,display_name,email').eq('id', user.id).maybeSingle();
  const { data: admin } = await client.from('admin_roles').select('user_id').eq('user_id', user.id).maybeSingle();
  const role = admin ? 'admin' : profile?.role;
  if (!role) return null;
  return { client, user, actor: { id: user.id, role, name: profile?.display_name || user.email || '', email: profile?.email || user.email || '' } };
}
const requireRole = (a: Awaited<ReturnType<typeof actor>>, roles: string[]) => !!a && roles.includes(a.actor.role);
function donationShape(row: any, fullLocation = false) {
  const donor = row.donor_profiles;
  return { id: row.id, title: row.description, description: row.description, donor: donor?.business_name || 'Community donor', address: fullLocation ? donor?.address : 'Location shared after acceptance', category: row.food_categories?.name || 'Food', quantity: row.quantity_value, unit: row.quantity_unit || '', diet: row.diet_type || 'not_specified', storage: row.storage_condition || 'not_specified', pickup_start: row.pickup_start_time, pickup_end: row.pickup_end_time, expires_at: row.expires_at, status: row.lifecycle_status, latitude: fullLocation ? donor?.latitude : null, longitude: fullLocation ? donor?.longitude : null };
}
function publicDonationShape(row:any){return {id:row.id,title:row.description,description:row.description,donor:row.donor_name||'Community donor',address:row.is_demo?'Approximate area · demo listing':'Approximate area only',category:row.category||'Food',quantity:row.quantity_value,unit:row.quantity_unit||'',diet:row.diet_type||'not_specified',storage:row.storage_condition||'not_specified',pickup_start:row.pickup_start_time,pickup_end:row.pickup_end_time,expires_at:row.expires_at,status:row.lifecycle_status,contains_nuts:row.contains_nuts,contains_dairy:row.contains_dairy,latitude:row.approx_latitude,longitude:row.approx_longitude,is_demo:Boolean(row.is_demo)};}
function adminDemoDonation(row:any){return {id:row.id,title:row.title,description:row.description,donor:row.donor,address:row.address,category:row.category,quantity:row.quantity,unit:row.unit,diet:row.diet,storage:row.storage,pickup_start:row.pickup_start,pickup_end:row.pickup_end,expires_at:row.expires_at,status:row.status,latitude:row.latitude,longitude:row.longitude,is_demo:true};}
const donationSelect = 'id,donor_id,description,food_category_id,quantity_value,quantity_unit,contains_nuts,contains_dairy,diet_type,storage_condition,pickup_start_time,pickup_end_time,expires_at,lifecycle_status,created_at,updated_at,food_categories(name),donor_profiles(business_name,address,latitude,longitude)';

export async function GET(req: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  try {
    const { path: parts } = await context.params; const path = `/${parts.join('/')}`; const a = await actor(req);
    if (path === '/health') return json({ ok: true, service: 'Community Plate API', version: 'v2-supabase' });
    if (path === '/leaderboard') { const {data,error}=await requestSupabase().rpc('get_donor_leaderboard');if(error)throw error;return json({data:data||[],demo_data:!data?.length?DEMO_LEADERBOARD:[]}); }
    if (path === '/donations') {
      const client = a?.client || requestSupabase();
      const { data, error } = await client.rpc('get_public_donations',{p_donation_id:null});
      if (error) throw error; const live=(data||[]).map(publicDonationShape);return json({ data: live.length?live:DEMO_DONATIONS.filter(d=>['pending','matched'].includes(d.status)).map(d=>publicDonationShape(publicDemoDonation(d))),demo_mode:live.length===0 });
    }
    const demoDetail=path.match(/^\/donations\/(demo-donation-[^/]+)$/);
    if(demoDetail){const d=DEMO_DONATIONS.find(row=>row.id===demoDetail[1]);if(!d)return fail('Donation not found',404);return json({donation:adminDemoDonation(d),history:[{id:'demo-history-1',to_status:d.status,actor_role:'system',note:'Sample record for a guided product demonstration.',created_at:d.pickup_start}],matches:[]});}
    const publicDetail=path.match(/^\/donations\/([^/]+)$/);
    if(!a&&publicDetail){const {data,error}=await requestSupabase().rpc('get_public_donations',{p_donation_id:publicDetail[1]}).maybeSingle();if(error)throw error;if(!data)return fail('Donation not found',404);return json({donation:publicDonationShape(data),history:[],matches:[]});}
    if (!a) return fail('Authentication required', 401);
    const { client, actor: who } = a;
    if (path === '/auth/me') return json({ user: { id: who.id, role: who.role, name: who.name, email: who.email, verified: true, active: true } });
    if (path === '/profile') {
      if (who.role === 'admin') return json({ profile: { name: who.name, email: who.email } });
      const table = who.role === 'donor' ? 'donor_profiles' : 'recipients';
      const { data, error } = await client.from(table).select('*').eq('user_id', who.id).single(); if (error) throw error;
      const { data: base, error: baseError } = await client.from('profiles').select('display_name,email,phone').eq('id', who.id).single(); if (baseError) throw baseError;
      return json({ profile: { ...data, display_name: base.display_name, email: base.email, phone: base.phone } });
    }
    if (path === '/donations/mine' && who.role === 'donor') {
      const { data, error } = await client.from('donations').select(donationSelect).eq('donor_id', who.id).order('created_at', { ascending: false }).limit(200); if (error) throw error;
      return json({ data: (data || []).map(d => donationShape(d, true)) });
    }
    if (path === '/recipient/matches' && who.role === 'recipient') {
      const { data, error } = await client.from('matches').select(`*,donations(${donationSelect})`).eq('recipient_id', who.id).eq('status','suggested').order('rank_position').limit(100); if (error) throw error;
      const now=Date.now(); const eligible=(data||[]).filter((m:any)=>{const d=m.donations;if(!d||!['pending','matched'].includes(d.lifecycle_status))return false;const pickupEnd=Date.parse(d.pickup_end_time);const safeUntil=d.expires_at?Date.parse(d.expires_at):pickupEnd;return Number.isFinite(pickupEnd)&&Number.isFinite(safeUntil)&&pickupEnd>now&&safeUntil>now});
      return json({ data: eligible.map((m: any) => ({ ...donationShape(m.donations), score: Number(m.score), distance_km: Number(m.distance_km), score_breakdown: m.score_breakdown })) });
    }
    if (path === '/recipient/assignments' && who.role === 'recipient') {
      const { data, error } = await client.from('matches').select(`*,donations(${donationSelect}),pickups(*)`).eq('recipient_id', who.id).eq('status','accepted').order('created_at',{ascending:false}); if (error) throw error;
      return json({ data: (data || []).map((m: any) => ({ ...donationShape(m.donations, true), score: Number(m.score), distance_km: Number(m.distance_km), scheduled_at: m.pickups?.scheduled_at || null, picked_up_at: m.pickups?.picked_up_at || null, delivered_at: m.pickups?.delivered_at || null })) });
    }
    if (path === '/notifications') { if (who.role === 'admin') return json({ data: [] }); const { data, error } = await client.from('notifications').select('id,type,message,link,is_read,created_at').eq('owner_id', who.id).order('created_at',{ascending:false}).limit(100); if (error) throw error; return json({ data: data || [] }); }
    if (path === '/admin/ml/status' && who.role === 'admin') {
      const [rows,config]=await Promise.all([client.from('ml_outcomes').select('outcome,features').limit(5000),client.from('matching_config').select('config_key,config_value').like('config_key','ml_%')]);
      if(rows.error)throw rows.error;if(config.error)throw config.error;
      const values=Object.fromEntries((config.data||[]).map((r:any)=>[r.config_key,Number(r.config_value)]));return json(modelStatus(rows.data||[],values));
    }
    if (path === '/dashboard') {
      if (who.role === 'admin') {
        const [donations, recipients, donors, flags] = await Promise.all([
          client.from('donations').select('id,lifecycle_status'), client.from('recipients').select('user_id,is_verified'), client.from('donor_profiles').select('user_id'), client.from('flags').select('id,status'),
        ]);
        for(const r of [donations,recipients,donors,flags])if(r.error)throw r.error;
        const ds=donations.data||[], rs=recipients.data||[], fs=flags.data||[]; const states:Record<string,number>={}; ds.forEach((d:any)=>states[d.lifecycle_status]=(states[d.lifecycle_status]||0)+1);
        const complete=states.completed||0; return json({ donations:{total:ds.length,completed:complete,awaiting_approval:states.created||0,available:states.pending||0,by_state:states,completion_rate:ds.length?complete/ds.length:null}, accounts:{donors:donors.data?.length||0,recipients:rs.length,verified_recipients:rs.filter((r:any)=>r.is_verified).length}, flags:{pending:fs.filter((f:any)=>f.status==='pending').length} });
      }
      const table = who.role === 'donor' ? 'donations' : 'matches'; const key = who.role === 'donor' ? 'donor_id' : 'recipient_id';
      const { data, error } = await client.from(table).select(who.role === 'donor' ? 'lifecycle_status' : 'donations(lifecycle_status)').eq(key, who.id); if (error) throw error;
      const states=(data||[]).map((x:any)=>x.lifecycle_status||x.donations?.lifecycle_status).filter(Boolean); return json({ stats:{ total:states.length, completed:states.filter((s:string)=>s==='completed').length, active:states.filter((s:string)=>['created','pending','matched','accepted','pickup_scheduled','picked_up','delivered'].includes(s)).length, awaiting_approval:states.filter((s:string)=>s==='created').length } });
    }
    if (path.startsWith('/donations/')) {
      const id = path.split('/')[2];
      const { data, error } = await client.from('donations').select(`${donationSelect},matches(id,recipient_id,status,score,distance_km,score_breakdown,rank_position,recipients!matches_recipient_id_fkey(organization_name,profiles(display_name))),donation_status_history(*)`).eq('id',id).single(); if (error) throw error;
      const isOwner = data.donor_id === who.id; const m = (data.matches||[]).find((x:any)=>x.recipient_id===who.id && ['accepted','suggested'].includes(x.status));
      if (!isOwner && !m && who.role !== 'admin') return fail('You do not have access to this donation',403);
      const full = isOwner || who.role==='admin' || m?.status==='accepted';
      const donation=donationShape(data,full);if(full){const {data:privateDetails,error:privateError}=await client.rpc('get_private_donation_details',{p_donation_id:id});if(privateError)throw privateError;Object.assign(donation,privateDetails,{donor_address:privateDetails?.address});}
      return json({ donation, history: data.donation_status_history||[], matches: who.role==='admin' ? (data.matches||[]).map((match:any)=>({...match,organization_name:match.recipients?.organization_name||match.recipients?.profiles?.display_name||null})) : [] });
    }
    if (path === '/admin/donations' && who.role === 'admin') {
      let q=client.from('donations').select(donationSelect).order('created_at',{ascending:false}).limit(300); const status=req.nextUrl.searchParams.get('status'); if(status) q=q.eq('lifecycle_status',status);
      const {data,error}=await q;if(error)throw error;const live=(data||[]).map((d:any)=>donationShape(d,true));return json({data:live.length?live:DEMO_DONATIONS.map(adminDemoDonation),demo_mode:live.length===0});
    }
    if (path === '/admin/recipients' && who.role === 'admin') { const {data,error}=await client.from('recipients').select('*,profiles!inner(display_name,email,phone)').order('created_at',{ascending:false});if(error)throw error;const live=(data||[]).map((x:any)=>({...x,display_name:x.profiles.display_name,email:x.profiles.email,phone:x.profiles.phone}));return json({data:live.length?live:DEMO_ORGANISATIONS.map(r=>({user_id:r.id,id:r.id,organization_name:r.name,display_name:r.name,email:r.email,phone:'Demo record',address:r.address,latitude:r.latitude,longitude:r.longitude,capacity_meals:r.capacity_meals,max_radius_km:r.max_radius_km,diet_requirement:r.diet_requirement,is_verified:r.is_verified,is_active:r.is_active,is_demo:true})),demo_mode:live.length===0}); }
    if (path === '/admin/flags' && who.role === 'admin') { const {data,error}=await client.from('flags').select('*').order('created_at',{ascending:false}).limit(200);if(error)throw error;return json({data:data?.length?data:DEMO_FLAGS,demo_mode:!data?.length}); }
    if (path === '/admin/data' && who.role === 'admin') {
      const table=req.nextUrl.searchParams.get('table')||'food_categories';const allowed=['donations','recipients','food_categories','flags','matching_config'];if(!allowed.includes(table))return fail('Unsupported data table',422);
      const sort=table==='matching_config'?'config_key':table==='food_categories'?'name':'created_at';const select=table==='donations'?donationSelect.replace(',food_categories(name),donor_profiles(business_name,address,latitude,longitude)',''): '*';const {data,error}=await client.from(table).select(select).order(sort,{ascending:false}).limit(1000);if(error)throw error;const empty=!(data||[]).length;return json({table,data:empty&&table==='donations'?DEMO_DONATIONS.map(adminDemoDonation):data||[],demo_mode:empty});
    }
    if (path === '/admin/analytics' && who.role === 'admin') {
      const [donations,recipients,donors,flags]=await Promise.all([client.from('donations').select('id,lifecycle_status'),client.from('recipients').select('user_id,is_verified'),client.from('donor_profiles').select('user_id'),client.from('flags').select('id,status')]);
      for(const r of [donations,recipients,donors,flags])if(r.error)throw r.error;
      const ds=donations.data||[],rs=recipients.data||[],fs=flags.data||[];const states:Record<string,number>={};ds.forEach((d:any)=>states[d.lifecycle_status]=(states[d.lifecycle_status]||0)+1);const completed=states.completed||0;
      const empty=!ds.length&&!rs.length&&!(donors.data||[]).length&&!fs.length;
      if(empty){const demoStates:Record<string,number>={};DEMO_DONATIONS.forEach(d=>demoStates[d.status]=(demoStates[d.status]||0)+1);const demoCompleted=demoStates.completed||0;return json({demo_mode:true,overview:{donors:2,organisations:DEMO_ORGANISATIONS.length,food_recovered:demoCompleted*45},accounts:{donors:2,recipients:DEMO_ORGANISATIONS.length,verified_recipients:DEMO_ORGANISATIONS.length},donations:{total:DEMO_DONATIONS.length,completed:demoCompleted,awaiting_approval:demoStates.created||0,available:(demoStates.pending||0)+(demoStates.matched||0),by_state:demoStates,completion_rate:demoCompleted/DEMO_DONATIONS.length},flags:{pending:DEMO_FLAGS.filter(f=>f.status==='pending').length}});}
      return json({overview:{donors:donors.data?.length||0,organisations:rs.length,food_recovered:completed},accounts:{donors:donors.data?.length||0,recipients:rs.length,verified_recipients:rs.filter((r:any)=>r.is_verified).length},donations:{total:ds.length,completed,awaiting_approval:states.created||0,available:states.pending||0,by_state:states,completion_rate:ds.length?completed/ds.length:null},flags:{pending:fs.filter((f:any)=>f.status==='pending').length}});
    }
    return fail('Route not found',404);
  } catch (e) { console.error('Community Plate API error',e); return fail('Service temporarily unavailable. Please try again shortly.',500); }
}

export async function POST(req: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  try {
    const {path:parts}=await context.params;const path=`/${parts.join('/')}`;const body=await req.json().catch(()=>({}));
    if(path==='/auth/register'){
      const role=body.role;if(!['donor','recipient'].includes(role))return fail('Choose donor or organisation registration',422);
      if(!body.name||!body.email||!body.address||String(body.password||'').length<8||body.password!==body.confirm_password)return fail('Complete the required fields and use a matching password of at least 8 characters',422);
      const client=requestSupabase();const {data,error}=await client.auth.signUp({email:String(body.email).trim().toLowerCase(),password:body.password,options:{data:{role,name:String(body.name).trim(),phone:body.phone||'',address:String(body.address).trim(),latitude:body.latitude||'',longitude:body.longitude||'',capacity_meals:body.capacity_meals||0,max_radius_km:body.max_radius_km||15,diet_requirement:body.diet_requirement||'any',requires_nut_free:!!body.requires_nut_free,requires_dairy_free:!!body.requires_dairy_free,preferred_category_id:body.preferred_category_id||''}}});
      if(error) return fail('Could not register. Check your details and try again.',!error.status||error.status>=500?503:422);return json({ok:true,needs_confirmation:!data.session,message:data.session?'Registration successful. You can sign in.':'Registration received. Check your email to confirm your account.',user:{id:data.user?.id,role}},201);
    }
    if(path==='/auth/resend-confirmation'){
      const email=String(body.email||'').trim().toLowerCase();
      if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))return fail('Enter a valid email address',422);
      const {error}=await requestSupabase().auth.resend({type:'signup',email});
      if(error){
        if(error.status===429)return fail('Please wait a little before requesting another confirmation email.',429);
        console.error('Supabase confirmation resend failed',error.code||error.status||'unknown');
        return fail('We could not resend the email right now. Please try again later.',503);
      }
      return json({ok:true,message:'If this address has an unconfirmed account, a confirmation email has been sent. Check your inbox and spam folder.'});
    }
    if(path==='/auth/login'){
      const client=requestSupabase();const {data,error}=await client.auth.signInWithPassword({email:String(body.email||body.username||'').trim().toLowerCase(),password:String(body.password||'')});
      if(error && (!error.status || error.status>=500))return fail('Sign-in is temporarily unavailable. Try again shortly.',503);
      if(error?.code==='email_not_confirmed')return json({error:'Please confirm your email before signing in.',needs_confirmation:true},401);
      if(error||!data.user||!data.session)return fail('Invalid email or password. Check your account type and try again.',401);
      const userClient=requestSupabase(data.session.access_token);const {data:profile}=await userClient.from('profiles').select('role').eq('id',data.user.id).maybeSingle();const {data:admin}=await userClient.from('admin_roles').select('user_id').eq('user_id',data.user.id).maybeSingle();const role=admin?'admin':profile?.role;
      if(!role||role!==body.role){await userClient.auth.signOut();return fail('This account does not have the selected role',403);}
      return json({token:data.session.access_token,refresh_token:data.session.refresh_token,expires_at:data.session.expires_at,token_type:'Bearer',user:{id:data.user.id,role}});
    }
    const a=await actor(req);if(!a)return fail('Authentication required',401);const {client,actor:who}=a;
    if(path==='/auth/logout'){await client.auth.signOut({scope:'local'});return json({ok:true});}
    if(path==='/admin/workflow/sweep'&&who.role==='admin'){const {data,error}=await client.rpc('sweep_workflows');if(error)throw error;return json({result:data});}
    if(path==='/admin/data/import'&&who.role==='admin'){
      const table=body.table;const rows=body.rows;if(!['donations','recipients','food_categories'].includes(table)||!Array.isArray(rows)||rows.length<1||rows.length>500)return fail('Choose donations, organisations or food categories and import up to 500 rows',422);
      const columns:Record<string,string[]>={donations:['donor_id','description','food_category_id','quantity_value','quantity_unit','contains_nuts','contains_dairy','diet_type','storage_condition','pickup_start_time','pickup_end_time','expires_at','pickup_instructions'],recipients:['user_id','organization_name','address','latitude','longitude','capacity_meals','max_radius_km','diet_requirement','preferred_category_id','requires_nut_free','requires_dairy_free','is_verified','is_active'],food_categories:['name','is_active']};
      const clean=rows.map((row:any)=>Object.fromEntries(columns[table].filter(k=>row[k]!==undefined&&row[k]!==''&&row[k]!==null).map(k=>[k,row[k]])));
      if(table==='donations')for(const row of clean)row.lifecycle_status='created';
      const conflict=table==='donations'?'id':table==='recipients'?'user_id':'name';const result=table==='donations'?await client.from(table).insert(clean).select(donationSelect.replace(',food_categories(name),donor_profiles(business_name,address,latitude,longitude)','')):await client.from(table).upsert(clean,{onConflict:conflict}).select('*');const {data,error}=result;if(error)throw error;
      if(table==='donations'&&data?.length)await client.from('donation_status_history').insert(data.map((d:any)=>({donation_id:d.id,to_status:'created',actor_id:who.id,actor_role:'admin',note:'Imported from CSV'})));
      return json({ok:true,imported:data?.length||clean.length});
    }
    if(path==='/admin/data'&&who.role==='admin'){
      const table=body.table;const action=body.action;const id=body.id;const data=body.data||{};
      const fields:Record<string,string[]>={recipients:['organization_name','address','latitude','longitude','capacity_meals','max_radius_km','diet_requirement','preferred_category_id','requires_nut_free','requires_dairy_free','is_verified','is_active'],food_categories:['name','is_active'],flags:['status'],matching_config:['config_value','description']};
      if(table==='donations'&&action==='archive'){const {data:result,error}=await client.rpc('transition_donation',{p_donation_id:id,p_action:'cancel',p_scheduled_at:null,p_note:'Cancelled by administrator from data manager'});if(error)throw error;return json(result);}
      if(!fields[table]||!id)return fail('Unsupported data operation',422);
      if(action==='archive'&&table==='recipients'){const {error}=await client.from(table).update({is_active:false}).eq('user_id',id);if(error)throw error;return json({ok:true});}
      if(action==='delete'&&table==='food_categories'){const {error}=await client.from(table).delete().eq('id',id);if(error)throw error;return json({ok:true});}
      if(action==='delete'&&table==='flags'){const {error}=await client.from(table).delete().eq('id',id);if(error)throw error;return json({ok:true});}
      if(action==='update'){const values=Object.fromEntries(fields[table].filter(k=>data[k]!==undefined).map(k=>[k,data[k]]));const key=table==='recipients'?'user_id':table==='matching_config'?'config_key':'id';const {error}=await client.from(table).update(values).eq(key,id);if(error)throw error;return json({ok:true});}
      if(action==='create'&&table==='food_categories'){const {error}=await client.from(table).insert({name:String(data.name||'').trim(),is_active:data.is_active!==false});if(error)throw error;return json({ok:true},201);}
      return fail('Unsupported data operation',422);
    }
    if(path==='/admin/ml/train'&&who.role==='admin'){
      const {data:rows,error}=await client.from('ml_outcomes').select('outcome,features').limit(5000);if(error)throw error;
      const result=train(rows||[]);if(!result.ready)return json({trained:false,message:'More completed and declined matches are needed before training.',...result});
      const values:any={ml_active:1,ml_trained_examples:result.total,ml_positive_examples:result.positive,ml_negative_examples:result.negative,ml_bias:result.bias};Object.assign(values,result.coefficients);
      const payload=Object.entries(values).map(([config_key,config_value])=>({config_key,config_value,description:'Learned logistic regression model metadata and feature coefficient'}));const {error:saveError}=await client.from('matching_config').upsert(payload,{onConflict:'config_key'});if(saveError)throw saveError;
      return json({trained:true,...result});
    }
    if(path==='/donations'){
      if(who.role!=='donor')return fail('Only donors can create donations',403);
      const description=String(body.description||'').trim();const quantity=body.quantity_value===null||body.quantity_value===''?null:Number(body.quantity_value);const start=Date.parse(body.pickup_start_time);const end=Date.parse(body.pickup_end_time);const expires=body.expires_at?Date.parse(body.expires_at):null;
      if(!description||description.length>2000||!Number.isFinite(start)||!Number.isFinite(end)||end<=start)return fail('Enter a food description and a valid pickup window where the end is after the start.',422);
      if(expires!==null&&(!Number.isFinite(expires)||expires<=start))return fail('The safe-until time must be after pickup starts.',422);
      if(quantity!==null&&(!Number.isFinite(quantity)||quantity<=0||quantity>100000))return fail('Enter a quantity greater than zero, or leave quantity empty.',422);
      const category=body.food_category_id==null||body.food_category_id===''?null:Number(body.food_category_id);if(category!==null&&(!Number.isInteger(category)||category<1||category>32767))return fail('Choose a valid food category.',422);
      const {data,error}=await client.rpc('create_donation',{p_description:description,p_food_category_id:category,p_quantity_value:quantity,p_quantity_unit:quantity===null?null:body.quantity_unit||null,p_contains_nuts:!!body.contains_nuts,p_contains_dairy:!!body.contains_dairy,p_diet_type:body.diet_type||null,p_storage_condition:body.storage_condition||null,p_pickup_start_time:body.pickup_start_time,p_pickup_end_time:body.pickup_end_time,p_expires_at:body.expires_at||null,p_pickup_instructions:body.pickup_instructions||null});if(error){const status=error.code==='42501'?403:error.code==='22023'||error.code?.startsWith('23')?422:500;return fail(error.message||'Donation could not be saved.',status);}return json(data,201);
    }
    if(path==='/flags') { const {data,error}=await client.from('flags').insert({reporter_id:who.id,reporter_type:who.role,flagged_type:body.flagged_type,flagged_id:body.flagged_id,reason:body.reason}).select('id').single();if(error)throw error;return json({ok:true,id:data.id},201); }
    const read=path.match(/^\/notifications\/([^/]+)\/read$/);if(read){const {error}=await client.from('notifications').update({is_read:true}).eq('id',read[1]).eq('owner_id',who.id);if(error)throw error;return json({ok:true});}
    const match=path.match(/^\/donations\/([^/]+)\/([^/]+)$/);if(match){const [,id,action]=match;return await performAction(client,who,id,action,body);}
    const adminRecipient=path.match(/^\/admin\/recipients\/([^/]+)\/(verify|deactivate|activate)$/);if(adminRecipient&&who.role==='admin'){const [,id,action]=adminRecipient;if(!id||id==='undefined'||id==='null')return fail('Organisation ID is missing. Refresh the organisation list and try again.',422);const values=action==='verify'?{is_verified:true,is_active:true}:{is_active:action==='activate'};const {error}=await client.from('recipients').update(values).eq('user_id',id);if(error)throw error;if(action==='verify'||action==='activate'){const {data:openDonations,error:listError}=await client.from('donations').select('id').in('lifecycle_status',['pending','matched']).gt('pickup_end_time',new Date().toISOString()).limit(500);if(listError)throw listError;for(let offset=0;offset<(openDonations||[]).length;offset+=10){const batch=await Promise.all((openDonations||[]).slice(offset,offset+10).map((donation:any)=>client.rpc('generate_matches',{p_donation_id:donation.id})));const failed=batch.find((result:any)=>result.error);if(failed?.error)throw failed.error;}}return json({ok:true});}
    const flag=path.match(/^\/admin\/flags\/([^/]+)\/(review|resolve)$/);if(flag&&who.role==='admin'){const {error}=await client.from('flags').update({status:flag[2]==='resolve'?'resolved':'reviewed'}).eq('id',flag[1]);if(error)throw error;return json({ok:true});}
    const adminDonation=path.match(/^\/admin\/donations\/([^/]+)\/(approve|reject|rematch|cancel|complete)$/);if(adminDonation&&who.role==='admin')return performAction(client,who,adminDonation[1],`admin-${adminDonation[2]}`,body);
    return fail('Route not found or not allowed',404);
  } catch(e){console.error('Community Plate API error',e);return fail(e instanceof Error?e.message:'The request could not be completed',500);}
}

export async function PATCH(req: NextRequest, context: { params: Promise<{ path: string[] }> }) {
  try { const {path}=await context.params;const route=`/${path.join('/')}`;const a=await actor(req);if(!a)return fail('Authentication required',401);const b=await req.json();const {client,actor:who}=a;
    if(route==='/profile'&&who.role!=='admin'){
      const latitude=b.latitude===''||b.latitude==null?null:Number(b.latitude);const longitude=b.longitude===''||b.longitude==null?null:Number(b.longitude);
      const invalidCoordinates=latitude===null?longitude!==null:longitude===null||!Number.isFinite(latitude)||latitude < -90||latitude > 90||!Number.isFinite(longitude)||longitude < -180||longitude > 180;if(invalidCoordinates)return fail('Enter a valid latitude and longitude pair within the allowed ranges.',422);
      const {error}=await client.from(who.role==='donor'?'donor_profiles':'recipients').update(who.role==='donor'?{business_name:b.business_name,address:b.address,latitude,longitude}:{organization_name:b.organization_name,address:b.address,latitude,longitude,preferred_category_id:b.preferred_category_id||null,capacity_meals:b.capacity_meals,max_radius_km:b.max_radius_km,diet_requirement:b.diet_requirement,requires_nut_free:!!b.requires_nut_free,requires_dairy_free:!!b.requires_dairy_free}).eq('user_id',who.id);if(error)throw error;
      const profileUpdate:any={};if(b.phone!==undefined)profileUpdate.phone=b.phone;if(b.display_name!==undefined){const displayName=String(b.display_name).trim();if(!displayName||displayName.length>255)return fail('Enter a display name between 1 and 255 characters.',422);profileUpdate.display_name=displayName;}if(Object.keys(profileUpdate).length){const {error:profileError}=await client.from('profiles').update(profileUpdate).eq('id',who.id);if(profileError)throw profileError;}return json({ok:true});
    }
    return fail('Route not found or not allowed',404);
  }catch(e:any){console.error('Profile update failed',e);if(['22P02','23502','23514'].includes(e?.code))return fail('Check the required profile fields, coordinate ranges, capacity, radius and diet settings.',422);return fail('Profile could not be saved. Refresh the page and try again.',500);}
}

async function performAction(client: ReturnType<typeof requestSupabase>, who: Actor, id: string, action: string, body: any) {
  if (!['donor','recipient','admin'].includes(who.role)) return fail('This action is not allowed for your account',403);
  const actionName=action.replace(/^admin-/,'');
  if (!['approve','reject','accept','decline','schedule-pickup','picked-up','delivered','complete','cancel','withdraw','rematch'].includes(actionName)) return fail('Unknown workflow action',404);
  if(id.startsWith('demo-donation-')){
    if(who.role!=='admin'||!['approve','reject','rematch'].includes(actionName))return fail('Demo listings can only be reviewed by an administrator',403);
    if(actionName==='reject')return json({ok:true,demo_mode:true,status:'rejected',message:'Demo listing rejected in this browser showcase. No database record was changed.'});
    const result=demoApprovalResult(id);return result?json(result):fail('Demo listing not found',404);
  }
  const {data,error}=await client.rpc('transition_donation',{p_donation_id:id,p_action:actionName,p_scheduled_at:body.scheduled_at||null,p_note:body.reason||null});
  if(error){
    const status=error.code==='42501'?403:error.message.includes('not found')?404:error.message.includes('not allowed')||error.message.includes('Cannot')?409:422;
    return fail(error.message,status);
  }
  const response:any=data||{ok:true};
  if(who.role==='admin'&&['approve','rematch'].includes(actionName)&&response.matches!==undefined){
    const {data:matches,error:matchError}=await client.from('matches').select('id,recipient_id,status,score,distance_km,rank_position,score_breakdown,recipients(organization_name)').eq('donation_id',id).eq('status','suggested').order('rank_position').limit(10);
    if(matchError)throw matchError;
    response.recommendations=(matches||[]).map((m:any)=>({id:m.id,recipient_id:m.recipient_id,organization_name:m.recipients?.organization_name||'Verified organisation',status:m.status,score:Number(m.score),distance_km:Number(m.distance_km),rank_position:m.rank_position,score_breakdown:m.score_breakdown}));
    response.top_recommendation=response.recommendations[0]||null;
    response.matching_method=response.recommendations[0]?.score_breakdown?.method||'explainable_weighted_score';
  }
  return json(response);
}
