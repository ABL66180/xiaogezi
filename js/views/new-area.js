// 新建储物区：拍照/相册选封面 + 可选角度 + 起名字
import { createArea } from '../repo.js';
import { compressFiles } from '../img.js';
import { esc } from '../util.js';
import { icon, mascot, sourceSheet, pickFiles, busy, toast, shake } from '../ui.js';

const QUICK_NAMES = ['衣柜', '书柜', '冰箱', '鞋柜', '抽屉', '厨房'];
const MAX_EXTRA = 4;

export async function render(ctx) {
  const state = { picked: [], name: '' };
  const urls = [];
  const u = (blob) => { const x = URL.createObjectURL(blob); urls.push(x); return x; };
  let root = null;

  function pickHTML() {
    if (!state.picked.length) {
      return `<div class="pick-empty">
        <svg class="mini-mascot" viewBox="0 0 84 84" style="width:76px;height:76px;transform:rotate(-5deg)" aria-hidden="true"><use href="#mascot"></use></svg>
        <p>先放一张柜子的照片</p>
        <div class="pick-btns">
          <button class="btn yellow" type="button" data-direct="cam">${icon('camera')}拍照</button>
          <button class="btn" type="button" data-direct="gal">${icon('image')}从相册选</button>
        </div>
        <small class="pick-sub">正对着柜子拍一张就很好看</small>
      </div>`;
    }
    const cover = state.picked[0];
    return `<img src="${u(cover.blob)}" alt="储物区封面照片" draggable="false">
      <span class="picked-tag">封面</span>
      <button class="repick" type="button" data-repick>${icon('camera')}换一张</button>`;
  }

  function slotsHTML() {
    const extras = state.picked.slice(1);
    return `<span class="lbl">其他角度</span>
      ${extras.map((p, i) => `<span class="slot"><img src="${u(p.blob)}" alt="角度 ${i + 2}"><button class="slot-x" type="button" data-rm="${i + 1}" aria-label="删掉这张角度">${icon('x')}</button></span>`).join('')}
      ${extras.length < MAX_EXTRA ? `<button class="slot add" type="button" data-add-angle aria-label="添加其他角度">${icon('plus')}</button>` : ''}
      ${extras.length === 0 ? `<span class="slot-note">可以再加 ${MAX_EXTRA} 张（拉开抽屉、侧面…），现在不加也行</span>` : ''}`;
  }

  function sync() {
    const pick = root.querySelector('#pick');
    const slots = root.querySelector('#slots');
    if (pick) pick.innerHTML = pickHTML();
    if (slots) slots.innerHTML = slotsHTML();
    bindPick();
  }

  async function compressInto(files, mode) {
    if (!files.length) return;
    const extrasNow = Math.max(0, state.picked.length - 1);
    const limit = mode === 'cover' ? 1 : Math.max(1, MAX_EXTRA - extrasNow);
    const done = busy('正在压缩照片…');
    try {
      const { photos, skipped } = await compressFiles(files, { limit });
      done();
      if (!photos.length) { toast('这张照片读不出来，换一张 JPG / PNG 试试'); return; }
      if (mode === 'cover') {
        if (state.picked.length) state.picked[0] = photos[0];
        else state.picked.push(photos[0]);
      } else {
        state.picked.push(...photos);
      }
      if (skipped > 0) toast(`有 ${skipped} 张读不出来，已经跳过`);
      sync();
    } catch (e) {
      done();
      console.error(e);
      toast('照片处理失败，再试一次');
    }
  }

  async function directPick(kind) {
    const files = await pickFiles(kind, false);
    await compressInto(files, 'cover');
  }

  async function repick() {
    const files = await sourceSheet({ multiple: false, note: '换一张封面照片。' });
    await compressInto(files, 'cover');
  }

  async function addAngle() {
    const files = await sourceSheet({ multiple: true, note: `选其他角度的照片，最多再加 ${MAX_EXTRA} 张。` });
    await compressInto(files, 'extra');
  }

  function bindPick() {
    const pick = root.querySelector('#pick');
    const slots = root.querySelector('#slots');
    pick.querySelectorAll('[data-direct]').forEach((b) => b.addEventListener('click', () => directPick(b.dataset.direct)));
    const re = pick.querySelector('[data-repick]');
    if (re) re.addEventListener('click', repick);
    slots.querySelectorAll('[data-rm]').forEach((b) => b.addEventListener('click', () => {
      state.picked.splice(Number(b.dataset.rm), 1);
      sync();
    }));
    const add = slots.querySelector('[data-add-angle]');
    if (add) add.addEventListener('click', addAngle);
  }

  const html = `
  <section class="page has-cta s-new">
    <header class="topbar">
      <button class="icon-btn ghost" type="button" data-back aria-label="返回">${icon('back')}</button>
      <div class="topbar-title"><h2>新建储物区</h2><small>拍一张柜子，给它安个家</small></div>
      <span class="top-spacer"></span>
    </header>

    <div class="photo-pick" id="pick"></div>
    <div class="angle-slots" id="slots"></div>

    <div class="form" style="margin-top:13px">
      <div class="f-block">
        <label class="f-label" for="areaName"><b>给它起个名字</b><i>最多 20 个字</i></label>
        <input class="input big" id="areaName" type="text" maxlength="20" placeholder="比如：衣柜、冰箱、书桌抽屉" value="${esc(state.name)}" autocomplete="off" enterkeyhint="done">
        <div class="quick-chips" style="margin-top:9px">
          ${QUICK_NAMES.map((n) => `<button type="button" data-name="${n}">${n}</button>`).join('')}
        </div>
      </div>
    </div>

    <div class="mini-tip">
      ${mascot('mini-mascot')}
      <div><b>拍照小提示：</b>把柜门打开、正对着拍一张就够用；拉开抽屉、侧面这些角度，可以现在补，也能以后再加。</div>
    </div>

    <div class="bottom-cta">
      <button class="btn coral" type="button" id="btnNext">下一步：在照片上框格子 ${icon('arrow')}</button>
    </div>
  </section>`;

  return {
    html,
    title: '新建储物区',
    mount(el) {
      root = el;
      sync();
      const nameInput = el.querySelector('#areaName');
      nameInput.addEventListener('input', () => { state.name = nameInput.value; });
      nameInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); nameInput.blur(); } });
      el.querySelectorAll('[data-name]').forEach((b) => b.addEventListener('click', () => {
        nameInput.value = b.dataset.name;
        state.name = b.dataset.name;
      }));
      el.querySelector('[data-back]').addEventListener('click', () => ctx.back('#/home'));
      el.querySelector('#btnNext').addEventListener('click', async () => {
        if (!state.picked.length) { toast('先加一张柜子的照片吧'); shake(el.querySelector('#pick')); return; }
        const name = nameInput.value.trim();
        if (!name) { toast('给它起个名字吧'); shake(nameInput); return; }
        const done = busy('正在建储物区…');
        try {
          const id = await createArea({
            name,
            photos: state.picked.map((p, i) => ({ ...p, caption: i === 0 ? '正面照' : `角度 ${i + 1}` })),
          });
          done();
          ctx.go('#/area/' + id + '?edit=1', { replace: true });
          toast('建好啦，现在在照片上框出格子吧', 'ok');
        } catch (e) {
          done();
          console.error(e);
          toast('没建成：' + (e && e.message ? e.message : '未知错误'));
        }
      });
    },
    cleanup() { urls.forEach((x) => URL.revokeObjectURL(x)); urls.length = 0; },
  };
}
