// 到期表：所有填了到期日的物品，按到期时间从近到远排好
import { allData } from '../repo.js';
import { expireList, EXPIRE_SOON_DAYS } from '../remind.js';
import { esc } from '../util.js';
import { icon } from '../ui.js';

const parseYmd = (str) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(str || ''));
  return m ? { y: +m[1], mo: +m[2], d: +m[3] } : null;
};

export async function render(ctx) {
  const data = await allData();
  const { rows, counts } = expireList(data.items);
  const boxMap = new Map(data.boxes.map((b) => [b.id, b]));
  const photoMap = new Map(data.photos.map((p) => [p.id, p]));
  const areaMap = new Map(data.areas.map((a) => [a.id, a]));

  for (const r of rows) {
    const box = boxMap.get(r.item.boxId) || null;
    const photo = box ? photoMap.get(box.photoId) || null : null;
    const area = box ? areaMap.get(box.areaId) || null : null;
    r.loc = area && photo && box ? `${area.name} › ${photo.caption || '照片'} › ${box.name}` : '';
  }

  const clsOf = (days) => (days < 0 ? 'expired' : days <= EXPIRE_SOON_DAYS ? 'soon' : 'later');
  const rowHTML = (r) => {
    const cls = clsOf(r.days);
    const tag = r.days < 0 ? `已过期 ${-r.days} 天` : r.days === 0 ? '今天到期' : `还有 ${r.days} 天`;
    const ymd = parseYmd(r.date) || { mo: 0, d: 0 };
    return `<a class="expire-row" href="#/item/${esc(r.item.id)}">
      <span class="expire-day ${cls}"><b>${ymd.mo}月</b><i>${ymd.d}</i></span>
      <span class="trash-main">
        <b>${esc(r.item.name)}</b>
        <small>${esc(r.loc || '原来的格子已经不在了')}</small>
      </span>
      <span class="expire-tag ${cls}">${tag}</span>
      ${icon('chev', 'expire-go')}
    </a>`;
  };

  const groups = [
    { cls: 'expired', title: '已过期', n: counts.expired, hit: (d) => d < 0 },
    { cls: 'soon', title: `${EXPIRE_SOON_DAYS} 天内到期`, n: counts.soon, hit: (d) => d >= 0 && d <= EXPIRE_SOON_DAYS },
    { cls: 'later', title: '以后到期', n: counts.later, hit: (d) => d > EXPIRE_SOON_DAYS },
  ].map((g) => {
    const list = rows.filter((r) => g.hit(r.days));
    if (!list.length) return '';
    return `<div class="expire-group">
      <div class="expire-group-head"><span class="expire-dot ${g.cls}"></span><b>${g.title}</b><span class="expire-cnt">${g.n} 件</span></div>
      <div class="expire-list">${list.map(rowHTML).join('')}</div>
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
