export const FEATURES = ['distance','timeliness','capacity','compatibility','reliability'] as const;
export type Features = Record<(typeof FEATURES)[number], number>;
type Sample = { x: number[]; y: 0|1 };
const MIN_TOTAL=20, MIN_CLASS=5;

export function fit(samples: Sample[]) {
  const positives=samples.filter(s=>s.y===1).length;
  const weights=FEATURES.map(()=>0);
  const prior=Math.max(.01,Math.min(.99,positives/samples.length));
  let bias=Math.log(prior/(1-prior));
  const rate=.25, regularization=.02, n=samples.length;
  for(let epoch=0;epoch<500;epoch++){
    const grad=weights.map(()=>0);let biasGrad=0;
    for(const sample of samples){let z=bias;weights.forEach((w,i)=>z+=w*sample.x[i]);const p=1/(1+Math.exp(-Math.max(-30,Math.min(30,z))));const error=p-sample.y;biasGrad+=error;sample.x.forEach((x,i)=>grad[i]+=error*x);}
    bias-=rate*biasGrad/n;weights.forEach((w,i)=>weights[i]-=rate*(grad[i]/n+regularization*w));
  }
  return {weights,bias};
}

export function probability(features: Features, coefficients: number[], bias: number) {
  const z=FEATURES.reduce((sum,key,i)=>sum+coefficients[i]*(features[key]||0),bias);
  return 1/(1+Math.exp(-Math.max(-30,Math.min(30,z))));
}

export function modelStatus(rows: Array<{outcome:boolean;features:unknown}>, config: Record<string,number>) {
  const examples=validSamples(rows);const positives=examples.filter(s=>s.y===1).length;const negatives=examples.length-positives;
  const active=Boolean(config.ml_active)&&FEATURES.every(feature=>Number.isFinite(config[`ml_${feature}`]));
  return {model_type:'Regularized logistic regression',active,training_examples:examples.length,positive_examples:positives,negative_examples:negatives,minimum_examples:MIN_TOTAL,minimum_per_class:MIN_CLASS,features:[...FEATURES],coefficients:active?Object.fromEntries(FEATURES.map(f=>[f,Number(config[`ml_${f}`].toFixed(4))])):null,intercept:active?Number((config.ml_bias||0).toFixed(4)):null,message:active?'Learned ranking is active and trained from recorded match outcomes.':'Not enough recorded outcomes yet. The explainable score remains active until there are at least 20 examples, including 5 completed and 5 declined or withdrawn matches.'};
}

export function validSamples(rows: Array<{outcome:boolean;features:unknown}>):Sample[] {
  return rows.flatMap(row=>{
    if(!row.features||typeof row.features!=='object')return [];
    const values=FEATURES.map(f=>Number((row.features as any)[f]?.value));
    if(values.some(v=>!Number.isFinite(v)||v<0||v>1))return [];
    return [{x:values,y:row.outcome?1 as const:0 as const}];
  });
}

export function train(rows: Array<{outcome:boolean;features:unknown}>) {
  const samples=validSamples(rows);const positive=samples.filter(s=>s.y===1).length;const negative=samples.length-positive;
  if(samples.length<MIN_TOTAL||positive<MIN_CLASS||negative<MIN_CLASS)return {ready:false,total:samples.length,positive,negative};
  const result=fit(samples);
  return {ready:true,total:samples.length,positive,negative,bias:result.bias,coefficients:Object.fromEntries(FEATURES.map((name,i)=>[`ml_${name}`,result.weights[i]]))};
}

export function classroomDemo() {
  const examples=Array.from({length:100},(_,i)=>{
    const x=FEATURES.map((_,j)=>((i*(17+j*6)+13+j*29)%100)/99);
    const signal=.17*x[0]+.25*x[1]+.18*x[2]+.25*x[3]+.15*x[4];
    const base=signal>=.51?1:0;
    const noisy=((i*19+7)%13===0)?1:0;
    const y=(base^noisy) as 0|1;
    return {id:`SYN-${String(i+1).padStart(3,'0')}`,donor:`Demo donor ${String(i%7+1).padStart(2,'0')}`,organisation:`Demo organisation ${String((i*3)%5+1).padStart(2,'0')}`,meals:20+(i*11)%81,features:Object.fromEntries(FEATURES.map((name,j)=>[name,Number(x[j].toFixed(2))])) as Features,y,split:i<80?'train' as const:'test' as const};
  });
  const toSample=(example:typeof examples[number]):Sample=>({x:FEATURES.map(name=>example.features[name]),y:example.y});
  const training=examples.filter(example=>example.split==='train').map(toSample),held=examples.filter(example=>example.split==='test').map(toSample);
  const learned=fit(training);let correct=0,truePositive=0,falsePositive=0,falseNegative=0,trueNegative=0;
  for(const sample of held){let z=learned.bias;learned.weights.forEach((w,i)=>z+=w*sample.x[i]);const predicted=(1/(1+Math.exp(-Math.max(-30,Math.min(30,z))))>=.5?1:0) as 0|1;if(predicted===sample.y)correct++;if(predicted===1&&sample.y===1)truePositive++;else if(predicted===1)falsePositive++;else if(sample.y===1)falseNegative++;else trueNegative++;}
  const precision=truePositive/(truePositive+falsePositive)||0,recall=truePositive/(truePositive+falseNegative)||0;
  const leaderboard=new Map<string,{donor:string;completed_donations:number;meals_recovered:number}>();
  for(const example of examples){if(example.y!==1)continue;const row=leaderboard.get(example.donor)||{donor:example.donor,completed_donations:0,meals_recovered:0};row.completed_donations++;row.meals_recovered+=example.meals;leaderboard.set(example.donor,row);}
  return {model_type:'Regularized logistic regression (synthetic classroom demo)',dataset_name:'Community Plate sample match outcomes',synthetic:true,production_data_used:false,production_model_changed:false,records_written:0,training_examples:training.length,test_examples:held.length,positive_examples:examples.filter(example=>example.y===1).length,negative_examples:examples.filter(example=>example.y===0).length,test_accuracy_percent:Math.round(1000*correct/held.length)/10,test_precision_percent:Math.round(1000*precision)/10,test_recall_percent:Math.round(1000*recall)/10,confusion_matrix:{true_positive:truePositive,false_positive:falsePositive,false_negative:falseNegative,true_negative:trueNegative},coefficients:Object.fromEntries(FEATURES.map((name,i)=>[name,Number(learned.weights[i].toFixed(4))])),intercept:Number(learned.bias.toFixed(4)),features:[...FEATURES],examples:examples.map(({y,...example})=>({...example,outcome:y===1?'completed':'not_completed'})),simulated_leaderboard:[...leaderboard.values()].sort((a,b)=>b.completed_donations-a.completed_donations||b.meals_recovered-a.meals_recovered)};
}
