// Local timer only. The site release stream is independent of native updates.
const interval = 12 * 60 * 60 * 1000;
function updateSchedule({ updater, idle, blocked, now = Date.now, smoke = false }) {
  let due = 0, active = false, online = false;
  async function tick(manual = false) {
    const state = updater.snapshot();
    if (blocked() || active || updater.pending || ['installing','downloading'].includes(state.status)) return state;
    if (!manual && (!online || state.status === 'ready')) return state;
    active = true;
    try {
      const retry = now() >= due;
      if (manual || retry) {
        const checked = await updater.check(true);
        due = now() + (checked.status === 'error' ? 30 * 60000 : interval);
      }
      const current = updater.snapshot();
      if (!blocked() && online && (smoke || (!manual && idle())) &&
          ((current.status === 'available' && !current.message) ||
           (current.status === 'error' && current.phase === 'download' && current.resumable && retry))) {
        due = now() + interval;
        void updater.download();
      }
      return updater.snapshot();
    } finally { active = false; }
  }
  function session(present) {
    if (present === online) return;
    online = present;
    if (!present) {
      updater.pause();
      updater.feedTag = null;
      return;
    }
    if (updater.snapshot().status === 'error') due = 0;
    return tick();
  }
  return { tick, session };
}
module.exports = { updateSchedule };
