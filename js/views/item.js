// 物品编辑：名称、分类、数量+单位、标签、备注、特写照片、所在格子
import { allData, getCategories, saveCategories, saveItem, deleteItem } from '../repo.js';
import { compressFiles } from '../img.js';
import { esc, clamp, catStyle, uid, UNITS, boxColor } from '../util.js';
import { icon, sourceSheet, busy, toast, confirmSheet, promptSheet, shake, openSheet, closeSheet } from '../ui.js';

export async function render(ctx) {
  const isNew = ctx.seg[1] === 'new' || !ctx.seg[1];
  const data = await allData();
  const categories = await getCategories();
  let item = null;
  let box = null;
  if (!isNew) {
    item = data.items.find((i) => i.id === ctx.seg[1]) || null;
    if (item) box = data.boxes.find((b) => b.id === item.boxId) || null;
  } else {
    box = data.boxes.find((b) => b.id === (ctx.query.get('box') || '')) || null;
  }

  if ((!isNew && !item) || (isNew && !box)) {
    return {
      html: `<section class="page">
        <header class="topbar">
          <a class="icon-btn ghost" href="#/home" aria-label="返回">${icon('back')}</a>
          <div class="topbar-title"><h2>${isNew ? '放进格子' : '改一改'}</h2></div>
          <span class="top-spacer"></span>
        </header>
        <div class="empty-box">
          <svg class="mini-mascot" viewBox="0 0 84 84" aria-hidden="true"><use href="#mascot"></use></svg>
          <b>${isNew ? '还不知道要放进哪个格子' : '这件东西找不到了'}</b>
          <small>${isNew ? '先在储物区的照片上选一个格子，再往里面放东西。' : '可能已经被删掉了，回首页重新找找吧。'}</small>
          <a class="btn coral" href="#/home">回首页</a>
        </div>
      </section>`,
      title: isNew ? '放进格子' : '改一改',
      mount() {},
      cleanup() {},
    };
  }

  const st = {
    name: item ? item.name : '',
    category: item ? item.category : (categories[0] || '其他'),
    qty: item ? item.qty : 1,
    unit: item ? item.unit : '个',
    tags: item ? [...(item.tags || [])] : [],
    note: item ? item.note : '',
    photos: item ? (item.photos || []).map((p) => ({ ...p })) : [],
    boxId: box.id,
    oldBoxId: box.id,
  };

  let root = null;
  const urlCache = new Map();
  const u = (blob) => {
    if (!blob) return '';
    let x = urlCache.get(blob);
    if (!x) { x = URL.createObjectURL(blob); urlCache.set(blob, x); }
    return x;
  };

  function boxInfo(boxId) {
    const b = data.boxes.find((x) => x.id === boxId);
    if (!b) return null;
    const area = data.areas.find((a) => a.id === b.areaId) || null;
    const photo = data.photos.find((p) => p.id === b.photoId) || null;
    return { box: b, area, photo };
  }
  let bi = boxInfo(st.boxId);

  function locText() {
    if (!bi || !bi.area || !bi.photo) return '还没选格子';
    return `${bi.area.name} › ${bi.photo.caption} › ${bi.box.name}`;
  }

  function heroHTML() {
    if (!st.photos.length) {
      const stl = catStyle(st.category);
      return `<div class="hero-empty">
        <span class="hero-star a">${icon('sparkle', 'ic f')}</span>
        <span class="hero-star b">${icon('sparkle', 'ic f')}</span>
        <span class="hero-star c">${icon('sparkle', 'ic f')}</span>
        ${icon(stl.icon, 'plug')}
        <button class="hero-add" type="button" data-act="add-photo">${icon('camera')}加张特写</button>
      </div>`;
    }
    const dots = st.photos.length > 1
      ? `<div class="hero-dots" id="heroDots">${st.photos.map((_, i) => `<i${i === 0 ? ' class="on"' : ''}></i>`).join('')}</div>`
      : '';
    return `<div class="hero-strip" id="heroStrip">${st.photos.map((p, i) => `<div class="hero-slide">
        <img src="${u(p.blob)}" alt="特写照 ${i + 1}" draggable="false">
        <button class="hero-del" type="button" data-del-photo="${i}" aria-label="删掉这张特写">${icon('x')}</button>
      </div>`).join('')}</div>
      ${dots}
      <button class="hero-add" type="button" data-act="add-photo">${icon('camera')}${st.photos.length < 4 ? '加一张' : '已有 4 张'}</button>`;
  }

  function catHTML() {
    const all = categories.includes(st.category) ? categories : [...categories, st.category];
    return all.map((c) => `<button type="button" class="${c === st.category ? 'on' : ''}" data-cat="${esc(c)}">${esc(c)}</button>`).join('')
      + `<button type="button" class="add" data-act="new-cat">＋ 新分类</button>`;
  }

  function tagHTML() {
    const chips = st.tags.map((t, i) => `<span class="tag">${esc(t)}<button type="button" data-del-tag="${i}" aria-label="删掉标签 ${esc(t)}">${icon('x', '')}</button></span>`).join('');
    return chips + (st.tags.length < 8
      ? `<button type="button" class="tag add" data-act="tag-add">${icon('plus', '')}加标签</button>`
      : '');
  }

  const unitOptions = UNITS.includes(st.unit) ? UNITS : [st.unit, ...UNITS];

  const html = `
  <section class="page has-bottombar s-item">
    <header class="topbar">
      <button class="icon-btn ghost" type="button" data-act="back" aria-label="返回">${icon('back')}</button>
      <div class="topbar-title">
        <h2>${isNew ? '放进格子' : '改一改'}</h2>
        <small id="itemSub">${esc(locText())}</small>
      </div>
      ${item
        ? `<button class="icon-btn ghost" type="button" data-act="delete" aria-label="删掉这件东西" title="删掉这件东西">${icon('trash')}</button>`
        : `<span class="top-spacer"></span>`}
    </header>

    <div class="hero-photo" id="hero">${heroHTML()}</div>

    <form class="form" id="itemForm" novalidate autocomplete="off">
      <div class="f-block">
        <label class="f-label" for="fName"><b>叫什么</b><i>必填</i></label>
        <input class="input big" id="fName" type="text" maxlength="30" placeholder="比如：充电器、备用钥匙" value="${esc(st.name)}" enterkeyhint="next">
      </div>

      <div class="f-block">
        <div class="f-label"><b>放哪一类</b></div>
        <div class="pick" id="catPick">${catHTML()}</div>
      </div>

      <div class="f-block">
        <div class="f-label"><b>有多少</b><i>点 ± 调数量</i></div>
        <div class="qty-row">
          <div class="stepper">
            <button type="button" data-step="-1" aria-label="减一个">−</button>
            <input id="fQty" type="number" inputmode="numeric" min="1" max="9999" step="1" value="${st.qty}" aria-label="数量">
            <button type="button" data-step="1" aria-label="加一个">+</button>
          </div>
          <select class="unit-select" id="fUnit" aria-label="单位">
            ${unitOptions.map((x) => `<option value="${esc(x)}"${x === st.unit ? ' selected' : ''}>${esc(x)}</option>`).join('')}
          </select>
          <span class="qty-hint" id="qtyHint">${st.qty > 1 ? `一共 ${st.qty}${esc(st.unit)}` : '点 ± 调数量'}</span>
        </div>
      </div>

      <div class="f-block">
        <div class="f-label"><b>标签</b><i>方便筛，比如 常用 / 备用</i></div>
        <div class="tag-edit" id="tagEdit">${tagHTML()}</div>
      </div>

      <div class="f-block">
        <label class="f-label" for="fNote"><b>备注</b><i>可选</i></label>
        <textarea class="input note-box" id="fNote" maxlength="200" placeholder="比如：保质期到月底、借给朋友了…" rows="3">${esc(st.note)}</textarea>
      </div>

      <div class="f-block">
        <div class="f-label"><b>放在哪一格</b></div>
        <div class="loc-pill">
          ${icon('pin', '')}
          <b id="locText">${esc(locText())}</b>
          <button type="button" data-act="pick-box">换一格</button>
        </div>
      </div>
    </form>

    <div class="bottom-cta">
      <button class="btn coral" type="button" data-act="save">${icon('check')}${isNew ? '收好啦！' : '保存修改'}</button>
    </div>
  </section>`;

  function paintHero() {
    const hero = root.querySelector('#hero');
    if (!hero) return;
    hero.innerHTML = heroHTML();
    bindHeroScroll();
  }

  function bindHeroScroll() {
    const strip = root.querySelector('#heroStrip');
    const dots = root.querySelector('#heroDots');
    if (!strip || !dots) return;
    strip.addEventListener('scroll', () => {
      const idx = Math.round(strip.scrollLeft / Math.max(1, strip.clientWidth));
      dots.querySelectorAll('i').forEach((d, i) => d.classList.toggle('on', i === idx));
    }, { passive: true });
  }

  function paintCats() {
    const el = root.querySelector('#catPick');
    if (el) el.innerHTML = catHTML();
  }

  function paintTags() {
    const el = root.querySelector('#tagEdit');
    if (el) el.innerHTML = tagHTML();
  }

  function readQty() {
    const inp = root.querySelector('#fQty');
    let n = parseInt(inp.value, 10);
    if (!Number.isFinite(n)) n = 1;
    n = clamp(n, 1, 9999);
    return n;
  }

  function syncQty(n, writeBack = false) {
    st.qty = clamp(n, 1, 9999);
    const inp = root.querySelector('#fQty');
    if (inp && writeBack) inp.value = String(st.qty);
    const hint = root.querySelector('#qtyHint');
    if (hint) hint.textContent = st.qty > 1 ? `一共 ${st.qty}${root.querySelector('#fUnit') ? root.querySelector('#fUnit').value : st.unit}` : '点 ± 调数量';
  }

  function updateLoc() {
    bi = boxInfo(st.boxId);
    const lt = root.querySelector('#locText');
    if (lt) lt.textContent = locText();
    const sub = root.querySelector('#itemSub');
    if (sub) sub.textContent = locText();
  }

  function openBoxPicker() {
    const photoMap = new Map(data.photos.map((p) => [p.id, p]));
    const sections = data.areas.map((a) => {
      const bs = data.boxes.filter((b) => b.areaId === a.id);
      if (!bs.length) return '';
      return `<div class="f-label" style="margin:11px 0 6px"><b>${esc(a.name)}</b></div>
        <div class="box-rows">${bs.map((b) => {
          const ph = photoMap.get(b.photoId);
          const on = b.id === st.boxId;
          return `<button type="button" class="box-row" data-pick-box="${b.id}" style="${on ? 'background:var(--yellow-soft)' : ''}">
            <i class="swatch" style="background:${boxColor(b.color).hex}"></i><b>${esc(b.name)}</b><span>${esc(ph ? ph.caption : '')}</span>${on ? icon('check', 'chev') : ''}
          </button>`;
        }).join('')}</div>`;
    }).join('');
    if (!sections) { toast('还没有格子，先去储物区画个框吧'); return; }
    openSheet({
      title: '放在哪一格',
      body: `<p class="sheet-desc">选一个格子，东西就放到那里去。</p>${sections}`,
      onMount(sheet) {
        sheet.querySelectorAll('[data-pick-box]').forEach((btn) => btn.addEventListener('click', () => {
          st.boxId = btn.dataset.pickBox;
          closeSheet();
          updateLoc();
          toast('换好啦，记得点保存', 'ok');
        }));
      },
    });
  }

  async function addPhotos() {
    if (st.photos.length >= 4) { toast('最多放 4 张特写啦'); return; }
    const files = await sourceSheet({ multiple: true, note: `给这件东西拍张特写，还能再加 ${4 - st.photos.length} 张。` });
    if (!files.length) return;
    const done = busy('正在压缩照片…');
    try {
      const { photos: got, skipped } = await compressFiles(files, { limit: 4 - st.photos.length });
      done();
      if (!got.length) { toast('照片读不出来，换一张 JPG / PNG 试试'); return; }
      for (const ph of got) st.photos.push({ id: uid('ip'), ...ph });
      if (skipped > 0) toast(`有 ${skipped} 张读不出来，已经跳过`);
      paintHero();
    } catch (e) {
      done();
      console.error(e);
      toast('照片没加上，再试一次');
    }
  }

  function removePhoto(i) {
    const p = st.photos[i];
    if (!p) return;
    st.photos.splice(i, 1);
    const url = urlCache.get(p.blob);
    if (url) { URL.revokeObjectURL(url); urlCache.delete(p.blob); }
    paintHero();
  }

  async function save() {
    const nameEl = root.querySelector('#fName');
    const name = nameEl.value.trim();
    if (!name) { toast('先给它起个名字吧'); shake(nameEl); return; }
    const target = data.boxes.find((b) => b.id === st.boxId);
    if (!target) { toast('这个格子不见了，点「换一格」重新选一个'); return; }
    const payload = {
      id: item ? item.id : undefined,
      boxId: target.id,
      areaId: target.areaId,
      name,
      category: st.category,
      qty: readQty(),
      unit: root.querySelector('#fUnit').value,
      note: root.querySelector('#fNote').value.trim(),
      tags: st.tags,
      photos: st.photos,
    };
    try {
      await saveItem(payload);
      if (!item) { ctx.go('#/box/' + target.id, { replace: true }); toast('放好啦！', 'ok'); return; }
      if (st.oldBoxId !== target.id) { ctx.go('#/box/' + target.id, { replace: true }); toast('搬到新格子啦', 'ok'); return; }
      ctx.back('#/box/' + target.id);
      toast('保存好了', 'ok');
    } catch (e) {
      console.error(e);
      toast('没保存上：' + (e && e.message ? e.message : '再试一次'));
    }
  }

  async function del() {
    if (!item) return;
    const yes = await confirmSheet({
      title: `把「${item.name}」拿走？`,
      message: `会从「${bi && bi.box ? bi.box.name : '格子'}」里删掉这件东西，不能撤销。`,
      okText: '删掉', danger: true,
    });
    if (!yes) return;
    await deleteItem(item.id);
    const backBox = st.boxId;
    ctx.go('#/box/' + backBox, { replace: true });
    toast('删掉了');
  }

  async function handleAct(act) {
    if (act === 'back') { ctx.back(bi && bi.box ? '#/box/' + st.boxId : '#/home'); return; }
    if (act === 'add-photo') { addPhotos(); return; }
    if (act === 'tag-add') {
      if (st.tags.length >= 8) { toast('最多 8 个标签'); return; }
      const t = await promptSheet({ title: '加个标签', placeholder: '比如：常用、备用、快用完了', maxLength: 8, okText: '加上', chips: ['常用', '备用', '快用完了', '借出去了', '出差带', '冬天'] });
      if (!t) return;
      const v = t.replace(/^#+/, '').trim();
      if (!v) return;
      if (st.tags.includes(v)) { toast('这个标签已经加过啦'); return; }
      st.tags.push(v);
      paintTags();
      return;
    }
    if (act === 'new-cat') {
      const name = await promptSheet({ title: '新分类', placeholder: '比如：宠物用品、化妆品', maxLength: 8, okText: '加上' });
      if (!name) return;
      if (!categories.includes(name)) {
        categories.push(name);
        await saveCategories(categories);
      }
      st.category = name;
      paintCats();
      if (!st.photos.length) paintHero();
      toast(`加上了「${name}」分类`, 'ok');
      return;
    }
    if (act === 'pick-box') { openBoxPicker(); return; }
    if (act === 'save') { save(); return; }
    if (act === 'delete') { del(); return; }
  }

  return {
    html,
    title: isNew ? '放进格子' : '改一改',
    mount(el) {
      root = el;
      // 事件委托挂在本页的 .page 元素上：每次渲染都是新节点，监听器不会跨页面叠加
      const pg = el.querySelector('.s-item') || el;
      bindHeroScroll();
      pg.addEventListener('click', (e) => {
        const actEl = e.target.closest('[data-act]');
        if (actEl) { handleAct(actEl.dataset.act); return; }
        const delPhoto = e.target.closest('[data-del-photo]');
        if (delPhoto) { removePhoto(Number(delPhoto.dataset.delPhoto)); return; }
        const catEl = e.target.closest('[data-cat]');
        if (catEl) {
          st.category = catEl.dataset.cat;
          paintCats();
          if (!st.photos.length) paintHero();
          return;
        }
        const delTag = e.target.closest('[data-del-tag]');
        if (delTag) { st.tags.splice(Number(delTag.dataset.delTag), 1); paintTags(); return; }
        const step = e.target.closest('[data-step]');
        if (step) { syncQty(readQty() + Number(step.dataset.step), true); return; }
      });
      pg.addEventListener('input', (e) => {
        if (e.target && e.target.id === 'fQty') { /* 等失焦/保存时统一 clamp */ }
      });
      pg.addEventListener('change', (e) => {
        if (!e.target) return;
        if (e.target.id === 'fQty') syncQty(parseInt(e.target.value, 10) || 1, true);
        if (e.target.id === 'fUnit') { st.unit = e.target.value; syncQty(readQty(), false); }
      });
      const qtyEl = root.querySelector('#fQty');
      qtyEl.addEventListener('blur', () => syncQty(parseInt(qtyEl.value, 10) || 1, true));
      const form = root.querySelector('#itemForm');
      form.addEventListener('submit', (e) => { e.preventDefault(); save(); });
      root.querySelector('#fName').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); } });
    },
    cleanup() {
      urlCache.forEach((x) => { try { URL.revokeObjectURL(x); } catch (e) { /* ignore */ } });
      urlCache.clear();
    },
  };
}
