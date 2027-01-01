// 分享储物柜：选一个储物柜打成 zip 分享包，发文件给朋友
import { allData } from '../repo.js';
import { esc, fmtBytes } from '../util.js';
import { icon, blobUrl, busy, toast } from '../ui.js';
import { buildBackup, downloadBlob, shareBlob } from '../backup.js';

export async function render(ctx) {
  const data = await allData();
  const areas = data.areas.map((a) => {
    const photos = data.photos.filter((p) => p.areaId === a.id);
    const boxes = data.boxes.filter((b) => b.areaId === a.id);
    const items = data.items.filter((i) => i.areaId === a.id);
    return { ...a, photos, boxes, items, cover: photos[0] || null };
  });

  if (!areas.length) {
    return {
      html: `<section class="page">
        <header class="topbar">
          <button class="icon-btn ghost" type="button" data-back aria-label="返回">${icon('back')}</button>
          <div class="topbar-title"><h2>分享储物柜</h2></div>
          <span class="top-spacer"></span>
        </header>
        <div class="empty-box">
          <svg class="mini-mascot" viewBox="0 0 84 84" aria-hidden="true"><use href="#mascot"></use></svg>
          <b>还没有可以分享的储物柜</b>
          <small>先建一个储物区、放几件东西，再回来打包分享。</small>
          <a class="btn coral" href="#/new">${icon('plus')}新建储物区</a>
        </div>
      </section>`,
      title: '分享储物柜',
      mount(root) { root.querySelector('[data-back]').addEventListener('click', () => ctx.back('#/me')); },
      cleanup() {},
    };
  }

  let selected = areas[0].id;

  const list = areas.map((a, i) => `<button type="button" class="area-pick${i === 0 ? ' on' : ''}" data-area="${a.id}">
      <span class="ap-thumb">${a.cover ? `<img src="${blobUrl(a.cover.blob)}" alt="" loading="lazy" decoding="async" draggable="false">` : ''}</span>
      <span class="ap-main"><b>${esc(a.name)}</b><small>${a.photos.length} 张照片 · ${a.boxes.length} 个格子 · ${a.items.length} 件东西</small></span>
      <span class="ap-check">${icon('check', '')}</span>
    </button>`).join('');

  const html = `
  <section class="page s-share">
    <header class="topbar">
      <button class="icon-btn ghost" type="button" data-back aria-label="返回">${icon('back')}</button>
      <div class="topbar-title"><h2>分享储物柜</h2><small>打包成一个文件，发给朋友</small></div>
      <span class="top-spacer"></span>
    </header>

    <div class="sec-head" style="padding-bottom:4px"><h3>选一个要分享的储物柜</h3></div>
    <div class="area-pick-list" id="pickList">${list}</div>

    <div class="panel" style="margin-top:14px">
      <h3>${icon('share', '')}怎么分享</h3>
      <p>点「生成分享包」会打出一个 zip 文件，里面只有选中的这个储物柜的照片和记录，不会带上你别的储物柜。</p>
      <p>把文件发到微信或网盘给对方，对方在小格子里点「我的 → 接收别人的储物柜」导入就能看。</p>
      <button class="btn coral block" type="button" id="btnFile">${icon('download', '')}生成分享包</button>
      <button class="btn block" type="button" id="btnShare" style="margin-top:9px">${icon('share', '')}直接分享给朋友</button>
    </div>
  </section>`;

  return {
    html,
    title: '分享储物柜',
    mount(root) {
      root.querySelector('[data-back]').addEventListener('click', () => ctx.back('#/me'));
      const pickList = root.querySelector('#pickList');
      pickList.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-area]');
        if (!btn) return;
        selected = btn.dataset.area;
        pickList.querySelectorAll('[data-area]').forEach((b) => b.classList.toggle('on', b === btn));
      });

      async function make(share) {
        const area = areas.find((a) => a.id === selected);
        if (!area) return;
        const done = busy('正在打包分享包…');
        try {
          const { blob, filename, counts } = await buildBackup({ areaIds: [area.id] });
          done();
          if (share) {
            const ok = await shareBlob(blob, filename, `小格子 · ${area.name}`);
            if (!ok) { downloadBlob(blob, filename); toast('这个浏览器不能直接分享，已经把分享包存到下载目录啦'); }
          } else {
            downloadBlob(blob, filename);
            toast(`已生成「${area.name}」分享包（${fmtBytes(blob.size)}）`, 'ok');
          }
        } catch (e) {
          done();
          console.error(e);
          toast('打包失败：' + (e && e.message ? e.message : '再试一次'));
        }
      }

      root.querySelector('#btnFile').addEventListener('click', () => make(false));
      root.querySelector('#btnShare').addEventListener('click', () => make(true));
    },
    cleanup() {},
  };
}
