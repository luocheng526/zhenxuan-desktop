const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { gzipSync } = require('node:zlib');
const { UpdateService } = require('../update-service.cjs');
const { FEED_URL, releaseAssetUrl } = require('../update-policy.cjs');
const { differentialPlan, parseBlockMap } = require('../differential-update.cjs');

const makeHash = bytes => createHash('sha256').update(bytes).digest('hex');
const blockMap = blocks => gzipSync(JSON.stringify({version:'2',files:[{
  name:'file',offset:0,sizes:blocks.map(block=>block.length),
  checksums:blocks.map(block=>createHash('sha256').update(block).digest().subarray(0,18).toString('base64')),
}]}));
const size = 64 * 1024;
const oldVersion = '0.2.8', newVersion = '0.2.9';

async function withRelease(t, { corruptRange = false, baseMissing = false, installer = true, fault } = {}) {
  const cacheDir = await fs.mkdtemp(path.join(os.tmpdir(),'xm-delta-test-'));
  assert.equal(path.dirname(path.resolve(cacheDir)),path.resolve(os.tmpdir()));
  t.after(()=>fs.rm(cacheDir,{recursive:true,force:true}));
  const baseFile = path.join(cacheDir,'base.exe');
  const blocks = Array.from({length:8},(_,index)=>Buffer.alloc(size,index));
  blocks[0].write('MZ');
  if (!baseMissing) await fs.writeFile(baseFile,Buffer.concat(blocks));
  const changed = [...blocks];
  changed[4] = Buffer.alloc(size,42);
  const sourceMap = blockMap(blocks);
  const targetMap = blockMap(changed);
  const target = Buffer.concat(changed);
  const currentUrl = releaseAssetUrl(oldVersion,installer), nextUrl = releaseAssetUrl(newVersion,installer);
  const artifact = {size:target.length,sha256:makeHash(target),url:nextUrl,
    blockMap:{size:targetMap.length,sha256:makeHash(targetMap)}};
  const release = {schema:1,version:newVersion,notes:[],platforms:{
    'win32-x64':{...artifact,url:releaseAssetUrl(newVersion,false)},
    'win32-x64-setup':{...artifact,url:releaseAssetUrl(newVersion,true)},
  }};
  const requests = [];
  const update = new UpdateService({currentVersion:oldVersion,supported:true,installer,baseFile,cacheDir,
    fetch: async (url,options) => {
      if (url.startsWith(FEED_URL)) return Response.json(release);
      const range = options.headers?.Range;
      requests.push({url,range,credentials:options.credentials});
      if (url === currentUrl+'.blockmap') return new Response(sourceMap);
      if (url === nextUrl+'.blockmap') return new Response(targetMap);
      if (url === nextUrl && range) {
        const [start,end] = range.split('=')[1].split('-').map(Number);
        const bytes = Buffer.from(target.subarray(start,end+1));
        if (corruptRange) bytes[0] ^= 0xff;
        const headers = {'content-range':'bytes '+start+'-'+end+'/'+target.length};
        return fault?.(bytes, start, headers) || new Response(bytes,{status:206,headers});
      }
      if (url === nextUrl) return new Response(target);
      throw Error('Unexpected download '+url);
    },
  });
  return {update, requests, nextUrl, target};
}

for (const installer of [true,false]) {
  test('a differential download reuses the installed bytes for ' + (installer ? 'Setup' : 'portable'), async t => {
    const {update,requests,nextUrl,target} = await withRelease(t,{installer});
    await update.check();
    await update.download();
    assert.equal(update.state.status,'ready');
    assert.equal(update.state.downloadMode,'differential');
    assert.deepEqual(requests.filter(item=>item.url===nextUrl).map(item=>item.range),['bytes=262144-327679']);
    assert.ok(requests.every(item=>item.credentials==='omit'));
    assert.deepEqual(await fs.readFile((await update.verifiedPackage()).file),target);
  });
}

test('a corrupt differential result retries as a full verified download', async t => {
  const {update,requests,nextUrl,target} = await withRelease(t,{corruptRange:true});
  await update.check();
  await update.download();
  assert.equal(update.state.status,'ready');
  assert.equal(update.state.downloadMode,'full');
  assert.deepEqual(requests.filter(item=>item.url===nextUrl).map(item=>item.range),['bytes=262144-327679',undefined]);
  assert.deepEqual(await fs.readFile((await update.verifiedPackage()).file),target);
});

test('without a local base, the updater skips straight to the full package', async t => {
  const {update,requests,nextUrl} = await withRelease(t,{baseMissing:true});
  await update.check();
  await update.download();
  assert.equal(update.state.status,'ready');
  assert.deepEqual(requests.map(item=>item.url),[nextUrl]);
});

test('nearby changed blocks use one range request', () => {
  const blocks = ['A', 'B', 'C', 'D'].map((hash, i) => ({ hash, offset:i * 1024, size:1024 }));
  const next = blocks.map((block, i) => i % 2 ? block : {...block, hash:'changed-' + block.hash});
  const plan = differentialPlan(blocks, next);
  assert.equal(plan.requestCount, 1);
  assert.equal(plan.downloadBytes, 3072);
  assert.deepEqual(plan.steps, [{remote:true,offset:0,size:3072},{remote:false,offset:3072,size:1024}]);
});

test('failed range retries preserve the partially assembled file without starting a full download', async t => {
  let online = false;
  const rangeStart = 4 * size;
  const split = 16384;
  const {update,requests,nextUrl,target} = await withRelease(t, {fault(bytes, start, headers) {
    if (online) return;
    if (start === rangeStart) return new Response(bytes.subarray(0, split), {status:206,headers});
    return new Response(null, {status:503});
  }});
  await update.check();
  await update.download();
  assert.equal(update.state.status,'error');
  assert.equal(update.state.resumable,true);
  assert.equal(update.state.downloadMode,'differential');
  assert.equal(requests.filter(item => item.url === nextUrl).length,4);
  assert.ok(requests.filter(item => item.url === nextUrl).every(item => item.range));
  online = true;
  await update.download();
  assert.equal(update.state.status,'ready',update.state.message);
  assert.equal(requests.at(-1).range,'bytes=' + (rangeStart + split) + '-' + (rangeStart + size - 1));
  assert.deepEqual(await fs.readFile((await update.verifiedPackage()).file),target);
});

test('block maps have to account for the full package', () => {
  assert.throws(()=>parseBlockMap(blockMap([Buffer.alloc(size)]),size+1));
  assert.throws(()=>parseBlockMap(blockMap([Buffer.alloc(size)]),size-1));
});
