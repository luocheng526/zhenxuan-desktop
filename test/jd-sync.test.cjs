const test = require('node:test');
const assert = require('node:assert/strict');
const { createSync, allowed } = require('../jd-sync.cjs');
const shop = {enabled:true,account:'test',shop:'100',vendor:'200',code:'pilot',name:'test-store'};
const ok = value => ({ok:true,status:200,json:async()=>value});
function fixture(t,overrides={}){
  let state={},read=0,asks=0;
  const sent=[];
  const sync=createSync({
    changed(){}, settings:{load:()=>({...state}),save:x=>{state=x;}},
    confirm:async()=>{asks++;return true;},
    collect:async()=>{read++;return Buffer.from('report');},
    request:async(url,opt)=>{
      if(!opt.body)return ok(shop);
      sent.push({url,opt});
      return ok({ok:true,count:1});
    },
    ...overrides
  });
  t.after(()=>sync.close());
  return {sync,sent,counts:()=>[asks,read,sent.length],state:()=>state};
}
test('Only server-assigned accounts reach a local report',async t=>{
  for(const status of [401,403,404,409,503]){
    const f=fixture(t,{request:async()=>({ok:false,status})});
    await f.sync.run();
    assert.deepEqual(f.counts(),[0,0,0]);
  }
  assert(!allowed({...shop,code:'../other'}));
  assert(!allowed({...shop,vendor:'bad'}));
});
test('Opt in once, use only company session and stop on pause',async t=>{
  const f=fixture(t);
  await f.sync.run();await f.sync.run();
  assert.deepEqual(f.counts(),[1,2,2]);
  const {url,opt}=f.sent[0];
  assert.equal(url,'https://zx.xingmaierp.cc/api/data/jd-ads/pilot/send');
  assert.equal(opt.credentials,'include');assert.equal(opt.redirect,'error');
  assert.equal(opt.headers['X-JD-Pilot'],shop.shop);
  assert.equal(f.state().device.length,36);
  f.sync.toggle();await f.sync.run();assert.deepEqual(f.counts(),[1,2,2]);
  f.sync.close();await f.sync.run();assert.deepEqual(f.counts(),[1,2,2]);
});
test('Dismissal, hidden window and missing authorization never start collection',async t=>{
  for(const result of [null,false]){
    const f=fixture(t,{confirm:async()=>result});
    await f.sync.run();assert.deepEqual(f.counts(),[0,0,0]);
  }
});
test('Session change, pause and quit cancel in-flight reports',async t=>{
  for(const action of ['sessionChanged','toggle','close']){
    let finish;
    const f=fixture(t,{collect:()=>new Promise(resolve=>{finish=resolve;})});
    const pending=f.sync.run();
    await new Promise(resolve=>setImmediate(resolve));
    await f.sync.run();
    f.sync[action]();
    finish(Buffer.from('stale'));await pending;
    assert.equal(f.sent.length,0);
  }
});
