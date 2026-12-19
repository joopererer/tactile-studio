<p align="center">
  <img src="docs/media/banner.png" alt="Tactile Studio — 一个可以在浏览器中体验真实触感、物理模拟和沉浸式 ASMR 的解压模拟器工作室。" width="100%" />
</p>

<p align="center">
  <strong>一个可以在浏览器中体验真实触感、物理模拟和沉浸式 ASMR 的解压模拟器工作室。</strong><br />
  <a href="README.md">English</a> ·
  <a href="https://tactilestudio.joopererer.com"><strong>在线体验</strong></a> ·
  <a href="https://tactilestudio.joopererer.com/play/shredly"><strong>直达 Shredly</strong></a> ·
  <a href="https://github.com/joopererer/tactile-studio/releases/download/v0.2.0/demo-av.mp4"><strong>观看有声演示 (ASMR)</strong></a>
</p>

---

**Tactile Studio**（`v0.2.0`）是一个本地优先的数字触感工作室：无需安装、无需登录，打开浏览器即可直接体验细腻的机械互动、柔性物理与沉浸式 ASMR 音效——**零图片上传、零遥测、绝不修改或删除原始文件**。

安装前即可直接在浏览器中体验：**[https://tactilestudio.joopererer.com](https://tactilestudio.joopererer.com)**

## 实机演示

<p align="center">
  <img src="docs/media/demo.gif" alt="Shredly 实机演示 — 进纸、柔性纸带、抖动与压实" width="720" />
</p>

> 🔊 **含真实机械 ASMR 音轨（H.264 + AAC，48 kHz 立体声）：** [观看 / 下载 `demo-av.mp4`](https://github.com/joopererer/tactile-studio/releases/download/v0.2.0/demo-av.mp4)（仓库内路径：[`docs/media/demo-av.mp4`](docs/media/demo-av.mp4)）。

---

## 一号旗舰：Shredly — Shred & Relax

- **三种切割模式**：**条状**（可选 **6 / 4 / 2 mm** 条宽，默认 **4 mm**）、**段切**、**碎粒**。
- **多图连续碎纸队列**：一次导入多张图片，保持原比例缩略图预览，支持单张移除与连续自动进纸。
- **柔性纸带与 2.5D 进纸**：**220 mm** 虚拟进纸槽（最大适配 A4，默认 **85%** 比例可调），**P1 柔性卷曲纸带**与轻量 **2.5D 进纸弯曲**。
- **收集箱互动**：**抖一抖**、**压一压**、**清空箱体**（基于 Matter.js 2D 物理引擎）。
- **机械 ASMR 音效**：**28 项确定性 Web Audio API 程序合成音效**，支持连续 0–100% 音量调节。
- **免滚动响应式布局**：桌面端与 Android 手机主要操作免滚动可见（适配 `visualViewport`）。

### 功能截图

| 多图队列 | 条状模式（`4 mm`） | 段切模式 |
|---|---|---|
| ![多图队列](docs/media/screenshot-queue.png) | ![条状模式](docs/media/screenshot-strip.png) | ![段切模式](docs/media/screenshot-cross.png) |

| 碎粒模式 | 抖动与压实 | 移动端（`390×844`） |
|---|---|---|
| ![碎粒模式](docs/media/screenshot-micro.png) | ![抖动与压实](docs/media/screenshot-compaction.png) | ![移动端](docs/media/screenshot-shredly-mobile.png) |

---

## PC 与 Android PWA 安装与离线使用

- **PC（Chrome / Edge）**：打开 [https://tactilestudio.joopererer.com](https://tactilestudio.joopererer.com)，点击顶部“安装应用”按钮或地址栏安装图标。
- **Android（Chrome）**：点击“安装应用”或浏览器菜单 → “安装应用 / 添加到主屏幕”。
- **多窗口安全更新**：新版本会隔离预缓存并等待所有已打开窗口关闭后自动启用，绝不强制刷新中断活跃碎纸任务或音效。

## 图片隐私与纯模拟安全说明

- 图片 **100% 在本地浏览器内存**（`blob:` / Canvas）中解码渲染，永不上传、永不修改或删除原图。
- 无账号、无 Cookie、无分析追踪 SDK、不创建 `IndexedDB`。
- **说明：** Shredly 仅用于解压与触感模拟，**不是**专业安全文件销毁软件。详见 [docs/PRIVACY.md](docs/PRIVACY.md)。

---

## 浏览器与平台兼容性

| 平台 | 当前状态 |
|---|---|
| PC Chrome / Edge | **7/7 PASS（真机已验收）** |
| Android Chrome | **7/7 PASS（真机已验收）** |
| PC Chromium（Playwright） | **自动化通过**（全离线、隐私与 A/B 多窗口更新） |
| PC Firefox | **PENDING**（尚未真机验收） |
| iPad / iOS Safari | **PENDING**（尚未真机验收） |

不同设备与碎屑密度下帧率会有所差异（不宣称所有设备固定 60 FPS）。详见 [docs/KNOWN_ISSUES.md](docs/KNOWN_ISSUES.md)。

---

## 工作室产品路线图

| 模块 | 概念 | 当前状态 |
|---|---|---|
| **Shredly** | Shred & Relax | **已正式发布（`v0.2.0`）** |
| **Printly** | Print & Create | Coming Soon（规划中） |
| **Crushly** | Squeeze & Crush | Coming Soon（规划中） |
| **Airly** | Blow & Flow | Coming Soon（规划中） |

---

## 本地开发与文档

- [开发指南](docs/DEVELOPMENT_GUIDE.md) · [架构说明](docs/ARCHITECTURE.md) · [部署说明](docs/DEPLOYMENT.md)
- [隐私说明](docs/PRIVACY.md) · [已知问题](docs/KNOWN_ISSUES.md) · [路线图](docs/ROADMAP.md) · [更新日志](CHANGELOG.md)
- [发布说明](docs/RELEASE.md) · [W3 工作交接](docs/W3_NEXT_STEPS.md)

## 许可证

Tactile Studio 原创代码与原创素材采用 [MIT 许可证](LICENSE)。第三方依赖与素材授权详见 [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md) 与 [ASSET_LICENSES.md](ASSET_LICENSES.md)。
