'use strict';
const {DatabaseSync}=require('node:sqlite');
const path=require('node:path'),fs=require('node:fs'),crypto=require('node:crypto');
const {checkedFile,measures,imagePath}=require('../jd-ad-pilot/jd-reader.cjs');
const {dbRow}=require('../jd-ad-pilot/pilot.cjs');
const date=/^\d{4}-\d\d-\d\d$/,valid=x=>/^\d{1,24}$/.test(String(x));
const metrics=['cost','sales','orders','clicks','impressions','carts'];
function readDb(data,file,run){
  const name=checkedFile(path.join(data,file+'.db'));
  for(const ext of ['-wal','-shm','-journal'])if(fs.existsSync(name+ext))checkedFile(name+ext);
  const db=new DatabaseSync(name,{readOnly:true,allowExtension:false});
  try{
    db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=600; BEGIN');
    const get=db.prepare("SELECT value FROM settings WHERE key=?");
    run(key=>JSON.parse(get.get(key)?.value??'null'),pattern=>db.prepare("SELECT key FROM settings WHERE key GLOB ? ORDER BY key DESC").all(pattern).map(x=>x.key));
  }finally{db.close();}
}
function history(meta,source,rows){
  const {day,shopId,distribution}=meta,{data,mainId,shopName}=source;
  const days={},refs=[],lookup=new Map(),pics={},names=new Map(rows.jzt.map(a=>[a.accountId,a.name]));
  const bound=o=>o&&String(o.shop_id)===shopId&&String(o.main_id)===mainId&&o.shop_name===shopName;
  function add(bucket,aid,channel,type,item,values,compact=false){
    aid=String(aid);
    const product=type==='sku',key=product?'skuId':'planId',id=type==='account'?'':String(item.id);
    if(!names.has(aid)||(id&&!valid(id)))return;
    const sig=[aid,channel,type,id].join('/');
    if(!lookup.has(sig)){
      const ref={accountId:aid,channel};
      if(id){ref[key]=id;ref.name=String(item.name||id).slice(0,256);}
      lookup.set(sig,refs.length);refs.push(ref);
    }
    if(product&&!pics[id]){
      const pic=imagePath(item.image_url||item.miaoshou_image_url);
      if(pic)pics[id]={imagePath:pic,imageKey:crypto.createHash('sha256').update(pic).digest('hex')};
    }
    const r=compact?values:dbRow(measures(values));
    bucket.push([lookup.get(sig),...metrics.map(k=>r[k]??null)]);
  }
  readDb(data,'monitor',(get,keys)=>{
    const totals=get('shop_overview_v1');
    if(String(totals.main_id)!==mainId)throw Error('HISTORY_SHOP');
    for(const [d,record] of Object.entries(totals.days)){
      if(!date.test(d)||d>=day)continue;
      const item=days[d]={};
      for(const k of ['cost','sales']){
        const v=record[k];
        if(v?.day===d&&v.vendor_id===totals.vendor_id&&v.complete_day===true&&Number.isFinite(v.value)&&
          (k==='cost'?v.source==='jzt':['jdm_sz_history','jdm'].includes(v.source)))item[k]=Math.round(v.value*100);
      }
    }
    for(const key of keys('daily:????-??-??')){
      const d=key.slice(-10);if(d>=day||!date.test(d))continue;
      const o=get(key);if(o.day!==d||o.report_source!=='miaoshou'||o.retrieved_at?.slice(0,10)<=d||
        !o.accounts?.length||!o.accounts.every(r=>names.get(String(r.account_id))===r.name))continue;
      const dest=days[d]??={};dest.raw=[];dest.rawPlans=[];
      const ids=new Set(o.accounts.map(a=>String(a.account_id)));
      for(const a of o.accounts)add(dest.raw,a.account_id,null,'account',a,a.metrics);
      for(const r of o.plans||[])if(ids.has(String(r.accessTokenId)))add(dest.rawPlans,r.accessTokenId,null,'plan',{id:r.campaignId,name:r.campaignName},r);
      const hub=get('data_hub:sku:'+shopId+':'+d+':'+d);
      if(hub?.first_day===d&&hub.end_day===d&&hub.at?.slice(0,10)>=d){
        dest.rawSkuPartial=hub.at.slice(0,10)===d;
        dest.rawSku=[];
        for(const r of hub.rows)if(ids.has(String(r.account_id)))add(dest.rawSku,r.account_id,null,'sku',r,r);
      }
    }
  });
  readDb(data,'panel',(get,keys)=>{
    const snap=get('snapshot');
    if(!bound(snap)||snap.day!==day||snap.identity_verified!==true)throw Error('PANEL_BINDING');
    const accounts=new Map(snap.accounts.map(a=>[String(a.account_id),a]));
    const kinds={account:'acc',campaign:'plans',sku:'sku'};
    for(const k of keys('selected-history-v1:*:????-??-??')){
      const [,dimension,d]=k.split(':'),bucket=kinds[dimension];
      if(!bucket||!date.test(d)||d>=day)continue;
      const o=get(k);if(!bound(o))continue;
      const dest=days[d]??={};
      for(const [code,c] of Object.entries(o.cells||{})){
        const [aid,channel]=code.split('/'),a=accounts.get(aid),b=c.binding,live=a?.channel_reports?.[channel];
        if(!live||!b||aid!==b[0]||String(a.target_id)!==b[1]||a.name!==b[2]||live.source!==b[3]||
            !(Math.abs(live.channel_since-b[4])<0.001)||!(c.at?.slice(0,10)>d)||!c.payload)continue;
        const list=dest[bucket]??=[];
        if(dimension==='account')add(list,aid,channel,'account',a,c.payload);
        else for(const r of c.payload)if(String(r.account_id)===aid&&r.report_channel===channel)add(list,aid,channel,dimension==='sku'?'sku':'plan',r,r);
        dest[bucket+'N']=(dest[bucket+'N']||0)+1;
      }
    }
    const current=days[day]={};
    // Different workbench scopes can retain several versions of the same account/day.
    // Use a single latest report for each such account, never sum archived versions.
    const snapshots=new Map();
    for(const k of keys('operations:*')){
      const [,rangeFirst,rangeLast,dim]=k.split(':').slice(-4),kind=kinds[dim];
      if(!kind||rangeFirst!==rangeLast||rangeFirst>day||!days[rangeFirst])continue;
      const d=rangeFirst;
      if(d!==day&&!k.startsWith('operations:history:'))continue;
      const o=get(k);if(o.first!==d||o.last!==d||!o.rows||o.at?.slice(0,10)<d||d!==day&&o.at?.slice(0,10)===d)continue;
      if(o.selected_dimensions&&(d!==day||dim==='account'||!o.rows.every(r=>accounts.get(String(r.account_id))?.name===r.account_name)))continue;
      const dest=days[d];
      if(o.selected_dimensions&&dest[kind+'N'])continue;
      const picked=new Map();
      for(const r of o.rows){
        const a=accounts.get(String(r.account_id));
        if(!a||a.name!==(dim==='account'?r.name:r.account_name))continue;
        const channel=r.report_channel||null;
        if(channel?!a.selected_channels?.includes(channel):o.selected_dimensions||a.selected_channels?.length)continue;
        if(dim==='account'&&String(r.target_id)!==String(a.target_id))continue;
        if(d!==day&&channel)continue;
        const scope=[d,kind,r.account_id,channel].join('/');
        if(!picked.has(scope))picked.set(scope,{at:o.at,items:[],dest,kind,channel,dim});
        picked.get(scope).items.push(r);
      }
      for(const [scope,v] of picked)if(!snapshots.has(scope)||snapshots.get(scope).at<v.at)snapshots.set(scope,v);
      if(o.selected_dimensions)dest[kind+'N']=o.coverage?.complete||0;
    }
    for(const {items,dest,kind,channel,dim} of snapshots.values()){
      for(const r of items)add(dest[kind]??=[],r.account_id,channel,dim==='account'?'account':dim==='sku'?'sku':'plan',r,r.dashboard_metrics||r);
    }
    current.cost=meta.jztShopCost?.fen??null;current.sales=meta.jdmShopSales?.fen??null;
    if(distribution&&distribution.at===(snap.accounts_at||snap.at)){
      current.acc=[];
      for(const r of distribution.accounts){
        const a=accounts.get(r.accountId),selected=a?.selected_channels||[];
        if(!a)continue;
        if(selected.length<=1)add(current.acc,r.accountId,selected[0]||null,'account',a,r,true);
        else for(const ch of selected){
          const v=a.channel_reports[ch];if(v?.state==='ready'&&v.first===day&&v.last===day)add(current.acc,r.accountId,ch,'account',a,v.metrics);
        }
        current.accN=(current.accN||0)+selected.length;
      }
    }
  });
  return {days,refs,pics};
}
module.exports=history;
