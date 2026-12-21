const byId = id => document.getElementById(id);
const buttons = [...document.querySelectorAll('button')];
const later = document.querySelector('footer [data-action="later"]');
const confirm = document.querySelector('[data-action="confirm"]');
const todayButton = document.querySelector('[data-action="today"]');
const card = document.querySelector('main');
const yuan = new Intl.NumberFormat('zh-CN', { style: 'currency', currency: 'CNY' });
const shortDate = value => value.slice(5).replace('-', '月') + '日';
const captureTime = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

function showQuote(container, quote) {
  const identity = document.createElement('span');
  const shop = document.createElement('span');
  shop.textContent = shop.title = quote.shop;
  identity.append(shop, 'SKU ' + quote.sku);
  const prices = document.createElement('strong');
  prices.textContent = quote.priceText;
  const time = document.createElement('time');
  time.dateTime = new Date(quote.capturedAt).toISOString();
  time.title = '北京时间';
  time.textContent = '采集时间 ' + captureTime.format(quote.capturedAt) +
    (quote.usedHistory ? ' · 沿用早前报价' : '');
  container.replaceChildren(identity, prices, time);
}

let visibleKey;
window.desktopReminder.onNotice(({ key, title, text, category, priority, count, button, update, version, today, animate, rebateAlert, quote }) => {
  if (visibleKey !== key) byId('status').textContent = '';
  visibleKey = key;
  card.classList.toggle('opens-product', category === '改价提醒');
  byId('title').textContent = title;
  document.body.dataset.kind = rebateAlert ? 'major' : update ? 'update' : category === '日报' ? 'daily' : category === '任务' ? 'task' : 'work';
  const taskPriority = document.body.dataset.kind === 'task' ? priority : '';
  if (taskPriority) document.body.dataset.priority = taskPriority;
  else delete document.body.dataset.priority;
  byId('priority').textContent = taskPriority || '';
  byId('priority').hidden = !taskPriority;
  byId('dismiss-update').hidden = !update;
  const message = byId('text');
  message.classList.toggle('price-quote', Boolean(quote));
  if (quote) showQuote(message, quote);
  else message.textContent = text;
  message.hidden = !quote && !text;
  byId('version').hidden = !version;
  byId('version').textContent = version ? 'v' + version : '';
  byId('category').textContent = category;
  byId('count').textContent = count > 1 ? '还有 ' + (count - 1) + ' 条提醒' : '';
  byId('open').textContent = button;
  confirm.hidden = !!update;
  later.hidden = !!update;
  todayButton.hidden = !today;
  byId('rebate-details').hidden = !rebateAlert;
  if (rebateAlert) {
    const { shopName, from, through, funds } = rebateAlert;
    byId('rebate-shop').textContent = shopName;
    byId('rebate-period').textContent = shortDate(from) + ' 至 ' + shortDate(through) + ' · 消耗 ¥0.00';
    byId('rebate-funds').replaceChildren(...funds.map(({ label, cents }) => {
      const metric = document.createElement('div');
      const term = document.createElement('dt');
      const value = document.createElement('dd');
      term.textContent = label;
      value.textContent = yuan.format(cents / 100);
      metric.append(term, value);
      return metric;
    }));
  }
  if (animate) {
    card.classList.add('is-entering');
    for (const animation of card.getAnimations({ subtree: true })) {
      animation.currentTime = 0;
      animation.play();
    }
  }
});
card.addEventListener('click', event => {
  if (card.classList.contains('opens-product') && !event.target.closest('button')) byId('open').click();
});
for (const button of buttons) {
  button.addEventListener('click', async () => {
    const key = visibleKey;
    buttons.forEach(element => { element.disabled = true; });
    try {
      if (!await window.desktopReminder.act(key, button.dataset.action)) {
        byId('status').textContent = '请重试';
      }
    } catch {
      byId('status').textContent = '请重试';
    } finally {
      buttons.forEach(element => { element.disabled = false; });
    }
  });
}
