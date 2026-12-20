<div align="center">

# dsh-550c-boot

**给 DeepSeek Harness 装上一套 550C 开机片头 + 可交互 UEG 三幕访问授权**

[简体中文](README.md) · [English](README.en.md)

[![npm](https://img.shields.io/npm/v/dsh-550c-boot?style=flat-square&logo=npm&label=npm&color=d97706)](https://www.npmjs.com/package/dsh-550c-boot)
[![npm downloads](https://img.shields.io/npm/dm/dsh-550c-boot?style=flat-square&label=%E6%9C%88%E4%B8%8B%E8%BD%BD)](https://www.npmjs.com/package/dsh-550c-boot)
[![npm total](https://img.shields.io/npm/dt/dsh-550c-boot?style=flat-square&label=%E6%80%BB%E4%B8%8B%E8%BD%BD)](https://www.npmjs.com/package/dsh-550c-boot)
[![Stars](https://img.shields.io/github/stars/yannicksong0106/dsh-550c-boot?style=flat-square&logo=github&label=Stars)](https://github.com/yannicksong0106/dsh-550c-boot/stargazers)
[![Forks](https://img.shields.io/github/forks/yannicksong0106/dsh-550c-boot?style=flat-square&label=Forks)](https://github.com/yannicksong0106/dsh-550c-boot/forks)
[![License](https://img.shields.io/badge/license-MITNC--1.0-red?style=flat-square)](LICENSE)

[视觉预览](#-视觉预览) · [核心特性](#-核心特性) · [快速安装](#-快速安装) · [设置总览](#-设置总览) · [配套皮肤](#-配套皮肤) · [稳定契约](#-开发者与稳定契约) · [更新日志](CHANGELOG.md)

<br>

<img src="docs/preview-full.png" alt="550C 完整档：47 个节点逐点覆写" width="100%" />

<sub>首帧由宿主半边在文档解析阶段注入，直接盖住原生 Loading 卡片 —— 打开 DSH，你就是联合政府的操作员。</sub>

</div>

---

## 🖼 视觉预览

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/preview-simple.png" alt="简易档：550C 标志绘制" width="100%" /><br>
      <sub><b>550C 简易档</b> · 标志绘制入场，支持 0.75× ~ 3× 五档倍速</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/preview-full.png" alt="完整档：47 节点覆写与异常恢复" width="100%" /><br>
      <sub><b>550C 完整档</b> · 47 节点覆写、U07 / U23 故障与恢复同步日志</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/preview-cyan.png" alt="冷青配色：链路监控与访问授权" width="100%" /><br>
      <sub><b>多套磷光配色</b> · 琥珀 / 绿 / 冷青 / 白，自动适配桌面端标题栏按钮</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/preview-ueg.png" alt="UEG 联合政府三幕访问授权界面" width="100%" /><br>
      <sub><b>UEG 三幕授权</b> · 终端核验、可 DIY 身份卡与二维码、点云旋转地球</sub>
    </td>
  </tr>
</table>

---

## ✨ 核心特性

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>🎬 550C 开机片头</h3>
      <ul>
        <li><b>三档切换</b>：简易（原版标志）/ 完整（47 节点逐点覆写）/ 关闭</li>
        <li><b>五档倍速</b>：<code>0.75× / 1× / 1.5× / 2× / 3×</code>，内置定时器超调补偿与淡出联动</li>
        <li><b>首帧不露馅</b>：宿主解析阶段直接覆黑，原生 <code>HARNESS / Loading</code> 不再闪现</li>
        <li><b>桌面端融入</b>：播放期间右上角系统按钮变透明，符号色跟随当前主题</li>
      </ul>
    </td>
    <td width="50%" valign="top">
      <h3>🛰️ UEG 三幕访问授权</h3>
      <ul>
        <li><b>完整三幕与破幕揭幕</b>：粒子汇聚与光学门闸 → 三栏终端核验与全息身份证 → 纯粒子 <code>WELCOME BACK</code> 由 Blender 流浪地球左推击碎 360 块晶面直露实时工作区</li>
        <li><b>双主题风格</b>：UEG 联合政府与 550C 控制终端风格自由切换，内置 <code>prefers-reduced-motion</code> 无障碍兜底</li>
        <li><b>身份卡全 DIY</b>：姓名、拼音、头像、职务、编号、等级、签发机构与有效期</li>
        <li><b>本地二维码</b>：纯离线编码文字/链接或识别图片重绘，全程不联网</li>
      </ul>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>🔊 双语配音与背景音乐</h3>
      <ul>
        <li><b>中/英 × 女/男配音</b>：内置 20 条 MiMo-V2.5-TTS 精修终端语音，缺失时自动回落系统 TTS</li>
        <li><b>IndexedDB 200 MB 曲库</b>：直接存二进制 Blob，不占宿主 <code>localStorage</code>（旧曲库自动迁移）</li>
        <li><b>UEG 独立 BGM + 人声闪避</b>：语音播报时平滑压低音乐至 25%，说完自动回升</li>
        <li><b>连播无缝衔接与贯通配乐</b>：550C → UEG 两阶段不透明暗幕 0ms 露桌面交接；支持独立自定义连播贯通背景音乐（一路播至 UEG 终幕）</li>
      </ul>
    </td>
    <td width="50%" valign="top">
      <h3>🛡️ 防卡死熔断与独立安装</h3>
      <ul>
        <li><b>随时跳过与紧急旁路</b>：点击 / <code>Esc</code> 跳过，<code>Shift + Esc</code> 或 <code>?dsh-no-boot</code> 直进工作台</li>
        <li><b>硬超时自动释放</b>：极端异常下首帧遮罩也会自动退场，永不黑屏锁死</li>
        <li><b>零依赖与平等选举</b>：可单独使用，也可与 <code>dsh-550c-skin</code> 并装自动共享 550C 设置页</li>
        <li><b>内建更新检查</b>：设置页直连 npm 查新版（Web 端支持一键更新）</li>
      </ul>
    </td>
  </tr>
</table>

### ⌨️ 交互与快捷键

| 操作 | 效果 |
| --- | --- |
| **点击 / `Enter`** | 推进 UEG 授权步骤（自动播放默认开启，也可切为手动） |
| **`Esc` / 点击片头** | 跳过当前动画并快速收尾音频 |
| **`Shift + Esc`** | 紧急旁路整个启动序列（含连播），直接进入工作台 |
| **`?dsh-no-boot`** | URL 参数启动保护，本次加载完全跳过开机演出 |

---

## 🚀 快速安装

### 方式一：在 DSH 客户端内安装（推荐）

打开 DeepSeek Harness → **设置 → 插件 → 安装**：

```text
dsh-550c-boot@latest
```

安装完成后重启一次客户端即可生效。

### 方式二：命令行安装

```bash
npm i dsh-550c-boot
```

---

## 🎛️ 设置总览

安装后在 **设置 → 550C** 中会出现顶部吸顶胶囊切换条，实时调整并支持免重启预览：

| 分组 | 包含设置项 |
| --- | --- |
| **外观** | 皮肤插件挂载区（未装皮肤时仅显示推荐入口） |
| **550C 开机动画** | 片头档位（简易 / 完整 / 关闭）、播放倍速（`0.75×` ~ `3×`）、配色方案、开机音乐（导入 / 试听 / 改名 / 音量 / 淡出）、预览与检查更新 |
| **UEG 登录界面** | 界面档位（关闭 / UEG / 550C）、播放衔接（独立 / 连播 + 连播贯通配乐）、自动播放、配音（关闭 / 女声 / 男声 × 英文 / 中文）、UEG 背景音乐（独立选曲 / 人声闪避）、身份卡 DIY、本地二维码、预览 |

> [!TIP]
> 片头与 UEG 默认采用 **独立（互斥）** 模式：开启 UEG 时片头自动让位。如需完整仪式感，在 **UEG 登录界面 → 播放衔接** 中切换为 **连播**，即可按「550C 片头 → UEG 三幕」顺序衔接。

---

## 🎨 配套皮肤

想要从开机片头到日常工作台保持同一套 550C 控制台质感，推荐搭配同套件皮肤插件：

<table>
  <tr>
    <td>
      <b><a href="https://github.com/yannicksong0106/dsh-550c-skin">dsh-550c-skin</a></b>
      &nbsp;·&nbsp;
      <a href="https://www.npmjs.com/package/dsh-550c-skin">npm</a><br>
      把 DSH 整个工作台重绘为经典 550C 控制台（五套磷光/纸白配色 + CRT + 16 核右栏仪表）或独立 <b>UEG 航天工作台</b>（深黑/深蓝/暗红/暖金/浅灰五套配色 + 动态流浪地球背景 + 620ms 便携身份工作台 + 写实/32K 纯粒子 3D 地球）。<br>
      <sub>两个插件完全独立、零代码依赖；同时安装时由先加载方创建 550C 设置页，另一方自动挂入对应子插槽。</sub>
    </td>
  </tr>
</table>

<details>
<summary><b>也可以试试社区里另两款启动动画插件</b></summary>

- **[dsh-startup-secret](https://github.com/huzhengcai471-crypto/dsh-startup-secret)** —— by [@huzhengcai471-crypto](https://github.com/huzhengcai471-crypto)
- **[dsh-startup-screen](https://github.com/6shenhonghong9/dsh-startup-screen)** —— by [@6shenhonghong9](https://github.com/6shenhonghong9)

三个插件各自独立，互不冲突；喜欢的话记得去给两位作者点个 Star。

</details>

---

## 📌 已知限制

- **内置女声 / 男声配音**：默认关闭，按需开启后预加载对应语种 Ogg/Opus 音色；音频缺失或受阻时自动回落系统 TTS。
- **桌面端更新方式**：桌面客户端由宿主独占管理 `desktop` profile，设置页「检查更新」会引导你在 **设置 → 插件** 中安装。
- **本机曲库存储**：开机音乐与 UEG 背景音乐存于本机浏览器 IndexedDB（单曲上限 200 MB），不跨设备同步；曲目长于片头时按时长自动淡出截断。
- **音乐冲突治理**：UEG 独立开启时不播 550C 开机音乐；如需 UEG 配乐请启用「UEG 背景音乐」（播报语音时自动 25% 闪避）。连播同曲时无缝续播，异曲时淡出平滑切歌。
- **二维码容量**：建议内容控制在 80 字节以内，避免码点过密影响扫码识别。

---

## 🧩 开发者与稳定契约

<details>
<summary><b>展开查看跨仓库稳定契约（dsh-550c-boot ↔ dsh-550c-skin）</b></summary>

`dsh-550c-boot` 与 `dsh-550c-skin` 各自独立发布、互不 import。以下三项是**唯一**的跨仓库约定，改动必须两边同步，并由两个仓库的 `scripts/check-skin-contract.mjs` 逐字/结构校验；其余内部实现均可自由重构。

### 1. 页面协调协议

两个包各存一份内容逐字相同的 `src/page-contract.js`（脚本比对规范化后的 sha）：

- 公共协调对象：`window.__dsh550cSettingsPage = { owner, claimants }`
- **谁先加载谁创建** `settings.section` 页面（id `550c`）；后加载者不抢页面，只往下方子插槽挂行
- 页面注册统一走 `ctx.slots.inject('settings.section', …)`：插槽尚未声明时自然等待，无定时器轮询
- `settings.section` 声明后的**首个 claimant 立刻成为 owner**；当 **owner 释放** 时，存活的 claimant 立刻**重新选举并重建页面**，不留空白入口
- **重复 apply / 热重载幂等**：同一 claimant 重复 claim 原地刷新；注册同一 id 走 `dsh550cSafeRegister`，不抛错

### 2. 三个稳定插槽

| slot | 分组 | 挂载方与号段 |
| --- | --- | --- |
| `settings.550c.item` | 外观 | skin（号段 `10..59`）；boot 仅放 `≥90` 的兜底行 |
| `settings.550c.anim.550c` | 550C 片头 | boot（号段 `50..89`） |
| `settings.550c.anim.ueg` | UEG 授权 | boot（号段 `50..89`） |

第三方插件可按这三个 slot 挂载自己的设置行。不存在 orbit slot。

### 3. 其它公开符号

| 符号 | 归属 | 说明 |
| --- | --- | --- |
| `splashPlayed` | boot | `window.__dsh550cState` 标记位：本页面是否已自动播过片头，避免重渲染重复播放 |
| `--dsh-550c-*` | skin | 皮肤发布的公开 CSS 变量（选中态 / 代码 / Diff / 报错 / 扫描线 / 字体等） |
| `__dsh550cSkinVersion` | skin | 宿主半边注入的已装版本号；boot 判「皮肤在不在」只读它 |

</details>

---

## 🤝 致谢与贡献者

| 贡献者 | 分工 |
| --- | --- |
| **[Ziyang Song](https://github.com/yannicksong0106)** | 项目发起与维护：插件工程与移植、UEG 三幕授权与双语配音/BGM 冲突治理、本地二维码编解码、点云地球重烘、设置页与发布验证 |
| **[Voidpocket](https://github.com/Voidpocket)** | 550C 片头动画与 HTML 原稿：配色、面板布局与时间线节奏原稿作者 |
| **[Eileenes](https://github.com/Eileenes)**（Duke） | 开机音乐首版 PR：曲库导入 / 试听 / 重命名 / 删除 / 音量与淡出衔接 |
| **[沈宏宏](https://github.com/6shenhonghong9)** | 登录授权交互思路启发：分步推进、由语音时长驱动节奏、首次点击门 |

<div align="center">

从 0.6.2 起，Ziyang Song 的新增原创内容采用 [MITNC-1.0](LICENSE)。此前按 MIT 发布的内容和第三方贡献保留原许可，详见 [CREDITS.md](CREDITS.md)。

© [Ziyang Song](https://github.com/yannicksong0106) · 详见 [CREDITS.md](CREDITS.md) 与 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)

</div>
