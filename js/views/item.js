// 物品编辑：名称、分类、数量+单位、到期与补货、标签、备注、在谁手上（借出记录）、特写照片、所在格子
import { allData, getCategories, saveCategories, saveItem, deleteItem, restoreDeleted } from '../repo.js';
import { compressFiles, IMAGE_LIMITS } from '../img.js';
import { esc, clamp, catStyle, uid, UNITS, boxColor, failTip } from '../util.js';
import { icon, sourceSheet, busy, toast, confirmSheet, promptSheet, shake, openSheet, closeSheet, revokeLater } from '../ui.js';
import { openLightbox } from '../lightbox.js';

const fmtDay = (ts) => {
  if (!ts) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getMonth() + 1}月${d.getDate()}日`;
};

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
    expire: item ? (item.expire || '') : '',
    low: item && item.low != null ? item.low : null,
    loans: item && Array.isArray(item.loans) ? item.loans.map((l) => ({ ...l })) : [],
    boxId: box.id,
    oldBoxId: box.id,
  };

  /* 借出记录：没有未归还的记录 = 本人持有 */
  const openLoan = () => {
    for (let i = st.loans.length - 1; i >= 0; i--) {
      if (st.loans[i] && st.loans[i].who && !st.loans[i].backAt) return st.loans[i];
    }
    return null;
  };
  const holderOf = () => {
    const o = openLoan();
    return o ? o.who : '';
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
        <img src="${u(p.blob)}" alt="特写照 ${i + 1}" ${i > 0 ? 'loading="lazy" ' : ''}decoding="async" draggable="false">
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

  function loanHTML() {
    const holder = holderOf();
    const open = openLoan();
    const hist = st.loans.slice(-3).reverse();
    return `<div class="loan-now">
        <span class="loan-ico">${icon('user', '')}</span>
        <div class="loan-main">
          <b id="loanHolder">${holder ? `借给 ${esc(holder)}` : '本人持有'}</b>
          <small>${open ? `借出日期 ${fmtDay(open.outAt)}` : '没有借出，自己收着'}</small>
        </div>
        <button class="btn sm${holder ? ' coral' : ' yellow'}" type="button" data-act="loan-edit">${holder ? '归还/变更' : '记一笔借出'}</button>
      </div>
      ${hist.length
        ? `<div class="loan-hist">${hist.map((l) => `<div class="loan-row"><span class="loan-who">${esc(l.who)}</span><span class="loan-when">${fmtDay(l.outAt)} 借出 · ${l.backAt ? fmtDay(l.backAt) + ' 归还' : '未归还'}</span></div>`).join('')}</div>`
        : '<p class="f-hint">还没有借出记录；没借出时就是「本人持有」。</p>'}`;
  }

  function paintLoans() {
    const el = root.querySelector('#loanBox');
    if (el) el.innerHTML = loanHTML();
  }

  function applyLoan(who) {
    const now = Date.now();
    const cur = holderOf();
    if (who === cur) { toast(cur ? `还记着借给 ${cur} 呢` : '现在是本人持有'); return; }
    const open = openLoan();
    if (open) open.backAt = now;
    if (who) st.loans.push({ id: uid('l'), who, outAt: now, backAt: null });
    st.loans = st.loans.slice(-50);
    paintLoans();
    toast(who ? `记好了：借给 ${who}，记得点保存` : '记好了：本人持有，记得点保存', 'ok');
  }

  function openLoanSheet() {
    const holder = holderOf();
    openSheet({
      title: '在谁手上',
      body: `<p class="sheet-desc">借给谁就写谁；<b>留空或点「本人持有」</b>表示没有借出，东西还在自己手上。</p>
        <input class="input big" id="loanWho" type="text" maxlength="16" placeholder="借给谁？留空就是本人持有" value="${esc(holder)}" autocomplete="off" enterkeyhint="done">
        <div class="quick-chips" style="margin-top:10px">
          <button type="button" data-loan-chip="">本人持有</button>
          <button type="button" data-loan-chip="朋友">朋友</button>
          <button type="button" data-loan-chip="同事">同事</button>
          <button type="button" data-loan-chip="家人">家人</button>
        </div>
        <div class="sheet-actions">
          <button class="btn" type="button" data-loan-cancel>取消</button>
          <button class="btn yellow" type="button" data-loan-save>${icon('check')}记下来</button>
        </div>`,
      onMount(sheet) {
        const input = sheet.querySelector('#loanWho');
        const save = () => {
          const who = input.value.trim().slice(0, 16);
          closeSheet();
          applyLoan(who);
        };
        sheet.querySelectorAll('[data-loan-chip]').forEach((b) => b.addEventListener('click', () => {
          input.value = b.dataset.loanChip;
          try { input.focus(); } catch (e) { /* ignore */ }
        }));
        sheet.querySelector('[data-loan-cancel]').addEventListener('click', () => closeSheet());
        sheet.querySelector('[data-loan-save]').addEventListener('click', save);
        input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } });
        setTimeout(() => { try { input.focus(); input.select(); } catch (e) { /* ignore */ } }, 120);
      },
    });
  }

  function readLow() {
    const el = root.querySelector('#fLow');
    if (!el) return null;
    const raw = String(el.value).trim();
    if (!raw) return null;
    const n = parseInt(raw, 10);
    return Number.isFinite(n) ? clamp(n, 0, 9999) : null;
  }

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
        <div class="f-label"><b>有多少</b><i>点 ± 调数量，长按 ± 直接输入</i></div>
        <div class="qty-row">
          <div class="stepper">
            <button type="button" data-step="-1" aria-label="减一个">−</button>
            <input id="fQty" type="number" inputmode="numeric" min="0" max="9999" step="1" value="${st.qty}" aria-label="数量">
            <button type="button" data-step="1" aria-label="加一个">+</button>
          </div>
          <select class="unit-select" id="fUnit" aria-label="单位">
            ${unitOptions.map((x) => `<option value="${esc(x)}"${x === st.unit ? ' selected' : ''}>${esc(x)}</option>`).join('')}
          </select>
          <span class="qty-hint" id="qtyHint">${st.qty <= 0 ? '已经用完啦，首页会提醒补货' : st.qty > 1 ? `一共 ${st.qty}${esc(st.unit)}` : '点 ± 调数量'}</span>
        </div>
      </div>

      <div class="f-block">
        <div class="f-label"><b>到期与补货</b><i>可选，填了首页会提醒</i></div>
        <div class="remind-row">
          <label class="remind-field"><span>到期日</span><input class="input" id="fExpire" type="date" value="${esc(st.expire)}"></label>
          <label class="remind-field"><span>数量 ≤ 时提醒补货</span><input class="input" id="fLow" type="number" inputmode="numeric" min="0" max="9999" step="1" placeholder="比如 1" value="${st.low == null ? '' : st.low}"></label>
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
        <div class="f-label"><b>在谁手上</b><i>没借出就是本人持有</i></div>
        <div class="loan-box" id="loanBox">${loanHTML()}</div>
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
    n = clamp(n, 0, 9999);
    return n;
  }

  function syncQty(n, writeBack = false) {
    st.qty = clamp(n, 0, 9999);
    const inp = root.querySelector('#fQty');
    if (inp && writeBack) inp.value = String(st.qty);
    const hint = root.querySelector('#qtyHint');
    if (hint) {
      const unitEl = root.querySelector('#fUnit');
      const unit = unitEl ? unitEl.value : st.unit;
      hint.textContent = st.qty <= 0 ? '已经用完啦，首页会提醒补货' : st.qty > 1 ? `一共 ${st.qty}${unit}` : '点 ± 调数量';
    }
    return st.qty;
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
      // 物品特写不需要和储物区照片一样大：长边 1080 / 质量 0.75，另存 320px 缩略图备用
      const { photos: got, skipped } = await compressFiles(files, {
        limit: 4 - st.photos.length, maxSide: IMAGE_LIMITS.itemMaxSide, quality: IMAGE_LIMITS.itemQuality,
      });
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
    if (url) { revokeLater([url]); urlCache.delete(p.blob); }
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
      expire: (root.querySelector('#fExpire') || {}).value || '',
      low: readLow(),
      loans: st.loans,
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
      message: `会从「${bi && bi.box ? bi.box.name : '格子'}」里删掉这件东西；删掉后马上点「撤销」还能找回。`,
      okText: '删掉', danger: true,
    });
    if (!yes) return;
    let snap = null;
    try {
      snap = await deleteItem(item.id);
    } catch (e) {
      console.error(e);
      toast(failTip(e, '没删成，再试一次'));
      return;
    }
    const backBox = st.boxId;
    ctx.go('#/box/' + backBox, { replace: true });
    toast(`已删掉「${item.name}」`, '', {
      action: {
        label: '撤销',
        onClick: async () => {
          try {
            await restoreDeleted(snap);
            ctx.refresh();
            toast('找回来了', 'ok');
          } catch (e) {
            console.error(e);
            toast(failTip(e, '没找回来，再试一次'));
          }
        },
      },
    });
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
    if (act === 'loan-edit') { openLoanSheet(); return; }
    if (act === 'save') { save(); return; }
    if (act === 'delete') { await del(); return; }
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
        if (actEl) { handleAct(actEl.dataset.act).catch((e) => { console.error(e); toast(failTip(e, '没操作成，再试一次')); }); return; }
        const delPhoto = e.target.closest('[data-del-photo]');
        if (delPhoto) { removePhoto(Number(delPhoto.dataset.delPhoto)); return; }
        // 点特写：打开全屏看图弹层（双指缩放 / 双击放大 / 左右滑切图 / 下滑关闭）
        const heroImg = e.target.closest('.hero-slide img');
        if (heroImg) {
          const slide = heroImg.closest('.hero-slide');
          const i = Math.max(0, Array.from(pg.querySelectorAll('.hero-slide')).indexOf(slide));
          openLightbox(st.photos, i, { alt: st.name ? `${st.name} 的特写` : '特写' });
          return;
        }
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
        if (step) {
          // 长按 ± 之后松手会带出一个 click，这里跳过它（改成直接输入）
          if (step.dataset.skip === '1') { step.dataset.skip = ''; return; }
          const was = readQty();
          const now = syncQty(was + Number(step.dataset.step), true);
          if (now === 0 && was > 0) toast('用完啦～首页会提醒你补货');
          return;
        }
      });
      pg.addEventListener('input', (e) => {
        if (e.target && e.target.id === 'fQty') { /* 等失焦/保存时统一 clamp */ }
      });
      pg.addEventListener('change', (e) => {
        if (!e.target) return;
        if (e.target.id === 'fQty') { const n = parseInt(e.target.value, 10); syncQty(Number.isFinite(n) ? n : 1, true); }
        if (e.target.id === 'fUnit') { st.unit = e.target.value; syncQty(readQty(), false); }
      });
      const qtyEl = root.querySelector('#fQty');
      const readQtyInput = () => { const n = parseInt(qtyEl.value, 10); return Number.isFinite(n) ? n : 1; };
      qtyEl.addEventListener('blur', () => syncQty(readQtyInput(), true));
      qtyEl.addEventListener('click', () => { try { qtyEl.select(); } catch (e) { /* ignore */ } });
      // 长按 − / + 直接进入输入数量
      root.querySelectorAll('.stepper [data-step]').forEach((btn) => {
        let timer = 0;
        const clear = () => { if (timer) { clearTimeout(timer); timer = 0; } };
        btn.addEventListener('pointerdown', () => {
          clear();
          timer = setTimeout(() => {
            timer = 0;
            btn.dataset.skip = '1';
            try { qtyEl.focus(); qtyEl.select(); } catch (e) { /* ignore */ }
            toast('直接输数量吧');
          }, 520);
        });
        ['pointerup', 'pointercancel', 'pointerleave'].forEach((ev) => btn.addEventListener(ev, clear));
      });
      const form = root.querySelector('#itemForm');
      form.addEventListener('submit', (e) => { e.preventDefault(); save(); });
      root.querySelector('#fName').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); } });
    },
    cleanup() {
      revokeLater(urlCache.values());
      urlCache.clear();
    },
  };
}
