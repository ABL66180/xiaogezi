// 借出的东西：按人分组列出还没归还的物品，可以一键「已归还」（点错马上能撤销）
import { allData, returnLoan, undoReturnLoan } from '../repo.js';
import { openLoanOf, loanDays } from '../remind.js';
import { esc, catStyle, failTip } from '../util.js';
import { icon, toast } from '../ui.js';

const fmtDay = (ts) => {
  const d = new Date(ts || Date.now());
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getMonth() + 1}月${d.getDate()}日`;
};

export async function render(ctx) {
  const data = await allData();
  const boxMap = new Map(data.boxes.map((b) => [b.id, b]));
  const photoMap = new Map(data.photos.map((p) => [p.id, p]));
  const areaMap = new Map(data.areas.map((a) => [a.id, a]));

  const rows = [];
  for (const it of data.items) {
    const open = openLoanOf(it);
    if (!open) continue;
    const box = boxMap.get(it.boxId) || null;
    const photo = box ? photoMap.get(box.photoId) || null : null;
    const area = box ? areaMap.get(box.areaId) || null : null;
    rows.push({
      it,
      who: String(open.who || '').slice(0, 16),
      outAt: Number(open.outAt) || 0,
      days: loanDays(open),
      loc: area && photo && box ? `${area.name} › ${photo.caption} › ${box.name}` : '',
    });
  }
  rows.sort((a, b) => a.outAt - b.outAt || String(a.it.name || '').localeCompare(String(b.it.name || ''), 'zh'));

  const byWho = new Map();
  for (const r of rows) {
    if (!byWho.has(r.who)) byWho.set(r.who, []);
    byWho.get(r.who).push(r);
  }
  const groups = Array.from(byWho.entries())
    .map(([who, list]) => ({ who, list }))
    .sort((a, b) => b.list.length - a.list.length || a.who.localeCompare(b.who, 'zh'));
  const oldest = rows.reduce((m, r) => Math.max(m, r.days), 0);

  const groupHTML = groups.map((g) => {
    const items = g.list.map((r) => {
      const cs = catStyle(r.it.category);
      return `<div class="loan-item">
        <span class="trash-ico" style="background:${cs.bg}">${icon(cs.icon, '')}</span>
        <span class="trash-main">
          <b>${esc(r.it.name)}</b>
          <small>${esc(r.loc || '原来的格子已经不在了')}</small>
          <small class="loan-days">借出 ${r.days} 天 · ${esc(fmtDay(r.outAt))} 借出</small>
        </span>
        <span class="trash-acts">
          <button class="btn sm yellow" type="button" data-return="${esc(r.it.id)}">${icon('check', '')}已归还</button>
        </span>
      </div>`;
    }).join('');
    return `<div class="loan-group">
        <span class="loan-group-name">${icon('user', '')}${esc(g.who)}</span>
        <span class="loan-group-cnt">${g.list.length} 件</span>
      </div>
      <div class="trash-list">${items}</div>`;
  }).join('');

  const html = `
  <section class="page s-loans">
    <header class="topbar">
      <button class="icon-btn ghost" type="button" data-back aria-label="返回">${icon('back')}</button>
      <div class="topbar-title"><h2>借出的东西</h2><small>谁借走了什么，一眼看到</small></div>
      <span class="top-spacer"></span>
    </header>

    ${rows.length
      ? `<div class="trash-note">共 ${rows.length} 件东西借在外面${oldest >= 30 ? `，最久的一件已经借出 ${oldest} 天` : ''}。点了「已归还」会从列表里移走，点错了马上可以撤销；借出超过 30 天没还，首页也会提醒你。</div>
         <div id="loanList">${groupHTML}</div>
         <div class="me-foot">这里只列还没归还的；还过的记录留在各自物品页的借出历史里</div>`
      : `<div class="empty-box" style="margin-top:40px">
          <svg class="mini-mascot" viewBox="0 0 84 84" aria-hidden="true"><use href="#mascot"></use></svg>
          <b>没有借出去的东西</b>
          <small>东西借给朋友时，到那件东西的页面点「记一笔借出」；借出去的都会列在这里，还能看到借了几天。</small>
          <a class="btn coral" href="#/me">回「我的」</a>
        </div>`}
  </section>`;

  return {
    html,
    title: '借出的东西',
    mount(root) {
      const page = root.querySelector('.s-loans');
      if (!page) return;
      const nameOf = new Map(rows.map((r) => [r.it.id, r.it.name || '']));
      page.addEventListener('click', async (e) => {
        const t = e.target;
        if (t.closest('[data-back]')) { ctx.back('#/me'); return; }
        const btn = t.closest('[data-return]');
        if (!btn || btn.disabled) return;
        btn.disabled = true;
        const id = btn.dataset.return;
        const name = nameOf.get(id) || '这件东西';
        try {
          const r = await returnLoan(id);
          if (!r) { toast('这件东西已经不在借出状态了'); ctx.refresh(); return; }
          ctx.refresh();
          toast(`「${name}」已归还`, 'ok', {
            action: {
              label: '撤销',
              onClick: async () => {
                try {
                  const ok = await undoReturnLoan(id, r.loanId);
                  ctx.refresh();
                  if (ok) toast(`撤销了，还是借给 ${r.who}`, 'ok');
                  else toast('没撤销成，到物品页改一下吧');
                } catch (err) {
                  console.error(err);
                  toast('没撤销成，到物品页改一下吧');
                }
              },
            },
          });
        } catch (err) {
          btn.disabled = false;
          console.error(err);
          toast(failTip(err, '没记成，再试一次'));
        }
      });
    },
    cleanup() {},
  };
}
