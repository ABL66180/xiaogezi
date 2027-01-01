// 我的：数据概览 + 备份恢复 / 分类管理 / 分享接收 / 装到桌面 / 清空
import { stats, clearAllData } from '../repo.js';
import { fmtBytes } from '../util.js';
import { icon, tabbar, toast, confirmSheet } from '../ui.js';

export async function render(ctx) {
  const s = await stats();
  const inst = ctx.install.state();
  const installed = inst.installed;
  const native = !!inst.native;

  const html = `
  <section class="page tabbed s-me">
    <header class="topbar">
      <span class="top-spacer"></span>
      <div class="topbar-title"><h2>我的</h2><small>本地数据与设置</small></div>
      <span class="top-spacer"></span>
    </header>

    <div class="me-card">
      <svg class="me-mascot" viewBox="0 0 84 84" aria-hidden="true"><use href="#mascot"></use></svg>
      <div>
        <b>本地小管家</b>
        <small>数据只存在这台手机里，没有账号、不上传云端</small>
      </div>
      <span class="me-badge">本地</span>
    </div>

    <div class="stat-row">
      <div class="stat" style="--sb:var(--yellow-soft);--st:-1.4deg"><b>${s.areas}</b><small>储物区</small></div>
      <div class="stat" style="--sb:var(--mint-soft);--st:1deg"><b>${s.boxes}</b><small>格子</small></div>
      <div class="stat" style="--sb:var(--blue-soft);--st:-.8deg"><b>${s.items}</b><small>件东西</small></div>
    </div>
    <div class="me-usage">照片 ${s.photos} 张 · 占用约 ${fmtBytes(s.bytes)}</div>

    <div class="me-list">
      ${native ? '' : `<button class="me-row ${installed ? '' : 'highlight'}" type="button" data-install>
        <span class="sticker" style="background:var(--coral-soft);transform:rotate(-2deg)">${icon('install', '')}</span>
        <span class="me-row-main"><b>装到桌面${installed ? '（已装好）' : ''}</b><small>${installed ? '现在就是从桌面图标打开的' : '添加到主屏幕，以后像 App 一样打开'}</small></span>
        ${icon('chev', 'chev')}
      </button>`}
      <a class="me-row" href="#/me/backup">
        <span class="sticker" style="background:var(--yellow-soft);transform:rotate(-2deg)">${icon('download', '')}</span>
        <span class="me-row-main"><b>备份与恢复</b><small>导出 / 导入整份数据，换手机不丢</small></span>
        ${icon('chev', 'chev')}
      </a>
      <a class="me-row" href="#/me/categories">
        <span class="sticker" style="background:var(--mint-soft);transform:rotate(2deg)">${icon('tag', '')}</span>
        <span class="me-row-main"><b>分类管理</b><small>增删改分类，加东西时同步生效</small></span>
        ${icon('chev', 'chev')}
      </a>
      <a class="me-row" href="#/me/share">
        <span class="sticker" style="background:var(--blue-soft);transform:rotate(-2deg)">${icon('share', '')}</span>
        <span class="me-row-main"><b>分享储物柜给别人</b><small>选一个储物柜，打包成文件发出去</small></span>
        ${icon('chev', 'chev')}
      </a>
      <a class="me-row" href="#/me/backup?receive=1">
        <span class="sticker" style="background:var(--lilac-soft);transform:rotate(2deg)">${icon('import', '')}</span>
        <span class="me-row-main"><b>接收别人的储物柜</b><small>导入朋友发来的分享包，收进自己这里</small></span>
        ${icon('chev', 'chev')}
      </a>
      <button class="me-row danger" type="button" data-clear>
        <span class="sticker" style="transform:rotate(-2deg)">${icon('trash', '')}</span>
        <span class="me-row-main"><b>清空所有数据</b><small>删掉这台手机上的全部内容，要再确认一次</small></span>
        ${icon('chev', 'chev')}
      </button>
    </div>

    <div class="me-foot">记得偶尔备份一下，换手机才不慌～<div class="ver-line">小格子 v1.0 · 本地版 · 数据不上传</div></div>
    ${tabbar('me')}
  </section>`;

  return {
    html,
    title: '我的',
    mount(root) {
      const instBtn = root.querySelector('[data-install]');
      if (instBtn) instBtn.addEventListener('click', () => ctx.install.open());
      root.querySelector('[data-clear]').addEventListener('click', async () => {
        const first = await confirmSheet({
          title: '清空所有数据？',
          message: s.areas ? `这台手机上的 ${s.areas} 个储物区、${s.photos} 张照片、${s.boxes} 个格子、${s.items} 件东西都会删掉，不能撤销。` : '现在本来就没有数据，清空只是恢复默认设置。',
          okText: '继续', cancelText: '先不清', danger: true,
        });
        if (!first) return;
        const second = await confirmSheet({
          title: '真的确定吗？',
          message: s.areas ? '清空后没法恢复。如果还想留着，建议先去「备份与恢复」导出一份。' : '清空后就回到刚装好时的样子。',
          okText: '确定清空，不后悔', cancelText: '再想想', danger: true,
        });
        if (!second) return;
        await clearAllData();
        ctx.go('#/me', { replace: true });
        toast('清空啦，可以从头开始记录自己的东西了', 'ok');
      });
    },
    cleanup() {},
  };
}
