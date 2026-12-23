'use strict';
const {DatabaseSync}=require('node:sqlite');
const fs=require('node:fs'),path=require('node:path');
const {id,checkedFile,measures}=require('../jd-ad-pilot/jd-reader.cjs');
const {dbRow}=require('../jd-ad-pilot/pilot.cjs');
const local=require('./local.cjs');
const channelNames={sitewide:'全店付费',site_wide_smart:'全站付费',kuaiche:'快车（关键词）',intelligent:'智能化（海投）'};
function must(ok){if(!ok)throw Error('INVALID_PANEL');}
function build(s,settings){
  const ids=new Set(s.accounts.map(r=>id(r.account_id)));
  must(ids.size===s.accounts.length&&ids.size>0);
  const membership=new Map(),missing=new Set(),conflicts=new Set();
  const groups=(settings||[]).map((g,i)=>{
    must(typeof g.name==='string'&&g.name.trim()&&g.name.length<=256&&Array.isArray(g.accounts));
    for(const value of g.accounts){
      const aid=id(value);
      if(!ids.has(aid)){missing.add(aid);continue;}
      if(membership.has(aid)){conflicts.add(aid);continue;}
      membership.set(aid,i);
    }
    return {name:g.name,index:i};
  });
  if(settings)groups.push({name:'未分组',index:-1});
  if(conflicts.size)groups.push({name:'重复归组',index:-2});
  const channels=Object.entries(channelNames).map(([key,name])=>({key,name,cost:null,count:0,verified:0}));
  function stamp(v){return typeof v==='string'&&v.startsWith(s.day+'T')&&Number.isFinite(Date.parse(v))?v:null;}
  let observedAt=null;
  const accounts=s.accounts.map(a=>{
    const accountId=id(a.account_id),selected=[...new Set(a.selected_channels||[])];
    const names=[];
    for(const key of selected){
      const c=channels.find(r=>r.key===key);
      must(c);c.count++;names.push(c.name);
      const r=a.channel_reports?.[key];
      const v=[r,r?.last_verified].find(x=>x&&x.channel===key&&x.first===s.day&&x.last===s.day&&x.state==='ready'&&stamp(x.observed_at));
      const cost=v&&dbRow(measures(v.metrics||{})).cost;
      if(cost!=null){
        c.cost=(c.cost||0)+cost;c.verified++;
        if(!observedAt||Date.parse(v.observed_at)<Date.parse(observedAt))observedAt=v.observed_at;
      }
    }
    return {...dbRow({accountId,name:String(a.name||accountId).slice(0,256),observedAt:stamp(a.observed_at),...measures(a.dashboard_metrics||{})}),
      group:!settings?null:conflicts.has(accountId)?-2:membership.get(accountId)??-1,channels:names};
  });
  return {at:stamp(s.accounts_at)||stamp(s.at),observedAt,groups,accounts,channels,missing:missing.size,conflicts:conflicts.size,configured:!!settings};
}
async function distribution(meta,{data,mainId,panelBalance}){
  const file=checkedFile(path.join(data,'panel.db'));
  for(const ext of ['-wal','-shm','-journal'])if(fs.existsSync(file+ext))checkedFile(file+ext);
  const db=new DatabaseSync(file,{readOnly:true,allowExtension:false});
  let s;
  try{
    db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=500');
    s=JSON.parse(db.prepare("SELECT value FROM settings WHERE key='snapshot'").get().value);
  }finally{db.close();}
  must(s.identity_verified===true&&s.day===meta.day&&String(s.shop_id)===meta.shopId&&String(s.main_id)===mainId);
  const shop=path.basename(path.dirname(data)),home=path.resolve(data,'../../..');
  let groups=null,alerts;
  try{
    const matches=(await local(home,shop,mainId)).filter(x=>x.parts[1]===shop&&String(x.parts[2])===mainId);
    if(matches.length===1)({groups,alerts}=matches[0]);
  }catch{}
  let result;
  try{result=build(s,groups);}catch(e){if(!groups)throw e;result=build(s,null);}
  if(panelBalance)result.accounts.forEach((r,i)=>Object.assign(r,panelBalance(s,s.accounts[i])));
  return {...result,...(alerts?{spuAlerts:alerts}:{})};
}
module.exports={distribution,build};
