// 格子详情：这个格子里放了什么（列表式）
import { allData } from '../repo.js';
import { esc } from '../util.js';
import { icon, stickerFor, coverBoxStyle, tabbar, blobUrl } from '../ui.js';

export async function render(ctx) {
  const boxId = ctx.seg[1] || '';
  const data = await allData();
  const box = data.boxes.find((b) => b.id === boxId) || null;
  const photo = box ? data.photos.find((p) => p.id === box.photoId) || null : null;
  const area = box ? data.areas.find((a) => a.id === box.areaId) || null : null;

  if (!box || !photo || !area) {
    return {
      html: `<section class="page">
        <header class="topbar">
          <a class="icon-btn ghost" href="#/home" aria-label="返回">${icon('back')}</a>
          <div class="topbar-title"><h2>格子</h2></div>
          <span class="top-spacer"></span>
        </header>
        <div class="empty-box">
          <svg class="mini-mascot" viewBox="0 0 84 84" aria-hidden="true"><use href="#mascot"></use></svg>
          <b>这个格子找不到了</b>
          <small>可能已经被删掉了，回首页重新找找吧。</small>
          <a class="btn coral" href="#/home">回首页</a>
        </div>
      </section>`,
      title: '找不到格子',
      mount() {},
      cleanup() {},
    };
  }

  const items = data.items.filter((i) => i.boxId === boxId);

  // 东西多的时候一次只画 30 件，底部「还有 N 件」继续加载，避免长列表卡顿
  const PAGE = 30;
  let shown = Math.min(PAGE, items.length);

  const cardHTML = (it) => {
    const tags = (it.tags || []).slice(0, 4);
    const holder = it.holder ? `借给 ${it.holder}` : '';
    const sub = [holder, it.category, it.note].filter(Boolean).join(' · ');
    const qtyText = it.qty > 0 ? `${it.qty}${it.unit}` : '用完';
    return `<a class="item-card" href="#/item/${it.id}">
      ${stickerFor(it.category)}
      <span class="item-main">
        <span class="item-title"><b>${esc(it.name)}</b><i class="qty${it.qty > 0 ? '' : ' zero'}">${esc(qtyText)}</i>${it.holder ? `<i class="qty lent">借出</i>` : ''}</span>
        <small>${esc(sub)}</small>
        ${tags.length ? `<span class="tags">${tags.map((t) => `<span># ${esc(t)}</span>`).join('')}</span>` : ''}
      </span>
      ${icon('chev', 'chev')}
    </a>`;
  };
  const listHTML = () => items.slice(0, shown).map(cardHTML).join('');
  const moreHTML = () => {
    const rest = items.length - shown;
    return rest > 0 ? `<button class="dashed-add more-btn" type="button" data-more>还有 ${rest} 件，点这里显示</button>` : '';
  };

  const hlStyle = coverBoxStyle(box, photo.width, photo.height, 64, 48);

  const html = `
  <section class="page tabbed s-list">
    <header class="topbar">
      <button class="icon-btn ghost" type="button" data-back aria-label="返回">${icon('back')}</button>
      <div class="topbar-title">
        <h2>${esc(box.name)}</h2>
        <small>${esc(area.name)} · ${esc(photo.caption)}</small>
      </div>
      <a class="icon-btn ghost" href="#/area/${area.id}?edit=1&box=${box.id}" aria-label="改这个格子" title="改这个格子">${icon('pencil')}</a>
    </header>

    <div class="loc-card">
      <span class="loc-thumb">
        <img src="${blobUrl(photo.blob)}" alt="${esc(area.name)} · ${esc(photo.caption)}" decoding="async" draggable="false">
        <i style="${hlStyle}"></i>
      </span>
      <div class="loc-info">
        <small>在 ${esc(area.name)} › ${esc(photo.caption)}</small>
        <b>${esc(box.name)}</b>
      </div>
      <span class="loc-count">${items.length} 件</span>
    </div>

    <div class="list-head">
      <b>这里放着</b>
      <span>${items.length ? `共 ${items.length} 件 · 按最近改的排` : '还空着'}</span>
    </div>

    ${items.length
      ? `<div class="item-list" id="itemList">${listHTML()}</div><div id="moreWrap">${moreHTML()}</div>`
      : `<div class="empty-box" style="margin-top:0">
          <svg class="mini-mascot" viewBox="0 0 84 84" aria-hidden="true"><use href="#mascot"></use></svg>
          <b>这个格子还空着</b>
          <small>把放在「${esc(box.name)}」的东西记下来，以后搜一下就知道在哪儿。</small>
        </div>`}

    <a class="dashed-add" href="#/item/new?box=${box.id}">${icon('plus')}往这个格子里放东西</a>
    ${tabbar('home')}
  </section>`;

  return {
    html,
    title: box.name,
    mount(root) {
      root.querySelector('[data-back]').addEventListener('click', () => ctx.back('#/home'));
      const listEl = root.querySelector('#itemList');
      const moreWrap = root.querySelector('#moreWrap');
      if (listEl && moreWrap) {
        moreWrap.addEventListener('click', (e) => {
          if (!e.target.closest('[data-more]')) return;
          shown = Math.min(items.length, shown + PAGE);
          listEl.innerHTML = listHTML();
          moreWrap.innerHTML = moreHTML();
        });
      }
    },
    cleanup() {},
  };
}
