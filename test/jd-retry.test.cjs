const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createSync}=require('../jd-sync.cjs');
const config={account:'demo',enabled:true,name:'test',shop:'100',vendor:'200',code:'pilot',parts:1};
const ok=payload=>({ok:true,status:200,json:async()=>payload});
for(const status of [401,403,413,503]){
  test('Keep pause and retry controls after upload '+status+' and recheck assignment',async t=>{
    let count=0,state={},attempts=0,failed=true,allowed=true,stage;
    const payload=Buffer.alloc(121000,1),received=[];
    const sync=createSync({changed(){},settings:{load:()=>state,save:x=>{state=x}},confirm:async()=>true,
      collect:async()=>{count++;return payload},
      request:async(url,{body,headers})=>{
        if(!body){
          if(headers['X-JD-Stage'])stage=headers['X-JD-Stage'];
          return allowed?ok(config):{status:403};
        }
        attempts++;
        assert.equal(headers['X-JD-Device'],state.device);
        assert.equal(headers['X-JD-Pilot'],config.shop);
        assert(url.endsWith('/pilot/parts'));
        assert(Buffer.byteLength(body)<98304);
        if(failed)return {status,ok:false};
        const part=JSON.parse(body);
        assert.equal(part.index,received.length);
        received.push(Buffer.from(part.data,'base64'));
        return ok({next:part.index+1,ok:true,count:part.index+1===part.total?1:undefined});
      }});
    t.after(()=>sync.close());
    await sync.run();assert.equal(stage,'send-'+status);
    assert(sync.menu().some(m=>m.label==='暂停京东回传'));
    assert(sync.menu().some(m=>m.label==='立即回传'));
    failed=false;await sync.run();
    assert.match(sync.menu()[0].label,/上次成功/);
    assert.deepEqual(Buffer.concat(received),payload);
    allowed=false;await sync.run();assert.equal(count,2);assert.equal(attempts,4);
    assert(!sync.menu().some(m=>m.label.includes(config.name)));
    sync.sessionChanged();assert.deepEqual(sync.menu(),[]);
  });
}
test('Local collection failures send only an allowed status code',async t=>{
  let stage;
  const s=createSync({changed(){},settings:{load:()=>({}),save(){}},confirm:async()=>true,
    request:async(url,opt)=>{assert(!opt.body);stage=opt.headers['X-JD-Stage'];return ok(config);},
    collect:async()=>{throw Error('untrusted report data')}});
  t.after(()=>s.close());await s.run();
  assert.equal(stage,'read-NO_REPORT');
  assert(s.menu().some(item=>item.label==='立即回传'));
});
