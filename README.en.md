<div align="center">

# dsh-550c-boot

**A 550C boot intro for DeepSeek Harness, paired with an interactive three-act UEG access-permission sequence.**

[简体中文](README.md) · [English](README.en.md)

[![npm](https://img.shields.io/npm/v/dsh-550c-boot?style=flat-square&logo=npm&label=npm&color=d97706)](https://www.npmjs.com/package/dsh-550c-boot)
[![npm downloads](https://img.shields.io/npm/dm/dsh-550c-boot?style=flat-square&label=downloads%2Fmo)](https://www.npmjs.com/package/dsh-550c-boot)
[![npm total](https://img.shields.io/npm/dt/dsh-550c-boot?style=flat-square&label=total%20downloads)](https://www.npmjs.com/package/dsh-550c-boot)
[![Stars](https://img.shields.io/github/stars/yannicksong0106/dsh-550c-boot?style=flat-square&logo=github&label=Stars)](https://github.com/yannicksong0106/dsh-550c-boot/stargazers)
[![Forks](https://img.shields.io/github/forks/yannicksong0106/dsh-550c-boot?style=flat-square&label=Forks)](https://github.com/yannicksong0106/dsh-550c-boot/forks)
[![License](https://img.shields.io/badge/license-MITNC--1.0-red?style=flat-square)](LICENSE)

[Gallery](#-gallery) · [Features](#-features) · [Install](#-install) · [Settings](#-settings-overview) · [Companion Skin](#-companion-skin) · [Contract](#-developer-contract) · [Changelog](CHANGELOG.md)

<br>

<img src="docs/preview-full.png" alt="Full mode: 47 nodes overwritten one by one" width="100%" />

<sub>First-frame cover injected during document parsing so the stock loading card never flashes — launch DSH as a UEG operator.</sub>

</div>

---

## 🖼 Gallery

<table>
  <tr>
    <td width="50%" align="center">
      <img src="docs/preview-simple.png" alt="Simple mode: 550C logo" width="100%" /><br>
      <sub><b>550C Simple</b> · Iconic logo draw-in with 0.75× – 3× playback speed</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/preview-full.png" alt="Full mode: 47-node overwrite" width="100%" /><br>
      <sub><b>550C Full</b> · 47-node overwrite sequence with U07 / U23 faults &amp; recovery</sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="docs/preview-cyan.png" alt="Cyan scheme: link monitor and authorization" width="100%" /><br>
      <sub><b>Multi-Phosphor Schemes</b> · Amber / Green / Cyan / White + desktop caption tinting</sub>
    </td>
    <td width="50%" align="center">
      <img src="docs/preview-ueg.png" alt="UEG three-act access authorization" width="100%" /><br>
      <sub><b>UEG 3-Act Authorization</b> · Live terminal, customizable ID card &amp; QR, rotating point-cloud globe</sub>
    </td>
  </tr>
</table>

---

## ✨ Features

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>🎬 550C Boot Intro</h3>
      <ul>
        <li><b>Simple / Full / Off</b>: choose the iconic 550C logo or the full 47-node overwrite sequence</li>
        <li><b>5 Speed Presets</b>: <code>0.75× / 1× / 1.5× / 2× / 3×</code> with timer-overshoot compensation &amp; scaled fade-out</li>
        <li><b>Zero Loader Flash</b>: host-side first-frame injection hides DSH's stock loading card completely</li>
        <li><b>Desktop Chrome Integration</b>: caption buttons go transparent and tint to match the active scheme</li>
      </ul>
    </td>
    <td width="50%" valign="top">
      <h3>🛰️ UEG 3-Act Authorization</h3>
      <ul>
        <li><b>Three Interactive Acts &amp; Shatter Reveal</b>: particle globe &amp; optical gate → 3-column terminal &amp; holographic ID verification → pure-particle <code>WELCOME BACK</code> shattered by a Blender Wandering Earth sweep directly into the live workspace</li>
        <li><b>Dual Themes</b>: switch between UEG and 550C control-terminal styling with full <code>prefers-reduced-motion</code> accessibility support</li>
        <li><b>Custom Operator ID Card</b>: edit name, photo, serial, clearance, issuer, validity, scope &amp; biometrics</li>
        <li><b>Offline QR Engine</b>: encode links or decode/redraw QR images locally with zero network calls</li>
      </ul>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>🔊 Bilingual Voice &amp; Ducking BGM</h3>
      <ul>
        <li><b>EN / ZH × Female / Male</b>: 20 bundled MiMo-V2.5-TTS clips with automatic system TTS fallback</li>
        <li><b>200 MB IndexedDB Library</b>: binary Blob storage without crowding <code>localStorage</code> (auto-migrates legacy tracks)</li>
        <li><b>UEG BGM + Voice Ducking</b>: smoothly attenuates BGM to 25% while narration speaks, then restores</li>
        <li><b>Seamless Chaining &amp; Dedicated Chain BGM</b>: zero-flash opaque dark handoff from 550C → UEG with optional continuous custom soundtrack spanning the entire chained sequence</li>
      </ul>
    </td>
    <td width="50%" valign="top">
      <h3>🛡️ Failsafe Fuse &amp; Zero Lock-In</h3>
      <ul>
        <li><b>Instant Skip &amp; Bypass</b>: click or <code>Esc</code> to skip; <code>Shift+Esc</code> or <code>?dsh-no-boot</code> bypasses everything</li>
        <li><b>Hard-Timeout Failsafe</b>: guarantees the first-frame cover always clears cleanly even under errors</li>
        <li><b>Equal Page Election</b>: installs standalone or alongside <code>dsh-550c-skin</code> with zero code dependency</li>
        <li><b>Built-In Update Check</b>: queries npm directly from Settings (one-click apply on Web profile)</li>
      </ul>
    </td>
  </tr>
</table>

### ⌨️ Controls & Emergency Bypass

| Input | Action |
| --- | --- |
| **Click / `Enter`** | Advance UEG steps (autoplay on by default; toggleable to manual) |
| **`Esc` / Click intro** | Skip the active sequence and fade audio out cleanly |
| **`Shift + Esc`** | Bypass the entire boot / chained sequence straight into the workspace |
| **`?dsh-no-boot`** | URL query failsafe — disables boot animations for the current load |

---

## 🚀 Install

### In DSH (Recommended)

Open **Settings → Plugins → Install**:

```text
dsh-550c-boot@latest
```

Restart the client after installation.

### Via CLI

```bash
npm i dsh-550c-boot
```

---

## 🎛️ Settings Overview

Adds a sticky pill-tabbed **550C** page in Settings with live preview:

| Tab | Controls |
| --- | --- |
| **外观 (Look)** | Companion skin controls (shows a lightweight pointer if skin is not installed) |
| **550C 开机动画 (Boot)** | Intro mode (`simple` / `full` / `off`), playback speed (`0.75×` – `3×`), colour scheme, boot music library &amp; fade, preview &amp; update check |
| **UEG 登录界面 (Login)** | Screen mode (`off` / `UEG` / `550C`), playback chaining (`独立` / `连播` + dedicated chain BGM), autoplay, voice (`Off / Female / Male` × `EN / ZH`), UEG BGM with voice ducking, ID card &amp; QR editor, preview |

> [!TIP]
> By default, the 550C intro and UEG sequence are **mutually exclusive** (UEG takes priority when enabled). Switch **播放衔接 (Playback chaining)** under the UEG tab to **连播 (Chain)** for seamless `550C intro → UEG` playback.

---

## 🎨 Companion Skin

Pair it with the matching console theme from the same suite:

<table>
  <tr>
    <td>
      <b><a href="https://github.com/yannicksong0106/dsh-550c-skin">dsh-550c-skin</a></b>
      &nbsp;·&nbsp;
      <a href="https://www.npmjs.com/package/dsh-550c-skin">npm</a><br>
      Repaints DeepSeek Harness into a classic 550C phosphor console (five WCAG-AA palettes, CRT treatment &amp; 16-core telemetry) or the standalone <b>UEG aerospace workspace</b> (5 dark/light palettes, live Wandering Earth backdrop, 620ms portable identity workbench &amp; interactive photoreal / 32K GPU particle 3D Earth).<br>
      <sub>Both plugins install independently with zero code dependency; whichever loads first creates the shared 550C settings page.</sub>
    </td>
  </tr>
</table>

---

## 📌 Known Limitations

- **Bundled voice clips**: off by default; preloads only the selected language/voice pack when enabled, falling back to system TTS if unavailable.
- **Desktop self-update**: the desktop app manages its own profile exclusively — the update check guides you to **Settings → Plugins**.
- **Local IndexedDB music library**: stored locally (up to 200 MB/track) and does not sync across devices; standalone UEG uses its own UEG BGM setting (with automatic 25% voice ducking), while chained mode hands off seamlessly when both sides share the same track.

---

## 🧩 Developer Contract

<details>
<summary><b>Expand cross-repo stable contract (dsh-550c-boot ↔ dsh-550c-skin)</b></summary>

`dsh-550c-boot` and `dsh-550c-skin` ship independently and never import each other. The three agreements below are verified across both repositories by `scripts/check-skin-contract.mjs`; everything else is free to refactor.

### 1. Page coordination protocol

Both packages carry a byte-identical copy of `src/page-contract.js`:

- Coordinator object: `window.__dsh550cSettingsPage = { owner, claimants }`
- **First loader owns** the `settings.section` page (`id: 550c`); later loaders mount only into child slots
- Registered via `ctx.slots.inject('settings.section', …)` with zero polling timers
- When the **owner unloads**, a surviving claimant **re-elects and rebuilds the page immediately**
- **Idempotent**: repeated claims refresh in place; duplicate IDs pass through `dsh550cSafeRegister` and never throw

### 2. Three stable slots

| slot | group | owner &amp; order band |
| --- | --- | --- |
| `settings.550c.item` | Look | skin (`10..59`); boot fallback only (`≥90`) |
| `settings.550c.anim.550c` | 550C intro | boot (`50..89`) |
| `settings.550c.anim.ueg` | UEG login | boot (`50..89`) |

Third-party plugins may mount into these three slots. There is no orbit slot.

### 3. Public symbols

| symbol | owner | purpose |
| --- | --- | --- |
| `splashPlayed` | boot | Flag on `window.__dsh550cState` preventing replay on client re-render |
| `--dsh-550c-*` | skin | Published public CSS custom properties (surfaces, text, code, diff, error, scan line, fonts) |
| `__dsh550cSkinVersion` | skin | Installed skin version injected by host; sole signal boot reads |

</details>

---

<div align="center">

Starting with 0.6.2, new original work by Ziyang Song is licensed under [MITNC-1.0](LICENSE). Previously MIT-licensed work and third-party contributions retain their original terms. See [CREDITS.md](CREDITS.md).

© [Ziyang Song](https://github.com/yannicksong0106) · Original 550C intro HTML by [Voidpocket](https://github.com/Voidpocket) · See [CREDITS.md](CREDITS.md) &amp; [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)

</div>
