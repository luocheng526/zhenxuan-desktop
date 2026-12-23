'use strict';
const {DatabaseSync}=require('node:sqlite');
const fs=require('node:fs'), path=require('node:path');
const {createHash}=require('node:crypto');
const {normalize,checkedFile,id,measures,summary}=require('./jd-reader.cjs');
function ensure(ok,err){if(!ok)throw new Error(err);}
function money(x){
  if(x==null) return null;
  const m=/^(\d+)(?:\.(\d{1,2})0*)?$/.exec(String(x));
  ensure(m,'MONEY_FORMAT');
  const n=Number(m[1]+(m[2]||'').padEnd(2,'0'));
  ensure(Number.isSafeInteger(n),'MONEY_RANGE');return n;
}
function number(x){
  if(x==null) return null;
  ensure(/^\d+(\.0+)?$/.test(String(x))&&Number.isSafeInteger(+x),'COUNT_FORMAT');return +x;
}
const fields=['accountId','planId','creativeId','skuId','name','status','budget','cost','sales','orders','clicks','impressions','carts','observedAt'];
const metrics=fields.slice(7,13);
function dbRow(row){
  return Object.fromEntries(fields.map((k,i)=>[k,i<7||i===13?row[k]??null:i<9?money(row[k]):number(row[k])]));
}
function totals(arr){
  return [arr.length,arr.filter(r=>r.cost!=null).length,...metrics.map(k=>{
    const ns=arr.map(r=>r[k]).filter(x=>x!=null);
    return ns.length?ns.reduce((x,y)=>x+y,0):null;
  })];
}
function load(target){
  const continuous=true;
  const base=path.join(process.env.LOCALAPPDATA,'京东运营工作台','shops');
  const dirs=fs.readdirSync(base,{withFileTypes:true}).filter(r=>{
    if(!r.isDirectory()||r.isSymbolicLink())return false;
    try{
      const f=checkedFile(path.join(base,r.name,'data','shop.json'));
      return JSON.parse(fs.readFileSync(f,'utf8')).shop_name===target.name;
    }catch{return false;}
  });
  ensure(dirs.length===1,dirs.length?'MULTIPLE_MATCHES':'SHOP_NOT_FOUND');
  const data=path.join(base,dirs[0].name,'data');
  const shopId=id(JSON.parse(fs.readFileSync(checkedFile(path.join(data,'shop.json')),'utf8')).shop_id);
  const file=checkedFile(path.join(data,'monitor.db'));
  for(const ext of ['-wal','-shm','-journal'])if(fs.existsSync(file+ext))checkedFile(file+ext);
  const db=new DatabaseSync(file,{readOnly:true,allowExtension:false});
  let s,hub,jzt,overview,cash,cfg;
  try {
    db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=300; BEGIN');
    const get=db.prepare('SELECT value FROM settings WHERE key=?');
    const fetch=k=>JSON.parse(get.get(k)?.value??'null');
    s=fetch('snapshot');
    ensure(s&&Array.isArray(s.accounts),'NO_SNAPSHOT');
    ensure(s.day===new Date(Date.now()+28800000).toISOString().slice(0,10),'NOT_TODAY');
    hub=fetch('data_hub:sku:'+shopId+':'+s.day+':'+s.day);
    jzt=fetch('jzt_funding_observation');
    overview=fetch('shop_overview_v1');
    if(continuous){
      try{
        cash=fetch('jzt_verified_balances');
        const {main_id,shop_name,version,max_age_seconds}=fetch('funding_v2');
        cfg={main_id,shop_name,version,max_age_seconds};
      }catch{cash=null;}
    }
    db.exec('COMMIT');
  } finally {db.close();}
  ensure((hub || continuous) && jzt?.identity_verified===true && jzt.source==='jzt' && jzt.day===s.day &&
    id(jzt.shop_id)===shopId && overview?.main_id!=null && String(overview.main_id)===String(jzt.main_id),'SOURCE_BINDING');
  ensure(jzt.shop_name===target.name&&String(overview.vendor_id)===target.vendor,'MERCHANT_MISMATCH');
  const b=normalize(shopId,s,hub);
  const directory=jzt.accounts.map(r=>({accountId:id(r.account_id),name:typeof r.name==='string'?r.name.slice(0,256):null,
    observedAt:r.observed_at??null,...measures(r.dashboard_metrics||{})}));
  ensure(new Set(directory.map(r=>r.accountId)).size===directory.length,'ACCOUNT_DUPLICATE');
  const rows={accounts:b.accounts,plans:b.plans,creatives:b.creatives,products:b.products,jzt:directory};
  const raw={accounts:s.accounts.map(r=>r.metrics),plans:s.plans,creatives:s.ads.map(r=>r.retrievalType0||r),
    products:hub?.rows||[],jzt:jzt.accounts.map(r=>r.dashboard_metrics||{})};
  if(!rows.products) rows.products=[];
  const original=['cost','totalOrderSum','totalOrderCnt','clicks','impressions','totalCartCnt'];
  for(const [kind,list] of Object.entries(raw)){
    ensure(list.length===rows[kind].length,'COUNT');
    list.forEach((r,i)=>original.forEach((key,j)=>{
      const f=j<2?money:number;
      ensure(f(r[key])===f(rows[kind][i][metrics[j]]),'SOURCE_FIELD_'+kind+'_'+key);
    }));
  }
  const d=overview.days[s.day]||{};
  function shopMetric(m,source){
    if(!m && continuous)return null;
    ensure(m.source===source && m.day===s.day && m.vendor_id===overview.vendor_id,'OVERVIEW_MISMATCH');
    return {fen:money(m.value),at:m.at};
  }
  const meta={shopId,day:b.day,snapshotAt:b.snapshotAt,accountsAt:b.accountsAt,productAt:b.productAt,
    jztAt:jzt.accounts_at,scope:s.channel_scope,reportSource:s.report_source,skuScope:hub?.caliber??null,
    jztShopCost:shopMetric(d.cost,'jzt'),jdmShopSales:shopMetric(d.sales,'jdm'),extraPlansExcluded:b.additionalPlans};
  const localSource={data,mainId:String(jzt.main_id),shopName:jzt.shop_name};
  if(continuous){
    const {balances,performance}=require('../jd-ad-kpis/kpis.cjs');
    meta.shopPerformance=performance(meta,overview,jzt);
    const {snapshot,panelBalance}=balances(cash,cfg,jzt,meta.day);
    meta.balances=snapshot;
    localSource.panelBalance=panelBalance;
  }
  meta.batch=createHash('sha256').update(JSON.stringify({meta,rows})).digest('hex');
  return {meta,rows,coverage:summary(b),localSource};
}
module.exports={load,dbRow};
