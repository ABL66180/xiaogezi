// 搜索：名称模糊匹配 + 拼音首字母/全拼，可按分类、标签筛选，点结果定位到照片上的格子
import { allData, getCategories } from '../repo.js';
import { esc, debounce } from '../util.js';
import { icon, stickerFor, toast } from '../ui.js';
import { scoreName, markName } from '../search.js';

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
  };

  let resultsEl = null;
  let inputEl = null;
  let clearEl = null;
  let alive = true;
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

  function resultHTML() {
    const list = compute();
    const q = state.q.trim();
    const head = `<div class="result-head">
        <h3>${q ? `找到 <em>${list.length}</em> 件东西` : `全部 <em>${list.length}</em> 件东西`}</h3>
        <span class="scribble">${q ? `搜 “${esc(q.length > 10 ? q.slice(0, 10) + '…' : q)}”` : (state.cat || state.tag ? '已按条件筛选' : '按最近更新排')}</span>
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
      return `<a class="result-card" href="#/area/${r.area.id}?photo=${r.photo.id}&hl=${r.box.id}">
        ${stickerFor(it.category)}
        <span class="res-main">
          <span class="res-title"><b>${markName(it.name, r.hi, esc)}</b>${(it.tags || []).slice(0, 1).map((t) => `<span class="qty">${esc(t)}</span>`).join('')}</span>
          <small>${esc(sub)}</small>
          <span class="loc-line">${icon('pin', '')}<span>${esc(r.area.name)} › ${esc(r.photo.caption)} › ${esc(r.box.name)}</span></span>
        </span>
        <span class="go-btn">去看看${icon('arrow', '')}</span>
      </a>`;
    }).join('');
    const rest = list.length - visible.length;
    return `${head}<div class="result-list">${cards}</div>${rest > 0
      ? `<button class="dashed-add more-btn" type="button" data-more>还有 ${rest} 件，点这里显示</button>` : ''}`;
  }

  function updateResults(resetPage = true) {
    if (!resultsEl) return;
    if (resetPage) shownCount = PAGE;
    resultsEl.innerHTML = resultHTML();
    const reset = resultsEl.querySelector('[data-reset-filter]');
    if (reset) reset.addEventListener('click', () => {
      state.cat = ''; state.tag = '';
      root.querySelectorAll('[data-cat]').forEach((b) => b.classList.toggle('on', b.dataset.cat === ''));
      root.querySelectorAll('[data-tag]').forEach((b) => b.classList.toggle('on', b.dataset.tag === ''));
      updateResults();
    });
  }

  let root = null;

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
  </section>`;

  return {
    html,
    title: '搜索',
    mount(el) {
      root = el;
      resultsEl = el.querySelector('#results');
      inputEl = el.querySelector('#q');
      clearEl = el.querySelector('[data-clear]');

      const syncHash = debounce(() => {
        // 已经离开搜索页（例如刚输入完就点了结果）：不能再改地址栏
        if (!alive) return;
        const p = new URLSearchParams();
        if (state.q.trim()) p.set('q', state.q.trim());
        if (state.cat) p.set('cat', state.cat);
        if (state.tag) p.set('tag', state.tag);
        const h = '#/search' + (p.toString() ? '?' + p.toString() : '');
        try { history.replaceState(history.state || { xg: 1 }, '', h); } catch (e) { /* ignore */ }
      }, 220);

      const onInput = () => {
        state.q = inputEl.value;
        if (clearEl) clearEl.hidden = !state.q;
        updateResults();
        syncHash();
      };
      inputEl.addEventListener('input', onInput);
      inputEl.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); inputEl.blur(); }
      });
      if (clearEl) clearEl.addEventListener('click', () => {
        inputEl.value = ''; state.q = ''; clearEl.hidden = true; inputEl.focus(); updateResults(); syncHash();
      });
      el.querySelector('[data-cancel]').addEventListener('click', () => ctx.back('#/home'));

      el.querySelectorAll('[data-cat]').forEach((b) => b.addEventListener('click', () => {
        state.cat = b.dataset.cat;
        el.querySelectorAll('[data-cat]').forEach((x) => x.classList.toggle('on', x === b));
        updateResults(); syncHash();
      }));
      el.querySelectorAll('[data-tag]').forEach((b) => b.addEventListener('click', () => {
        state.tag = b.dataset.tag;
        el.querySelectorAll('[data-tag]').forEach((x) => x.classList.toggle('on', x === b));
        updateResults(); syncHash();
      }));
      resultsEl.addEventListener('click', (e) => {
        if (!e.target.closest('[data-more]')) return;
        shownCount += PAGE;
        updateResults(false);
      });

      updateResults();
      requestAnimationFrame(() => {
        try { inputEl.focus({ preventScroll: true }); const n = inputEl.value.length; inputEl.setSelectionRange(n, n); } catch (e) { /* ignore */ }
      });
    },
    cleanup() { alive = false; },
  };
}
