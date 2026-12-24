(function () {
  'use strict';
  if (!window.XmDesktop || !document.querySelector('.xm-shell')) return;

  function showGreeting({ name, birthday, years }) {
    const anniversary = '入职' + years + '周年';
    const title = birthday && years ? '生日快乐，' + anniversary + '快乐！'
      : birthday ? '生日快乐！' : anniversary + '快乐！';
    const message = birthday && years
      ? '今天是你的生日，也是你加入甄选未来的纪念日。\n谢谢你一路相伴，愿新的一岁心愿都能实现。'
      : birthday
        ? '愿新的一岁，常有惊喜，时时欢喜。\n今天，记得把第一块蛋糕留给自己！'
        : '谢谢你和甄选未来一起走过这' + years + '年。\n愿接下来的日子，所做皆有收获，所想皆有回响。';

    const card = document.createElement('dialog');
    card.className = 'xd-greeting';
    card.dataset.occasion = birthday ? 'birthday' : 'anniversary';
    if (birthday && years) card.classList.add('xd-greeting-both');
    card.setAttribute('aria-labelledby', 'xd-greeting-title');
    card.innerHTML = `
      <div class="xd-greeting-art" aria-hidden="true">
        <div class="xd-greeting-balloon"></div><div class="xd-greeting-balloon"></div>
        <div class="xd-greeting-present"><i></i><i></i></div>
        <div class="xd-greeting-cake"><i></i><i></i><i></i></div>
      </div>
      <button class="xd-greeting-close" aria-label="关闭">×</button>
      <div class="xd-greeting-name"></div>
      <h2 id="xd-greeting-title"></h2>
      <p></p>
      <div class="xd-greeting-sign">甄选未来</div>
      <button class="xd-greeting-accept" autofocus>收下祝福</button>`;
    card.querySelector('.xd-greeting-name').textContent = name;
    card.querySelector('h2').textContent = title;
    card.querySelector('p').textContent = message;
    card.querySelectorAll('button').forEach(button => button.onclick = () => card.close());
    card.addEventListener('close', () => card.remove(), { once: true });
    document.body.append(card);
    card.showModal();
  }

  const date = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', dateStyle: 'short' });
  let checkedDay;
  let checking = false;
  async function checkGreeting() {
    if (document.hidden || checking || document.querySelector('dialog[open]')) return;
    const today = date.format(new Date());
    if (today === checkedDay) return;
    checking = true;
    try {
      const response = await fetch('/api/profile/greeting', {
        method: 'POST',
        headers: { 'X-XM-Desktop': '1' },
        signal: AbortSignal.timeout(10000)
      });
      if (response.status === 200) {
        const greeting = await response.json();
        if (greeting.birthday || greeting.years > 0) showGreeting(greeting);
      }
      if (response.ok || response.status === 404) checkedDay = today;
    } catch (error) {
      console.warn('Greeting request failed', error.name);
    } finally {
      checking = false;
    }
  }

  document.addEventListener('visibilitychange', checkGreeting);
  window.addEventListener('focus', checkGreeting);
  setInterval(checkGreeting, 60000);
  checkGreeting();
})();
