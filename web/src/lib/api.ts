import {fetchWithDeadline} from './network';
import { browserSupabase, restoreBrowserSession } from './supabase';
export type Role = 'donor'|'recipient'|'admin';
export type User = {id:string|number;role:Role;name:string;email:string;verified?:boolean;active?:boolean};
export type Donation = {delivery_frequency?:"once"|"daily"|"weekly";illustrative?:boolean;id:string|number;title:string;description:string;donor:string;address:string;category:string;quantity:number|string|null;unit:string;diet:string;storage:string;pickup_start:string;pickup_end:string;expires_at:string|null;status:string;score?:number;distance_km?:number;score_breakdown?:any;scheduled_at?:string|null;latitude?:number|null;longitude?:number|null};
export type Notice = {id:number;type:string;message:string;link:string|null;is_read:boolean|number;created_at:string};
const API = '/api/v1';
async function accessToken(){
  await restoreBrowserSession();
  const {data,error}=await browserSupabase().auth.getSession();
  if(error)throw error;
  const token=data.session?.access_token;
  return token||'';
}
export class ApiError extends Error {
  status: number;
  needsConfirmation: boolean;
  constructor(message: string, status: number, needsConfirmation = false) {
    super(message); this.name = 'ApiError'; this.status = status; this.needsConfirmation = needsConfirmation;
  }
}
export async function request<T=any>(path:string, options:RequestInit={}):Promise<T>{
 const token=(options.method??'GET')==='GET' && ['/donations','/leaderboard'].includes(path.split('?')[0])?'':['/auth/register','/auth/login','/auth/resend-confirmation'].includes(path)?'':await accessToken();
 const res=await fetchWithDeadline(`${API}${path}`,{...options,headers:{'Content-Type':'application/json',...(token?{Authorization:`Bearer ${token}`} : {}),...(options.headers||{})}});
 const data=await res.json().catch(()=>{throw new ApiError('Response interrupted. Refresh to check the latest status.',res.status)});
 if(!res.ok)throw new ApiError(res.status>=500?'Service temporarily unavailable. Please try again shortly.':data.error||`Request failed (${res.status})`,res.status,!!data.needs_confirmation);
 if(path==='/auth/logout')await browserSupabase().auth.signOut();
 return data as T;
}
export async function login(identifier:string,password:string,role:Role){
 const body:any={password,role,device:'Community Plate web'};body[role==='admin'?'username':'email']=identifier;
 const data=await request<{token:string;refresh_token:string;user:User}>('/auth/login',{method:'POST',body:JSON.stringify(body)});
 const {error}=await browserSupabase().auth.setSession({access_token:data.token,refresh_token:data.refresh_token});
 if(error)throw error;
 return data;
}
export async function me(){return request<{user:User}>('/auth/me');}
export async function donations(fresh=false){
  const win=window as Window & {plateFeed?:Promise<{data:Donation[]}|null>};
  const initial=win.plateFeed;
  delete win.plateFeed;
  if(initial&&!fresh){
    const result=await initial;
    if(result)return result;
  }
  return request<{data:Donation[]}>('/donations'+(fresh?'?fresh=1':''));
}
