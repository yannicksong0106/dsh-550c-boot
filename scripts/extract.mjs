#!/usr/bin/env node
/**
 * Generates src/assets.js and src/show.js from assets/550C-source.html.
 *
 * The animation is PORTED MECHANICALLY, never retyped: the original page's
 * stylesheet, markup and script are copied verbatim and then adapted for a
 * shadow root. Every rewrite is listed below with its reason. Anything not
 * rewritten stays byte-identical to the original file, so the port cannot
 * drift from the animation the author actually tuned.
 *
 * Outputs plain top-level `const`/`function` declarations (no import/export):
 * scripts/build.mjs concatenates the generated files with the hand-written
 * src/client.js into the single module the client loader expects.
 *
 * Usage: node scripts/extract.mjs [path/to/550C-source.html]
 */
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const sourcePath = process.argv[2] ?? resolve(root, 'assets/550C-source.html')
const html = readFileSync(sourcePath, 'utf8')

/** Slice one `<div …>` element out of the page by counting nested div tags. */
function sliceElement(source, startMarker) {
  const start = source.indexOf(startMarker)
  if (start === -1) throw new Error(`extract: marker not found: ${startMarker}`)
  const open = source.indexOf('>', start) + 1
  const tag = /<div\b|<\/div>/g
  tag.lastIndex = open
  let depth = 1
  let match
  while ((match = tag.exec(source)) !== null) {
    depth += match[0] === '</div>' ? -1 : 1
    if (depth === 0) return source.slice(start, match.index + '</div>'.length)
  }
  throw new Error(`extract: unbalanced element: ${startMarker}`)
}

function must(condition, message) {
  if (!condition) throw new Error(`extract: ${message}`)
}

// ── stylesheet ──────────────────────────────────────────────────────────────
const styleMatch = html.match(/<style>([\s\S]*?)<\/style>/)
must(styleMatch !== null, 'no <style> block found')
let css = styleMatch[1]

// Shadow-DOM adaptation. The original page styles the document itself; inside a
// shadow root those selectors match nothing, so each becomes the host element.
// `:root` is the load-bearing one: the palette custom properties (--amber, --bg,
// --text, …) live there and every rule below reads them.
const cssRewrites = [
  [/html\s*,\s*body\s*\{/g, ':host{'],
  [/:root\s*\{/g, ':host{'],
  [/body::before\s*\{/g, ':host::before{'],
  [/body::after\s*\{/g, ':host::after{'],
  [/(^|\n)(\s*)body\s*\{/g, '$1$2:host{'],
]
for (const [pattern, replacement] of cssRewrites) {
  must(pattern.test(css), `stylesheet did not contain ${pattern}`)
  css = css.replace(pattern, replacement)
}
must(!/(^|\n)\s*(html|body)\b/.test(css), 'stylesheet still targets html/body')

// Keep the faint standby mark until each path's draw-in actually starts.
// The original .finished rules then take over for the glow beat.
// --dsh550c-speed (default 1) lets the user speed up or slow down the intro cleanly.
// Performance fix: disable the parent <g id="logo" filter="url(#despike)"> SVG blur
// during live animation (rasterizing 32KB of traced paths through feGaussianBlur on
// every clip-path frame caused 270-334ms main-thread stalls and clipped the neon glow),
// and isolate #boot / logo SVG onto their own GPU compositor layers.
css += `
#boot { contain: layout style paint; will-change: opacity; transform: translateZ(0); transition-duration: calc(.55s / var(--dsh550c-speed, 1)); }
.boot-stage svg { transform: translateZ(0); will-change: transform, opacity; shape-rendering: geometricPrecision; }
#logo { filter: none; }
#logo .dsh550c-reveal {
  opacity: .08;
  will-change: clip-path, opacity;
  animation: dsh550c-wipe calc(600ms / var(--dsh550c-speed, 1)) cubic-bezier(.4,0,.2,1) var(--dsh550c-delay) forwards,
             dsh550c-brighten calc(350ms / var(--dsh550c-speed, 1)) ease var(--dsh550c-delay) forwards;
}
#logo.finished .dsh550c-reveal { opacity: 1; will-change: auto; }
#app { transition-duration: calc(.5s / var(--dsh550c-speed, 1)); }
.boot-text.show { animation-duration: calc(.6s / var(--dsh550c-speed, 1)); }
#final { transition-duration: calc(.52s / var(--dsh550c-speed, 1)), calc(.44s / var(--dsh550c-speed, 1)); }
@keyframes dsh550c-wipe {
  from { clip-path: inset(0 100% 0 0); }
  to { clip-path: inset(0); }
}
@keyframes dsh550c-brighten {
  from { opacity: .08; }
  to { opacity: 1; }
}
`

// ── markup ──────────────────────────────────────────────────────────────────
// Drop filter="url(#despike)" from <g id="logo"> so Chromium never compiles or
// rasterizes the full-SVG feGaussianBlur/feComponentTransfer graph on cold boot.
const bootMarkup = sliceElement(html, '<div id="boot">').replace(' filter="url(#despike)"', '')
const appMarkup = sliceElement(html, '<div id="app">')
const dimMarkup = sliceElement(html, '<div id="dim">')
const finalMarkup = sliceElement(html, '<div id="final">')
// `#hint` ("— REFRESH TO REPLAY —") is deliberately dropped: in the plugin the
// overlay fades out instead of inviting a page refresh.

// ── script ──────────────────────────────────────────────────────────────────
const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/)
must(scriptMatch !== null, 'no <script> block found')
let js = scriptMatch[1].trim()

// 1. Unwrap the page's IIFE; createShow() supplies the enclosing scope instead.
must(js.startsWith('(() => {'), 'script does not start with the expected IIFE')
must(js.endsWith('})();'), 'script does not end with the expected IIFE')
js = js.slice('(() => {'.length, -'})();'.length).trim()

// 2. Drop the page-level boot trigger and the auto-start glue: the overlay owns
//    when the show starts, and the page-level Space handler would double-fire.
js = js.replace(
  /\n*window\.addEventListener\("keydown", e => \{\n\s*if \(e\.code === "Space" \|\| e\.key === " "\)\{ e\.preventDefault\(\); bootUp\(\); \}\n\}\);\n*/,
  '\n',
)
js = js.replace(/\n*\/\* 自动开机[\s\S]*?document\.addEventListener\("touchstart", bootUp, \{ passive: true \}\);\n*/, '\n')
// Element-level listeners (the popup close button) stay: only the page-level
// ones belong to the overlay.
must(
  !/window\.addEventListener|document\.addEventListener/.test(js),
  'a page-level listener survived the rewrite',
)

// 3. Rebind every lookup to the shadow-root stage.
js = js.replace(
  'const $ = s => document.querySelector(s);',
  'const $ = s => stage.querySelector(s);',
)
must(js.includes('stage.querySelector'), '$ helper was not rebound')
js = js.replace(/document\.getElementById\('(\w+)'\)/g, "stage.querySelector('#$1')")
js = js.replace(
  'document.body.appendChild(el); activeWindows.push(el);',
  'stage.appendChild(el); activeWindows.push(el);',
)
// Popup windows are appended to the stage, not to document.body: they must stay
// inside the shadow root or the scoped stylesheet would not reach them.

// 4. Let CSS schedule the stagger on one timeline instead of nesting two frame
//    callbacks per path. Measure geometry before writing styles to the SVG.
const bootFn = /function playBoot\(\)\{[\s\S]*?\n\}/
must(bootFn.test(js), 'playBoot() not found')
js = js.replace(bootFn, `function playBoot(){
  const logo = $('#logo');
  const bootText = $('#bootText');
  const paths = Array.from(logo.querySelectorAll('path'), el => ({ el, x: el.getBBox().x }));
  paths.sort((a, b) => a.x - b.x);
  paths.forEach(({ el }, i) => {
    el.style.setProperty('--dsh550c-delay', scaleMs(250 + i * 300, 0) + 'ms');
    el.classList.add('dsh550c-reveal');
  });
  setTimeout(() => bootText.classList.add('show'), 2400);
  const totalMs = 250 + paths.length * 300 + 400;
  setTimeout(() => logo.classList.add('finished'), totalMs);
  return totalMs + 600;
}`)

// 4b. Scale typing cadence faithfully with playbackRate.
//     At 1x we keep exact original stride=3 & sleep(speed); at >1x we scale stride
//     and skip Windows 15.6ms timer clamping via the overshoot compensator so 1.5x/2x/3x
//     genuinely accelerate visibly and smoothly.
const typeFn = /async function type\(text, cls = "", speed = 1\)\{[\s\S]*?\n\}/
must(typeFn.test(js), 'type() not found')
js = js.replace(typeFn, `async function type(text, cls = "", speed = 1){
  const el = mainLine("", cls);
  if (playbackRate === 1){
    for (let i = 0; i < text.length; i += 3){
      el.textContent += text.slice(i, i + 3);
      mainBody.scrollTop = mainBody.scrollHeight;
      await sleep(speed);
    }
    await sleep(4);
    return;
  }
  const step = Math.max(2, Math.round(3 * Math.max(1, playbackRate * 1.15)));
  const tick = speed <= 4 ? 14 : speed;
  for (let i = 0; i < text.length; i += step){
    el.textContent += text.slice(i, i + step);
    mainBody.scrollTop = mainBody.scrollHeight;
    await sleep(tick);
  }
  await sleep(speed <= 4 ? 14 : 4);
}`)

// 5. Route every timer and frame through the same cancellation scope.
js = js.replace(
  'const sleep = ms => new Promise(r => setTimeout(r, ms));',
  '/* sleep() comes from the wrapper: cancellable. */',
)
must(!/const sleep = ms =>/.test(js), 'sleep() was not replaced')
js = js.replace(/(?<![\w.])setTimeout\(/g, 'later(')
js = js.replace(/(?<![\w.])setInterval\(/g, 'repeat(')
js = js.replace(/(?<![\w.])clearInterval\(/g, 'stopRepeat(')
js = js.replace(/(?<![\w.])requestAnimationFrame\(/g, 'nextFrame(')
must(!/\b(?:setTimeout|setInterval|clearInterval|requestAnimationFrame)\(/.test(js), 'untracked show callback')

// 6. Remove bootUp(): the wrapper's start() owns that sequence and additionally
//    handles simple mode (where no #app exists) and the end-of-show beat.
js = js.replace(/async function bootUp\(\)\{[\s\S]*?\n\}\n/, '')
must(!/bootUp/.test(js), 'bootUp() was not removed')

// 7. Drop the replay hint: the markup no longer contains #hint, so this line
//    would throw on null.
js = js.replace(/\n\s*\$\(["']#hint["']\)\.classList\.add\(["']show["']\);/, '')
must(!/#hint/.test(js), '#hint reference survived the rewrite')

// 8. `#final` and the phase machine stay exactly as written.

const wrapperHead = `/**
 * GENERATED by scripts/extract.mjs — do not edit by hand.
 *
 * The original page's script, wrapped for the plugin. The wrapper supplies the
 * scope the page used to get from its IIFE plus the three things a plugin needs
 * that a page does not:
 *
 *   - every lookup is rebound to \`stage\` (the shadow-root container),
 *   - timers and frames are cancellable, so one skip unwinds the whole run,
 *   - \`start()\` splits the page's bootUp() into simple mode (logo only) and
 *     full mode (logo → HUD → the override phases), and never touches #app in
 *     simple mode, where that markup is not mounted at all.
 */
function createShow(stage, options) {
  const mode = options.mode === 'full' ? 'full' : 'simple';
  const playbackRate = Number.isFinite(options.speed) && options.speed > 0 ? options.speed : 1;
  const CANCELLED = options.cancelled;
  let cancelled = false;
  const pending = new Set();
  const intervals = new Set();
  const frames = new Set();
  const scaleMs = (ms, min) => Math.max(min, Math.round(ms / playbackRate));
  let sleepOvershoot = 0;
  let lastYieldAt = typeof performance !== 'undefined' ? performance.now() : 0;
  if (stage && stage.style && typeof stage.style.setProperty === 'function') {
    stage.style.setProperty('--dsh550c-speed', String(playbackRate));
  }

  /** Cancellable sleep: rejects with CANCELLED once the show is skipped.
   *  Compensates OS 15.6ms timer quantization when playbackRate > 1 so 1.5x/2x/3x
   *  hit their true wall-clock speedup instead of stalling on short timers. */
  function sleep(ms) {
    if (cancelled) return Promise.reject(CANCELLED);
    if (playbackRate === 1) {
      return new Promise((resolve, reject) => {
        const entry = { reject: reject, timer: 0 };
        entry.timer = setTimeout(() => {
          pending.delete(entry);
          if (cancelled) reject(CANCELLED); else resolve();
        }, ms);
        pending.add(entry);
      });
    }
    const want = ms / playbackRate;
    const now = typeof performance !== 'undefined' ? performance.now() : 0;
    if (playbackRate > 1 && want <= sleepOvershoot && now - lastYieldAt < 16) {
      sleepOvershoot -= want;
      return Promise.resolve();
    }
    const delay = Math.max(0, Math.round(want - sleepOvershoot));
    sleepOvershoot = Math.max(0, sleepOvershoot - want);
    return new Promise((resolve, reject) => {
      const started = typeof performance !== 'undefined' ? performance.now() : 0;
      const entry = { reject: reject, timer: 0 };
      entry.timer = setTimeout(() => {
        pending.delete(entry);
        if (cancelled) { reject(CANCELLED); return; }
        const finished = typeof performance !== 'undefined' ? performance.now() : started + delay;
        lastYieldAt = finished;
        if (playbackRate > 1) {
          const actual = finished - started;
          sleepOvershoot = Math.min(48, sleepOvershoot + Math.max(0, actual - delay));
        }
        resolve();
      }, delay);
      pending.add(entry);
    });
  }

  /** Cancellable setTimeout for the fire-and-forget beats. */
  function later(fn, ms) {
    if (cancelled) return;
    const entry = { reject: null, timer: 0 };
    entry.timer = setTimeout(() => {
      pending.delete(entry);
      if (!cancelled) fn();
    }, scaleMs(ms, 0));
    pending.add(entry);
    return entry.timer;
  }

  function repeat(fn, ms) {
    if (cancelled) return;
    const id = setInterval(fn, scaleMs(ms, 4));
    intervals.add(id);
    return id;
  }

  function stopRepeat(id) {
    if (intervals.delete(id)) clearInterval(id);
  }

  function nextFrame(fn) {
    if (cancelled) return;
    const id = requestAnimationFrame(() => {
      frames.delete(id);
      if (!cancelled) fn();
    });
    frames.add(id);
  }

  /** Unwind awaits and stop updating the scene before its overlay fades. */
  function cancel() {
    if (cancelled) return;
    cancelled = true;
    for (const entry of pending) {
      clearTimeout(entry.timer);
      if (entry.reject !== null) entry.reject(CANCELLED);
    }
    pending.clear();
    for (const id of intervals) clearInterval(id);
    intervals.clear();
    for (const id of frames) cancelAnimationFrame(id);
    frames.clear();
  }

  /** Run the show; resolves when it has played out, rejects when skipped. */
  async function start() {
    if (cancelled) throw CANCELLED;
    if (booting || launched) return;
    booting = true;
    const totalMs = playBoot();
    await sleep(totalMs + 300);
    if (mode === 'simple') {
      // Simple mode: the logo draw-in IS the show. One beat on the finished
      // mark, then the overlay fades.
      await sleep(600);
      return;
    }
    const boot = $("#boot");
    const app = $("#app");
    if (app !== null) app.classList.add("visible");
    if (boot !== null) {
      boot.classList.add("fade");
      await sleep(600);
      if (boot.parentNode) boot.parentNode.removeChild(boot);
    }
    launched = true;
    await run();
  }
`

const wrapperTail = `
  return { start: start, cancel: cancel };
}
`

const banner = (name, note) =>
  `/* ${name} — ${note} */\n/* Generated by scripts/extract.mjs from assets/550C-source.html. */\n`

const assetsOut =
  banner('assets', 'stylesheet + markup extracted from the original page') +
  `const CSS_550C = ${JSON.stringify(css)};\n\n` +
  `const BOOT_MARKUP = ${JSON.stringify(bootMarkup)};\n\n` +
  `const APP_MARKUP = ${JSON.stringify(appMarkup + dimMarkup + finalMarkup)};\n`

const showOut =
  banner('show', 'the original animation script, adapted for a shadow root') +
  wrapperHead +
  js +
  wrapperTail

for (const [file, text] of [['src/assets.js', assetsOut], ['src/show.js', showOut]]) {
  writeFileSync(resolve(root, file), text)
  process.stdout.write(`extract: wrote ${file} (${text.length} chars)\n`)
}

// Report the shape so a rewrite that silently stops matching is visible.
process.stdout.write(
  `extract: css=${css.length} boot=${bootMarkup.length} app=${appMarkup.length} js=${js.length}\n`,
)
