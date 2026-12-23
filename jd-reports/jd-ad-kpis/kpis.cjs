'use strict';
function fen(v){
  if(v==null)return null;
  const m=/^(-?)(\d+)(?:\.(\d{1,2})0*)?$/.exec(String(v));
  if(!m)return null;
  const n=Number(m[1]+m[2]+(m[3]||'').padEnd(2,'0'));
  return Number.isSafeInteger(n)?n:null;
}
const stamp=(at,day)=>typeof at==='string'&&at.startsWith(day+'T')&&Number.isFinite(Date.parse(at));
function performance(meta,overview,jzt,now=Date.now()){
  const {day,jztShopCost:cost,jdmShopSales:sales}=meta;
  const saved=overview.days[day]||{},last=saved.display_roi;
  const errors=overview.errors_day&&overview.errors_day!==day?{}:overview.errors||{};
  const stale=(item,key)=>item?.fen==null||!stamp(item.at,day)||!!errors[key]||now<Date.parse(item.at)||now-Date.parse(item.at)>=600000;
  const costStale=stale(cost,'cost'),salesStale=stale(sales,'sales');
  const c=cost?.fen??null,s=sales?.fen??null;
  const usable=last?.day===day&&last.main_id===jzt.main_id&&last.shop_name===jzt.shop_name&&last.vendor_id===overview.vendor_id&&
    last.scope===saved.cost?.scope&&stamp(last.at,day)&&Number.isFinite(last.value)&&last.cost>0&&last.sales!=null&&Math.abs(last.value-last.sales/last.cost)<1e-8;
  const previous=(costStale||salesStale)&&!!usable;
  const roi=previous?last.value:!costStale&&!salesStale&&c>0&&s!=null?s/c:null;
  const feePercent=c!=null&&s>0&&stamp(cost.at,day)&&stamp(sales.at,day)?100*c/s:null;
  return {roi,feePercent,costStale,salesStale,previous,roiAt:previous?last.at:roi==null?null:[cost.at,sales.at].sort()[0]};
}
function balances(cash,cfg,jzt,day,now=Date.now()){
  const at=cash?.balances_at||cash?.accounts_at,age=now-Date.parse(at);
  const key=r=>JSON.stringify([String(r.account_id),String(r.target_id),r.name]);
  const checked=new Map(),rows=[];
  const maxAge=cfg?.max_age_seconds;
  const ok=cash?.source==='jzt'&&cash.identity_verified===true&&cash.day===day&&cash.shop_id===jzt.shop_id&&
    ['main_id','shop_name'].every(k=>cash[k]===jzt[k]&&cash[k]===cfg?.[k])&&cash.version===cfg?.version&&
    Number.isFinite(maxAge)&&maxAge>0&&stamp(at,day)&&age>=0&&Array.isArray(cash.accounts);
  if(ok&&age<maxAge*1000){
    const counts=field=>{
      const m=new Map();
      for(const a of cash.accounts){const k=String(a[field]);m.set(k,(m.get(k)||0)+1);}
      return m;
    };
    const ids=counts('account_id'),targets=counts('target_id');
    const known=new Set(jzt.accounts.map(key));
    for(const a of cash.accounts){
      const accountId=String(a.account_id),target=String(a.target_id);
      if(!a.name||!a.account_id||!a.target_id||ids.get(accountId)!==1||targets.get(target)!==1||!known.has(key(a)))continue;
      const value=fen(a.balance);
      if(value!=null){rows.push({accountId,fen:value});checked.set(key(a),value);}
    }
  }
  const snapshot={at:ok?at:null,maxAgeSeconds:ok?maxAge:null,rows};
  function panelBalance(s,a){
    if(s.directory_based===true||a.report_scope==='selected_channels'){
      return {balance:s.version===cfg?.version?checked.get(key(a))??null:null,balanceAt:snapshot.at};
    }
    const t=s.balances_at;
    return {balance:stamp(t,day)&&now>=Date.parse(t)&&now-Date.parse(t)<maxAge*1000?fen(a.balance):null,balanceAt:stamp(t,day)?t:null};
  }
  return {snapshot,panelBalance};
}
module.exports={balances,performance,fen};
