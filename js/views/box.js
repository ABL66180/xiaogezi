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

  const cards = items.map((it) => {
    const tags = (it.tags || []).slice(0, 4);
    return `<a class="item-card" href="#/item/${it.id}">
      ${stickerFor(it.category)}
      <span class="item-main">
        <span class="item-title"><b>${esc(it.name)}</b><i class="qty">${it.qty}${esc(it.unit)}</i></span>
        <small>${esc(it.category)}${it.note ? ` · ${esc(it.note)}` : ''}</small>
        ${tags.length ? `<span class="tags">${tags.map((t) => `<span># ${esc(t)}</span>`).join('')}</span>` : ''}
      </span>
      ${icon('chev', 'chev')}
    </a>`;
  }).join('');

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
        <img src="${blobUrl(photo.blob)}" alt="${esc(area.name)} · ${esc(photo.caption)}" draggable="false">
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
      ? `<div class="item-list">${cards}</div>`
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
    },
    cleanup() {},
  };
}
