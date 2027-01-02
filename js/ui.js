// 公共 UI：图标、弹层、确认框、来源选择、提示、照片舞台适配
import { esc, clamp, catStyle } from './util.js';

const ICON32 = new Set(['sock', 'mitt', 'plug', 'cable', 'battery', 'lamp', 'box32', 'food', 'pill', 'wrench', 'books']);

export function icon(name, cls = 'ic') {
  // 空字符串也要回落到基础尺寸类 ic，否则 svg 会按默认 300×150 渲染把布局撑坏
  const vb = ICON32.has(name) ? '0 0 32 32' : '0 0 24 24';
  return `<svg class="${cls ? cls : 'ic'}" viewBox="${vb}" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
}

export function mascot(cls = '') {
  return `<svg class="${cls}" viewBox="0 0 84 84" aria-hidden="true"><use href="#mascot"></use></svg>`;
}

export function stickerFor(category) {
  const s = catStyle(category);
  return `<span class="sticker" style="background:${s.bg}">${icon(s.icon, '')}</span>`;
}

/* ---------- Blob URL 管理（每次渲染前交给定时器延后回收） ----------
   图片用了 loading="lazy"：切页时旧 DOM 里可能还有正在加载的懒图，
   立刻 revoke 会让浏览器报 blob ERR_FILE_NOT_FOUND，所以统一延后 1.5 秒再回收 */
const REVOKE_DELAY = 1500;
const urls = [];
export function revokeLater(list) {
  const arr = Array.from(list || []).filter(Boolean);
  if (!arr.length) return;
  setTimeout(() => {
    for (const u of arr) { try { URL.revokeObjectURL(u); } catch (e) { /* ignore */ } }
  }, REVOKE_DELAY);
}
export function blobUrl(blob) {
  const u = URL.createObjectURL(blob);
  urls.push(u);
  return u;
}
export function revokeBlobUrls() {
  if (!urls.length) return;
  revokeLater(urls.splice(0));
}

/* ---------- 照片取图：统一处理「示例引用 / 缩略图 / 原图」----------
   示例照片只存 src（./seed/xxx.jpg，来自 SW 预缓存，不占数据库）；
   普通照片列表/封面优先用 320px 缩略图 thumb，没有就回退原图 blob；full=true 才用原图 */
export function photoSrc(photo, full = false) {
  if (!photo) return '';
  if (photo.src) return String(photo.src);
  const blob = full ? (photo.blob || photo.thumb) : (photo.thumb || photo.blob);
  return blob ? blobUrl(blob) : '';
}
export function photoImg(photo, { alt = '', full = false, lazy = true } = {}) {
  const src = photoSrc(photo, full);
  if (!src) return '';
  return `<img src="${esc(src)}" alt="${esc(alt)}"${lazy ? ' loading="lazy"' : ''} decoding="async" draggable="false">`;
}

/* ---------- Toast（可带一个操作按钮，比如「撤销」） ---------- */
let toastWrap = null;
export function toast(msg, type = '', opts = {}) {
  const layers = document.getElementById('layers') || document.body;
  if (!toastWrap || !toastWrap.isConnected) {
    toastWrap = document.createElement('div');
    toastWrap.className = 'toast-wrap';
    toastWrap.setAttribute('role', 'status');
    layers.appendChild(toastWrap);
  }
  const el = document.createElement('div');
  el.className = 'toast' + (type ? ' ' + type : '');
  const action = opts && opts.action;
  if (action && action.label) {
    el.classList.add('has-act');
    const span = document.createElement('span');
    span.className = 'toast-msg';
    span.textContent = msg;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'toast-act';
    btn.textContent = action.label;
    let used = false;
    btn.addEventListener('click', async (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      if (used) return;
      used = true;
      el.remove();
      try { if (typeof action.onClick === 'function') await action.onClick(); } catch (e) { console.error(e); }
    });
    el.append(span, btn);
  } else {
    el.textContent = msg;
  }
  toastWrap.appendChild(el);
  while (toastWrap.children.length > 3) toastWrap.firstElementChild.remove();
  const ms = (opts && opts.duration) || (action ? 6500 : 2300);
  setTimeout(() => { el.classList.add('out'); setTimeout(() => el.remove(), 220); }, ms);
}

/* ---------- Busy 遮罩 ---------- */
export function busy(text = '处理中…') {
  const layers = document.getElementById('layers') || document.body;
  const mask = document.createElement('div');
  mask.className = 'busy-mask';
  mask.innerHTML = `<div class="busy-card"><span class="spinner"></span><span>${esc(text)}</span></div>`;
  layers.appendChild(mask);
  return () => mask.remove();
}

/* ---------- 底部弹层 ---------- */
let activeSheet = null;

export function openSheet({ title = '', body = '', onMount, onClose, dismissible = true, className = '' }) {
  closeSheetNow();
  const layers = document.getElementById('layers') || document.body;
  const scrim = document.createElement('div');
  scrim.className = 'scrim';
  const sheet = document.createElement('div');
  sheet.className = 'sheet ' + className;
  sheet.setAttribute('role', 'dialog');
  sheet.setAttribute('aria-modal', 'true');
  sheet.innerHTML = `<div class="grab"></div>${title ? `<h3>${esc(title)}</h3>` : ''}<div class="sheet-body">${body}</div>`;
  layers.append(scrim, sheet);
  document.documentElement.classList.add('no-scroll');
  activeSheet = { scrim, sheet, onClose };
  if (dismissible) scrim.addEventListener('click', () => closeSheet());
  requestAnimationFrame(() => { scrim.classList.add('show'); sheet.classList.add('show'); });
  try { onMount && onMount(sheet, closeSheet); } catch (e) { console.error(e); }
  return sheet;
}

function closeSheetNow() {
  if (!activeSheet) return;
  const a = activeSheet;
  activeSheet = null;
  a.scrim.remove();
  a.sheet.remove();
  if (!document.querySelector('#layers .sheet')) document.documentElement.classList.remove('no-scroll');
  try { a.onClose && a.onClose(); } catch (e) { console.warn(e); }
}

export function closeSheet() {
  closeSheetNow();
}

export function isSheetOpen() { return !!activeSheet; }

/* 清掉所有浮层（路由切换时用，不触发 onClose 以免二次跳转） */
export function dropLayers() {
  if (activeSheet) {
    const a = activeSheet;
    activeSheet = null;
    a.scrim.remove(); a.sheet.remove();
    document.documentElement.classList.remove('no-scroll');
  }
}

/* ---------- 确认框 ---------- */
export function confirmSheet({ title, message = '', okText = '确定', cancelText = '取消', danger = false }) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (done) return; done = true; closeSheet(); resolve(v); };
    openSheet({
      title,
      body: `<p class="sheet-desc">${esc(message)}</p>
        <div class="sheet-actions">
          <button class="btn" data-act="cancel" type="button">${esc(cancelText)}</button>
          <button class="btn ${danger ? 'danger solid' : 'coral'}" data-act="ok" type="button">${esc(okText)}</button>
        </div>`,
      onMount(sheet) {
        sheet.querySelector('[data-act="cancel"]').addEventListener('click', () => finish(false));
        sheet.querySelector('[data-act="ok"]').addEventListener('click', () => finish(true));
      },
      onClose() { if (!done) { done = true; resolve(false); } },
    });
  });
}

/* ---------- 输入框弹层 ---------- */
export function promptSheet({ title, desc = '', value = '', placeholder = '', okText = '保存', maxLength = 40, chips = [], danger = false, inputMode = 'text', hint = '' }) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => { if (done) return; done = true; closeSheet(); resolve(v); };
    const chipsHtml = chips.length
      ? `<div class="quick-chips" style="margin-top:10px">${chips.map((c) => `<button type="button" data-chip="${esc(c)}">${esc(c)}</button>`).join('')}</div>`
      : '';
    openSheet({
      title,
      body: `${desc ? `<p class="sheet-desc">${desc}</p>` : ''}
        <input class="input big" data-input type="text" inputmode="${esc(inputMode)}" maxlength="${maxLength}" placeholder="${esc(placeholder)}" value="${esc(value)}" autocomplete="off" enterkeyhint="done">
        ${chipsHtml}
        ${hint ? `<p class="sheet-desc" style="margin-top:8px">${hint}</p>` : ''}
        <div class="sheet-actions">
          <button class="btn" data-act="cancel" type="button">取消</button>
          <button class="btn ${danger ? 'danger solid' : 'yellow'}" data-act="ok" type="button">${esc(okText)}</button>
        </div>`,
      onMount(sheet) {
        const input = sheet.querySelector('[data-input]');
        const submit = () => {
          const v = input.value.trim();
          if (!v) { input.classList.remove('shake'); void input.offsetWidth; input.classList.add('shake'); input.focus(); return; }
          finish(v);
        };
        sheet.querySelector('[data-act="cancel"]').addEventListener('click', () => finish(null));
        sheet.querySelector('[data-act="ok"]').addEventListener('click', submit);
        input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); submit(); } });
        sheet.querySelectorAll('[data-chip]').forEach((b) => b.addEventListener('click', () => { input.value = b.dataset.chip; input.focus(); }));
        setTimeout(() => { input.focus(); const n = input.value.length; try { input.setSelectionRange(n, n); } catch (e) { /* ignore */ } }, 120);
      },
      onClose() { if (!done) { done = true; resolve(null); } },
    });
  });
}

/* ---------- 选照片（拍照 / 相册） ---------- */
export function sourceSheet({ multiple = false, note = '' } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (files) => { if (done) return; done = true; closeSheet(); resolve(files || []); };
    openSheet({
      title: '添加照片',
      body: `<p class="sheet-desc">${note ? esc(note) : '拍一张，或者从相册里挑。图片会自动压缩后存在这台手机里。'}</p>
        <div class="opt-list">
          <button class="opt-btn" type="button" data-act="cam"><span class="sticker" style="background:var(--yellow-soft)">${icon('camera', '')}</span><span class="main">拍照<small>直接打开后置相机，拍完就回来</small></span></button>
          <button class="opt-btn" type="button" data-act="gal"><span class="sticker" style="background:var(--blue-soft)">${icon('image', '')}</span><span class="main">从相册选${multiple ? '<small>可以一次选好几张</small>' : '<small>从相册或文件里挑一张</small>'}</span></button>
        </div>
        <input type="file" accept="image/*" capture="environment" hidden data-cam>
        <input type="file" accept="image/*" ${multiple ? 'multiple' : ''} hidden data-gal>
        <div class="sheet-actions"><button class="btn ghost" type="button" data-act="cancel">取消</button></div>`,
      onMount(sheet) {
        const cam = sheet.querySelector('[data-cam]');
        const gal = sheet.querySelector('[data-gal]');
        sheet.querySelector('[data-act="cam"]').addEventListener('click', () => cam.click());
        sheet.querySelector('[data-act="gal"]').addEventListener('click', () => gal.click());
        sheet.querySelector('[data-act="cancel"]').addEventListener('click', () => finish([]));
        cam.addEventListener('change', () => finish(Array.from(cam.files || [])));
        gal.addEventListener('change', () => finish(Array.from(gal.files || [])));
      },
      onClose() { if (!done) { done = true; resolve([]); } },
    });
  });
}

/* ---------- 直接调起系统相机 / 相册（不经过弹层） ---------- */
export function pickFiles(kind = 'gal', multiple = false) {
  return new Promise((resolve) => {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = 'image/*';
    if (kind === 'cam') inp.capture = 'environment';
    else if (multiple) inp.multiple = true;
    inp.style.cssText = 'position:fixed;left:-9999px;top:0;width:1px;height:1px;opacity:0;';
    document.body.appendChild(inp);
    let done = false;
    const finish = (arr) => { if (done) return; done = true; inp.remove(); resolve(arr || []); };
    inp.addEventListener('change', () => finish(Array.from(inp.files || [])));
    inp.addEventListener('cancel', () => finish([]));
    try { inp.click(); } catch (e) { finish([]); }
    // 部分环境取消选择不会触发 cancel 事件，聚焦回来后兜底清理
    setTimeout(() => { if (!done && !inp.isConnected) finish([]); }, 60000);
  });
}

/* ---------- 底部标签栏 ---------- */
export function tabbar(active) {
  return `<nav class="tabbar" aria-label="主导航">
    <a class="tab ${active === 'home' ? 'on' : ''}" href="#/home">${icon('home')}<span>首页</span></a>
    <a class="tab ${active === 'expire' ? 'on' : ''}" href="#/expire">${icon('cal')}<span>到期表</span></a>
    <a class="tab tab-add" href="#/new" aria-label="新建储物区"><span class="fab">${icon('plus')}</span></a>
    <a class="tab ${active === 'me' ? 'on' : ''}" href="#/me">${icon('user')}<span>我的</span></a>
  </nav>`;
}

/* ---------- 照片舞台：按原图宽高比适配，不裁不拉 ---------- */
export function fitFrame(frame, imgW, imgH, opts = {}) {
  const holder = frame.parentElement;
  const availW = Math.max(120, holder.clientWidth || 340);
  const vh = window.innerHeight || 640;
  const raw = opts.maxH ?? vh * (opts.vhFactor ?? 0.5);
  const maxH = Math.max(170, Math.min(raw, 620));
  const ratio = imgW && imgH ? imgW / imgH : 4 / 3;
  let w = availW;
  let h = w / ratio;
  if (h > maxH) { h = maxH; w = h * ratio; }
  if (w > availW) { w = availW; h = w / ratio; }
  w = Math.max(80, Math.floor(w));
  h = Math.max(60, Math.floor(h));
  frame.style.width = w + 'px';
  frame.style.height = h + 'px';
  return { w, h };
}

export function decorateBoxes(frame, boxes) {
  const W = frame.clientWidth || 1;
  const H = frame.clientHeight || 1;
  frame.querySelectorAll('.pbox').forEach((el) => {
    const x = +el.dataset.x || 0, y = +el.dataset.y || 0, w = +el.dataset.w || 0, h = +el.dataset.h || 0;
    el.classList.remove('label-in', 'label-right');
    el.classList.toggle('edge-r', (x + w) * W > W - 18);
    el.classList.toggle('edge-b', (y + h) * H > H - 18);
    const lbl = el.querySelector('.pbox-label');
    if (!lbl) return;
    lbl.style.left = '';
    lbl.style.right = '';
    const maxW = Math.max(36, Math.min(132, W - 14));
    lbl.style.maxWidth = maxW + 'px';
    const lw = Math.min(lbl.offsetWidth || 60, maxW);
    const bx = x * W, bw = w * W;
    // 贴近照片顶部：标签收进框内，避免伸出照片上沿
    if (y * H < 26) el.classList.add('label-in');
    // 默认贴在框的左上沿；会超出照片右缘时改为右对齐；右侧也放不下就贴到照片左缘
    if (bx + 6 + lw <= W - 3) return;
    const rightAlignedLeft = bx + bw - 6 - lw;
    if (rightAlignedLeft >= 3) el.classList.add('label-right');
    else lbl.style.left = (2 - bx) + 'px';
  });
}

/* 适配 + 跟随容器尺寸变化重算；返回清理函数 */
export function fitAndWatch(frame, imgW, imgH, boxes, opts) {
  const apply = () => {
    if (!frame.isConnected) return;
    fitFrame(frame, imgW, imgH, opts);
    if (boxes) decorateBoxes(frame, boxes);
  };
  apply();
  const ro = new ResizeObserver(apply);
  ro.observe(frame.parentElement);
  window.addEventListener('resize', apply);
  window.addEventListener('orientationchange', apply);
  return () => { ro.disconnect(); window.removeEventListener('resize', apply); window.removeEventListener('orientationchange', apply); };
}

/* 缩略图（object-fit: cover）里框高亮的位置：把归一化坐标换算成缩略图内的百分比 */
export function coverBoxStyle(box, imgW, imgH, cw, ch) {
  const iw = imgW || 4, ih = imgH || 3;
  const scale = Math.max(cw / iw, ch / ih);
  const dw = iw * scale, dh = ih * scale;
  const ox = (cw - dw) / 2, oy = (ch - dh) / 2;
  const left = ox + box.x * dw, top = oy + box.y * dh, w = box.w * dw, h = box.h * dh;
  return `left:${(left / cw * 100).toFixed(2)}%;top:${(top / ch * 100).toFixed(2)}%;width:${(w / cw * 100).toFixed(2)}%;height:${(h / ch * 100).toFixed(2)}%`;
}

/* 输入框非法时的抖动 */
export function shake(el) {
  if (!el) return;
  el.classList.remove('shake'); void el.offsetWidth; el.classList.add('shake');
  try { el.focus(); } catch (e) { /* ignore */ }
}

export function clampBox(b) {
  const w = clamp(b.w, 0.04, 1), h = clamp(b.h, 0.04, 1);
  const x = clamp(b.x, 0, 1 - w), y = clamp(b.y, 0, 1 - h);
  return { x, y, w, h };
}
