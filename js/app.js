// 入口：路由、首屏启动、安装引导、Service Worker
import { openDB } from './db.js';
import { seedIfNeeded } from './seed.js';
import { requestPersistence, purgeTrash } from './repo.js';
import { render as renderHome } from './views/home.js';
import { render as renderSearch } from './views/search.js';
import { render as renderNewArea } from './views/new-area.js';
import { render as renderArea } from './views/area.js';
import { render as renderBox } from './views/box.js';
import { render as renderItem } from './views/item.js';
import { render as renderMe } from './views/me.js';
import { render as renderBackup } from './views/backup.js';
import { render as renderCategories } from './views/categories.js';
import { render as renderShare } from './views/share.js';
import { render as renderTrash } from './views/trash.js';
import { render as renderLoans } from './views/loans.js';
import { render as renderExpire } from './views/expire.js';
import { render as renderSlim } from './views/slim.js';
import { closeLightbox } from './lightbox.js';
import { revokeBlobUrls, dropLayers, toast, openSheet, closeSheet, icon } from './ui.js';
import { APP_VERSION, APP_BUILD, SW_VERSION } from './util.js';

/* ---------------- 安装引导（Android Chrome / Edge） ---------------- */
const NATIVE = window.__xgNative === true; // 安卓安装包（WebView 壳）里打开
let deferredPrompt = null;
let installed = NATIVE;
try {
  installed = installed || window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
} catch (e) { /* ignore */ }

function refreshInstalledFlag() {
  if (NATIVE) { installed = true; return; }
  try {
    installed = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
    if (!installed && document.referrer && document.referrer.startsWith('android-app://')) installed = true;
  } catch (e) { /* ignore */ }
}

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredPrompt = e;
  refreshInstalledFlag();
  // 首页如果正显示安装提示，顺手刷新一下
  if (currentRouteName === 'home' || currentRouteName === 'me') scheduleRender();
});

window.addEventListener('appinstalled', () => {
  installed = true;
  deferredPrompt = null;
  toast('装好啦，以后从桌面图标进就行', 'ok');
  scheduleRender();
});

function openInstallGuide(opts = {}) {
  const afterAccept = !!(opts && opts.afterAccept);
  const desc = afterAccept
    ? '浏览器已经确认安装，但有些安卓系统会拦住「创建桌面快捷方式」，图标可能没放到桌面上。按下面三步找找看：'
    : '小格子是网页做的 App（PWA），不用去应用商店下载。装到桌面后会有自己的图标，打开就是全屏，也能离线用。';
  const steps = afterAccept
    ? `<div class="guide-step"><i>1</i><div>先翻到 <b>桌面最后一页</b>，或者上滑进入 <b>「全部应用」</b> 搜 <b>小格子</b>。</div></div>
        <div class="guide-step"><i>2</i><div>还是没有：到 <b>系统设置 → 应用管理 → 你用的浏览器（Edge / Chrome）→ 权限</b>，把 <b>「创建桌面快捷方式」</b> 打开。</div></div>
        <div class="guide-step"><i>3</i><div>回到浏览器刷新页面，再点右上角的「装到桌面」重试一次；也可以换 <b>Chrome</b> 打开本页重新装。</div></div>`
    : `<div class="guide-step"><i>1</i><div>如果是在微信 / QQ 里点开的：先点右上角「…」，选 <b>在浏览器中打开</b>。</div></div>
        <div class="guide-step"><i>2</i><div>用 <b>Chrome / Edge / 手机自带浏览器</b>打开后，点地址栏右侧的 <b>安装</b> 图标，或者菜单 ${icon('chev', '')} 里的 <b>「安装应用 / 添加到主屏幕」</b>（Edge 的菜单可能需要向左滑到第二页）。</div></div>
        <div class="guide-step"><i>3</i><div>回到桌面，点「小格子」图标打开。以后都从桌面图标进，数据都在这台手机里。</div></div>`;
  const note = afterAccept ? ''
    : `<div class="guide-note"><b>桌面找不到图标？</b>先看看桌面最后一页和「全部应用」；还是没有，就到 <b>系统设置 → 应用管理 → 浏览器 → 权限</b> 里允许「创建桌面快捷方式」，再回来装一次。</div>`;
  openSheet({
    title: afterAccept ? '装好了吗？桌面没看到看这里' : '装到桌面，像 App 一样用',
    body: `<p class="sheet-desc">${desc}</p>
      <div class="guide-steps">${steps}</div>
      ${note}
      <a class="btn block guide-apk" href="https://github.com/ABL66180/xiaogezi/releases/latest/download/xiaogezi.apk" rel="noopener">${icon('download', '')}装不上？下载安卓安装包（APK）</a>
      <div class="sheet-actions"><button class="btn coral" type="button" data-close>知道啦</button></div>`,
    onMount(sheet) {
      sheet.querySelector('[data-close]').addEventListener('click', () => closeSheet());
    },
  });
}

// 等 system 真正把图标装上（appinstalled）；超时返回 false
function waitForInstalled(ms) {
  if (installed) return Promise.resolve(true);
  return new Promise((resolve) => {
    let done = false;
    const finish = (v) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      window.removeEventListener('appinstalled', onEv);
      resolve(v);
    };
    const onEv = () => finish(true);
    const timer = setTimeout(() => finish(false), ms);
    window.addEventListener('appinstalled', onEv, { once: true });
  });
}

const installApi = {
  state() { return { installed, canPrompt: !!deferredPrompt, native: NATIVE }; },
  async open() {
    refreshInstalledFlag();
    if (installed) { toast('已经装到桌面啦，从桌面图标打开就行'); return; }
    if (deferredPrompt) {
      const dp = deferredPrompt;
      try {
        dp.prompt();
        // 个别浏览器（自带浏览器 / WebView）调用 prompt() 后 userChoice 迟迟不返回：
        // 等 5 秒还没有结果，就改为弹出图文步骤，保证点了一定有反馈
        const choice = await Promise.race([
          Promise.resolve(dp.userChoice).catch(() => null),
          new Promise((res) => { setTimeout(() => res(null), 5000); }),
        ]);
        if (!choice) { deferredPrompt = null; openInstallGuide(); return; }
        deferredPrompt = null;
        if (choice.outcome === 'accepted') {
          // userChoice 只代表用户点了确认，系统可能拦下「创建桌面快捷方式」：
          // 以 appinstalled 事件为准，没等到就弹「桌面没看到看这里」的排查步骤
          toast('已提交安装，正在放到桌面…');
          const ok = await waitForInstalled(2600);
          if (ok) return; // appinstalled 事件里会提示并刷新
          openInstallGuide({ afterAccept: true });
          return;
        }
        toast('好，想装的时候再点这里');
        scheduleRender();
        return;
      } catch (e) { console.warn(e); deferredPrompt = null; }
    }
    openInstallGuide();
  },
};

/* ---------------- 版本与更新提示 ----------------
   网页版：页面自带的 SW_VERSION 与线上 sw.js 里的 VERSION 不一致 → 说明有新版本，轻提示刷新。
   安装包版：资源打包在 APK 里，不自动更新（「关于」里说明怎么升级）。 */
async function fetchRemoteSWVersion() {
  if (NATIVE) return '';
  try {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return '';
    const r = await fetch('./sw.js', { cache: 'no-store' });
    if (!r.ok) return '';
    const t = await r.text();
    const m = /const\s+VERSION\s*=\s*['"]([^'"]+)['"]/.exec(t);
    return m ? m[1] : '';
  } catch (e) { return ''; }
}

let updateToastShown = false;

async function checkUpdate() {
  if (NATIVE) return { local: SW_VERSION, remote: '', updated: false, native: true };
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return { local: SW_VERSION, remote: '', updated: false, offline: true };
  const remote = await fetchRemoteSWVersion();
  const updated = !!remote && remote !== SW_VERSION;
  if (updated) {
    // 顺手让浏览器去拉一次新的 Service Worker
    try {
      if (navigator.serviceWorker && navigator.serviceWorker.getRegistration) {
        navigator.serviceWorker.getRegistration().then((reg) => { if (reg && reg.update) reg.update().catch(() => {}); }).catch(() => {});
      }
    } catch (e) { /* ignore */ }
    if (!updateToastShown) {
      updateToastShown = true;
      toast('有新版本啦，刷新一下就能用上', '', {
        action: { label: '刷新', onClick: () => location.reload() },
        duration: 9000,
      });
    }
  }
  return { local: SW_VERSION, remote, updated };
}

const updateApi = {
  app: APP_VERSION,
  build: APP_BUILD,
  local: SW_VERSION,
  check: checkUpdate,
  fetchRemote: fetchRemoteSWVersion,
};

/* ---------------- 路由 ---------------- */
let renderSeq = 0;
let currentCleanup = null;
let currentRouteName = '';
let rafId = 0;

function normalizeHash(h) {
  if (!h) return '#/home';
  if (!h.startsWith('#')) h = '#' + h;
  return h;
}

function makeCtx() {
  const raw = location.hash.replace(/^#/, '') || '/home';
  const qi = raw.indexOf('?');
  const pathPart = qi >= 0 ? raw.slice(0, qi) : raw;
  const qs = qi >= 0 ? raw.slice(qi + 1) : '';
  const seg = pathPart.split('/').filter(Boolean).map((s) => {
    try { return decodeURIComponent(s); } catch (e) { return s; }
  });
  return {
    seg,
    query: new URLSearchParams(qs),
    go: (hash, opts) => go(hash, opts),
    back: (fallback) => back(fallback),
    refresh: () => render({ keepScroll: true }),
    install: installApi,
    update: updateApi,
  };
}

function resolveView(ctx) {
  const [a, b] = ctx.seg;
  if (!a || a === 'home') return { name: 'home', mod: { render: renderHome } };
  if (a === 'search') return { name: 'search', mod: { render: renderSearch } };
  if (a === 'new') return { name: 'new', mod: { render: renderNewArea } };
  if (a === 'area') return { name: 'area', mod: { render: renderArea } };
  if (a === 'box') return { name: 'box', mod: { render: renderBox } };
  if (a === 'item') return { name: 'item', mod: { render: renderItem } };
  if (a === 'expire') return { name: 'expire', mod: { render: renderExpire } };
  if (a === 'me') {
    if (b === 'backup') return { name: 'backup', mod: { render: renderBackup } };
    if (b === 'categories') return { name: 'categories', mod: { render: renderCategories } };
    if (b === 'share') return { name: 'share', mod: { render: renderShare } };
    if (b === 'trash') return { name: 'trash', mod: { render: renderTrash } };
    if (b === 'loans') return { name: 'loans', mod: { render: renderLoans } };
    if (b === 'slim') return { name: 'slim', mod: { render: renderSlim } };
    return { name: 'me', mod: { render: renderMe } };
  }
  return null;
}

function go(hash, { replace = false } = {}) {
  const h = normalizeHash(hash);
  const state = history.state;
  if (replace) {
    try { history.replaceState({ xg: (state && state.xg) || 1 }, '', h); } catch (e) { location.hash = h; return; }
    render();
    return;
  }
  if (location.hash === h && state && state.xg) { render(); return; }
  const depth = ((state && state.xg) || 1) + 1;
  try { history.pushState({ xg: depth }, '', h); } catch (e) { location.hash = h; return; }
  render();
}

function back(fallback = '#/home') {
  const depth = (history.state && history.state.xg) || 1;
  if (depth > 1) history.back();
  else go(fallback, { replace: true });
}

function scheduleRender() {
  if (rafId) return;
  rafId = requestAnimationFrame(() => { rafId = 0; render(); });
}

function errorView() {
  return {
    html: `<section class="page">
      <div class="empty-box" style="margin-top:60px">
        <svg class="mini-mascot" viewBox="0 0 84 84" aria-hidden="true"><use href="#mascot"></use></svg>
        <b>哎呀，页面没打开</b>
        <small>可能是刚才的数据读取出了点小问题。回首页再试一次就好。</small>
        <a class="btn coral" href="#/home">回首页</a>
      </div>
    </section>`,
    title: '出了点小问题',
    mount() {},
  };
}

async function render({ keepScroll = false } = {}) {
  const seq = ++renderSeq;
  closeLightbox(); // 全屏看图弹层挂在 #layers 上，路由一变先关掉（它自己的监听也一并解绑）
  dropLayers();
  if (currentCleanup) {
    try { currentCleanup(); } catch (e) { console.error(e); }
    currentCleanup = null;
  }
  revokeBlobUrls();

  const ctx = makeCtx();
  let out = null;
  let routeName = '';
  try {
    const found = resolveView(ctx);
    if (found) {
      routeName = found.name;
      out = await found.mod.render(ctx);
    }
  } catch (e) {
    console.error('[render]', e);
    out = null;
  }
  if (seq !== renderSeq) return;
  currentRouteName = routeName;

  const app = document.getElementById('app');
  if (!out) out = errorView();
  const sy = window.scrollY;
  app.innerHTML = out.html;
  document.title = out.title ? `${out.title} · 小格子` : '小格子 · 把家里的东西收进格子里';
  try {
    const c = out.mount ? out.mount(app) : null;
    if (typeof c === 'function') currentCleanup = c;
    else if (typeof out.cleanup === 'function') currentCleanup = out.cleanup;
  } catch (e) {
    console.error('[mount]', e);
    toast('页面出了点小问题，回首页再试试');
  }
  if (keepScroll) window.scrollTo(0, sy);
  else window.scrollTo(0, 0);
}

/* 拦截站内链接，统一走 pushState 路由（保留 Android 返回键语义） */
function interceptLinks(e) {
  if (e.defaultPrevented) return;
  const t = e.target;
  if (!t || !t.closest) return;
  const a = t.closest('a[href^="#/"]');
  if (!a) return;
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || a.target === '_blank') return;
  e.preventDefault();
  go(a.getAttribute('href'));
}

/* ---------------- Service Worker ---------------- */
function registerSW() {
  if (NATIVE) return; // 安装包里的页面来自本地 assets，不需要 Service Worker
  if (!('serviceWorker' in navigator)) return;
  const h = location.hostname;
  const ok = location.protocol === 'https:' || h === 'localhost' || h === '127.0.0.1' || h === '[::1]';
  if (!ok) return;
  // boot() 是异步的（要打开数据库、播种示例），执行到这里时 load 事件往往已经过去了，
  // 所以先看 readyState，已经加载完就直接注册，否则再等 load。
  const init = () => {
    navigator.serviceWorker.register('./sw.js').then((reg) => {
      // 有新版本时，下次进入自动生效
      reg.addEventListener('updatefound', () => { /* 静默更新 */ });
    }).catch((e) => { console.warn('[sw] 注册失败', e); });
  };
  if (document.readyState === 'complete') init();
  else window.addEventListener('load', init, { once: true });
}

/* ---------------- 启动 ---------------- */
async function boot() {
  const app = document.getElementById('app');
  try {
    await openDB();
    await seedIfNeeded();
    purgeTrash().catch(() => {}); // 顺手清掉超过 7 天 / 超量的「最近删除」
  } catch (e) {
    console.error('[boot]', e);
    app.innerHTML = `<section class="page">
      <div class="empty-box" style="margin-top:60px">
        <svg class="mini-mascot" viewBox="0 0 84 84" aria-hidden="true"><use href="#mascot"></use></svg>
        <b>本地数据打不开</b>
        <small>请关掉无痕模式、确认浏览器允许保存网站数据，然后重新打开页面。</small>
        <button class="btn coral" type="button" onclick="location.reload()">重新打开</button>
      </div>
    </section>`;
    return;
  }
  requestPersistence().then((ok) => {
    if (ok || NATIVE) return;
    // 有些浏览器要求用户先点一下页面才允许持久化，首次触摸时再申请一次
    const retry = () => {
      window.removeEventListener('pointerdown', retry, true);
      requestPersistence().catch(() => {});
    };
    window.addEventListener('pointerdown', retry, true);
  }).catch(() => {});
  try {
    // 首个历史记录也带上 #/home，这样一路按返回键回到起点时地址栏与页面一致
    const h0 = location.hash && location.hash !== '#' ? location.hash : '#/home';
    history.replaceState({ xg: 1 }, '', location.pathname + location.search + h0);
  } catch (e) { /* ignore */ }
  document.addEventListener('click', interceptLinks);
  window.addEventListener('popstate', scheduleRender);
  window.addEventListener('hashchange', scheduleRender);
  registerSW();
  await render();
  // 稍等一下再查更新，避免和首屏抢资源
  setTimeout(() => { checkUpdate().catch(() => {}); }, 1500);
}

window.__xg = { go, render, install: installApi, update: updateApi };

boot();
