// 批量操作共用：底部批量条 + 「搬到哪一格 / 改成哪个分类」选择弹层（格子页、搜索页共用）
import { esc, boxColor } from './util.js';
import { icon, openSheet, closeSheet } from './ui.js';

export function bulkBarHTML({ count, total, allSelected }) {
  const off = count ? '' : ' disabled';
  return `<div class="bulk-info">
      <b>已选 ${count} / ${total} 件</b>
      <button type="button" class="mini-link" data-bulk-all>${allSelected ? '取消全选' : '全选'}</button>
    </div>
    <div class="bulk-acts">
      <button type="button" class="bulk-btn" data-bulk-move${off}>${icon('move', '')}移动</button>
      <button type="button" class="bulk-btn" data-bulk-cat${off}>${icon('tag', '')}分类</button>
      <button type="button" class="bulk-btn danger" data-bulk-del${off}>${icon('trash', '')}删掉</button>
    </div>`;
}

/* 选一个目标格子；没有可选格子或用户取消都返回 null（数据里没有别的格子时先由调用方提示） */
export function pickTargetBox(data, { excludeId = '', title = '搬到哪一格', desc = '选中的东西会搬到那个格子里，原来格子里的东西不动。' } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (done) return; done = true; closeSheet(); resolve(v); };
    const photoMap = new Map(data.photos.map((p) => [p.id, p]));
    const sections = data.areas.map((a) => {
      const bs = data.boxes.filter((b) => b.areaId === a.id && b.id !== excludeId);
      if (!bs.length) return '';
      return `<div class="f-label" style="margin:11px 0 6px"><b>${esc(a.name)}</b></div>
        <div class="box-rows">${bs.map((b) => {
          const ph = photoMap.get(b.photoId);
          return `<button type="button" class="box-row" data-pick-box="${esc(b.id)}">
            <i class="swatch" style="background:${boxColor(b.color).hex}"></i><b>${esc(b.name)}</b><span>${esc(ph ? ph.caption : '')}</span>
          </button>`;
        }).join('')}</div>`;
    }).join('');
    if (!sections) { resolve(null); return; }
    openSheet({
      title,
      body: `<p class="sheet-desc">${esc(desc)}</p>${sections}`,
      onMount(sheet) {
        sheet.querySelectorAll('[data-pick-box]').forEach((btn) => btn.addEventListener('click', () => finish(btn.dataset.pickBox)));
      },
      onClose() { if (!done) { done = true; resolve(null); } },
    });
  });
}

/* 选一个分类 */
export function pickCategory(cats, { title = '改成哪个分类', current = '' } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (done) return; done = true; closeSheet(); resolve(v); };
    openSheet({
      title,
      body: `<p class="sheet-desc">选中的东西都会改成这个分类。</p>
        <div class="cat-pick-grid">${(cats || []).map((c) => `<button type="button" class="chip${c === current ? ' on' : ''}" data-pick-cat="${esc(c)}">${esc(c)}</button>`).join('')}</div>`,
      onMount(sheet) {
        sheet.querySelectorAll('[data-pick-cat]').forEach((b) => b.addEventListener('click', () => finish(b.dataset.pickCat)));
      },
      onClose() { if (!done) { done = true; resolve(null); } },
    });
  });
}
