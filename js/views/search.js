// 搜索：名称模糊匹配 + 拼音首字母/全拼，可按分类、标签筛选，点结果定位到照片上的格子；支持批量选择（移动/改分类/删掉）
import { allData, getCategories, deleteItems, moveItems, setItemsCategory, restoreDeleted } from '../repo.js';
import { esc, debounce, failTip } from '../util.js';
import { icon, stickerFor, toast, confirmSheet, busy } from '../ui.js';
import { scoreName, markName } from '../search.js';
import { bulkBarHTML, pickTargetBox, pickCategory } from '../bulk.js';
import { loadRecent, pushRecent, clearRecent } from '../recent.js';

export async function render(ctx) {
  const data = await allData();
  const categories = await getCategories();
  const boxMap = new Map(data.boxes.map((b) => [b.id, b]));
  const photoMap = new Map(data.photos.map((p) => [p.id, p]));
  const areaMap = new Map(data.areas.map((a) => [a.id, a]));

  const rows = [];
  for (const it of data.items) {
    const box = boxMap.get(it.boxId);
    if (!box) continue;
    const photo = photoMap.get(box.photoId);
    const area = areaMap.get(box.areaId);
    if (!photo || !area) continue;
    rows.push({ item: it, box, photo, area });
  }

  const tagCount = new Map();
  for (const r of rows) for (const t of r.item.tags || []) tagCount.set(t, (tagCount.get(t) || 0) + 1);
  const tags = Array.from(tagCount.entries()).sort((a, b) => b[1] - a[1]).map(([t]) => t);

  const state = {
    q: (ctx.query.get('q') || '').trim(),
    cat: ctx.query.get('cat') || '',
    tag: ctx.query.get('tag') || '',
    selecting: false,
    sel: new Set(),
    total: 0,
    recent: loadRecent(),
  };

  let resultsEl = null;
  let bulkBarEl = null;
  let inputEl = null;
  let clearEl = null;
  let alive = true;
  let root = null;
  const PAGE = 30;
  let shownCount = PAGE;

  function compute() {
    const q = state.q.trim().toLowerCase();
    const list = [];
    for (const r of rows) {
      if (state.cat && r.item.category !== state.cat) continue;
      if (state.tag && !(r.item.tags || []).includes(state.tag)) continue;
      if (q) {
        const m = scoreName(r.item.name, q);
        if (!m) continue;
        list.push({ ...r, score: m.score, hi: m.hi });
      } else {
        list.push({ ...r, score: 0, hi: null });
      }
    }
    if (q) list.sort((a, b) => b.score - a.score || (b.item.updatedAt || 0) - (a.item.updatedAt || 0));
    else list.sort((a, b) => (b.item.updatedAt || b.item.createdAt || 0) - (a.item.updatedAt || a.item.createdAt || 0));
    return list;
  }

  function paintBulk() {
    if (!root) return;
    const page = root.querySelector('.s-search');
    if (page) page.classList.toggle('selecting', state.selecting);
    if (!bulkBarEl) return;
    if (!state.selecting) { bulkBarEl.hidden = true; bulkBarEl.innerHTML = ''; return; }
    bulkBarEl.hidden = false;
    bulkBarEl.innerHTML = bulkBarHTML({
      count: state.sel.size, total: state.total,
      allSelected: state.total > 0 && state.sel.size === state.total,
    });
  }

  function resultHTML() {
    const list = compute();
    state.total = list.length;
    const q = state.q.trim();
    const bulkToggle = (list.length || state.selecting)
      ? `<button type="button" class="top-txt" data-bulk-toggle>${state.selecting ? '完成' : '选择'}</button>` : '';
    const head = `<div class="result-head">
        <h3>${q ? `找到 <em>${list.length}</em> 件东西` : `全部 <em>${list.length}</em> 件东西`}</h3>
        <span class="head-right"><span class="scribble">${q ? `搜 “${esc(q.length > 10 ? q.slice(0, 10) + '…' : q)}”` : (state.cat || state.tag ? '已按条件筛选' : '按最近更新排')}</span>${bulkToggle}</span>
      </div>`;
    if (!rows.length) {
      return `${head}<div class="empty-box">
        <svg class="mini-mascot" viewBox="0 0 84 84" aria-hidden="true"><use href="#mascot"></use></svg>
        <b>格子里还什么都没有</b>
        <small>先去储物区，把东西一件件放进来，这里就能搜到啦。</small>
        <a class="btn coral" href="#/home">${icon('home')}回首页</a>
      </div>`;
    }
    if (!list.length) {
      return `${head}<div class="empty-box">
        <svg class="mini-mascot" viewBox="0 0 84 84" aria-hidden="true"><use href="#mascot"></use></svg>
        <b>没找到${q ? `「${esc(q.length > 12 ? q.slice(0, 12) + '…' : q)}」` : '符合条件的东西'}</b>
        <small>换个说法试试；也可以输拼音首字母，比如「充电器」搜 cdq 或 cd。</small>
        ${(state.cat || state.tag) ? '<button class="btn" type="button" data-reset-filter>清掉筛选项</button>' : ''}
      </div>`;
    }
    const visible = list.slice(0, shownCount);
    const cards = visible.map((r) => {
      const it = r.item;
      const holder = it.holder ? `借给 ${it.holder}` : '';
      const qtyText = it.qty > 0 ? `${it.qty}${it.unit}` : '用完';
      const sub = [holder, it.category, qtyText, it.note].filter(Boolean).join(' · ');
      const inner = `${stickerFor(it.category)}
        <span class="res-main">
          <span class="res-title"><b>${markName(it.name, r.hi, esc)}</b>${(it.tags || []).slice(0, 1).map((t) => `<span class="qty">${esc(t)}</span>`).join('')}</span>
          <small>${esc(sub)}</small>
          <span class="loc-line">${icon('pin', '')}<span>${esc(r.area.name)} › ${esc(r.photo.caption)} › ${esc(r.box.name)}</span></span>
        </span>`;
      if (state.selecting) {
        const on = state.sel.has(it.id);
        return `<button type="button" class="result-card selectable${on ? ' on' : ''}" data-pick="${esc(it.id)}" aria-pressed="${on ? 'true' : 'false'}">
          ${inner}
          <span class="pick-dot${on ? ' on' : ''}">${icon('check', '')}</span>
        </button>`;
      }
      return `<a class="result-card" href="#/area/${r.area.id}?photo=${r.photo.id}&hl=${r.box.id}">
        ${inner}
        <span class="go-btn">去看看${icon('arrow', '')}</span>
      </a>`;
    }).join('');
    const rest = list.length - visible.length;
    // 没有输入、没有筛选时，把「最近搜过」放在结果上方（一旦开始输入或筛选就隐藏，不打扰看结果）
    const recentHTML = (!q && !state.cat && !state.tag && !state.selecting && state.recent.length)
      ? `<div class="recent-box" id="recentBox">
          <div class="recent-head"><b>最近搜过</b><button class="mini-link" type="button" data-recent-clear>清空</button></div>
          <div class="recent-chips">${state.recent.map((w) => `<button class="chip" type="button" data-recent="${esc(w)}">${esc(w)}</button>`).join('')}</div>
        </div>`
      : '';
    return `${head}${recentHTML}<div class="result-list">${cards}</div>${rest > 0
      ? `<button class="dashed-add more-btn" type="button" data-more>还有 ${rest} 件，点这里显示</button>` : ''}`;
  }

  function updateResults(resetPage = true) {
    if (!resultsEl) return;
    if (resetPage) shownCount = PAGE;
    resultsEl.innerHTML = resultHTML();
    paintBulk();
    const reset = resultsEl.querySelector('[data-reset-filter]');
    if (reset) reset.addEventListener('click', () => {
      state.cat = ''; state.tag = ''; state.sel.clear();
      root.querySelectorAll('[data-cat]').forEach((b) => b.classList.toggle('on', b.dataset.cat === ''));
      root.querySelectorAll('[data-tag]').forEach((b) => b.classList.toggle('on', b.dataset.tag === ''));
      updateResults();
    });
  }

  const html = `
  <section class="page s-search">
    <div class="search-top">
      <label class="search-box">
        ${icon('search')}
        <input id="q" type="search" inputmode="search" enterkeyhint="search" autocomplete="off" autocapitalize="off" spellcheck="false"
          placeholder="搜东西，比如 充电器 / cd" value="${esc(state.q)}" aria-label="搜索东西的名字">
        <button class="search-clear" type="button" data-clear aria-label="清空搜索" ${state.q ? '' : 'hidden'}>${icon('x')}</button>
      </label>
      <button class="cancel-txt" type="button" data-cancel>取消</button>
    </div>

    <div class="chips-scroll" id="catChips" aria-label="按分类筛选">
      <button class="chip ${state.cat ? '' : 'on'}" type="button" data-cat="">全部分类</button>
      ${categories.map((c) => `<button class="chip ${state.cat === c ? 'on' : ''}" type="button" data-cat="${esc(c)}">${esc(c)}</button>`).join('')}
    </div>
    ${tags.length ? `<div class="chips-scroll" style="margin-top:6px" id="tagChips" aria-label="按标签筛选">
      <button class="chip ${state.tag ? '' : 'on'}" type="button" data-tag="">全部标签</button>
      ${tags.map((t) => `<button class="chip ${state.tag === t ? 'on' : ''}" type="button" data-tag="${esc(t)}"># ${esc(t)}</button>`).join('')}
    </div>` : ''}

    <div id="results"></div>

    <div class="search-note">
      <svg class="mini-mascot" viewBox="0 0 84 84" aria-hidden="true"><use href="#mascot"></use></svg>
      <div>
        <b>搜名字、拼音都行</b>
        <small>输入 cd 就能找到「充电器」；点结果上的「去看看」，直接跳到那一格并闪一下。</small>
      </div>
    </div>
    <div class="bulk-bar" id="bulkBar" hidden></div>
  </section>`;

  return {
    html,
    title: '搜索',
    mount(el) {
      root = el;
      resultsEl = el.querySelector('#results');
      bulkBarEl = el.querySelector('#bulkBar');
      inputEl = el.querySelector('#q');
      clearEl = el.querySelector('[data-clear]');

      const writeHash = () => {
        if (!alive) return;
        const p = new URLSearchParams();
        if (state.q.trim()) p.set('q', state.q.trim());
        if (state.cat) p.set('cat', state.cat);
        if (state.tag) p.set('tag', state.tag);
        const h = '#/search' + (p.toString() ? '?' + p.toString() : '');
        try { history.replaceState(history.state || { xg: 1 }, '', h); } catch (e) { /* ignore */ }
      };
      const syncHash = debounce(writeHash, 220);

      const exitSelect = () => { state.selecting = false; state.sel.clear(); updateResults(false); };

      const doMove = async () => {
        if (!state.sel.size) return;
        const ids = Array.from(state.sel);
        const targetId = await pickTargetBox(data, { title: `把 ${ids.length} 件东西搬到哪一格` });
        if (!targetId) return;
        const target = data.boxes.find((b) => b.id === targetId);
        const done = busy('正在搬…');
        try {
          const moved = await moveItems(ids, targetId);
          done();
          writeHash();
          ctx.refresh();
          toast(moved ? `搬好了：${moved} 件 →「${target ? target.name : '新格子'}」` : '选中的东西已经在那个格子里了', 'ok');
        } catch (e) {
          done();
          console.error(e);
          toast(e && e.message ? e.message : '没搬成，再试一次');
        }
      };

      const doCategory = async () => {
        if (!state.sel.size) return;
        const ids = Array.from(state.sel);
        const cat = await pickCategory(categories, { title: `把 ${ids.length} 件东西改成哪个分类` });
        if (!cat) return;
        const done = busy('正在改分类…');
        try {
          const n = await setItemsCategory(ids, cat);
          done();
          writeHash();
          ctx.refresh();
          toast(n ? `改好了：${n} 件 →「${cat}」` : '选中的东西已经是这个分类了', 'ok');
        } catch (e) {
          done();
          console.error(e);
          toast(e && e.message ? e.message : '没改成，再试一次');
        }
      };

      const doDelete = async () => {
        if (!state.sel.size) return;
        const ids = Array.from(state.sel);
        const yes = await confirmSheet({
          title: `删掉选中的 ${ids.length} 件东西？`,
          message: '选中的东西会一起删掉。删掉后马上点「撤销」还能找回；7 天内也可以到「我的 → 最近删除」里恢复。',
          okText: `删掉 ${ids.length} 件`, danger: true,
        });
        if (!yes) return;
        try {
          const snap = await deleteItems(ids);
          writeHash();
          ctx.refresh();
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

      const onInput = () => {
        state.q = inputEl.value;
        state.sel.clear();
        if (clearEl) clearEl.hidden = !state.q;
        updateResults();
        syncHash();
      };
      inputEl.addEventListener('input', onInput);
      inputEl.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          // 按回车＝确定要搜这个词，记进「最近搜过」
          if (state.q.trim()) state.recent = pushRecent(state.q);
          inputEl.blur();
        }
      });
      if (clearEl) clearEl.addEventListener('click', () => {
        inputEl.value = ''; state.q = ''; state.sel.clear(); clearEl.hidden = true; inputEl.focus(); updateResults(); syncHash();
      });
      el.querySelector('[data-cancel]').addEventListener('click', () => ctx.back('#/home'));

      el.querySelectorAll('[data-cat]').forEach((b) => b.addEventListener('click', () => {
        state.cat = b.dataset.cat;
        state.sel.clear();
        el.querySelectorAll('[data-cat]').forEach((x) => x.classList.toggle('on', x === b));
        updateResults(); syncHash();
      }));
      el.querySelectorAll('[data-tag]').forEach((b) => b.addEventListener('click', () => {
        state.tag = b.dataset.tag;
        state.sel.clear();
        el.querySelectorAll('[data-tag]').forEach((x) => x.classList.toggle('on', x === b));
        updateResults(); syncHash();
      }));

      resultsEl.addEventListener('click', (e) => {
        const t = e.target;
        const recentChip = t.closest('[data-recent]');
        if (recentChip) {
          const w = recentChip.dataset.recent || '';
          inputEl.value = w;
          state.q = w;
          state.sel.clear();
          if (clearEl) clearEl.hidden = !w;
          state.recent = pushRecent(w);
          updateResults();
          writeHash();
          try { inputEl.focus(); const n = w.length; inputEl.setSelectionRange(n, n); } catch (err) { /* ignore */ }
          return;
        }
        if (t.closest('[data-recent-clear]')) {
          state.recent = clearRecent();
          updateResults(false);
          return;
        }
        if (t.closest('[data-bulk-toggle]')) {
          if (state.selecting) exitSelect();
          else { state.selecting = true; state.sel.clear(); updateResults(false); }
          return;
        }
        const pickEl = t.closest('[data-pick]');
        if (pickEl && state.selecting) {
          const id = pickEl.dataset.pick;
          if (state.sel.has(id)) state.sel.delete(id); else state.sel.add(id);
          const on = state.sel.has(id);
          pickEl.classList.toggle('on', on);
          pickEl.setAttribute('aria-pressed', on ? 'true' : 'false');
          const dot = pickEl.querySelector('.pick-dot');
          if (dot) dot.classList.toggle('on', on);
          paintBulk();
          return;
        }
        if (!t.closest('[data-more]')) return;
        shownCount += PAGE;
        updateResults(false);
      });

      bulkBarEl.addEventListener('click', (e) => {
        const t = e.target;
        if (t.closest('[data-bulk-all]')) {
          const list = compute();
          if (state.sel.size === list.length && list.length) state.sel.clear();
          else list.forEach((r) => state.sel.add(r.item.id));
          updateResults(false);
          return;
        }
        if (t.closest('[data-bulk-move]')) { doMove(); return; }
        if (t.closest('[data-bulk-cat]')) { doCategory(); return; }
        if (t.closest('[data-bulk-del]')) { doDelete(); }
      });

      updateResults();
      requestAnimationFrame(() => {
        try { inputEl.focus({ preventScroll: true }); const n = inputEl.value.length; inputEl.setSelectionRange(n, n); } catch (e) { /* ignore */ }
      });
    },
    cleanup() {
      // 带着非空搜索词离开搜索页（点结果跳转、点取消、返回）也记进「最近搜过」
      if (alive && state.q.trim()) {
        try { state.recent = pushRecent(state.q); } catch (e) { /* ignore */ }
      }
      alive = false;
    },
  };
}
