import assert from 'node:assert/strict';
import {createReadStream, statSync} from 'node:fs';
import {createHash} from 'node:crypto';
const {GITHUB_REPOSITORY:repo,GITHUB_RUN_ID:run,GITHUB_RUN_ATTEMPT:attempt,GITHUB_SHA:sha,GH_TOKEN:token,VERSION:v}=process.env;
assert.equal(repo,'luocheng526/zhenxuan-desktop');
assert.match(v,/^0\.3\.(0|[1-9]\d{0,4})$/);
assert.ok(Number(v.split('.')[2])<=65535);
const win=process.platform==='win32';
assert.ok(win||process.platform==='darwin');
const platform=win?'win':'mac';
const files=win?['ZhenxuanFuture-'+v+'-win-x64.exe','ZhenxuanFuture-Setup-'+v+'-win-x64.exe']:['ZhenxuanFuture-'+v+'-mac-universal.dmg'];
const tag=['stage',run,attempt,platform,v].join('-');
const headers={Authorization:'Bearer '+token,'User-Agent':'desktop-packager',Accept:'application/vnd.github+json'};
async function post(url,opts) {
  const r=await fetch(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(240000),...opts,headers:{...headers,...opts.headers}});
  if(r.status!==201) throw new Error('Draft upload: '+r.status);
  return r.json();
}
const draft=await post('https://api.github.com/repos/'+repo+'/releases',{headers:{'Content-Type':'application/json'},body:JSON.stringify({tag_name:tag,target_commitish:sha,draft:true,make_latest:'false',name:tag})});
assert.ok(draft.draft&&Number.isSafeInteger(draft.id));
const assets=[];
for(const name of files.flatMap(n=>[n,n+'.blockmap']).concat(win?['desktop-update.json']:[])){
  const filename='dist/'+name, size=statSync(filename).size;
  const hash=createHash('sha256');
  for await(const data of createReadStream(filename))hash.update(data);
  const digest='sha256:'+hash.digest('hex');
  const meta=await post('https://uploads.github.com/repos/'+repo+'/releases/'+draft.id+'/assets?name='+encodeURIComponent(name),{
    headers:{'Content-Type':'application/octet-stream','Content-Length':String(size)},body:createReadStream(filename),duplex:'half'});
  assert.ok(meta.state==='uploaded'&&meta.digest===digest&&meta.size===size);
  assets.push({id:meta.id,name,digest,size});
}
console.log('ZX_BUILD_RECEIPT '+JSON.stringify({tag,sha,id:draft.id,assets}));
