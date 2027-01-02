// 我的：数据概览 + 备份恢复 / 分类管理 / 分享接收 / 关于与更新 / 装到桌面 / 清空
import { stats, clearAllData, allData } from '../repo.js';
import { getMeta } from '../db.js';
import { openLoanOf, loanDays } from '../remind.js';
import { slimCandidates, estimateSlim } from '../slim.js';
import { clearRecent } from '../recent.js';
import { fmtBytes, esc, stamp, APP_VERSION, APP_BUILD, failTip } from '../util.js';
import { icon, tabbar, toast, confirmSheet, openSheet, closeSheet } from '../ui.js';

export async function render(ctx) {
  const s = await stats();
  const data = await allData(); // 命中读缓存，几乎不花时间；借出与旧照片入口都从这里算
  const inst = ctx.install.state();
  const installed = inst.installed;
  const native = !!inst.native;
  const lastBackup = await getMeta('lastBackup', null);
  const backupDays = lastBackup ? Math.floor((Date.now() - lastBackup) / 864e5) : null;
  const backupSub = lastBackup
    ? (backupDays <= 0 ? '上次备份：今天' : `上次备份：${backupDays} 天前`) + ' · 导出 / 导入整份数据'
    : '还没备份过 · 换手机前建议导出一份';

  /* 借出去还没归还的：入口固定显示，没有借出时也能点进去看空态说明 */
  const outLoans = [];
  for (const it of data.items) {
    const open = openLoanOf(it);
    if (open) outLoans.push({ name: it.name, who: String(open.who || ''), days: loanDays(open) });
  }
  let loanSub = '还没有借出去的东西 · 在物品页记一笔借出，借出去的都会列在这里';
  if (outLoans.length) {
    const m = new Map();
    for (const l of outLoans) m.set(l.who, (m.get(l.who) || 0) + 1);
    const arr = Array.from(m.entries()).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'zh'));
    loanSub = arr.slice(0, 2).map(([w, c]) => `${w} ${c} 件`).join(' · ') + (arr.length > 2 ? ` 等 ${arr.length} 人` : '')
      + ` · 最久 ${outLoans.reduce((mx, l) => Math.max(mx, l.days), 0)} 天`;
  }

  /* 可整理的旧照片（长边超过当前规格）：入口固定显示，没有需要整理的照片时点进去有说明 */
  const slimCands = slimCandidates(data);
  const slimEst = estimateSlim(slimCands);
  const slimSub = slimCands.length
    ? `长边超过规格的旧照片可以压一压，约省 ${fmtBytes(slimEst.save)}`
    : '没有需要整理的旧照片 · 只处理长边超过规格的照片';

  const preImportRow = await getMeta('preImport', null);
  const preSlimRow = await getMeta('preSlim', null);
  const wipeExtras = [];
  if (s.trashCount) wipeExtras.push(`最近删除里的 ${s.trashCount} 条`);
  if (preImportRow && preImportRow.blob) wipeExtras.push('导入前的保护备份');
  if (preSlimRow && preSlimRow.blob) wipeExtras.push('整理照片前的保护备份');
  const wipeTail = wipeExtras.length ? `；${wipeExtras.join('、')}也会一起清掉` : '';

  async function openAbout() {
    const persisted = await getMeta('persisted', null);
    const storeText = native
      ? '安装包内数据，清理浏览器缓存不影响'
      : (persisted ? '已开启防清理保护' : '未开启，建议装到桌面后使用');
    const lastB = await getMeta('lastBackup', null);
    const backupText = lastB ? stamp(new Date(lastB)).full : '还没备份过';
    openSheet({
      title: '关于小格子',
      body: `<div class="about-card">
          <svg class="about-mascot" viewBox="0 0 84 84" aria-hidden="true"><use href="#mascot"></use></svg>
          <div><b>小格子 v${APP_VERSION}</b><small>构建日期：${APP_BUILD} · 本地版</small></div>
        </div>
        <div class="about-rows">
          <div><span>数据保护</span><b>${esc(storeText)}</b></div>
          <div><span>上次备份</span><b>${esc(backupText)}</b></div>
          <div><span>存储占用</span><b>照片 ${s.photos} 张 · 约 ${fmtBytes(s.bytes)}${s.trashCount ? `（最近删除另有 ${fmtBytes(s.trashBytes)}）` : ''}</b></div>
          <div><span>数据位置</span><b>只存在这台手机里，不上传云端</b></div>
        </div>
        ${native
          ? '<p class="sheet-desc" style="margin-top:10px">安装包版不会自动更新。以后出了新版本，到发布页下载新的安装包覆盖安装就行，数据会保留。</p>'
          : '<p class="sheet-desc" style="margin-top:10px">点下面按钮看看网上有没有新版本。</p>'}
        <button class="btn yellow block" type="button" data-check-update>${icon('download', '')}${native ? '怎么更新' : '检查更新'}</button>
        <p class="about-msg" id="aboutMsg" role="status"></p>
        <div class="sheet-actions"><button class="btn" type="button" data-close>关闭</button></div>`,
      onMount(sheet) {
        sheet.querySelector('[data-close]').addEventListener('click', () => closeSheet());
        const msg = sheet.querySelector('#aboutMsg');
        const btn = sheet.querySelector('[data-check-update]');
        btn.addEventListener('click', async () => {
          if (native) {
            msg.textContent = `当前是安装包 v${APP_VERSION}（${APP_BUILD}）。新版本请到 GitHub 发布页下载安装包，覆盖安装即可，数据会保留。`;
            return;
          }
          btn.disabled = true;
          msg.textContent = '正在检查…';
          try {
            const r = await ctx.update.check();
            if (!r.remote) msg.textContent = '现在连不上网，等联网后再试试。';
            else if (r.updated) {
              msg.innerHTML = `发现新版本 <b>${esc(r.remote)}</b>，<button class="mini-link" type="button" data-reload>点这里刷新使用新版</button>`;
              const rl = msg.querySelector('[data-reload]');
              if (rl) rl.addEventListener('click', () => location.reload());
            } else {
              msg.textContent = `已经是最新版本 v${APP_VERSION}。`;
            }
          } catch (e) {
            msg.textContent = '检查没成功，等会儿再试一次。';
          }
          btn.disabled = false;
        });
      },
    });
  }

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
        <span class="me-row-main"><b>备份与恢复</b><small>${esc(backupSub)}</small></span>
        ${icon('chev', 'chev')}
      </a>
      <a class="me-row" href="#/me/trash">
        <span class="sticker" style="background:var(--pink-soft);transform:rotate(2deg)">${icon('trash', '')}</span>
        <span class="me-row-main"><b>最近删除${s.trashCount ? `（${s.trashCount}）` : ''}</b><small>${s.trashCount ? `误删的东西保留 7 天，点这里找回 · 约 ${fmtBytes(s.trashBytes)}` : '误删的东西会在这里保留 7 天，可以随时找回'}</small></span>
        ${icon('chev', 'chev')}
      </a>
      <a class="me-row" href="#/me/loans">
        <span class="sticker" style="background:var(--lilac-soft);transform:rotate(-2deg)">${icon('user', '')}</span>
        <span class="me-row-main"><b>借出的东西${outLoans.length ? `（${outLoans.length}）` : ''}</b><small>${esc(loanSub)}</small></span>
        ${icon('chev', 'chev')}
      </a>
      <a class="me-row" href="#/me/slim">
        <span class="sticker" style="background:var(--mint-soft);transform:rotate(2deg)">${icon('image', '')}</span>
        <span class="me-row-main"><b>整理旧照片${slimCands.length ? `（${slimCands.length}）` : ''}</b><small>${esc(slimSub)}</small></span>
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
      <button class="me-row" type="button" data-about>
        <span class="sticker" style="background:var(--yellow-soft);transform:rotate(2deg)">${icon('sparkle', '')}</span>
        <span class="me-row-main"><b>关于小格子</b><small>版本 v${APP_VERSION} · 构建 ${APP_BUILD} · 检查更新</small></span>
        ${icon('chev', 'chev')}
      </button>
      <button class="me-row danger" type="button" data-clear>
        <span class="sticker" style="transform:rotate(-2deg)">${icon('trash', '')}</span>
        <span class="me-row-main"><b>清空所有数据</b><small>删掉这台手机上的全部内容，要再确认一次</small></span>
        ${icon('chev', 'chev')}
      </button>
    </div>

    <div class="me-foot">记得偶尔备份一下，换手机才不慌～<div class="ver-line">小格子 v${APP_VERSION} · 构建 ${APP_BUILD} · 本地版 · 数据不上传</div></div>
    ${tabbar('me')}
  </section>`;

  return {
    html,
    title: '我的',
    mount(root) {
      const instBtn = root.querySelector('[data-install]');
      if (instBtn) instBtn.addEventListener('click', () => ctx.install.open());
      const aboutBtn = root.querySelector('[data-about]');
      if (aboutBtn) aboutBtn.addEventListener('click', () => { openAbout().catch(() => toast('没打开，再点一次')); });
      root.querySelector('[data-clear]').addEventListener('click', async () => {
        const first = await confirmSheet({
          title: '清空所有数据？',
          message: s.areas
            ? `这台手机上的 ${s.areas} 个储物区、${s.photos} 张照片、${s.boxes} 个格子、${s.items} 件东西都会删掉${wipeTail}，不能撤销。`
            : (wipeExtras.length ? `现在没有储物区，但${wipeExtras.join('、')}会一起清掉。` : '现在本来就没有数据，清空只是恢复默认设置。'),
          okText: '继续', cancelText: '先不清', danger: true,
        });
        if (!first) return;
        const second = await confirmSheet({
          title: '真的确定吗？',
          message: s.areas
            ? `清空后没法恢复${wipeTail}。如果还想留着，建议先去「备份与恢复」导出一份。`
            : (wipeExtras.length ? '清空后找不回来。' : '清空后就回到刚装好时的样子。'),
          okText: '确定清空，不后悔', cancelText: '再想想', danger: true,
        });
        if (!second) return;
        try {
          await clearAllData();
        } catch (e) {
          console.error(e);
          toast(failTip(e, '没清成，再试一次'));
          return;
        }
        try { clearRecent(); } catch (e) { /* ignore */ }
        ctx.go('#/me', { replace: true });
        toast('清空啦，可以从头开始记录自己的东西了', 'ok');
      });
    },
    cleanup() {},
  };
}
