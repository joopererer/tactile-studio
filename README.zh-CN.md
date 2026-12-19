# Tactile Studio

> **Little simulations. Real satisfaction.**  
> [English](README.md) · 候选版本：**`0.2.0`**（预发布准备中 — 正式 `v0.2.0` Tag 待线上验收后创建）

一个本地优先、随时打开的数字触感工作室（Web / 离线 PWA）。**Shredly** 是旗下第一款旗舰模拟器：真实感柔性纸带、2.5D 进纸弯曲、透明收集箱物理堆积与程序化机械 ASMR 音效——**零图片上传、零账号、零遥测、绝不修改或删除真实文件**。

> **正式在线体验地址**：[https://tactilestudio.joopererer.com](https://tactilestudio.joopererer.com) _（候选版本 `0.2.0` · Cloudflare Workers Static Assets · 待 PC / Android 真机验收；备用 `workers.dev` 地址见 [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)）_。

---

## 界面预览

| 桌面端进纸 | 移动端（390×620） | 离线 PWA |
|---|---|---|
| ![Shredly 桌面端进纸](docs/media/shredly-desktop-feeding.png) | ![Shredly 移动端进纸](docs/media/shredly-mobile-feeding.png) | ![Shredly 离线 PWA](docs/media/shredly-offline-pwa.png) |

---

## 一号旗舰：Shredly Web 碎纸模拟器

- **三种切割模式**：**条状**（可选 **6 / 4 / 2 mm** 条宽，默认 **4 mm**）、**段切**、**碎粒**。
- **多图连续碎纸队列**：支持多张图片保持原比例排队、单张移除、依次连续自动进纸。
- **纸张材质与柔性模拟**：**220 mm** 虚拟进纸槽（最大适配 A4，默认 **85%** 比例）、**5 种纸张材质**、**P1 柔性纸带**与轻量 **2.5D 进纸弯曲**。
- **机械 ASMR 音效**：**28 项确定性 Web Audio API 程序合成音效**，支持连续 0–100% 音量控制与安全手势解锁。
- **收集箱互动**：**抖一抖**、**压一压**、**清空箱体**（基于 Matter.js 2D 刚体物理）。
- **响应式 HMI A/B 融合**：桌面端与 Android 手机主要操作免滚动可见（适配 `visualViewport`）。
- **100% 本地隐私边界**：图片仅在浏览器本地内存（`blob:` / Canvas）中解码渲染，永不上传、永不修改或删除原图。详见 [docs/PRIVACY.md](docs/PRIVACY.md)。

---

## PWA 安装与离线使用

- **PC（Chrome / Edge）**：打开 HTTPS 站点后点击顶部“安装应用”按钮或地址栏安装图标。
- **Android（Chrome）**：打开 HTTPS 站点后点击“安装应用”或浏览器菜单“安装应用 / 添加到主屏幕”。
- **iOS / iPadOS（Safari）**：点击“分享 → 添加到主屏幕”（_真机验收当前为 `PENDING`_）。
- **安全多窗口更新**：新版本会隔离预缓存并保持 `waiting`，直到所有已打开窗口全部关闭后才激活，绝不强制刷新中断活跃碎纸任务或音效。

---

## 浏览器与平台支持

| 平台 | 当前状态 |
|---|---|
| PC Chrome / Edge | **7/7 PASS（真机已验收）** |
| Android Chrome | **7/7 PASS（真机已验收）** |
| PC Chromium（Playwright） | **自动化通过**（含全离线与 A/B 多窗口更新 7/7） |
| PC Firefox | **PENDING**（尚未真机验证） |
| iPad / iOS Safari | **PENDING**（尚未真机验证） |

物理高密度软求解边界恢复特性与兼容性详情见 [docs/KNOWN_ISSUES.md](docs/KNOWN_ISSUES.md)。

---

## 本地运行与构建

要求：**Node.js 20+**（实测 Node `v22.18.0`）与 npm。

```bash
npm ci
npm run dev       # 启动本地开发服务（http://127.0.0.1:5173）
npm run build     # TypeScript 严格检查 + Vite 生产打包至 dist/
npm run preview   # 本地预览生产构建与 Service Worker（http://127.0.0.1:4173）
```

验证命令：

```bash
npm run typecheck
npm run lint
npm test
npm run test:e2e
node scripts/verify-w2-7-pwa-update.mjs
node scripts/check-core-fingerprint.mjs
```

---

## 后续路线图

**Printly**、**Crushly**、**Airly** 均为后续规划概念，**在 v0.2.0 中尚未实现**。详见 [docs/ROADMAP.md](docs/ROADMAP.md)。

---

## 文档索引

- [架构说明](docs/ARCHITECTURE.md)
- [开发与测试指南](docs/DEVELOPMENT_GUIDE.md)
- [隐私说明](docs/PRIVACY.md)
- [已知问题与兼容性](docs/KNOWN_ISSUES.md)
- [Cloudflare 部署说明](docs/DEPLOYMENT.md)
- [路线图](docs/ROADMAP.md)
- [更新日志](CHANGELOG.md)
- [第三方依赖许可](THIRD_PARTY_LICENSES.md) · [素材授权说明](ASSET_LICENSES.md)

---

## 许可证

Tactile Studio 原创代码与原创素材采用 [MIT 许可证](LICENSE)。第三方依赖保留其原有许可证，详见 [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md)。
