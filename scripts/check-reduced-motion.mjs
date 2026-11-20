#!/usr/bin/env node
/**
 * 无障碍回归检查：preview/ueg.html 的「减少动画」兜底不能回到"关掉动画"。
 *
 * 背景（issue #11）：旧兜底是 `animation:none !important` + 一张类名名单。
 * 名单永远追不上新加的元素 —— 第二幕 v3 的 .term / .idMain / .fields / .qr /
 * .gate 全漏了，而这些元素基础态 opacity:0、靠动画升到 1：动画一关就永久透明，
 * 整页信息消失。正确写法是「把动画时间压到 1ms 走完」，终态由 keyframes 给。
 *
 * 这个脚本守住三条：
 *   ① 只允许一个 reduce 块（多块 = 又分叉了）
 *   ② 块里不许出现 animation:none
 *   ③ 必须是压时长（animation-duration: 1ms），不是关动画
 */
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const file = resolve(here, '..', 'preview', 'ueg.html')
const html = readFileSync(file, 'utf8')

const blocks = [...html.matchAll(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{/g)]
const problems = []

if (blocks.length !== 1) problems.push(`reduce 块应当只有 1 个，实际 ${blocks.length} 个`)

if (blocks.length > 0) {
  const start = html.indexOf('{', blocks[0].index)
  let depth = 0
  let end = start
  for (let i = start; i < html.length; i += 1) {
    if (html[i] === '{') depth += 1
    else if (html[i] === '}') { depth -= 1; if (depth === 0) { end = i + 1; break } }
  }
  const body = html.slice(start, end)
  if (/animation\s*:\s*none/.test(body)) problems.push('块里出现了 animation:none —— 会把"靠动画才现身"的元素永久停在透明')
  if (!/animation-duration\s*:\s*[\d.]+ms/.test(body)) problems.push('块里没有 animation-duration 压缩动画时长')
  for (const cls of ['.term', '.idMain', '.fields', '.qr', '.gate']) {
    if (!body.includes(cls)) problems.push(`兜底名单缺 ${cls}（第二幕 v3 的可见元素）`)
  }
}

if (problems.length > 0) {
  console.error('reduced-motion 兜底检查失败：')
  for (const p of problems) console.error('  ✗ ' + p)
  process.exit(1)
}
console.log('reduced-motion 兜底检查通过 ✓')
