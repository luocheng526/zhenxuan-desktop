'use strict';
const {parentPort,workerData}=require('node:worker_threads');
const {gzipSync}=require('node:zlib');
async function prepare(){
  const {target,device}=workerData;
  const {shop,name,vendor}=target;
  const {meta,rows}=await require('./collect.cjs')(target);
  const raw=JSON.stringify({shop,name,vendor,device,meta,rows});
  if(Buffer.byteLength(raw)>22500000)throw Error('SIZE');
  const bytes=gzipSync(raw,{level:7});
  if(bytes.length>2900000)throw Error('SIZE');
  parentPort.postMessage({bytes});
}
prepare().catch(e=>{
  const code=e.code==='ENOENT'?'NO_DATABASE':(e.errcode===5||e.errcode===6)?'DB_BUSY':e.reason||e.message;
  const allowed=['NO_DATABASE','DB_BUSY','NO_SNAPSHOT','INVALID_PANEL','UNKNOWN_SCOPE','NOT_TODAY','SIZE','SHOP_NOT_FOUND','MERCHANT_MISMATCH','MULTIPLE_MATCHES','SOURCE_BINDING'];
  parentPort.postMessage({error:allowed.includes(code)?code:'NO_REPORT'});
});
