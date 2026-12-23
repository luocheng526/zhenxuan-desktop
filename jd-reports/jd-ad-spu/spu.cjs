'use strict';
const {DatabaseSync}=require('node:sqlite');
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {checkedFile,id,imagePath}=require('../jd-ad-pilot/jd-reader.cjs');
const metrics='cost impressions clicks CTR CPC CPM totalOrderCnt totalOrderSum totalCartCnt CVS totalCartRate CPA ROI directOrderCnt directOrderSum directCartCnt indirectOrderCnt indirectOrderSum indirectCartCnt'.split(' ');
function check(ok){if(!ok)throw Error('INVALID_SPU');}
function row(r){
  const out={name:String(r.name||'').slice(0,512)};
  for(const key of metrics){
    const x=r[key];
    check(x==null||typeof x==='number'&&Number.isFinite(x));
    out[key]=x??null;
  }
  return out;
}
function build(report,{day},{mainId,shopName}){
  const b=report?.binding,summary=report?.reports?.summary;
  check(report?.day===day&&Array.isArray(b)&&[3,4].includes(b.length)&&b[0]===mainId&&b[1]===shopName&&b.at(-1)==='spending');
  const stamp=t=>typeof t==='string'&&t.startsWith(day+'T')&&Number.isFinite(Date.parse(t));
  check(summary&&stamp(summary.at)&&Array.isArray(summary.rows));
  const seen=new Set();
  const rows=summary.rows.map(r=>{
    const spuId=r.id==null?null:id(r.id),skuId=r.sku_id==null?null:id(r.sku_id);
    check(!seen.has(spuId));seen.add(spuId);
    const pic=imagePath(r.image_url);
    const result={...row(r),spuId,skuId,imagePath:pic,imageKey:pic?crypto.createHash('sha256').update(pic).digest('hex'):null};
    const detail=spuId&&report.reports['spu:'+spuId];
    if(detail&&r.detail_id&&detail.detail_id===r.detail_id&&detail.detail_version===2&&stamp(detail.at)
        &&Array.isArray(detail.rows)&&Array.isArray(summary.targets)&&JSON.stringify(detail.targets)===JSON.stringify(summary.targets)){
      result.detail={at:detail.at,rows:detail.rows.map(row)};
    }
    return result;
  });
  return {at:summary.at,nextAt:stamp(summary.next_at)?summary.next_at:null,rows};
}
function read(meta,source){
  const file=checkedFile(path.join(source.data,'monitor.db'));
  for(const ext of ['-wal','-shm','-journal'])if(fs.existsSync(file+ext))checkedFile(file+ext);
  const db=new DatabaseSync(file,{readOnly:true,allowExtension:false});
  try{
    db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=500');
    const raw=db.prepare("SELECT value FROM settings WHERE key='desktop_jzt_spu_report'").get()?.value;
    return build(JSON.parse(raw||'null'),meta,source);
  }finally{db.close();}
}
module.exports={read,build,metrics};
