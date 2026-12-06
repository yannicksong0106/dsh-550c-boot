# dsh-550c-boot

[中文](README.md) | [English](README.en.md)

[![npm](https://img.shields.io/npm/v/dsh-550c-boot?style=flat-square&logo=npm&label=npm)](https://www.npmjs.com/package/dsh-550c-boot)
[![npm downloads](https://img.shields.io/npm/dm/dsh-550c-boot?style=flat-square&label=npm%20downloads%2Fmo)](https://www.npmjs.com/package/dsh-550c-boot)
[![npm total](https://img.shields.io/npm/dt/dsh-550c-boot?style=flat-square&label=npm%20downloads)](https://www.npmjs.com/package/dsh-550c-boot)
[![Stars](https://img.shields.io/github/stars/yannicksong0106/dsh-550c-boot?style=flat-square&logo=github&label=Stars)](https://github.com/yannicksong0106/dsh-550c-boot/stargazers)
[![Forks](https://img.shields.io/github/forks/yannicksong0106/dsh-550c-boot?style=flat-square&label=Forks)](https://github.com/yannicksong0106/dsh-550c-boot/forks)
[![Last commit](https://img.shields.io/github/last-commit/yannicksong0106/dsh-550c-boot?style=flat-square&label=last%20commit)](https://github.com/yannicksong0106/dsh-550c-boot/commits/main)
[![License](https://img.shields.io/github/license/yannicksong0106/dsh-550c-boot?style=flat-square&label=license)](LICENSE)

**A 550C boot intro for DeepSeek Harness, followed by a UEG access-permission sequence you can actually click through.**

Open DSH and the intro plays first. After it, you are an operator working for the United Earth Government - terminals running, your ID being verified, the globe turning. Click or press `Enter` to move on, `Esc` to skip.

![Full mode: 47 nodes overwritten one by one](docs/preview-full.png)

---

## Features

### 🎬 Boot intro

- **Simple / full / off**: simple plays the original 550C logo; full continues into a 47-node overwrite, with U07 and U23's faults and recovery shown in both the matrix and the log.
- **Skip anytime & failsafe fuse**: click anywhere or press `Esc` to skip; `?dsh-no-boot` URL query or `Shift+Esc` immediately bypasses the entire boot sequence, and hard timeouts guarantee the first-frame cover always releases cleanly
- **No flash of the stock loader**: the host half paints the first frame while the document is still parsing, so DSH's own `HARNESS / Loading plugins...` card never shows
- **Desktop-friendly**: while the intro plays, the three caption buttons in the window corner go transparent and take the theme's accent colour
- **Boot music**: import local audio tracks stored directly as binary Blobs in IndexedDB (up to 200 MB per track, never crowding `localStorage`; legacy `localStorage` tracks migrate automatically). No pre-trimming required — playback automatically fades out to match the chosen intro duration

### 🛰️ UEG access-permission sequence

A three-act, interactive sequence that can follow the intro:

1. **Blown-out wash, then the board wipes in** - terminal, ID card and globe arrive in order
2. **Five verification steps** - identity check, clearance, permit issued - typed out with voice-over
3. **Chromatic reveal** - the finale collapses the screen into a single line

- Click or press `Enter` to advance, `Esc` to skip
- **Two themes**: UEG (light, official paperwork) / 550C control terminal (dark)
- **Make the ID card yours**: operator name, photo, serial, clearance level, issuer, validity, scope, biometrics
- **Voice-over**: switchable between **Off / Female / Male** × **English / Chinese** (20 bundled MiMo-TTS voice clips, with automatic fallback to system TTS when unavailable)
- **UEG Background Music**: shares the local IndexedDB library with independent toggle, track pick, volume, fade-out, and automatic **voice ducking** (smoothly attenuates BGM to 25% while narration speaks, seamless handoff when chained with the same 550C track)
- **Autoplay**: on by default, can be switched to manual

### 🎛️ Settings page

A new **550C** page in Settings, with a pill-style switcher on top:

| Group | What is in it |
| --- | --- |
| **外观 / Look** | skin-related rows |
| **550C 开机动画 / Boot** | intro mode, playback speed (`0.75×` / `1×` / `1.5×` / `2×` / `3×`), colour scheme, plugin updates |
| **UEG 登录界面 / Login** | screen mode, intro → UEG chaining (`独立` / `连播`), autoplay, voice (`EN`/`ZH` × Female/Male), UEG BGM (voice ducking), ID card, preview |

- **Check for updates**: reads the latest version from npm and offers a one-click update (on the desktop client it points you to Settings → Plugins instead)
- **Preview**: play the animation without restarting

### 🎨 Companion skin

For a matching look, pair it with the skin from the same suite:

> **[dsh-550c-skin](https://www.npmjs.com/package/dsh-550c-skin)** - repaints the whole DSH shell as a 550C console (four phosphor schemes, scan line, monospace, readout rails).

The two plugins **install independently and have no code dependency**; when both are present, whichever loads first creates the 550C settings page and the other only mounts its own rows into that page's child slots.

---

## Stable contract area (cross-repo)

`dsh-550c-boot` and `dsh-550c-skin` ship independently and never import each other. The items below are the **only** cross-repo agreements; changing one means changing both, and both repositories' `scripts/check-skin-contract.mjs` verify them verbatim / structurally. Everything else is free to refactor.

### 1. Page coordination protocol

Both packages carry a byte-identical copy of `src/page-contract.js` (the checker compares a normalised sha).

- Public coordinator object: `window.__dsh550cSettingsPage = { owner, claimants }`
- **Whoever loads first creates** the `settings.section` page (id `550c`); the later one does not steal it and only mounts rows into the slots below
- The page is always registered through `ctx.slots.inject('settings.section', …)`: when the slot is not declared yet the callback simply waits — no timers
- The **first claimant after `settings.section` is declared becomes the owner**
- When the **owner is released** (disposer / plugin teardown / runtime unload), a surviving claimant **re-elects and rebuilds the page immediately**, so the entry never stays blank
- Two plugins claiming at once: JavaScript is single-threaded, so first come first served
- **Repeat apply / hot reload is idempotent**: re-claiming refreshes the same entry in place; registering the same id goes through `dsh550cSafeRegister` and **never throws**

### 2. The three stable slots

| slot | group | who mounts into it |
| --- | --- | --- |
| `settings.550c.item` | Look | skin (band 10..59); boot only places a ≥90 fallback row |
| `settings.550c.anim.550c` | 550C intro | boot (band 50..89) |
| `settings.550c.anim.ueg` | UEG login | boot (band 50..89) |

Third-party plugins may mount their own rows into these three slots. There is no orbit slot.

### 3. Other public symbols

| symbol | owner | meaning |
| --- | --- | --- |
| `splashPlayed` | boot | a flag on `window.__dsh550cState`: whether this page already auto-played the intro, so a client re-render does not replay it |
| `--dsh-550c-*` | skin | the skin's published CSS custom properties (selection / code / diff / error / scan line, …) |
| `__dsh550cSkinVersion` | skin | the installed version injected by the host half; the only signal boot reads to decide whether the skin is present |

The page shell (tabs / tablist / tab / tabpanel / summary / pill switcher) and the child slot declarations are deliberately duplicated in both packages, and pinned by the cross-repo tests so they cannot drift.

---

## Install

```bash
npm i dsh-550c-boot
```

Or inside DSH: **Settings → Plugins → install** `dsh-550c-boot@latest`, then restart the client.

---

## Usage

```
Settings → 550C
 ├─ 550C 开机动画   pick a mode (simple / full / off), then preview
  └─ UEG 登录界面    pick the screen, autoplay, voice, edit the ID card, hit Preview
```

> By default, the intro and UEG sequence are **mutually exclusive** (UEG brings its own three acts). To play the full sequence back-to-back, switch **播放衔接 (Playback chaining)** under the UEG tab to **连播 (Chain)** for `550C intro → UEG` handoff (`Shift+Esc` bypasses the whole chain straight into the workspace).

---

## Known limitations

- **Bundled Female / Male voice-over**: off by default; preloads only the selected voice pack when enabled, falling back to system TTS when unavailable
- **No self-update on the desktop client** (the desktop profile is managed exclusively by the app) - the update check points you to Settings → Plugins
- **Boot & UEG music lives in local IndexedDB** (up to 200 MB per track) and does not sync across devices; standalone UEG uses its own UEG BGM setting (with automatic voice ducking to 25%), and chained mode hands off seamlessly when both sides share the same track

---

## License and credits

MIT © [Ziyang Song](https://github.com/yannicksong0106)

The original 550C intro animation and HTML came from **[Voidpocket](https://github.com/Voidpocket)**; the plugin, the port and the UEG sequence are by **Ziyang Song**. See [CREDITS.md](CREDITS.md) and [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
