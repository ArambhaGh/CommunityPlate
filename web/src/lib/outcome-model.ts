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
  const samples:Sample[]=Array.from({length:100},(_,i)=>{
    const x=FEATURES.map((_,j)=>((i*(17+j*6)+13+j*29)%100)/99);
    const signal=.17*x[0]+.25*x[1]+.18*x[2]+.25*x[3]+.15*x[4];
    return {x,y:(signal>=.51?1:0) as 0|1};
  });
  const learned=fit(samples.slice(0,80));const held=samples.slice(80);let correct=0;
  for(const sample of held){let z=learned.bias;learned.weights.forEach((w,i)=>z+=w*sample.x[i]);if((1/(1+Math.exp(-Math.max(-30,Math.min(30,z))))>=.5?1:0)===sample.y)correct++;}
  return {model_type:'Regularized logistic regression (synthetic classroom demo)',synthetic:true,production_data_used:false,production_model_changed:false,training_examples:80,test_examples:20,test_accuracy_percent:Math.round(1000*correct/held.length)/10,coefficients:Object.fromEntries(FEATURES.map((name,i)=>[name,Number(learned.weights[i].toFixed(4))])),intercept:Number(learned.bias.toFixed(4)),features:[...FEATURES]};
}
