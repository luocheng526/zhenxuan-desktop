const test = require('node:test');
const assert = require('node:assert/strict');
const { updateSchedule } = require('../update-schedule.cjs');
const { updateNotice } = require('../reminders.cjs');
function fixture() {
  const f = { clock:0, checks:0, downloads:0, pauses:0, idle:false, status:'current' };
  const updater = {
    snapshot: () => ({...f}),
    check: async () => { f.checks++; return {...f}; },
    download: () => { f.downloads++; f.status='downloading'; },
    pause: () => { f.pauses++; },
  };
  f.schedule = updateSchedule({ updater, idle:()=>f.idle, now:()=>f.clock, blocked:()=>false });
  return f;
}
test('renewals, resume and idle checks share one 12 hour budget, explicit checks bypass it', async () => {
  const f = fixture(), s = f.schedule;
  await s.tick(); assert.equal(f.checks,0);
  await s.session(true);
  for (let i=0;i<720;i++) { f.clock=i*60000; await s.session(true); await s.tick(); }
  assert.equal(f.checks,1);
  f.clock+=60000; await s.tick(); assert.equal(f.checks,2);
  await s.tick(true); assert.equal(f.checks,3);
  await s.session(false); f.clock*=3; await s.tick();
  assert.equal(f.checks,3); assert.equal(f.pauses,1);
});
test('idle preparation respects cancellation and leaves a pending or verified installer alone', async () => {
  const f=fixture(), s=f.schedule;
  f.status='available'; await s.session(true);
  assert.equal(f.downloads,0);
  f.idle=true; f.message='cancelled'; await s.tick();
  assert.equal(f.downloads,0);
  f.message=''; await s.tick(); assert.equal(f.downloads,1);
  f.clock=9e8; await s.tick(true); await s.tick();
  f.status='ready'; await s.tick();
  assert.equal(f.checks,1); assert.equal(f.downloads,1);
  assert.equal(updateNotice({status:'ready',currentVersion:'0.3.1953',update:{version:'0.3.1954'}}).version,'0.3.1954');
});
test('a failed feed is retried after 30 minutes, never on every timer tick',async()=>{
  const f=fixture(); f.status='error'; await f.schedule.session(true);
  f.clock=1799999; await f.schedule.tick(); assert.equal(f.checks,1);
  f.clock++; await f.schedule.tick(); assert.equal(f.checks,2);
});
