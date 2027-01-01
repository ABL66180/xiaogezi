// 首页：搜索入口 + 分类筛选 + 储物区卡片墙
import { allData, groupBy, getCategories } from '../repo.js';
import { getMeta } from '../db.js';
import { esc } from '../util.js';
import { icon, tabbar, blobUrl } from '../ui.js';

const BUB_COLORS = ['var(--yellow)', 'var(--mint)', 'var(--pink)', 'var(--blue)', 'var(--lilac)', 'var(--coral)'];

export async function render(ctx) {
  const data = await allData();
  const categories = await getCategories();
  const demo = await getMeta('demo', false);
  const lastBackup = await getMeta('lastBackup', null);
  const cat = ctx.query.get('cat') || '';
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

  const cards = shown.map((a, i) => `
    <a class="area-card" href="#/area/${a.id}" data-area-card>
      <div class="area-thumb">
        ${a.cover
          ? `<img src="${blobUrl(a.cover.blob)}" alt="${esc(a.name)} 的照片" draggable="false">`
          : `<svg viewBox="0 0 400 280" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><use href="#illus-empty"></use></svg>`}
        <span class="count-bub" style="background:${BUB_COLORS[i % BUB_COLORS.length]}">${a.itemCount}</span>
      </div>
      <div class="area-meta">
        <b>${esc(a.name)}</b>
        <small>${a.boxes.length} 个格子 · ${a.itemCount} 件东西</small>
      </div>
    </a>`).join('');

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

  let tip = '';
  if (demo) {
    tip = `<a class="home-tip" href="#/me" data-tip="demo">${icon('sparkle')}<span><b>这是示例柜子</b>，随便逛、随便改。想记录自己的东西，去「我的 → 清空所有数据」清掉就行。</span></a>`;
  } else if (ctx.install.state().canPrompt) {
    tip = `<button class="home-tip" type="button" data-install>${icon('install')}<span><b>装到桌面</b>：点一下，以后就像 App 一样从桌面图标打开。</span></button>`;
  } else if (!ctx.install.state().installed && !ctx.install.state().canPrompt) {
    tip = `<button class="home-tip" type="button" data-install>${icon('install')}<span><b>把「小格子」装到桌面</b>：点这里看怎么像 App 一样打开。</span></button>`;
  } else if (areas.length >= 1 && (!lastBackup || Date.now() - lastBackup > 7 * 864e5)) {
    const days = lastBackup ? Math.floor((Date.now() - lastBackup) / 864e5) : null;
    tip = `<a class="home-tip" href="#/me/backup">${icon('download')}<span>${days ? `上次备份是 ${days} 天前` : '还没备份过'}，换手机前记得导出一份。</span></a>`;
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
    },
  };
}
