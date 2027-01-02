// 格子详情：这个格子里放了什么（列表式）；右上角「选择」进入批量模式：全选 / 移动 / 改分类 / 删掉（可撤销）
import { allData, deleteItems, moveItems, setItemsCategory, restoreDeleted, getCategories } from '../repo.js';
import { esc, failTip } from '../util.js';
import { icon, stickerFor, coverBoxStyle, tabbar, photoImg, toast, confirmSheet, busy } from '../ui.js';
import { bulkBarHTML, pickTargetBox, pickCategory } from '../bulk.js';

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
  let selecting = false;
  const sel = new Set();
  let root = null;

  const cardInner = (it, picking) => {
    const tags = (it.tags || []).slice(0, 4);
    const holder = it.holder ? `借给 ${it.holder}` : '';
    const sub = [holder, it.category, it.note].filter(Boolean).join(' · ');
    const qtyText = it.qty > 0 ? `${it.qty}${it.unit}` : '用完';
    return `${stickerFor(it.category)}
      <span class="item-main">
        <span class="item-title"><b>${esc(it.name)}</b><i class="qty${it.qty > 0 ? '' : ' zero'}">${esc(qtyText)}</i>${it.holder ? '<i class="qty lent">借出</i>' : ''}</span>
        <small>${esc(sub)}</small>
        ${tags.length ? `<span class="tags">${tags.map((t) => `<span># ${esc(t)}</span>`).join('')}</span>` : ''}
      </span>${picking ? `<span class="pick-dot${sel.has(it.id) ? ' on' : ''}">${icon('check', '')}</span>` : icon('chev', 'chev')}`;
  };
  const cardHTML = (it) => {
    if (!selecting) return `<a class="item-card" href="#/item/${it.id}">${cardInner(it, false)}</a>`;
    const on = sel.has(it.id);
    return `<button type="button" class="item-card selectable${on ? ' on' : ''}" data-pick="${esc(it.id)}" aria-pressed="${on ? 'true' : 'false'}">${cardInner(it, true)}</button>`;
  };
  const listHTML = () => items.slice(0, shown).map(cardHTML).join('');
  const moreHTML = () => {
    const rest = items.length - shown;
    return rest > 0 ? `<button class="dashed-add more-btn" type="button" data-more>还有 ${rest} 件，点这里显示</button>` : '';
  };

  const hlStyle = coverBoxStyle(box, photo.width, photo.height, 64, 48);
  const locImg = photoImg(photo, { alt: `${area.name} · ${photo.caption}`, lazy: false });

  const html = `
  <section class="page tabbed s-list" id="boxPage">
    <header class="topbar">
      <button class="icon-btn ghost" type="button" data-back aria-label="返回">${icon('back')}</button>
      <div class="topbar-title">
        <h2>${esc(box.name)}</h2>
        <small>${esc(area.name)} · ${esc(photo.caption)}</small>
      </div>
      <span class="top-acts">
        ${items.length ? '<button class="top-txt" type="button" data-bulk-toggle>选择</button>' : ''}
        <a class="icon-btn ghost" href="#/area/${area.id}?edit=1&box=${box.id}" aria-label="改这个格子" title="改这个格子">${icon('pencil')}</a>
      </span>
    </header>

    <div class="loc-card">
      <span class="loc-thumb">
        ${locImg || ''}
        <i style="${hlStyle}"></i>
      </span>
      <div class="loc-info">
        <small>在 ${esc(area.name)} › ${esc(photo.caption)}</small>
        <b>${esc(box.name)}</b>
      </div>
      <span class="loc-count">${items.length} 件</span>
    </div>

    <div class="list-head">
      <b>${selecting ? '勾选要一起处理的东西' : '这里放着'}</b>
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
    <div class="bulk-bar" id="bulkBar" hidden></div>
    ${tabbar('home')}
  </section>`;

  return {
    html,
    title: box.name,
    mount(el) {
      root = el;
      const page = el.querySelector('#boxPage');
      const listEl = el.querySelector('#itemList');
      const moreWrap = el.querySelector('#moreWrap');
      const bulkBar = el.querySelector('#bulkBar');

      const repaintList = () => {
        if (!listEl) return;
        listEl.innerHTML = listHTML();
        if (moreWrap) moreWrap.innerHTML = moreHTML();
      };
      const paintBulk = () => {
        page.classList.toggle('selecting', selecting);
        const toggle = el.querySelector('[data-bulk-toggle]');
        if (toggle) toggle.textContent = selecting ? '完成' : '选择';
        const headB = page.querySelector('.list-head b');
        if (headB) headB.textContent = selecting ? '勾选要一起处理的东西' : '这里放着';
        if (!bulkBar) return;
        if (!selecting) { bulkBar.hidden = true; bulkBar.innerHTML = ''; return; }
        bulkBar.hidden = false;
        bulkBar.innerHTML = bulkBarHTML({ count: sel.size, total: items.length, allSelected: items.length > 0 && sel.size === items.length });
      };
      const exitSelect = () => {
        selecting = false;
        sel.clear();
        repaintList();
        paintBulk();
      };
      const afterOp = () => { selecting = false; sel.clear(); ctx.refresh(); };

      const doMove = async () => {
        if (!sel.size) return;
        if (data.boxes.filter((b) => b.id !== box.id).length === 0) { toast('还没有别的格子，先去储物区再画一个吧'); return; }
        const ids = Array.from(sel);
        const targetId = await pickTargetBox(data, { excludeId: box.id, title: `把 ${ids.length} 件东西搬到哪一格` });
        if (!targetId) return;
        const target = data.boxes.find((b) => b.id === targetId);
        const done = busy('正在搬…');
        try {
          const moved = await moveItems(ids, targetId);
          done();
          afterOp();
          toast(moved ? `搬好了：${moved} 件 →「${target ? target.name : '新格子'}」` : '选中的东西已经在那个格子里了', 'ok');
        } catch (e) {
          done();
          console.error(e);
          toast(e && e.message ? e.message : '没搬成，再试一次');
        }
      };

      const doCategory = async () => {
        if (!sel.size) return;
        const ids = Array.from(sel);
        const cats = await getCategories();
        const cat = await pickCategory(cats, { title: `把 ${ids.length} 件东西改成哪个分类` });
        if (!cat) return;
        const done = busy('正在改分类…');
        try {
          const n = await setItemsCategory(ids, cat);
          done();
          afterOp();
          toast(n ? `改好了：${n} 件 →「${cat}」` : '选中的东西已经是这个分类了', 'ok');
        } catch (e) {
          done();
          console.error(e);
          toast(e && e.message ? e.message : '没改成，再试一次');
        }
      };

      const doDelete = async () => {
        if (!sel.size) return;
        const ids = Array.from(sel);
        const yes = await confirmSheet({
          title: `删掉选中的 ${ids.length} 件东西？`,
          message: `会从「${box.name}」里一起删掉。删掉后马上点「撤销」还能找回；7 天内也可以到「我的 → 最近删除」里恢复。`,
          okText: `删掉 ${ids.length} 件`, danger: true,
        });
        if (!yes) return;
        try {
          const snap = await deleteItems(ids);
          afterOp();
          toast(`已删掉 ${ids.length} 件东西`, '', {
            action: {
              label: '撤销',
              onClick: async () => {
                await restoreDeleted(snap);
                ctx.refresh();
                toast('找回来了', 'ok');
              },
            },
          });
        } catch (e) {
          console.error(e);
          toast(failTip(e, '没删成，再试一次'));
        }
      };

      // 事件绑在每次渲染新建的页面节上（不要绑在常驻的 #app 上，否则每次刷新都会叠加旧监听）
      page.addEventListener('click', (e) => {
        const t = e.target;
        if (t.closest('[data-back]')) {
          if (selecting) exitSelect();
          else ctx.back('#/home');
          return;
        }
        if (t.closest('[data-bulk-toggle]')) {
          selecting = !selecting;
          sel.clear();
          repaintList();
          paintBulk();
          return;
        }
        if (t.closest('[data-bulk-all]')) {
          if (sel.size === items.length) sel.clear();
          else items.forEach((it) => sel.add(it.id));
          repaintList();
          paintBulk();
          return;
        }
        if (t.closest('[data-bulk-move]')) { doMove(); return; }
        if (t.closest('[data-bulk-cat]')) { doCategory(); return; }
        if (t.closest('[data-bulk-del]')) { doDelete(); return; }
        if (t.closest('[data-more]')) {
          shown = Math.min(items.length, shown + PAGE);
          repaintList();
          return;
        }
        const pickEl = t.closest('[data-pick]');
        if (pickEl && selecting) {
          const id = pickEl.dataset.pick;
          if (sel.has(id)) sel.delete(id); else sel.add(id);
          const on = sel.has(id);
          pickEl.classList.toggle('on', on);
          pickEl.setAttribute('aria-pressed', on ? 'true' : 'false');
          const dot = pickEl.querySelector('.pick-dot');
          if (dot) dot.classList.toggle('on', on);
          paintBulk();
        }
      });
    },
    cleanup() {},
  };
}
