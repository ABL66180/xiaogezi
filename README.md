# 小格子 · 把家里的东西收进格子里

手机端（安卓）虚拟储物整理 PWA：拍下房间、柜子的照片，在照片上框出储物格，把东西记录进格子，搜索就能看到它在哪张照片的哪一格。

- 在线使用：https://abl66180.github.io/xiaogezi/
- 安装：安卓 Chrome / Edge 打开上面的地址 → 点页面里的「装到桌面」，或浏览器菜单「安装应用 / 添加到主屏幕」
- 数据只存在手机本地（IndexedDB），不上传；换手机用「我的 → 备份与恢复」导出 / 导入 zip
- 技术：原生 ES Module + IndexedDB + Service Worker，无构建步骤、无第三方依赖

## 目录

仓库根目录就是站点根目录（`index.html`、`js/`、`icons/`、`seed/` 等）。

## 本地预览

```bash
python -m http.server 8765
# 打开 http://127.0.0.1:8765/
```

## 更新提醒

改完代码后请把 `sw.js` 里的 `VERSION` 加一，已经安装到桌面的手机才会拿到新版本。
