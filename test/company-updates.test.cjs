const test = require('node:test');
const assert = require('node:assert/strict');
const { companyUrl, companyFetch } = require('../company-updates.cjs');
const { FEED_URL, MAC_CHANNEL_URL, releaseAssetUrl, macManifestUrl } = require('../update-policy.cjs');
const base = 'https://zx.xingmaierp.cc/api/desktop-updates/';
const version = '0.3.1870';
test('company updates cover both platforms, installers and block maps', () => {
  assert.equal(companyUrl(FEED_URL),base+'feed.json');
  assert.equal(companyUrl(MAC_CHANNEL_URL),base+'mac-channel.json');
  assert.equal(companyUrl(macManifestUrl(version)),base+version+'/desktop-update-mac.json');
  for (const path of [releaseAssetUrl(version,false),releaseAssetUrl(version,true),releaseAssetUrl(version,false,true)]) {
    for (const ext of ['', '.blockmap', '?zx_retry=abc-123']) {
      assert.equal(companyUrl(path+ext), base+version+'/'+path.split('/').at(-1)+ext);
    }
  }
});
test('reject arbitrary URLs before accessing any company credentials', async () => {
  let called = false;
  const fetch = companyFetch({ cookies:{get(){called=true;return [];}} },()=>{called=true});
  const pkg=releaseAssetUrl(version,true);
  for (const path of [pkg.replace('github.com','example.org'),pkg+'?token=bad',pkg+'.js',pkg.replace(version,'0.3.999'),pkg+'#x','https://objects.githubusercontent.com/a']) {
    await assert.rejects(fetch(path));
  }
  assert.equal(called,false);
});
test('company fetch uses website session and rejects redirects on both transports', async () => {
  const website = {
    fetch(url,options) {
      assert.equal(url,base+'feed.json');
      assert.equal(options.credentials,'include');
      assert.equal(options.redirect,'error');
      assert.equal(options.headers.get('Authorization'),null);
      return new Response('{}');
    },
    cookies:{ get: async ({name,url}) => name==='mk_sid' && url.startsWith(base) ? [{value:'session'}]:[] }
  };
  await companyFetch(website)(FEED_URL,{headers:{Authorization:'invalid'}});
  await companyFetch(website,(url,options)=>{
    assert.ok(url.startsWith(base));
    assert.equal(options.headers.get('Cookie'),'mk_sid=session');
    assert.equal(options.headers.get('Range'),'bytes=3-8');
    assert.equal(options.redirect,'error');
    return new Response('abc');
  })(releaseAssetUrl(version,true),{headers:{Range:'bytes=3-8'}});
  website.cookies.get=async()=>[];
  assert.equal((await companyFetch(website,()=>assert.fail())(FEED_URL)).status,401);
});

const asset = 'https://release-assets.githubusercontent.com/release/asset?signature=fixture';
function ticket(url = asset) {
  return Response.json({url,size:3,sha256:'1'.repeat(64)});
}
test('Windows setup and macOS full files use a verified direct link without company credentials', async () => {
  for(const value of [releaseAssetUrl(version,true),releaseAssetUrl(version,false,true)]){
    let calls=0;
    const get=companyFetch({fetch:async(url,opts)=>{
      calls++;
      assert.equal(url,companyUrl(value)+'?direct=link');
      assert.equal(opts.credentials,'include');
      return ticket();
    }},undefined,async(url,opts)=>{
      calls++;
      assert.equal(url,asset);
      assert.equal(opts.credentials,'omit');
      assert.equal(opts.redirect,'error');
      assert.deepEqual(opts.headers,{'Accept-Encoding':'identity'});
      return new Response('abc',{headers:{'content-length':'3'}});
    });
    const response=await get(value,{headers:{Cookie:'ignored',Authorization:'also ignored'}});
    assert.equal(await response.text(),'abc');
    assert.equal(calls,2);
  }
});
test('denied tickets stay denied, failed handshakes and invalid links fall back without leaking cookies',async()=>{
  const value=releaseAssetUrl(version,true);
  for(const mode of ['badHost','offline','wrongSize','denied','range']){
    let direct=0,relay=0,links=0;
    const get=companyFetch({fetch: async url=>{
      if(!url.endsWith('direct=link')){relay++;return new Response('relay');}
      links++;
      if(mode==='denied')return new Response(null,{status:403});
      return ticket(mode==='badHost'?'https://objects.githubusercontent.com.example.org/asset':asset);
    }},undefined,async()=>{
      direct++;
      if(mode==='offline')throw Error('offline');
      return new Response('byte',{headers:{'content-length':'4'}});
    });
    const response=await get(value,mode==='range'?{headers:{Range:'bytes=0-3'}}:{});
    assert.equal(links,mode==='range'?0:1);
    assert.equal(direct,['offline','wrongSize'].includes(mode)?1:0);
    assert.equal(relay,mode==='denied'?0:1);
    assert.equal(response.status,mode==='denied'?403:200);
  }
});
test('user cancellation never starts a second download',async()=>{
  const c=new AbortController();
  let attempts=0;
  const get=companyFetch({fetch:async()=>{attempts++;return ticket();}},undefined,async()=>{
    c.abort(new Error('stop'));throw Error('offline');
  });
  await assert.rejects(get(releaseAssetUrl(version,true),{signal:c.signal}),/stop/);
  assert.equal(attempts,1);
});
