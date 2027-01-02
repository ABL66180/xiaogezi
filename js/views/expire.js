// 到期表：所有填了到期日的物品，按到期时间从近到远排好
import { allData } from '../repo.js';
import { expireList, EXPIRE_SOON_DAYS } from '../remind.js';
import { icon } from '../ui.js';
import { attachExpireLoc, expireRowHTML } from '../expire-rows.js';

export async function render(ctx) {
  const data = await allData();
  const { rows, counts } = expireList(data.items);
  attachExpireLoc(rows, data);

  const groups = [
    { cls: 'expired', title: '已过期', n: counts.expired, hit: (d) => d < 0 },
    { cls: 'soon', title: `${EXPIRE_SOON_DAYS} 天内到期`, n: counts.soon, hit: (d) => d >= 0 && d <= EXPIRE_SOON_DAYS },
    { cls: 'later', title: '以后到期', n: counts.later, hit: (d) => d > EXPIRE_SOON_DAYS },
  ].map((g) => {
    const list = rows.filter((r) => g.hit(r.days));
    if (!list.length) return '';
    return `<div class="expire-group">
      <div class="expire-group-head"><span class="expire-dot ${g.cls}"></span><b>${g.title}</b><span class="expire-cnt">${g.n} 件</span></div>
      <div class="expire-list">${list.map(expireRowHTML).join('')}</div>
    </div>`;
  }).join('');

  const noteBits = [];
  if (counts.expired) noteBits.push(`${counts.expired} 件已经过期`);
  if (counts.soon) noteBits.push(`${counts.soon} 件 ${EXPIRE_SOON_DAYS} 天内到期`);
  if (counts.later) noteBits.push(`${counts.later} 件以后到期`);

  const html = `
  <section class="page s-expire">
    <header class="topbar">
      <button class="icon-btn ghost" type="button" data-back aria-label="返回">${icon('back')}</button>
      <div class="topbar-title"><h2>到期表</h2><small>填了到期日的，按时间从近到远排好</small></div>
      <span class="top-spacer"></span>
    </header>

    ${rows.length
      ? `<div class="trash-note expire-note">共 ${counts.total} 件填了到期日${noteBits.length ? `：${noteBits.join('，')}` : ''}。点一条可以打开那件东西。</div>
         <div class="expire-groups">${groups}</div>
         <div class="me-foot">到期日在物品页「到期与补货」里填；离到期 ${EXPIRE_SOON_DAYS} 天以内，首页「该留意」也会提醒你</div>`
      : `<div class="empty-box" style="margin-top:40px">
          <svg class="mini-mascot" viewBox="0 0 84 84" aria-hidden="true"><use href="#mascot"></use></svg>
          <b>还没有填到期日的东西</b>
          <small>在物品页的「到期与补货」里填上到期日（比如药品、调料、电池），这里就会按时间从近到远排好。</small>
          <a class="btn coral" href="#/home">回首页</a>
        </div>`}
  </section>`;

  return {
    html,
    title: '到期表',
    mount(root) {
      const page = root.querySelector('.s-expire');
      if (!page) return;
      page.addEventListener('click', (e) => {
        if (e.target.closest('[data-back]')) ctx.back('#/home');
      });
    },
    cleanup() {},
  };
}
