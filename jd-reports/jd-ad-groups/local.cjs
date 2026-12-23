'use strict';
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {ClassicLevel}=require('classic-level');
// Read workbench group settings and the corresponding shop's SPU alert preferences on a short-lived copy.
// Opening the live directory with LevelDB would take a write lock.
async function local(home,shop,mainId) {
  const port=fs.readFileSync(path.join(home,'desktop-port'),'ascii').trim();
  if(!/^\d{1,5}$/.test(port))throw Error('PORT');
  const dir=path.join(home,'client-window','Default','Local Storage','leveldb');
  if(fs.realpathSync.native(dir).toLowerCase()!==path.resolve(dir).toLowerCase())throw Error('PATH');
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'zx-jd-groups-'));
  const db=new ClassicLevel(tmp,{createIfMissing:false,keyEncoding:'buffer',valueEncoding:'buffer'});
  try{
    const listing=()=>fs.readdirSync(dir).filter(f=>/^(?:CURRENT|MANIFEST-\d+|\d+\.(?:log|ldb|sst))$/.test(f)).sort();
    const files=listing();
    for(const f of files){
      const source=path.join(dir,f);
      if(!fs.lstatSync(source).isFile())throw Error('PATH');
      fs.copyFileSync(source,path.join(tmp,f));
    }
    if(files.join(',')!==listing().join(','))throw Error('CHANGED');
    await db.open();
    const result=[];
    const marker='jdops:overview-groups:v1:';
    const prefix=Buffer.from('_http://127.0.0.1:'+port+'\x00\x01'+marker);
    for await(const [key,value] of db.iterator({gte:prefix,lt:Buffer.concat([prefix,Buffer.from([255])])})){
      if(!key.subarray(0,prefix.length).equals(prefix))continue;
      const parts=JSON.parse(key.subarray(prefix.length).toString('utf8'));
      if(!Array.isArray(parts)||parts.length!==3||parts[1]!==shop||String(parts[2])!==mainId)continue;
      const groups=JSON.parse(value.subarray(1).toString(value[0]===0?'utf16le':'latin1'));
      if(!Array.isArray(groups))continue;
      const entry={parts,groups};
      try{
        const alertKey='jdops:overview-spu-alert-rules:'+JSON.stringify([parts[1],parts[2],parts[0]]);
        const raw=await db.get(Buffer.concat([prefix.subarray(0,prefix.length-marker.length),Buffer.from(alertKey)]));
        if(raw){
          const prefs=JSON.parse(raw.subarray(1).toString(raw[0]===0?'utf16le':'latin1'));
          const fields=['min','high','cvr','cpc','cost','orders','roi'];
          if(Number.isInteger(prefs.min)&&prefs.min>0&&prefs.high>=prefs.min&&fields.every(k=>prefs[k]==null||Number.isFinite(prefs[k])&&prefs[k]>=0)){
            entry.alerts={...Object.fromEntries(fields.map(k=>[k,prefs[k]??null])),match:prefs.match==='all'?'all':'any'};
          }
        }
      }catch{}
      result.push(entry);
    }
    return result;
  }finally{
    await db.close();
    if(path.dirname(tmp)===os.tmpdir()&&path.basename(tmp).startsWith('zx-jd-groups-'))fs.rmSync(tmp,{recursive:true,force:true,maxRetries:2});
  }
}
module.exports=local;
