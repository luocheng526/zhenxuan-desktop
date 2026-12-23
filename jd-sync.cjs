'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {Worker}=require('node:worker_threads');
const {randomUUID}=require('node:crypto');
const origin='https://zx.xingmaierp.cc';
const root=origin+'/api/data/jd-ads/';
const interval=300000;
const valid=s=>typeof s==='string'&&s.length>0&&s.length<=120&&!/[\x00-\x1f]/.test(s);
function allowed(t){
  return t?.enabled===true&&valid(t.account)&&valid(t.name)&&valid(t.shop)&&valid(t.vendor)&&valid(t.code)
    &&/^\d{1,24}$/.test(t.shop)&&/^\d{1,24}$/.test(t.vendor)&&/^[a-z0-9-]{1,32}$/.test(t.code);
}
function readReport(target,device,signal){
  return new Promise((resolve,reject)=>{
    const worker=new Worker(path.join(process.resourcesPath,'jd-reports','worker.cjs'),{workerData:{target,device}});
    // Let a cancelled reader finish its local cleanup. Its result is discarded.
    const cancel=()=>reject(Error('CANCEL'));
    const timeout=setTimeout(()=>{void worker.terminate();cancel();},60000);
    signal.addEventListener('abort',cancel,{once:true});
    worker.once('error',reject);
    worker.once('message',({bytes,error})=>bytes?resolve(Buffer.from(bytes)):reject(Error(error)));
    worker.once('exit',()=>{
      clearTimeout(timeout);
      signal.removeEventListener('abort',cancel);
      reject(Error('EXIT'));
    });
  });
}
function prefs(folder){
  const file=path.join(folder,'jd-sync.json');
  return {
    load(){
      if(!fs.existsSync(file))return {};
      const x=JSON.parse(fs.readFileSync(file,'utf8'));
      if(!/^[a-f0-9-]{36}$/.test(x.device))throw Error('INVALID_DEVICE');
      return x;
    },
    save(x){
      fs.writeFileSync(file+'.tmp',JSON.stringify(x),{mode:0o600});
      fs.renameSync(file+'.tmp',file);
    }
  };
}
const errors={
  401:'登录状态已失效，请重新登录',
  403:'提交未通过授权检查，请稍后重试',
  404:'回传服务暂不可用',
  503:'服务暂不可用，将自动重试',
  429:'上一份报表处理中，将自动重试',
  NETWORK:'网络暂时不可用，将自动重试',
  CANCEL:'读取超时，请刷新工作台后重试',
  INVALID_PANEL:'请刷新工作台经营概览的账号报表',
  NO_SNAPSHOT:'请刷新工作台今日账号报表',
  UNKNOWN_SCOPE:'工作台报表版本需要适配',
  NO_DATABASE:'请打开京东工作台并刷新店铺',
  DB_BUSY:'工作台正在写入报表，将自动重试',
  DEVICE:'本机回传设置无法读取',
  SHOP_NOT_FOUND:'未找到对应店铺，请打开京东工作台',
  NOT_TODAY:'请刷新工作台今日报表',
  SIZE:'报表过大，请联系管理员',
  MERCHANT_MISMATCH:'商家编号不符，已停止本次同步',
  MULTIPLE_MATCHES:'存在多份同名店铺，请核对',
  SOURCE_BINDING:'工作台尚未核实店铺身份',
  NO_REPORT:'等待工作台刷新报表',
  409:'已绑定其他设备或店铺',
  422:'报表较早，请刷新工作台',
  400:'报表核对未通过',
  413:'报表超过服务器限制'
};
function createSync({request,settings,confirm,changed,collect=readReport}){
  let job=null,timer,closed=false,target=null,enabled=false,status='',key='';
  let recheck=false;
  function announce(value){
    status=value;
    changed();
  }
  function clear(){
    target=null;enabled=false;key='';recheck=false;announce('');
  }
  function schedule(delay){
    clearTimeout(timer);
    if(!closed)timer=setTimeout(()=>void run(),delay);
  }
  function invalidate(){
    clearTimeout(timer);
    job?.abort();
    job=null;
  }
  async function run(){
    if(closed||job)return;
    clearTimeout(timer);
    const ctrl=new AbortController();job=ctrl;
    const signal=ctrl.signal;
    const send=(url,options)=>request(root+url,{cache:'no-store',credentials:'include',redirect:'error',
      ...options,signal:AbortSignal.any([signal,AbortSignal.timeout(30000)])});
    let retry=true,phase='access',state,config;
    // Only send bounded status codes for this authorized store. Never log
    // exceptions, local paths or report contents.
    async function reportStage(code){
      if(!enabled||signal.aborted||!state?.device||!config?.parts)return;
      try{
        const response=await send('desktop',{headers:{'X-JD-Device':state.device,'X-JD-Stage':code}});
        await response.body?.cancel();
      }catch{}
    }
    try{
      state=settings.load();
      const res=await send('desktop',{headers:state.device?{'X-JD-Device':state.device}:{}});
      if(signal.aborted)return;
      if([401,403,404].includes(res.status)){
        const previouslyAssigned=!!target||recheck;
        clear();
        retry=res.status!==403||previouslyAssigned;
        if(previouslyAssigned){
          recheck=true;
          announce('等待重新核对登录与店铺权限');
        }
        return;
      }
      if(res.status===409){clear();announce(errors[409]);return;}
      if(!res.ok)throw Error('NETWORK');
      config=await res.json();
      if(signal.aborted)return;
      if(!allowed(config)){clear();return;}
      target=config;recheck=false;
      key=JSON.stringify([config.account,config.shop,config.vendor,config.name]);
      if(state.key!==key){
        enabled=false;
        announce('等待首次确认');
        const choice=await confirm(config);
        if(signal.aborted||choice==null)return;
        Object.assign(state,{key,enabled:choice===true,device:state.device||randomUUID()});
        settings.save(state);
      }
      enabled=state.enabled===true;
      if(!enabled){announce('已暂停');retry=false;return;}
      phase='read';
      announce('核对报表中');
      const bytes=await collect(config,state.device,signal);
      if(signal.aborted)return;
      phase='send';
      announce('报表已读取，正在上传');
      let info;
      if(config.parts===1){
        if(!bytes.length||bytes.length>2900000)throw Error('SIZE');
        const size=48*1024,total=Math.ceil(bytes.length/size),batch=randomUUID();
        for(let index=0;index<total;index++){
          if(signal.aborted)return;
          const data=bytes.subarray(index*size,(index+1)*size).toString('base64');
          const reply=await send(config.code+'/parts',{method:'POST',
            headers:{Origin:origin,'Content-Type':'application/json','X-JD-Pilot':config.shop,'X-JD-Device':state.device},
            body:JSON.stringify({batch,index,total,data})});
          if(!reply.ok)throw Error(String(reply.status));
          info=await reply.json();
          if(!info.ok||info.next!==index+1)throw Error('NETWORK');
        }
      }else{
        const result=await send(config.code+'/send',{method:'POST',body:bytes,
          headers:{Origin:origin,'Content-Type':'application/octet-stream','X-JD-Pilot':config.shop}});
        if(!result.ok)throw Error(String(result.status));
        info=await result.json();
      }
      if(!Number.isInteger(info?.count)||info.count<1)throw Error('NETWORK');
      if(!signal.aborted&&info.ok)announce('上次成功 '+new Date().toLocaleTimeString('zh-CN',{hour12:false})+' · '+Number(info.count)+' 个账户');
      else if(!signal.aborted)throw Error('NETWORK');
    }catch(e){
      if(!signal.aborted&&target){
        const code=Object.hasOwn(errors,e.message)?e.message:phase==='read'?'NO_REPORT':'NETWORK';
        announce(errors[code]);
        if(phase!=='access')await reportStage((phase==='read'?'read-':'send-')+code);
      }
    }finally{
      if(job===ctrl){job=null;if(retry)schedule(interval);}
    }
  }
  function toggle(){
    if(!target)return;
    try{
      const x=settings.load();
      invalidate();
      if(enabled){
        settings.save({...x,key,enabled:false});
        enabled=false;announce('已暂停');
      }else{
        if(x.key===key)settings.save({...x,key:''});
        schedule(0);
      }
    }catch{announce('无法保存设置，请检查本机权限');}
  }
  return {
    run,toggle,
    menu(){
      if(!status)return [];
      const rows=[{label:'京东回传 · '+(target?target.name+' · ':'')+status,enabled:false}];
      if(recheck)rows.push({label:'重新核对回传权限',click:()=>void run()});
      if(target)rows.push({label:enabled?'暂停京东回传':'开启京东回传',click:toggle});
      if(enabled)rows.push({label:'立即回传',click:()=>void run()});
      return rows;
    },
    sessionChanged(){invalidate();clear();schedule(1200);},
    visible(){if(status==='等待首次确认')void run();},
    close(){closed=true;invalidate();}
  };
}
module.exports={createSync,prefs,allowed};
