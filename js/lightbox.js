// 全屏看图弹层：双指缩放（1×–4×）、放大后拖动、双击放大/复位、1× 时左右滑切图、下滑或点空白关闭
import { esc, clamp } from './util.js';
import { icon, photoSrc } from './ui.js';

const MAX_SCALE = 4;
const TAP_SLOP = 10; // 手指按下到抬起移动不超过这么多像素，仍算「轻点」（给双击留一点抖动空间）
const DOUBLE_TAP_MS = 360;
const DOUBLE_TAP_DIST = 36;
let active = null;

export function closeLightbox() {
  if (!active) return;
  const a = active;
  active = null;
  try { a.destroy(); } catch (e) { /* ignore */ }
}

/* photos：照片数组（储物区照片或物品特写，带 blob / thumb / src 的都行）；start：从第几张开始 */
export function openLightbox(photos, start = 0, opts = {}) {
  const list = (photos || []).map((p) => ({ photo: p, src: photoSrc(p, true) })).filter((x) => x.src);
  if (!list.length) return;
  closeLightbox();
  const alt = opts.alt || '照片';
  const layers = document.getElementById('layers') || document.body;
  const root = document.createElement('div');
  root.className = 'lightbox';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-label', '看大图');
  root.innerHTML = `<div class="lb-top">
      <span class="lb-count" id="lbCount"></span>
      <button class="lb-close" type="button" data-lb-close aria-label="关闭">${icon('x')}</button>
    </div>
    <div class="lb-stage" id="lbStage">
      <div class="lb-track" id="lbTrack">${list.map((x, i) => `<div class="lb-slide"><img src="${esc(x.src)}" alt="${esc(alt)} ${i + 1}" draggable="false" decoding="async"></div>`).join('')}</div>
    </div>
    ${list.length > 1 ? `<div class="lb-dots" id="lbDots">${list.map((_, i) => `<button type="button" class="lb-dot" data-lb-dot="${i}" aria-label="第 ${i + 1} 张"></button>`).join('')}</div>
      <div class="lb-hint">左右滑看别的 · 双击放大 · 下滑关闭</div>` : '<div class="lb-hint">双击放大 · 下滑关闭</div>'}`;
  layers.appendChild(root);
  document.documentElement.classList.add('no-scroll');

  const stage = root.querySelector('#lbStage');
  const track = root.querySelector('#lbTrack');
  const dotsWrap = root.querySelector('#lbDots');
  const countEl = root.querySelector('#lbCount');
  const imgs = Array.from(track.querySelectorAll('img'));

  let idx = clamp(start | 0, 0, list.length - 1);
  let scale = 1;
  let tx = 0;
  let ty = 0;
  let W = 0;
  let H = 0;
  const pointers = new Map();
  let mode = ''; // '' | 'pan' | 'pinch' | 'swipe-h' | 'swipe-v' | 'x-ignore'
  let drag = null;
  let lastTap = { t: 0, x: 0, y: 0 };
  let destroyed = false;

  const measure = () => {
    W = stage.clientWidth || window.innerWidth;
    H = stage.clientHeight || window.innerHeight;
  };
  measure();

  const clampPan = (s, x, y) => {
    const img = imgs[idx];
    const iw = (img && img.offsetWidth) || W;
    const ih = (img && img.offsetHeight) || H;
    const mx = Math.max(0, (iw * s - W) / 2);
    const my = Math.max(0, (ih * s - H) / 2);
    return { x: clamp(x, -mx, mx), y: clamp(y, -my, my) };
  };

  const apply = (animate = false) => {
    track.classList.toggle('anim', !!animate);
    stage.style.transition = animate ? 'transform .22s ease' : 'none';
    const dragX = (mode === 'swipe-h' && drag) ? drag.dx : 0;
    track.style.transform = `translate3d(${(-idx * W) + dragX}px,0,0)`;
    stage.style.transform = (mode === 'swipe-v' && drag && drag.dy > 0) ? `translate3d(0,${drag.dy}px,0)` : '';
    imgs.forEach((im, i) => {
      im.classList.toggle('anim', !!animate);
      im.style.transform = i === idx ? `translate3d(${tx}px,${ty}px,0) scale(${scale})` : '';
    });
    if (countEl) countEl.textContent = `${idx + 1} / ${list.length}`;
    if (dotsWrap) dotsWrap.querySelectorAll('.lb-dot').forEach((d, i) => d.classList.toggle('on', i === idx));
  };

  const resetZoom = (animate = true) => {
    scale = 1;
    tx = 0;
    ty = 0;
    apply(animate);
  };

  const goTo = (n, animate = true) => {
    const next = clamp(n, 0, list.length - 1);
    if (next === idx) { apply(animate); return; }
    idx = next;
    scale = 1;
    tx = 0;
    ty = 0;
    mode = '';
    drag = null;
    apply(animate);
  };

  const stagePos = (e) => {
    const r = stage.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const onDown = (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    try { stage.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    const p = stagePos(e);
    pointers.set(e.pointerId, p);
    if (pointers.size === 1) {
      mode = scale > 1.01 ? 'pan' : '';
      drag = {
        x0: p.x, y0: p.y, tx0: tx, ty0: ty, dx: 0, dy: 0,
        t0: Date.now(), moved: false, onImg: !!e.target.closest('img'),
      };
    } else if (pointers.size === 2) {
      const ps = Array.from(pointers.values());
      const mid = { x: (ps[0].x + ps[1].x) / 2, y: (ps[0].y + ps[1].y) / 2 };
      const dist = Math.hypot(ps[0].x - ps[1].x, ps[0].y - ps[1].y) || 1;
      mode = 'pinch';
      drag = { mid0: mid, dist0: dist, scale0: scale, tx0: tx, ty0: ty, t0: Date.now(), moved: true, onImg: true };
    }
  };

  const onMove = (e) => {
    if (!pointers.has(e.pointerId)) return;
    e.preventDefault();
    const p = stagePos(e);
    pointers.set(e.pointerId, p);
    if (!drag) return;

    if (mode === 'pinch' && pointers.size >= 2) {
      const ps = Array.from(pointers.values());
      const mid = { x: (ps[0].x + ps[1].x) / 2, y: (ps[0].y + ps[1].y) / 2 };
      const dist = Math.hypot(ps[0].x - ps[1].x, ps[0].y - ps[1].y) || 1;
      const ns = clamp(drag.scale0 * (dist / drag.dist0), 1, MAX_SCALE);
      // 以捏合开始时两指中点为锚，缩放时让那个点尽量跟手
      const cx = W / 2;
      const cy = H / 2;
      const px = (drag.mid0.x - cx - drag.tx0) / drag.scale0;
      const py = (drag.mid0.y - cy - drag.ty0) / drag.scale0;
      scale = ns;
      if (scale <= 1.001) {
        scale = 1;
        tx = 0;
        ty = 0;
      } else {
        tx = mid.x - cx - px * ns;
        ty = mid.y - cy - py * ns;
        const c = clampPan(scale, tx, ty);
        tx = c.x;
        ty = c.y;
      }
      apply(false);
      return;
    }

    const dx = p.x - drag.x0;
    const dy = p.y - drag.y0;
    if (Math.hypot(dx, dy) > TAP_SLOP) drag.moved = true;

    if (mode === 'pan') {
      drag.dx = dx;
      drag.dy = dy;
      const c = clampPan(scale, drag.tx0 + dx, drag.ty0 + dy);
      tx = c.x;
      ty = c.y;
      apply(false);
      return;
    }

    if (mode === '') {
      if (!drag.moved) return;
      if (Math.abs(dx) >= Math.abs(dy)) mode = list.length > 1 ? 'swipe-h' : 'x-ignore';
      else mode = 'swipe-v';
    }
    if (mode === 'swipe-h') {
      let vx = dx;
      const atEdge = (idx === 0 && dx > 0) || (idx === list.length - 1 && dx < 0);
      if (atEdge) vx = dx * 0.35;
      drag.dx = vx;
      drag.dy = dy;
      apply(false);
    } else if (mode === 'swipe-v') {
      drag.dy = Math.max(0, dy);
      apply(false);
    }
  };

  // 轻点：点空白关闭（1×）、点空白复位（放大时）、双击在 1×↔2× 之间切换
  const handleTap = (p, onImg) => {
    const now = Date.now();
    const near = Math.hypot(p.x - lastTap.x, p.y - lastTap.y) < DOUBLE_TAP_DIST && now - lastTap.t < DOUBLE_TAP_MS;
    if (near) {
      // 双击：放大到 2×（以点击点为中心）或复位
      lastTap = { t: 0, x: 0, y: 0 };
      if (scale > 1.05) { resetZoom(true); return; }
      const x0 = p.x - W / 2;
      const y0 = p.y - H / 2;
      const px = (x0 - tx) / scale;
      const py = (y0 - ty) / scale;
      scale = 2;
      tx = x0 - px * 2;
      ty = y0 - py * 2;
      const c = clampPan(scale, tx, ty);
      tx = c.x;
      ty = c.y;
      apply(true);
      return;
    }
    lastTap = { t: now, x: p.x, y: p.y };
    if (scale > 1.05) {
      if (!onImg) resetZoom(true);
      return;
    }
    if (!onImg) closeLightbox(); // 点空白处关闭
  };

  const onUp = (e) => {
    if (!pointers.has(e.pointerId)) return;
    const p = stagePos(e);
    pointers.delete(e.pointerId);
    try { stage.releasePointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    const d = drag;
    if (!d) { if (!pointers.size) mode = ''; return; }

    if (mode === 'pinch') {
      if (pointers.size === 1) {
        // 松开一根手指：剩下那根继续能拖
        const rest = Array.from(pointers.values())[0];
        if (scale <= 1.02) { scale = 1; tx = 0; ty = 0; mode = ''; }
        else mode = 'pan';
        drag = { x0: rest.x, y0: rest.y, tx0: tx, ty0: ty, t0: Date.now(), moved: true, onImg: true };
        apply(true);
        return;
      }
      if (scale <= 1.02) { scale = 1; tx = 0; ty = 0; }
      else { const c = clampPan(scale, tx, ty); tx = c.x; ty = c.y; }
      mode = '';
      drag = null;
      apply(true);
      return;
    }

    if (pointers.size > 0) return; // 还有别的手指在屏幕上
    const dx = p.x - d.x0;
    const dy = p.y - d.y0;
    const dt = Date.now() - d.t0;

    if (mode === 'swipe-h') {
      const threshold = Math.min(110, W * 0.18);
      let next = idx;
      if (dx < -threshold || (dt < 260 && dx < -36)) next = idx + 1;
      else if (dx > threshold || (dt < 260 && dx > 36)) next = idx - 1;
      mode = '';
      drag = null;
      if (next !== idx && next >= 0 && next < list.length) goTo(next, true);
      else apply(true);
      return;
    }
    if (mode === 'swipe-v') {
      const close = d.dy > 110 || (dt < 260 && d.dy > 46);
      mode = '';
      drag = null;
      if (close) { closeLightbox(); return; }
      apply(true);
      return;
    }
    const isTap = !d.moved && dt <= 420;
    if (mode === 'pan' || mode === 'x-ignore') {
      // 放大后轻点也可能是双击复位 / 点空白复位，所以先按轻点处理
      mode = '';
      drag = null;
      if (isTap) handleTap(p, d.onImg);
      else apply(true);
      return;
    }

    // 轻点（没有拖动）
    drag = null;
    if (!isTap) { apply(true); return; }
    handleTap(p, d.onImg);
  };

  const onCancel = (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.delete(e.pointerId);
    if (!pointers.size) { mode = ''; drag = null; apply(true); }
  };

  const onRootClick = (e) => {
    const t = e.target;
    if (t.closest('[data-lb-close]')) { closeLightbox(); return; }
    const dot = t.closest('[data-lb-dot]');
    if (dot) {
      const n = Number(dot.dataset.lbDot) || 0;
      if (n !== idx) goTo(n, true);
    }
  };

  const onKey = (e) => {
    if (!root.isConnected) { cleanup(); return; }
    if (e.key === 'Escape') { e.preventDefault(); closeLightbox(); }
    else if (e.key === 'ArrowLeft' && list.length > 1) goTo(idx - 1, true);
    else if (e.key === 'ArrowRight' && list.length > 1) goTo(idx + 1, true);
  };

  const onResize = () => {
    measure();
    scale = 1;
    tx = 0;
    ty = 0;
    apply(false);
  };

  const onCtx = (e) => e.preventDefault();

  const cleanup = () => {
    window.removeEventListener('keydown', onKey);
    window.removeEventListener('resize', onResize);
  };

  stage.addEventListener('pointerdown', onDown);
  stage.addEventListener('pointermove', onMove, { passive: false });
  stage.addEventListener('pointerup', onUp);
  stage.addEventListener('pointercancel', onCancel);
  stage.addEventListener('contextmenu', onCtx);
  root.addEventListener('click', onRootClick);
  window.addEventListener('keydown', onKey);
  window.addEventListener('resize', onResize);

  const destroy = () => {
    if (destroyed) return;
    destroyed = true;
    cleanup();
    root.remove();
    // 页面上没有别的浮层时把滚动锁解开（.sheet / 其它 lightbox 还在的话保持锁定）
    if (!document.querySelector('#layers .sheet') && !document.querySelector('#layers .lightbox') && !document.querySelector('#layers .busy-mask')) {
      document.documentElement.classList.remove('no-scroll');
    }
  };

  active = { destroy };
  apply(false);
}
