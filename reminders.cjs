const fs = require('node:fs');
const path = require('node:path');
const { hasMissedReleaseThreshold, newerVersion } = require('./update-policy.cjs');

const BASE = '/api/work/center';
const PRICE_NOTICE_FEED = '/api/stores/same-products/price-reminders/desktop';
const REBATE_NOTICE_FEED = '/api/stores/rebate-inactivity/desktop';
const POLL_MS = 15000;
const shopDate = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
});
const SNOOZE_MS = 30 * 60000;
const UPDATE_QUIET_KEY = 'update:quiet-until';
const taskPriorityRanks = new Map([['紧急', 4], ['高', 3], ['普通', 2], ['低', 1]]);
const priorityRank = item => taskPriorityRanks.get(item.priority) ?? taskPriorityRanks.get('普通');

function cleanText(value, length) {
  return typeof value === 'string' ? value.trim().slice(0, length) : '';
}

function workNotice(raw, origin) {
  if (!raw || raw.readAt || raw.deliveryStatus === 'cancelled') return null;
  const id = cleanText(raw.id, 120);
  const title = cleanText(raw.title, 120);
  if (!id || id !== raw.id || !title) return null;

  let url = new URL('/work', origin);
  try {
    const link = new URL(raw.url, origin);
    if (link.origin === origin && link.pathname === '/work' && !link.username && !link.password) url = link;
  } catch {}
  const daily = String(raw.reminderKind || raw.eventKind || '').startsWith('daily') || !!raw.workDate;
  const category = daily ? '日报' : raw.taskId ? '任务' : '工作提醒';
  // Older feeds include the priority as a structured field on new-task cards.
  const previousPriority = Array.isArray(raw.card?.fields)
    ? raw.card.fields.find(field => field?.label === '优先级')?.value : undefined;
  const priority = raw.priority ?? previousPriority;
  return {
    key: 'work:' + id, id, title, url: url.href,
    category,
    priority: category === '任务' && taskPriorityRanks.has(priority) ? priority : undefined,
    text: cleanText(raw.card?.summary, 300) || cleanText(raw.text, 300),
    button: cleanText(raw.button, 16) || '查看详情',
  };
}

function priceNotice(raw, origin) {
  const id = cleanText(raw?.id, 36);
  const group = cleanText(raw?.groupId, 36);
  const sku = cleanText(raw?.sku, 20);
  const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
  if (!uuid.test(id) || id !== raw.id || !uuid.test(group) || group !== raw.groupId ||
      !/^\d{5,20}$/.test(sku) || sku !== raw.sku) return null;
  const url = new URL('/stores', origin);
  url.search = new URLSearchParams({ group, sku }).toString();
  url.hash = 'same-product';
  const { shop, priceText, capturedAt, usedHistory } = raw.quote || {};
  const quote = Number.isSafeInteger(capturedAt) && capturedAt > 0 && capturedAt <= 8640000000000000 &&
    cleanText(priceText, 100) ? { sku, shop: cleanText(shop, 120), priceText: cleanText(priceText, 100),
      capturedAt, usedHistory: usedHistory === true } : undefined;
  return { key: 'price:' + id, id, priceReminder: true, url: url.href, quote,
    title: '商品需要改价', text: cleanText(raw.text, 300), category: '改价提醒', button: '去处理' };
}

function rebateNotice(raw, day, origin) {
  const shopId = cleanText(raw?.shopId, 80);
  const shopName = cleanText(raw?.shopName, 80);
  if (!/^[a-z0-9_-]+$/i.test(shopId) || !shopName || raw.day !== day || !/^\d{4}-\d{2}-\d{2}$/.test(day) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(raw.from) || !/^\d{4}-\d{2}-\d{2}$/.test(raw.through)) return null;
  const funds = ['redPacket', 'rebate'].filter(key => Number.isSafeInteger(raw.funds?.[key]) && raw.funds[key] > 0)
    .map(key => ({ label: key === 'redPacket' ? '红包余额' : '佣金余额', cents: raw.funds[key] }));
  if (!funds.length) return null;
  const url = new URL('/stores', origin);
  url.searchParams.set('rebateShop', shopId);
  url.hash = 'red-packet-commission';
  return { key: 'rebate-inactivity:' + shopId, day, url: url.href, category: '重大提醒',
    title: '连续 3 天未消耗', button: '查看店铺',
    rebateAlert: { shopName, from: raw.from, through: raw.through, funds } };
}

class Reminders {
  constructor({ origin, fetch, getSession, filename, onChange, now = Date.now }) {
    Object.assign(this, { origin, fetch, getSession, filename, onChange, now });
    this.scope = { session: null, account: null };
    this.items = new Map();
    this.current = null;
    this.updateCurrent = null;
    this.pending = null;
    this.timer = null;
    this.running = false;
    this.failedPolls = 0;
    this.registered = false;
    this.hasDesktopFeed = true;
    this.dispositions = {};
    try {
      const saved = JSON.parse(fs.readFileSync(filename, 'utf8'));
      if (saved && typeof saved === 'object' && !Array.isArray(saved)) this.dispositions = saved;
    } catch {}
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.poll().then(() => this.scheduleNext());
  }

  scheduleNext() {
    if (!this.running) return;
    const delay = POLL_MS * 2 ** Math.min(this.failedPolls, 2) + Math.round(Math.random() * 4000);
    this.timer = setTimeout(() => this.poll().then(() => this.scheduleNext()), delay);
  }

  stop() {
    this.running = false;
    clearTimeout(this.timer);
    this.scope = { session: null, account: null };
  }

  sessionChanged() {
    const scope = this.scope;
    void this.getSession().then(session => {
      if (this.scope !== scope) return;
      if (session !== scope.session) this.resetAccount(session, null);
      this.refreshSoon();
    }).catch(() => {});
  }

  refreshSoon() {
    if (this.pending) void this.pending.then(() => this.poll());
    else void this.poll();
  }

  resetAccount(session, account) {
    this.scope = { session, account };
    this.registered = false;
    for (const [key, item] of this.items) if (item.id || item.rebateAlert) this.items.delete(key);
    if (this.current?.id || this.current?.rebateAlert) this.current = null;
    this.render();
  }

  poll() {
    if (this.pending) return this.pending;
    this.pending = this.refresh().then(() => {
      this.failedPolls = 0;
    }, () => {
      this.failedPolls++;
      this.render();
    }).finally(() => {
      this.pending = null;
    });
    return this.pending;
  }

  async request(route, body) {
    return this.fetch(new URL(route, this.origin).href, {
      method: body ? 'POST' : 'GET', redirect: 'manual', credentials: 'include', cache: 'no-store',
      headers: body ? { 'content-type': 'application/json', 'x-xm-desktop': '1' } : { accept: 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(12000),
    });
  }

  async refresh() {
    const initial = this.scope;
    const session = await this.getSession();
    if (this.scope !== initial) return;
    if (session !== this.scope.session) this.resetAccount(session, null);
    if (!session) return this.render();

    const scope = this.scope;
    const results = await Promise.allSettled([this.refreshWork(scope), this.refreshPrice(scope), this.refreshRebates(scope)]);
    if (this.scope !== scope) return;
    await this.flushAcknowledgments(scope);
    const failed = results.find(result => result.status === 'rejected');
    if (failed) throw failed.reason;
  }

  setWorkAccount(scope, account) {
    if (scope.account === account) return;
    scope.account = account;
    this.registered = false;
    for (const [key, item] of this.items) if (item.id && !item.priceReminder) this.items.delete(key);
  }

  async refreshWork(scope) {
    let response = await this.request(BASE + '/notices/desktop');
    if (response.status === 404) {
      this.hasDesktopFeed = false;
      response = await this.request(BASE);
    } else if (response.ok) {
      this.hasDesktopFeed = true;
    }
    if (this.scope !== scope) return;
    if ([0, 301, 302, 303, 307, 308, 401, 403].includes(response.status)) {
      this.setWorkAccount(scope, null);
      this.render();
      return;
    }
    if (response.status === 429 || response.status >= 500) throw new Error('Reminder service unavailable');
    if (!response.ok || !response.headers.get('content-type')?.includes('json')) return;
    const payload = await response.json();
    if (this.scope !== scope || !payload.ok || !Array.isArray(payload.notices)) return;
    const account = String(payload.account ?? payload.me?.id ?? '');
    if (!account) return;
    this.setWorkAccount(scope, account);
    for (const raw of payload.notices) {
      const item = workNotice(raw, this.origin);
      if (item && !this.items.has(item.key)) this.items.set(item.key, { ...item, account });
    }
    this.render();
    if (this.hasDesktopFeed && !this.registered) {
      const activated = await this.request(BASE + '/notices/desktop', { account });
      if (this.scope === scope && activated.ok) this.registered = true;
    }
  }

  async refreshPrice(scope) {
    const response = await this.request(PRICE_NOTICE_FEED);
    if (this.scope !== scope) return;
    const unavailable = [0, 301, 302, 303, 307, 308, 401, 403, 404].includes(response.status);
    if (!unavailable && !response.ok) throw new Error('Price reminder service unavailable');
    const payload = unavailable || !response.headers.get('content-type')?.includes('json') ? null : await response.json();
    if (this.scope !== scope) return;
    const account = payload?.ok && Array.isArray(payload.notices) ? String(payload.account || '') : '';
    const notices = account ? payload.notices.map(raw => priceNotice(raw, this.origin)).filter(Boolean) : [];
    const keys = new Set(notices.map(item => item.key));
    for (const [key, item] of this.items) {
      if (item.priceReminder && (item.account !== account || !keys.has(key))) this.items.delete(key);
    }
    scope.priceAccount = account;
    for (const item of notices) this.items.set(item.key, { ...item, account });
    this.render();
  }

  async refreshRebates(scope) {
    const response = await this.request(REBATE_NOTICE_FEED);
    if (this.scope !== scope) return;
    const unavailable = [0, 301, 302, 303, 307, 308, 401, 403, 404].includes(response.status);
    if (!unavailable && !response.ok) throw new Error('Rebate reminder service unavailable');
    const payload = unavailable || !response.headers.get('content-type')?.includes('json') ? null : await response.json();
    if (this.scope !== scope) return;
    const account = payload?.ok && Array.isArray(payload.notices) ? cleanText(payload.account, 120) : '';
    for (const [key, item] of this.items) if (item.rebateAlert) this.items.delete(key);
    if (account) {
      for (const raw of payload.notices) {
        const item = rebateNotice(raw, payload.day, this.origin);
        if (item) this.items.set(item.key, { ...item, account });
      }
    }
    this.render();
  }

  dispositionKey(item) {
    return JSON.stringify([item.account || '', item.key]);
  }

  record(key, value) {
    const next = { ...this.dispositions };
    if (value) next[key] = value;
    else delete next[key];
    fs.mkdirSync(path.dirname(this.filename), { recursive: true });
    const temp = this.filename + '.tmp';
    fs.writeFileSync(temp, JSON.stringify(next), { mode: 0o600 });
    fs.renameSync(temp, this.filename);
    this.dispositions = next;
  }

  async flushAcknowledgments(scope) {
    const pending = Object.entries(this.dispositions).filter(([, value]) =>
      value.id && value.account === (value.priceReminder ? scope.priceAccount : scope.account));
    for (const [key, value] of pending.slice(0, 50)) {
      if (this.scope !== scope) return;
      const route = value.priceReminder ? PRICE_NOTICE_FEED + '/read' : BASE + '/notices/read';
      const result = await this.request(route, { id: value.id, account: value.account });
      if (this.scope !== scope) return;
      if (result.ok || result.status === 404) {
        this.items.delete(value.key);
        this.record(key, null);
      }
    }
    this.render();
  }

  offer(item) {
    if (item.update) {
      for (const [key, previous] of this.items) {
        if (previous.update && key !== item.key) this.items.delete(key);
      }
    }
    this.items.set(item.key, item);
    this.render();
  }

  clearRelease() {
    const release = [...this.items.values()].find(item => item.update);
    if (release && this.items.delete(release.key)) this.render();
  }

  defer(item, until) {
    const key = this.dispositionKey(item);
    const previous = this.disposition(item);
    if (previous?.dismissed) return;
    this.record(key, { until: Math.max(until, previous?.until || 0), day: item.day });
    this.offer(item);
  }

  disposition(item) {
    const choice = this.dispositions[this.dispositionKey(item)];
    return !item.rebateAlert || choice?.day === item.day ? choice : undefined;
  }

  render() {
    const now = this.now();
    const updatesMuted = this.dispositions[UPDATE_QUIET_KEY]?.until > now;
    const available = [...this.items.values()].filter(item => {
      if (item.rebateAlert && item.day !== shopDate.format(now)) return false;
      const choice = this.disposition(item);
      return !(item.update && updatesMuted) && !choice?.dismissed && !(choice?.until > now);
    });
    const work = available.filter(item => !item.update);
    const shown = work.find(item => item.key === this.current?.key);
    const major = (shown?.rebateAlert && shown) || work.find(item => item.rebateAlert);
    const first = work[0];
    // Choose the highest-priority pending task only when opening a new card.
    this.current = major || shown || (first?.category === '任务'
      ? work.reduce((best, item) =>
        item.category === '任务' && priorityRank(item) > priorityRank(best) ? item : best, first)
      : first || null);
    this.updateCurrent = available.find(item => item.update) || null;
    this.onChange(this.current, work.length, this.updateCurrent);
  }

  act(key, action) {
    const item = [this.current, this.updateCurrent].find(candidate => candidate?.key === key);
    if (!item || !['open', 'confirm', 'later', 'today'].includes(action)) return null;
    if (action === 'today') {
      if (!item.update || !item.today) return null;
      this.record(UPDATE_QUIET_KEY, { until: new Date(this.now()).setHours(24, 0, 0, 0) });
      this.render();
      return item;
    }
    if (action === 'later') {
      this.defer(item, this.now() + SNOOZE_MS);
      return item;
    }
    let choice = { dismissed: true, day: item.day };
    if (item.id) {
      choice = { ...choice, id: item.id, account: item.account, key: item.key,
        ...(item.priceReminder ? { priceReminder: true } : {}) };
    }
    this.record(this.dispositionKey(item), choice);
    this.items.delete(item.key);
    this.render();
    if (choice.id) this.refreshSoon();
    return item;
  }
}

function updateNotice(state) {
  const version = state.update?.version;
  if (!version || !['available', 'downloading', 'ready', 'error'].includes(state.status) ||
      (!(state.status === 'ready' && newerVersion(version, state.currentVersion)) &&
       !hasMissedReleaseThreshold(state.currentVersion, state.update))) return null;
  const title = state.status === 'error' ? '更新未完成' : state.status === 'ready' ? '新版已就绪' : '发现新版';
  // Acknowledging the reminder applies until the installed version changes.
  return { key: 'update:behind:' + state.currentVersion, category: '软件更新',
    title, version, text: '', button: '查看版本', update: true, today: true };
}

function reminderBounds(area, compact = false, bottomOffset = 0) {
  const width = Math.min(380, area.width);
  const height = Math.min(compact ? 116 : 166, area.height);
  return { width, height, x: Math.max(area.x, area.x + area.width - width - 16),
    y: Math.max(area.y, area.y + area.height - height - 16 - bottomOffset) };
}

function majorReminderBounds(area) {
  const width = Math.min(540, area.width);
  const height = Math.min(328, area.height);
  return { width, height, x: area.x + Math.floor((area.width - width) / 2),
    y: area.y + Math.floor((area.height - height) / 2) };
}

module.exports = { Reminders, majorReminderBounds, reminderBounds, updateNotice, workNotice };
