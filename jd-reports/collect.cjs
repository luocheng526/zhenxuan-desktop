'use strict';
const {load,dbRow}=require('./jd-ad-pilot/pilot.cjs');
const {createHash}=require('node:crypto');

async function collect(target){
  const {meta,rows,localSource}=load(target);
  if(!rows.accounts.length)throw Error('NO_SNAPSHOT');
  const {distribution}=require('./jd-ad-groups/distribution.cjs');
  meta.distribution=await distribution(meta,localSource);
  if(!meta.distribution?.accounts?.length)throw Error('INVALID_PANEL');
  try{meta.spu=require('./jd-ad-spu/spu.cjs').read(meta,localSource);}catch{}
  try{meta.history=require('./jd-ad-dates/history.cjs')(meta,localSource,rows);}catch{}
  const normalized={};
  for(const [k,items] of Object.entries(rows)){
    normalized[k]=items.map(r=>{
      const result=dbRow(r);
      if(r.imagePath&&['products','creatives'].includes(k)){
        result.imagePath=r.imagePath;
        result.imageKey=createHash('sha256').update(r.imagePath).digest('hex');
      }
      return result;
    });
  }
  return {meta,rows:normalized};
}
module.exports=collect;
