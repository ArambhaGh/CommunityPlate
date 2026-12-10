import { classroomDemo, FEATURES, probability } from './outcome-model';

export type DemoOrganisation = {
  id: string; name: string; email: string; address: string; latitude: number; longitude: number;
  capacity_meals: number; max_radius_km: number; diet_requirement: string; is_verified: true; is_active: true;
  reliability: number; preferred_category: string;
};

export type DemoDonation = {
  id: string; title: string; description: string; donor: string; address: string; category: string;
  quantity: number; unit: string; diet: string; storage: string; pickup_start: string; pickup_end: string;
  expires_at: string; status: string; latitude: number; longitude: number; is_demo: true;
};

const now = Date.now();
const at = (hours: number) => new Date(now + hours * 3_600_000).toISOString();

export const DEMO_ORGANISATIONS: DemoOrganisation[] = [
  {id:'demo-ngo-sunrise',name:'Demo · Sunrise Community Kitchen',email:'showcase+sunrise@communityplate.example',address:'Basavanagudi, Bengaluru',latitude:12.9422,longitude:77.5685,capacity_meals:240,max_radius_km:18,diet_requirement:'any',is_verified:true,is_active:true,reliability:.94,preferred_category:'Cooked meals'},
  {id:'demo-ngo-harmony',name:'Demo · Harmony Children’s Trust',email:'showcase+harmony@communityplate.example',address:'Jayanagar, Bengaluru',latitude:12.9250,longitude:77.5838,capacity_meals:160,max_radius_km:14,diet_requirement:'vegetarian',is_verified:true,is_active:true,reliability:.98,preferred_category:'Cooked meals'},
  {id:'demo-ngo-green',name:'Demo · Green Steps Shelter',email:'showcase+green@communityplate.example',address:'JP Nagar, Bengaluru',latitude:12.9101,longitude:77.5850,capacity_meals:95,max_radius_km:12,diet_requirement:'vegan',is_verified:true,is_active:true,reliability:.86,preferred_category:'Fruits and vegetables'},
  {id:'demo-ngo-community',name:'Demo · Community Care Collective',email:'showcase+care@communityplate.example',address:'Basavanagudi, Bengaluru',latitude:12.9510,longitude:77.5700,capacity_meals:500,max_radius_km:22,diet_requirement:'any',is_verified:true,is_active:true,reliability:.90,preferred_category:'Bakery and bread'},
  {id:'demo-ngo-pantry',name:'Demo · Neighbourhood Food Pantry',email:'showcase+pantry@communityplate.example',address:'Banashankari, Bengaluru',latitude:12.9180,longitude:77.5720,capacity_meals:70,max_radius_km:10,diet_requirement:'any',is_verified:true,is_active:true,reliability:.82,preferred_category:'Packaged food'},
];

const donor = 'Demo · Green Basket Café';
const bakery = 'Demo · Sunrise Bakehouse';
const pickupStart = at(1);
const pickupEnd = at(7);
const expiredEnd = at(-3);

export const DEMO_DONATIONS: DemoDonation[] = [
  {id:'demo-donation-pending-approval',title:'Fresh vegetarian lunch boxes',description:'Fresh vegetarian lunch boxes, packed this morning.',donor,address:'Basavanagudi area · exact address after acceptance',category:'Cooked meals',quantity:80,unit:'meals',diet:'vegetarian',storage:'refrigerated',pickup_start:pickupStart,pickup_end:pickupEnd,expires_at:at(8),status:'created',latitude:12.9430,longitude:77.5680,is_demo:true},
  {id:'demo-donation-cooked-meals',title:'Warm dal, rice and seasonal vegetables',description:'A balanced vegetarian lunch, packed in food-safe containers.',donor,address:'Basavanagudi area · exact address after acceptance',category:'Cooked meals',quantity:65,unit:'meals',diet:'vegetarian',storage:'hot',pickup_start:pickupStart,pickup_end:pickupEnd,expires_at:at(5),status:'matched',latitude:12.9430,longitude:77.5680,is_demo:true},
  {id:'demo-donation-bakery',title:'Assorted fresh bread and buns',description:'Sealed surplus from today’s bake. Contains wheat; packed separately.',donor:bakery,address:'Jayanagar area · exact address after acceptance',category:'Bakery and bread',quantity:42,unit:'kg',diet:'vegan',storage:'room_temp',pickup_start:pickupStart,pickup_end:at(10),expires_at:at(20),status:'pending',latitude:12.9270,longitude:77.5820,is_demo:true},
  {id:'demo-donation-produce',title:'Seasonal fruit and vegetable boxes',description:'Washed seasonal produce suitable for family meal preparation.',donor,address:'Basavanagudi area · exact address after acceptance',category:'Fruits and vegetables',quantity:28,unit:'kg',diet:'vegan',storage:'refrigerated',pickup_start:pickupStart,pickup_end:at(12),expires_at:at(24),status:'matched',latitude:12.9430,longitude:77.5680,is_demo:true},
  {id:'demo-donation-packaged',title:'Unopened pantry staples',description:'Rice, lentils and shelf-stable pantry essentials in original packaging.',donor:bakery,address:'Jayanagar area · exact address after acceptance',category:'Packaged food',quantity:36,unit:'items',diet:'vegetarian',storage:'room_temp',pickup_start:pickupStart,pickup_end:at(20),expires_at:at(24*30),status:'pending',latitude:12.9270,longitude:77.5820,is_demo:true},
  {id:'demo-donation-dairy',title:'Chilled yoghurt cups',description:'Sealed dairy portions. Keep refrigerated and collect promptly.',donor,address:'Basavanagudi area · exact address after acceptance',category:'Dairy',quantity:48,unit:'items',diet:'vegetarian',storage:'refrigerated',pickup_start:pickupStart,pickup_end:at(4),expires_at:at(6),status:'pending',latitude:12.9430,longitude:77.5680,is_demo:true},
  {id:'demo-donation-completed',title:'Demo completed meal trays',description:'Sample historical donation to illustrate the completed workflow.',donor,address:'Basavanagudi, Bengaluru',category:'Cooked meals',quantity:45,unit:'meals',diet:'vegetarian',storage:'hot',pickup_start:at(-48),pickup_end:at(-42),expires_at:at(-40),status:'completed',latitude:12.9430,longitude:77.5680,is_demo:true},
  {id:'demo-donation-rejected',title:'Demo rejected listing',description:'Sample rejected submission for moderation history.',donor:bakery,address:'Jayanagar, Bengaluru',category:'Bakery and bread',quantity:18,unit:'kg',diet:'vegan',storage:'room_temp',pickup_start:at(-24),pickup_end:at(-20),expires_at:at(-18),status:'rejected',latitude:12.9270,longitude:77.5820,is_demo:true},
  {id:'demo-donation-expired',title:'Demo expired listing',description:'Sample expired listing for status and analytics examples.',donor,address:'Basavanagudi, Bengaluru',category:'Cooked meals',quantity:24,unit:'meals',diet:'vegetarian',storage:'hot',pickup_start:at(-8),pickup_end:expiredEnd,expires_at:expiredEnd,status:'expired',latitude:12.9430,longitude:77.5680,is_demo:true},
];

export const DEMO_FLAGS = [
  {id:'demo-flag-1',flagged_type:'donation',flagged_id:'demo-donation-cooked-meals',reason:'Showcase report: review packaging and collection notes.',status:'pending',created_at:at(-2),is_demo:true},
  {id:'demo-flag-2',flagged_type:'recipient',flagged_id:'demo-ngo-community',reason:'Showcase report: duplicate organisation profile check.',status:'reviewed',created_at:at(-20),is_demo:true},
];

export const DEMO_LEADERBOARD = [
  {donor_name:'Demo · Green Basket Café',completed_donations:8,meals_recovered:520,is_demo:true},
  {donor_name:'Demo · Sunrise Bakehouse',completed_donations:5,meals_recovered:310,is_demo:true},
  {donor_name:'Demo · City Garden Market',completed_donations:3,meals_recovered:180,is_demo:true},
];

export function demoMatchRecommendations(donation: DemoDonation) {
  const demoModel = classroomDemo();
  return DEMO_ORGANISATIONS.map((organisation, index) => {
    const distance = [1.7,2.4,4.6,3.1,5.2][index];
    const distanceFactor = Math.max(0, 1 - distance / 15);
    const capacity = donation.unit === 'meals' ? Math.min(1, organisation.capacity_meals / Math.max(1, donation.quantity)) : .78;
    const compatible = organisation.diet_requirement === 'any' || organisation.diet_requirement === donation.diet ? 1 : .18;
    const features = {
      distance: distanceFactor,
      timeliness: Math.min(.99, Math.max(.45, .97 - distance / 30)),
      capacity,
      compatibility: compatible,
      reliability: organisation.reliability,
    };
    const score = probability(features, FEATURES.map(key => demoModel.coefficients[key]), demoModel.intercept) * 100;
    return {
      id:`demo-match-${donation.id}-${organisation.id}`, recipient_id:organisation.id,
      organization_name:organisation.name, status:'suggested', rank_position:index + 1,
      score:Number(score.toFixed(1)), distance_km:distance,
      score_breakdown:{method:'synthetic_logistic_demo',factors:Object.fromEntries(Object.entries(features).map(([key,value])=>[key,{value:Number(value.toFixed(2))}]))},
    };
  }).filter((match) => match.score_breakdown.factors.compatibility.value >= .5)
    .sort((a,b)=>b.score-a.score || a.distance_km-b.distance_km)
    .map((match,index)=>({...match,rank_position:index+1}));
}

export function demoApprovalResult(donationId: string) {
  const donation = DEMO_DONATIONS.find(row=>row.id===donationId);
  if (!donation) return null;
  const recommendations = demoMatchRecommendations(donation);
  return {ok:true,status:'matched',demo_mode:true,model_type:'Synthetic logistic regression demo',message:'Demo listing approved. The model ranked compatible organisations using proximity, pickup time, capacity, food compatibility and simulated reliability.',recommendations,top_recommendation:recommendations[0]||null};
}

export function publicDemoDonation(d: DemoDonation) {
  return {...d,title:d.title,description:d.description,lifecycle_status:d.status,quantity_value:d.quantity,quantity_unit:d.unit,diet_type:d.diet,storage_condition:d.storage, pickup_start_time:d.pickup_start,pickup_end_time:d.pickup_end,approx_latitude:d.latitude,approx_longitude:d.longitude,contains_nuts:false,contains_dairy:d.category==='Dairy',donor_name:d.donor,is_demo:true};
}
