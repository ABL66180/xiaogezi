// 首页：搜索入口 + 提醒 + 分类筛选 + 储物区卡片墙
import { allData, groupBy, getCategories } from '../repo.js';
import { getMeta, setMeta } from '../db.js';
import { collectAlerts, expireList } from '../remind.js';
import { esc } from '../util.js';
import { icon, tabbar, photoImg } from '../ui.js';

const BUB_COLORS = ['var(--yellow)', 'var(--mint)', 'var(--pink)', 'var(--blue)', 'var(--lilac)', 'var(--coral)'];
const BACKUP_WEEK = 7 * 864e5;

export async function render(ctx) {
  const data = await allData();
  const categories = await getCategories();
  const demo = await getMeta('demo', false);
  const lastBackup = await getMeta('lastBackup', null);
  const cat = ctx.query.get('cat') || '';
  const now = Date.now();
  const photosByArea = groupBy(data.photos, 'areaId');
  const boxesByArea = groupBy(data.boxes, 'areaId');
  const itemsByBox = groupBy(data.items, 'boxId');

  const areas = data.areas.map((a) => {
    const photos = photosByArea.get(a.id) || [];
    const boxes = boxesByArea.get(a.id) || [];
    let itemCount = 0;
    const cats = new Set();
    for (const b of boxes) {
      for (const it of itemsByBox.get(b.id) || []) { itemCount++; cats.add(it.category); }
    }
    return { ...a, photos, boxes, itemCount, cats, cover: photos[0] || null };
  });
  const shown = cat ? areas.filter((a) => a.cats.has(cat)) : areas;
  const totalItems = areas.reduce((s, a) => s + a.itemCount, 0);

  const cards = shown.map((a, i) => {
    // 封面用 320px 缩略图（示例照片直接用 ./seed/ 小图），不用把整张 1280px 原图解到列表里
    const cover = photoImg(a.cover, { alt: `${a.name} 的照片` });
    return `
    <a class="area-card" href="#/area/${a.id}" data-area-card>
      <div class="area-thumb">
        ${cover || `<svg viewBox="0 0 400 280" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><use href="#illus-empty"></use></svg>`}
        <span class="count-bub" style="background:${BUB_COLORS[i % BUB_COLORS.length]}">${a.itemCount}</span>
      </div>
      <div class="area-meta">
        <b>${esc(a.name)}</b>
        <small>${a.boxes.length} 个格子 · ${a.itemCount} 件东西</small>
      </div>
    </a>`;
  }).join('');

  const addCard = `
    <a class="area-card add" href="#/new">
      <span class="add-plus">${icon('plus')}</span>
      <b>新建储物区</b>
      <small>拍一张柜子或抽屉</small>
    </a>`;

  let grid;
  if (!areas.length) {
    grid = `<div class="empty-box">
      <svg class="mini-mascot" viewBox="0 0 84 84" aria-hidden="true"><use href="#mascot"></use></svg>
      <b>还没有储物区</b>
      <small>拍一张柜子或抽屉的照片，在照片上框出格子，再把东西一件件放进去。以后找东西，搜一下就知道在哪一格。</small>
      <a class="btn coral" href="#/new">${icon('camera')}拍第一张照片</a>
    </div>`;
  } else if (cat && !shown.length) {
    grid = `<div class="empty-box">
      <svg class="mini-mascot" viewBox="0 0 84 84" aria-hidden="true"><use href="#mascot"></use></svg>
      <b>「${esc(cat)}」还没放进东西</b>
      <small>换个分类看看，或者把${esc(cat)}放进某个格子里。</small>
      <a class="btn" href="#/home">看全部储物区</a>
    </div>`;
  } else {
    grid = `<div class="area-grid">${cards}${cat ? '' : addCard}</div>`;
  }

  /* 到期 / 借出 / 补货提醒：有自己的数据时才显示；默认先列 4 条，多的可以点开看 */
  const exp = demo ? { rows: [], counts: { total: 0, expired: 0, soon: 0, later: 0 } } : expireList(data.items);
  const alerts = demo ? [] : collectAlerts(data.items);
  let alertsHTML = '';
  if (alerts.length) {
    const alertRow = (a) => `<a class="alert-row" href="#/item/${a.item.id}">
        <i class="alert-dot ${a.kind}"></i>
        <b>${esc(a.item.name)}</b>
        <span class="alert-tag ${a.kind}">${esc(a.label)}</span>
      </a>`;
    const top = alerts.slice(0, 4);
    const rest = alerts.slice(4);
    const expireLink = exp.counts.total ? `<a class="mini-link expire-link" href="#/expire">到期表 ›</a>` : '';
    alertsHTML = `<div class="alert-panel" id="homeAlerts">
      <div class="sec-title-row"><h3>该留意</h3><span class="alert-head-right"><span class="mini-count">${alerts.length} 件</span>${expireLink}</span></div>
      <div class="alert-list" id="alertList">${top.map(alertRow).join('')}</div>
      ${rest.length ? `<div class="alert-list alert-rest" id="alertRest" hidden>${rest.map(alertRow).join('')}</div>
      <button class="alert-more" type="button" data-alert-more data-n="${rest.length}">还有 ${rest.length} 件也要留意 ▾</button>` : ''}
    </div>`;
  }

  /* 没有任何提醒、但有填了到期日的东西（都在 30 天以后）时，也给一个进「到期表」的入口 */
  let expireEntry = '';
  if (!alerts.length && exp.counts.total) {
    const first = exp.rows[0];
    expireEntry = `<a class="expire-entry" id="expireEntry" href="#/expire">
      <span class="expire-entry-ico">${icon('cal', '')}</span>
      <span class="expire-entry-txt"><b>到期表</b><small>${exp.counts.total} 件填了到期日，最近一件${first.days === 0 ? '今天到期' : `还有 ${first.days} 天`}</small></span>
      <span class="mini-link">查看 ›</span>
    </a>`;
  }

  /* 首页提示条：示例 → 备份提醒（一天最多出现一次）→ 安装引导 */
  let tip = '';
  const backupOverdue = areas.length > 0 && !demo && (!lastBackup || now - lastBackup > BACKUP_WEEK);
  let showBackupNudge = false;
  if (backupOverdue) {
    const nudgeAt = await getMeta('backupNudgeAt', 0);
    if (now - (nudgeAt || 0) > 864e5) {
      showBackupNudge = true;
      try { await setMeta('backupNudgeAt', now); } catch (e) { /* ignore */ }
    }
  }
  if (demo) {
    tip = `<a class="home-tip" href="#/me" data-tip="demo">${icon('sparkle')}<span><b>这是示例柜子</b>，随便逛、随便改。想记录自己的东西，去「我的 → 清空所有数据」清掉就行。</span></a>`;
  } else if (showBackupNudge) {
    const days = lastBackup ? Math.floor((now - lastBackup) / 864e5) : null;
    tip = `<a class="home-tip backup-tip" href="#/me/backup" data-tip="backup">${icon('download')}<span>${days ? `<b>上次备份是 ${days} 天前</b>，换手机前记得导出一份。` : '<b>还没备份过</b>：数据只在手机里，点这里导出一份，换手机也不丢。'}</span></a>`;
  } else if (ctx.install.state().canPrompt) {
    tip = `<button class="home-tip" type="button" data-install>${icon('install')}<span><b>装到桌面</b>：点一下，以后就像 App 一样从桌面图标打开。</span></button>`;
  } else if (!ctx.install.state().installed && !ctx.install.state().canPrompt) {
    tip = `<button class="home-tip" type="button" data-install>${icon('install')}<span><b>把「小格子」装到桌面</b>：点这里看怎么像 App 一样打开。</span></button>`;
  }

  const html = `
  <section class="page tabbed s-home">
    <header class="home-top">
      <span class="logo-badge">${icon('box')}</span>
      <div class="logo-txt">
        <h2>小格子</h2>
        <small>把家里的东西，一格一格收好</small>
      </div>
      ${ctx.install.state().native ? '' : `<button class="icon-btn" type="button" data-install aria-label="装到桌面">${icon('install')}</button>`}
    </header>

    <a class="home-search search-pill" href="#/search" aria-label="搜索东西">
      ${icon('search')}<span>搜东西：名字或拼音首字母，比如 cd</span>
    </a>

    ${areas.length ? `<div class="chips-scroll home-chips" aria-label="按分类看储物区">
      <a class="chip ${!cat ? 'on' : ''}" href="#/home">全部</a>
      ${categories.map((c) => `<a class="chip ${cat === c ? 'on' : ''}" href="#/home?cat=${encodeURIComponent(c)}">${esc(c)}</a>`).join('')}
    </div>` : ''}

    ${alertsHTML}${expireEntry}

    <div class="sec-head">
      <h3>我的储物区 <em>${cat ? shown.length + '/' + areas.length : areas.length}</em></h3>
      <a class="mini-link" href="#/new">＋ 新建</a>
    </div>

    ${grid}

    ${areas.length ? `<div class="dots-hr"><i></i><span>共 ${totalItems} 件东西收在格子里</span><i></i></div>` : ''}
    ${tip}
    ${tabbar('home')}
  </section>`;

  return {
    html,
    title: '',
    mount(root) {
      root.querySelectorAll('[data-install]').forEach((b) => b.addEventListener('click', () => ctx.install.open()));
      const moreBtn = root.querySelector('[data-alert-more]');
      if (moreBtn) moreBtn.addEventListener('click', () => {
        const rest = root.querySelector('#alertRest');
        if (!rest) return;
        const open = rest.hidden;
        rest.hidden = !open;
        moreBtn.textContent = open ? '收起 ▴' : `还有 ${moreBtn.dataset.n} 件也要留意 ▾`;
      });
    },
  };
}
