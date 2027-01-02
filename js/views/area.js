// 储物区页：多角度照片切换 + 照片上叠格子框 + 画框/调整模式
import { allData, addPhoto, saveBox, deleteBox, renameArea, deleteArea, restoreDeleted } from '../repo.js';
import { compressFiles } from '../img.js';
import { esc, clamp, boxColor, BOX_COLORS, BOX_COLOR_KEYS, failTip } from '../util.js';
import { icon, fitAndWatch, decorateBoxes, sourceSheet, busy, toast, confirmSheet, promptSheet, shake, revokeLater } from '../ui.js';

const MIN_SIZE = 0.045;
const QUICK_BOX_NAMES = ['上层', '下层', '左格', '右格', '抽屉', '小盒子'];

export async function render(ctx) {
  const areaId = ctx.seg[1] || '';
  let root = null;
  let data = null;
  let area = null;
  let photos = [];
  const state = {
    edit: ctx.query.get('edit') === '1',
    photoId: ctx.query.get('photo') || '',
    hl: ctx.query.get('hl') || '',
    editor: null, // { id?, isNew, photoId?, x, y, w, h, name, color }
  };
  let gesture = null;
  let fitCleanup = null;
  let hlNoticed = false;
  const urlCache = new Map();
  const u = (blob) => {
    if (!blob) return '';
    let x = urlCache.get(blob);
    if (!x) { x = URL.createObjectURL(blob); urlCache.set(blob, x); }
    return x;
  };
  /* 照片取图：示例照片直接用 ./seed/…（不占数据库）；列表小图优先缩略图，主图/画框用原图 */
  const imgOf = (photo, full = false) => {
    if (!photo) return '';
    if (photo.src) return String(photo.src);
    const blob = full ? (photo.blob || photo.thumb) : (photo.thumb || photo.blob);
    return u(blob);
  };

  async function load() {
    data = await allData();
    area = data.areas.find((a) => a.id === areaId) || null;
    if (!area) return;
    photos = data.photos.filter((p) => p.areaId === areaId);
    if (!photos.find((p) => p.id === state.photoId)) state.photoId = photos[0] ? photos[0].id : '';
  }

  await load();

  // 从格子页点「改这个格子」进来：?edit=1&box=xxx 直接选中那个框
  {
    const wantBox = ctx.query.get('box') || '';
    if (state.edit && wantBox) {
      const b = data.boxes.find((x) => x.id === wantBox && x.areaId === areaId);
      if (b) {
        if (photos.find((p) => p.id === b.photoId)) state.photoId = b.photoId;
        state.editor = { id: b.id, isNew: false, photoId: b.photoId, x: b.x, y: b.y, w: b.w, h: b.h, name: b.name, color: b.color };
      }
    }
  }

  if (!area) {
    return {
      html: `<section class="page">
        <header class="topbar">
          <a class="icon-btn ghost" href="#/home" aria-label="返回">${icon('back')}</a>
          <div class="topbar-title"><h2>储物区</h2></div>
          <span class="top-spacer"></span>
        </header>
        <div class="empty-box">
          <svg class="mini-mascot" viewBox="0 0 84 84" aria-hidden="true"><use href="#mascot"></use></svg>
          <b>这个储物区找不到了</b>
          <small>可能已经被删掉了，回首页看看别的吧。</small>
          <a class="btn coral" href="#/home">回首页</a>
        </div>
      </section>`,
      title: '找不到储物区',
      mount() {},
      cleanup() {},
    };
  }

  const curPhoto = () => photos.find((p) => p.id === state.photoId) || photos[0] || null;
  const boxesOf = (photoId) => data.boxes.filter((b) => b.photoId === photoId);
  const countMap = () => {
    const m = new Map();
    for (const it of data.items) m.set(it.boxId, (m.get(it.boxId) || 0) + 1);
    return m;
  };

  function boxElHTML(b, counts) {
    const c = boxColor(b.color);
    const n = counts.get(b.id) || 0;
    const common = `left:${(b.x * 100).toFixed(3)}%;top:${(b.y * 100).toFixed(3)}%;width:${(b.w * 100).toFixed(3)}%;height:${(b.h * 100).toFixed(3)}%;--bc:${c.rgb}`;
    if (!state.edit) {
      const pulse = state.hl === b.id ? ' pulse' : '';
      return `<button type="button" class="pbox${pulse}" data-box="${b.id}" data-x="${b.x}" data-y="${b.y}" data-w="${b.w}" data-h="${b.h}" style="${common}" aria-label="${esc(b.name)}，${n} 件东西">
        <span class="pbox-label">${esc(b.name)}</span>
        <span class="pbox-count${n ? '' : ' zero'}">${n}</span>
      </button>`;
    }
    const active = state.editor && !state.editor.isNew && state.editor.id === b.id;
    const handles = active
      ? `<i class="handle tl" data-h="tl"></i><i class="handle tr" data-h="tr"></i><i class="handle bl" data-h="bl"></i><i class="handle br" data-h="br"></i>`
      : '';
    return `<div class="pbox${active ? ' active' : ''}" data-box="${b.id}" data-x="${b.x}" data-y="${b.y}" data-w="${b.w}" data-h="${b.h}" style="${common}">
      <span class="pbox-label">${esc(b.name)}</span>
      ${handles}
    </div>`;
  }

  function draftHTML() {
    const ed = state.editor;
    if (!ed || !ed.isNew) return '';
    const c = boxColor(ed.color);
    const common = `left:${(ed.x * 100).toFixed(3)}%;top:${(ed.y * 100).toFixed(3)}%;width:${(ed.w * 100).toFixed(3)}%;height:${(ed.h * 100).toFixed(3)}%;--bc:${c.rgb}`;
    return `<div class="pbox dashed active" data-draft="1" data-x="${ed.x}" data-y="${ed.y}" data-w="${ed.w}" data-h="${ed.h}" style="${common}">
      <span class="pbox-label">${esc(ed.name || '新格子')}</span>
      <i class="handle tl" data-h="tl"></i><i class="handle tr" data-h="tr"></i><i class="handle bl" data-h="bl"></i><i class="handle br" data-h="br"></i>
    </div>`;
  }

  function editorHTML() {
    const ed = state.editor;
    if (!ed) {
      return `<div class="grab"></div>
        <div class="crop-tip">${icon('sparkle')}<span>在照片空白处拖一下，画出新格子；点已有的格子能改名、换颜色或删掉。</span></div>
        <div class="sheet-btns" style="margin-top:11px">
          <button class="btn sm" type="button" data-act="rename-area">${icon('pencil')}改储物区名字</button>
          <button class="btn sm danger" type="button" data-act="delete-area">${icon('trash')}删掉储物区</button>
        </div>`;
    }
    const quick = QUICK_BOX_NAMES.filter((n) => n !== ed.name).slice(0, 4);
    return `<div class="grab"></div>
      <h3>${ed.isNew ? '给这个格子起个名字' : '改这个格子'}</h3>
      <input class="input big" id="boxName" type="text" maxlength="12" placeholder="比如：上层、左边抽屉" value="${esc(ed.name || '')}" autocomplete="off" enterkeyhint="done">
      <div class="quick-chips">${quick.map((n) => `<button type="button" data-quick="${n}">${n}</button>`).join('')}</div>
      <div class="color-row">
        <small>颜色</small>
        ${BOX_COLORS.map((c) => `<button type="button" class="sw-dot${ed.color === c.key ? ' on' : ''}" style="background:${c.hex}" data-color="${c.key}" aria-label="${c.name}" aria-pressed="${ed.color === c.key}"></button>`).join('')}
      </div>
      <div class="sheet-btns">
        ${ed.isNew
          ? `<button class="btn ghost" type="button" data-act="ed-cancel">取消</button><button class="btn primary" type="button" data-act="ed-save">${icon('check')}保存格子</button>`
          : `<button class="btn danger" type="button" data-act="ed-delete">${icon('trash')}删掉</button><button class="btn primary" type="button" data-act="ed-save">${icon('check')}保存修改</button>`}
      </div>
      ${ed.isNew ? '' : `<button class="btn ghost sm block dup-btn" type="button" data-act="dup-box">${icon('plus', '')}复制这个尺寸，再画一个</button>`}`;
  }

  function buildHTML() {
    const photo = curPhoto();
    const counts = countMap();
    const boxes = photo ? boxesOf(photo.id) : [];
    const allBoxes = data.boxes.filter((b) => b.areaId === areaId);
    const itemTotal = data.items.filter((i) => i.areaId === areaId).length;
    const ed = state.editor;

    let boxesHTML = boxes.map((b) => boxElHTML(b, counts)).join('') + draftHTML();
    let hintHTML = '';
    if (photo && !state.edit && !boxes.length) {
      hintHTML = `<span class="photo-hint">${photos.length > 1 ? '这一面还没框格子' : '点下面按钮，在照片上框格子'}</span>`;
    }

    const angles = photos.map((p) => `<button type="button" class="angle${p.id === state.photoId ? ' on' : ''}" data-photo="${p.id}" aria-label="看 ${esc(p.caption)}">
        <span class="angle-in"><img src="${imgOf(p)}" alt="" loading="lazy" decoding="async" draggable="false"></span>
      </button>`).join('');

    let bodyHTML = '';
    if (state.edit) {
      bodyHTML = `<div class="editor-card" id="editorCard">${editorHTML()}</div>
        <p class="note-line" style="text-align:center">画框改完记得点右上角「完成」</p>`;
    } else {
      const rows = boxes.map((b) => {
        const n = counts.get(b.id) || 0;
        return `<button type="button" class="box-row" data-goto-box="${b.id}">
          <i class="swatch" style="background:${boxColor(b.color).hex}"></i>
          <b>${esc(b.name)}</b><span>${n} 件</span>${icon('chev', 'chev')}
        </button>`;
      }).join('');
      bodyHTML = `${boxes.length
        ? `<div class="section-mini">
            <div class="sec-title-row"><h3>照片上的格子</h3><span class="mini-count">${boxes.length} 个</span></div>
            <div class="box-rows">${rows}</div>
          </div>`
        : `<div class="mini-tip" style="margin-top:4px">
            <svg class="mini-mascot" viewBox="0 0 84 84" aria-hidden="true"><use href="#mascot"></use></svg>
            <div>${photos.length > 1 ? '这一面还没有格子。' : '这个储物区还没有格子。'}点下面的按钮，在照片上框出柜格、抽屉或盒子。</div>
          </div>`}
        <div class="bottom-cta">
          <button class="btn coral" type="button" data-act="edit">${icon('plus')}在照片上框个格子</button>
        </div>`;
    }

    return `
    <section class="page ${state.edit ? 's-crop' : 'has-cta'} s-area">
      <header class="topbar">
        <button class="icon-btn ghost" type="button" data-act="back" aria-label="返回">${icon('back')}</button>
        <div class="topbar-title">
          <h2>${esc(area.name)}</h2>
          <small>${state.edit ? '整理中 · 拖一个框出来' : `${photos.length} 个角度 · ${allBoxes.length} 个格子 · ${itemTotal} 件东西`}</small>
        </div>
        ${state.edit
          ? `<button class="btn sm yellow" type="button" data-act="done">${icon('check')}完成</button>`
          : `<button class="icon-btn ghost" type="button" data-act="edit" aria-label="整理格子" title="整理">${icon('pencil')}</button>`}
      </header>

      <div class="photo-zone">
        <div class="stage-holder">
          ${photo ? `<div class="photo-frame${state.edit ? ' edit' : ''}" id="frame" data-photo="${photo.id}">
            <img class="photo-img" src="${imgOf(photo, true)}" alt="${esc(area.name)} · ${esc(photo.caption)}" decoding="async" draggable="false">
            ${state.edit ? '<div class="crop-dim"></div>' : ''}
            <div class="boxes" id="boxes">${boxesHTML}</div>
            ${state.edit ? '<div class="snap-guides" id="snapGuides" aria-hidden="true"></div>' : ''}
            ${hintHTML}
          </div>` : `<div class="empty-box"><b>还没有照片</b><small>点下面的相机按钮加一张吧。</small></div>`}
        </div>
        <div class="angle-row scroll" aria-label="照片角度">
          ${angles}
          <button type="button" class="angle add" data-act="add-photo" aria-label="添加角度">${icon('camera')}</button>
        </div>
      </div>

      ${bodyHTML}
    </section>`;
  }

  /* ---------------- 吸附辅助线 ---------------- */
  function clearGuides() {
    const h = root && root.querySelector('#snapGuides');
    if (h) h.innerHTML = '';
  }
  function showGuides(vx, hy) {
    const h = root && root.querySelector('#snapGuides');
    if (!h) return;
    let html = '';
    for (const x of vx) html += `<i class="snap-guide v" style="left:${(x * 100).toFixed(3)}%"></i>`;
    for (const y of hy) html += `<i class="snap-guide h" style="top:${(y * 100).toFixed(3)}%"></i>`;
    h.innerHTML = html;
  }
  function nearestLine(v, lines, thr) {
    let best = null;
    for (const c of lines) {
      const d = Math.abs(v - c);
      if (d <= thr && (!best || d < best.d)) best = { d, v: c };
    }
    return best;
  }
  /* 整块移动时：左缘 / 中心 / 右缘 哪条线最近就吸哪条 */
  function snapMoveDelta(pos, size, lines, thr) {
    let best = null;
    for (const off of [0, size / 2, size]) {
      const m = nearestLine(pos + off, lines, thr);
      if (m && (!best || m.d < best.d)) best = { d: m.d, shift: m.v - (pos + off), at: m.v };
    }
    return best;
  }

  /* ---------------- 画框手势 ---------------- */
  function applyRect(el, r) {
    el.style.left = (r.x * 100).toFixed(3) + '%';
    el.style.top = (r.y * 100).toFixed(3) + '%';
    el.style.width = (r.w * 100).toFixed(3) + '%';
    el.style.height = (r.h * 100).toFixed(3) + '%';
  }

  function pointerPos(e, rect) {
    return {
      x: clamp((e.clientX - rect.left) / rect.width, 0, 1),
      y: clamp((e.clientY - rect.top) / rect.height, 0, 1),
    };
  }

  function refreshEditorPanel() {
    const card = root.querySelector('#editorCard');
    if (card) card.innerHTML = editorHTML();
  }

  function clearActiveDom() {
    root.querySelectorAll('#frame .pbox.active').forEach((el) => el.classList.remove('active'));
    root.querySelectorAll('#frame .handle').forEach((el) => el.remove());
  }

  function onPointerDown(e) {
    if (!state.edit || gesture) return;
    const frame = e.currentTarget;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const target = e.target;
    const boxEl = target.closest('.pbox');
    const handleEl = target.closest('.handle');
    const rect = frame.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const ed = state.editor;

    // 点一个没选中的已有框：先选中它（同一次手势不拖动）
    if (boxEl && !handleEl && boxEl.dataset.draft !== '1' && (!ed || ed.isNew || ed.id !== boxEl.dataset.box)) {
      e.preventDefault();
      const b = data.boxes.find((x) => x.id === boxEl.dataset.box);
      if (b) {
        state.editor = { id: b.id, isNew: false, photoId: b.photoId, x: b.x, y: b.y, w: b.w, h: b.h, name: b.name, color: b.color };
        paint();
      }
      return;
    }
    e.preventDefault();
    const start = { x: e.clientX, y: e.clientY };
    // 吸附参考线：照片边/中线 + 同一张照片上其它格子的边与中线
    const vLines = [0, 0.5, 1], hLines = [0, 0.5, 1];
    for (const b of boxesOf(state.photoId)) {
      if (ed && !ed.isNew && b.id === ed.id) continue;
      if (boxEl && b.id === boxEl.dataset.box) continue;
      vLines.push(b.x, b.x + b.w / 2, b.x + b.w);
      hLines.push(b.y, b.y + b.h / 2, b.y + b.h);
    }
    const snap = { v: vLines, h: hLines, tx: 7 / rect.width, ty: 7 / rect.height };
    if (handleEl && ed && boxEl) {
      gesture = { type: 'resize', handle: handleEl.dataset.h || 'br', start, rect, orig: { x: ed.x, y: ed.y, w: ed.w, h: ed.h }, boxEl, moved: false, snap, gx: [], gy: [] };
    } else if (boxEl && boxEl.dataset.draft === '1' && ed && ed.isNew) {
      gesture = { type: 'move', start, rect, orig: { x: ed.x, y: ed.y, w: ed.w, h: ed.h }, boxEl, moved: false, snap, gx: [], gy: [] };
    } else if (boxEl && ed && !ed.isNew && boxEl.dataset.box === ed.id) {
      gesture = { type: 'move', start, rect, orig: { x: ed.x, y: ed.y, w: ed.w, h: ed.h }, boxEl, moved: false, snap, gx: [], gy: [] };
    } else {
      gesture = { type: 'draw', start, rect, p0: pointerPos(e, rect), boxEl: null, moved: false, frame, snap, gx: [], gy: [] };
    }
    clearGuides();
    try { frame.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    window.addEventListener('pointermove', onPointerMove, { passive: false });
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
  }

  function onPointerMove(e) {
    if (!gesture) return;
    const g = gesture;
    const far = Math.abs(e.clientX - g.start.x) > 5 || Math.abs(e.clientY - g.start.y) > 5;
    if (!g.moved && !far) return;
    g.moved = true;
    e.preventDefault();
    g.gx = []; g.gy = [];
    if (g.type === 'draw') {
      if (!g.activated) {
        g.activated = true;
        if (state.editor) { state.editor = null; clearActiveDom(); refreshEditorPanel(); }
      }
      const p = pointerPos(e, g.rect);
      let x = clamp(Math.min(g.p0.x, p.x), 0, 1);
      let y = clamp(Math.min(g.p0.y, p.y), 0, 1);
      let w = clamp(Math.abs(p.x - g.p0.x), 0, 1 - x);
      let h = clamp(Math.abs(p.y - g.p0.y), 0, 1 - y);
      // 吸附：左右边、上下边各自靠近参考线就贴上去，并显示辅助线
      const L = nearestLine(x, g.snap.v, g.snap.tx);
      if (L && (x + w) - L.v >= MIN_SIZE) { w = (x + w) - L.v; x = L.v; g.gx.push(L.v); }
      const R = nearestLine(x + w, g.snap.v, g.snap.tx);
      if (R && R.v - x >= MIN_SIZE) { w = R.v - x; g.gx.push(R.v); }
      const T = nearestLine(y, g.snap.h, g.snap.ty);
      if (T && (y + h) - T.v >= MIN_SIZE) { h = (y + h) - T.v; y = T.v; g.gy.push(T.v); }
      const B = nearestLine(y + h, g.snap.h, g.snap.ty);
      if (B && B.v - y >= MIN_SIZE) { h = B.v - y; g.gy.push(B.v); }
      g.cur = { x: clamp(x, 0, 1), y: clamp(y, 0, 1), w, h };
      if (!g.boxEl) {
        const holder = root.querySelector('#boxes');
        if (!holder) return;
        g.boxEl = document.createElement('div');
        g.boxEl.className = 'pbox dashed active';
        g.boxEl.dataset.draft = '1';
        g.boxEl.innerHTML = '<span class="pbox-label">新格子</span>';
        holder.appendChild(g.boxEl);
      }
      applyRect(g.boxEl, g.cur);
      showGuides(g.gx, g.gy);
    } else if (g.type === 'move') {
      const dx = (e.clientX - g.start.x) / g.rect.width;
      const dy = (e.clientY - g.start.y) / g.rect.height;
      let x = clamp(g.orig.x + dx, 0, 1 - g.orig.w);
      let y = clamp(g.orig.y + dy, 0, 1 - g.orig.h);
      const mx = snapMoveDelta(x, g.orig.w, g.snap.v, g.snap.tx);
      if (mx) { const nx = x + mx.shift; if (nx >= 0 && nx <= 1 - g.orig.w) { x = nx; g.gx.push(mx.at); } }
      const my = snapMoveDelta(y, g.orig.h, g.snap.h, g.snap.ty);
      if (my) { const ny = y + my.shift; if (ny >= 0 && ny <= 1 - g.orig.h) { y = ny; g.gy.push(my.at); } }
      g.cur = { x, y, w: g.orig.w, h: g.orig.h };
      applyRect(g.boxEl, g.cur);
      showGuides(g.gx, g.gy);
    } else if (g.type === 'resize') {
      const dx = (e.clientX - g.start.x) / g.rect.width;
      const dy = (e.clientY - g.start.y) / g.rect.height;
      const o = g.orig;
      let x = o.x, y = o.y, w = o.w, h = o.h;
      if (g.handle.includes('r')) {
        w = clamp(o.w + dx, MIN_SIZE, 1 - o.x);
        const m = nearestLine(o.x + w, g.snap.v, g.snap.tx);
        if (m && m.v - o.x >= MIN_SIZE) { w = m.v - o.x; g.gx.push(m.v); }
      }
      if (g.handle.includes('l')) {
        w = clamp(o.w - dx, MIN_SIZE, o.x + o.w); x = o.x + o.w - w;
        const m = nearestLine(x, g.snap.v, g.snap.tx);
        if (m && o.x + o.w - m.v >= MIN_SIZE) { x = m.v; w = o.x + o.w - x; g.gx.push(m.v); }
      }
      if (g.handle.includes('b')) {
        h = clamp(o.h + dy, MIN_SIZE, 1 - o.y);
        const m = nearestLine(o.y + h, g.snap.h, g.snap.ty);
        if (m && m.v - o.y >= MIN_SIZE) { h = m.v - o.y; g.gy.push(m.v); }
      }
      if (g.handle.includes('t')) {
        h = clamp(o.h - dy, MIN_SIZE, o.y + o.h); y = o.y + o.h - h;
        const m = nearestLine(y, g.snap.h, g.snap.ty);
        if (m && o.y + o.h - m.v >= MIN_SIZE) { y = m.v; h = o.y + o.h - y; g.gy.push(m.v); }
      }
      g.cur = { x: clamp(x, 0, 1 - w), y: clamp(y, 0, 1 - h), w, h };
      applyRect(g.boxEl, g.cur);
      showGuides(g.gx, g.gy);
    }
  }

  function onPointerUp() {
    if (!gesture) return;
    const g = gesture;
    gesture = null;
    clearGuides();
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp);
    window.removeEventListener('pointercancel', onPointerUp);
    if (g.type === 'draw') {
      if (!g.moved || !g.cur || g.cur.w < 0.035 || g.cur.h < 0.035) {
        if (g.boxEl) g.boxEl.remove();
        if (state.editor) { state.editor = null; paint(); }
        return;
      }
      const siblings = boxesOf(state.photoId);
      const used = new Set(siblings.map((b) => b.color));
      const color = BOX_COLOR_KEYS.find((k) => !used.has(k)) || BOX_COLOR_KEYS[siblings.length % BOX_COLOR_KEYS.length];
      state.editor = { isNew: true, x: g.cur.x, y: g.cur.y, w: g.cur.w, h: g.cur.h, name: '', color };
      paint({ focusName: true });
      return;
    }
    if (g.moved && g.cur && state.editor) {
      Object.assign(state.editor, g.cur);
      paint();
    }
  }

  /* ---------------- 渲染与绑定 ---------------- */
  function paint(opts = {}) {
    const sy = window.scrollY;
    root.innerHTML = buildHTML();
    // 事件委托挂在本次渲染出的页面元素上（不要挂在 #app 上，否则每次进入都会叠加监听器）
    const pg = root.firstElementChild;
    if (pg) {
      pg.addEventListener('click', onClick);
      pg.addEventListener('input', onInput);
      pg.addEventListener('keydown', onKeyDown);
    }
    if (fitCleanup) { try { fitCleanup(); } catch (e) { /* ignore */ } }
    fitCleanup = bindFrame();
    if (opts.keepScroll !== false) window.scrollTo(0, sy);
    if (opts.focusName) {
      const inp = root.querySelector('#boxName');
      if (inp) {
        try { inp.focus({ preventScroll: true }); const n = inp.value.length; inp.setSelectionRange(n, n); } catch (e) { /* ignore */ }
        const card = root.querySelector('#editorCard');
        if (card) {
          requestAnimationFrame(() => {
            const r = card.getBoundingClientRect();
            if (r.bottom > window.innerHeight - 6) card.scrollIntoView({ block: 'end', behavior: 'smooth' });
          });
        }
      }
    }
    if (state.hl && !hlNoticed) {
      hlNoticed = true;
      const hb = data.boxes.find((b) => b.id === state.hl && b.photoId === state.photoId);
      if (hb) toast(`已定位到「${hb.name}」`);
    }
  }

  function bindFrame() {
    const frame = root.querySelector('#frame');
    const photo = curPhoto();
    if (!frame || !photo) return () => {};
    const unob = fitAndWatch(frame, photo.width, photo.height, boxesOf(photo.id), {
      vhFactor: state.edit ? 0.4 : 0.5,
      maxH: state.edit ? 400 : 580,
    });
    if (state.edit) frame.addEventListener('pointerdown', onPointerDown);
    return unob;
  }

  async function handleAct(act) {
    if (act === 'back') {
      if (state.edit) ctx.go('#/area/' + areaId + '?photo=' + encodeURIComponent(state.photoId), { replace: true });
      else ctx.back('#/home');
      return;
    }
    if (act === 'edit') {
      ctx.go('#/area/' + areaId + '?edit=1&photo=' + encodeURIComponent(state.photoId));
      return;
    }
    if (act === 'done') {
      if (state.editor && state.editor.isNew) { toast('这个新格子还没保存，先保存或取消吧'); shake(root.querySelector('#boxName')); return; }
      ctx.go('#/area/' + areaId + '?photo=' + encodeURIComponent(state.photoId), { replace: true });
      return;
    }
    if (act === 'add-photo') {
      const files = await sourceSheet({ multiple: false, note: '给这个储物区多加一个角度，比如拉开抽屉、侧面。' });
      if (!files.length) return;
      const done = busy('正在压缩照片…');
      try {
        const { photos: got } = await compressFiles(files, { limit: 1 });
        if (!got.length) { done(); toast('这张照片读不出来，换一张 JPG / PNG 试试'); return; }
        const row = await addPhoto(areaId, { ...got[0], caption: `角度 ${photos.length + 1}` });
        done();
        toast('新角度加好了，来框格子吧', 'ok');
        ctx.go(`#/area/${areaId}?edit=1&photo=${row.id}`, { replace: state.edit });
      } catch (e) {
        done();
        console.error(e);
        toast('没加上：' + (e && e.message ? e.message : '再试一次'));
      }
      return;
    }
    if (act === 'dup-box') {
      const ed = state.editor;
      if (!ed || ed.isNew) return;
      const w = ed.w, h = ed.h;
      state.editor = {
        isNew: true, x: clamp(ed.x + 0.03, 0, 1 - w), y: clamp(ed.y + 0.03, 0, 1 - h), w, h, name: '', color: ed.color,
      };
      paint({ focusName: true });
      toast('照这个尺寸画了一个新的，拖到位置上再起名');
      return;
    }
    if (act === 'ed-cancel') {
      state.editor = null;
      paint();
      return;
    }
    if (act === 'ed-save') {
      const ed = state.editor;
      if (!ed) return;
      const inp = root.querySelector('#boxName');
      const name = String((inp ? inp.value : ed.name) || '').trim();
      if (!name) { toast('给格子起个名字吧'); shake(inp); return; }
      const orig = ed.isNew ? null : data.boxes.find((b) => b.id === ed.id);
      const payload = {
        id: ed.id, photoId: ed.isNew ? state.photoId : (orig ? orig.photoId : ed.photoId), areaId,
        name, color: ed.color, x: ed.x, y: ed.y, w: ed.w, h: ed.h,
      };
      if (orig) { payload.createdAt = orig.createdAt; payload.sort = orig.sort; }
      try {
        await saveBox(payload);
        await load();
        state.editor = null;
        paint();
        toast('格子保存好了', 'ok');
      } catch (e) {
        console.error(e);
        toast(failTip(e, '没保存上，再试一次'));
      }
      return;
    }
    if (act === 'ed-delete') {
      const ed = state.editor;
      if (!ed || !ed.id) return;
      const b = data.boxes.find((x) => x.id === ed.id);
      if (!b) return;
      const n = data.items.filter((i) => i.boxId === b.id).length;
      const yes = await confirmSheet({
        title: `删掉「${b.name}」这个格子？`,
        message: n ? `格子里放的 ${n} 件东西会跟着一起删掉；删掉后马上点「撤销」还能找回。` : '这个格子里没有东西；删掉后马上点「撤销」还能找回。',
        okText: '删掉格子', danger: true,
      });
      if (!yes) return;
      const snap = await deleteBox(b.id);
      await load();
      state.editor = null;
      state.hl = '';
      paint();
      toast(`已删掉「${b.name}」`, '', {
        action: {
          label: '撤销',
          onClick: async () => {
            await restoreDeleted(snap);
            await load();
            state.editor = null;
            state.hl = '';
            paint();
            toast('找回来了', 'ok');
          },
        },
      });
      return;
    }
    if (act === 'rename-area') {
      const name = await promptSheet({
        title: '储物区叫什么', value: area.name, placeholder: '比如：衣柜、冰箱', maxLength: 20, okText: '保存',
        chips: ['衣柜', '书柜', '冰箱', '鞋柜', '抽屉', '厨房'],
      });
      if (!name) return;
      await renameArea(areaId, name);
      await load();
      paint();
      toast('改好了', 'ok');
      return;
    }
    if (act === 'delete-area') {
      const nb = data.boxes.filter((b) => b.areaId === areaId).length;
      const ni = data.items.filter((i) => i.areaId === areaId).length;
      const yes = await confirmSheet({
        title: `删掉「${area.name}」？`,
        message: `里面的 ${photos.length} 张照片、${nb} 个格子、${ni} 件东西会一起删掉；删掉后马上点「撤销」还能找回。`,
        okText: '删掉储物区', danger: true,
      });
      if (!yes) return;
      const snap = await deleteArea(areaId);
      ctx.go('#/home', { replace: true });
      toast(`已删掉「${area.name}」`, '', {
        action: {
          label: '撤销',
          onClick: async () => {
            await restoreDeleted(snap);
            ctx.go('#/area/' + areaId, { replace: true });
            toast('储物区找回来了', 'ok');
          },
        },
      });
    }
  }

  function switchPhoto(id) {
    if (!id || id === state.photoId) return;
    state.photoId = id;
    state.editor = null;
    state.hl = '';
    paint();
    try {
      history.replaceState(history.state || { xg: 1 }, '', `#/area/${areaId}${state.edit ? '?edit=1&photo=' + id : '?photo=' + id}`);
    } catch (e) { /* ignore */ }
  }

  function setEditorColor(key) {
    if (!state.editor) return;
    state.editor.color = key;
    root.querySelectorAll('#editorCard [data-color]').forEach((x) => {
      const on = x.dataset.color === key;
      x.classList.toggle('on', on);
      x.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    const active = root.querySelector('#frame .pbox.active');
    if (active) active.style.setProperty('--bc', boxColor(key).rgb);
  }

  function onClick(e) {
    const actEl = e.target.closest('[data-act]');
    if (actEl) { e.preventDefault(); handleAct(actEl.dataset.act).catch((err) => { console.error(err); toast(failTip(err, '没操作成，再试一次')); }); return; }
    const colorEl = e.target.closest('[data-color]');
    if (colorEl && e.target.closest('#editorCard')) { setEditorColor(colorEl.dataset.color); return; }
    const quickEl = e.target.closest('[data-quick]');
    if (quickEl) {
      const inp = root.querySelector('#boxName');
      if (inp && state.editor) { inp.value = quickEl.dataset.quick; state.editor.name = quickEl.dataset.quick; inp.focus(); }
      return;
    }
    const angleEl = e.target.closest('.angle[data-photo]');
    if (angleEl) { switchPhoto(angleEl.dataset.photo); return; }
    const gotoEl = e.target.closest('[data-goto-box]');
    if (gotoEl) { ctx.go('#/box/' + gotoEl.dataset.gotoBox); return; }
    const pboxEl = e.target.closest('.pbox[data-box]');
    if (pboxEl && !state.edit) { ctx.go('#/box/' + pboxEl.dataset.box); return; }
  }

  function onInput(e) {
    if (e.target && e.target.id === 'boxName' && state.editor) state.editor.name = e.target.value;
  }

  function onKeyDown(e) {
    if (e.target && e.target.id === 'boxName' && e.key === 'Enter') {
      e.preventDefault();
      e.target.blur();
      handleAct('ed-save').catch((err) => { console.error(err); toast(failTip(err, '没保存上，再试一次')); });
    }
  }

  return {
    html: '<section class="page" id="areaRoot"></section>',
    title: area.name,
    mount(el) {
      root = el;
      paint({ keepScroll: false });
    },
    cleanup() {
      if (fitCleanup) { try { fitCleanup(); } catch (e) { /* ignore */ } fitCleanup = null; }
      gesture = null;
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
      revokeLater(urlCache.values());
      urlCache.clear();
    },
  };
}
