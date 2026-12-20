#!/usr/bin/env node
/**
 * P0 发布边界检查。
 *
 * 两层证据：
 *   1. package.json 的 files 必须是逐项白名单（禁止目录级 preview）；
 *   2. `npm pack --dry-run --json` 的真实清单不得出现 Orbit、未授权标识、
 *      许可未闭环的 WAV、dsh-start-2 路径或任何绝对路径。
 *
 * 该脚本只做 dry-run，不会生成 tarball，也不会执行 prepublishOnly。
 */
import { readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'))

const UEG_VOICE_FILES = [
  'preview/voice/voice-female-1.ogg',
  'preview/voice/voice-female-2.ogg',
  'preview/voice/voice-female-3.ogg',
  'preview/voice/voice-female-4.ogg',
  'preview/voice/voice-female-5.ogg',
  'preview/voice/voice-male-1.ogg',
  'preview/voice/voice-male-2.ogg',
  'preview/voice/voice-male-3.ogg',
  'preview/voice/voice-male-4.ogg',
  'preview/voice/voice-male-5.ogg',
  'preview/voice/voice-zh-female-1.ogg',
  'preview/voice/voice-zh-female-2.ogg',
  'preview/voice/voice-zh-female-3.ogg',
  'preview/voice/voice-zh-female-4.ogg',
  'preview/voice/voice-zh-female-5.ogg',
  'preview/voice/voice-zh-male-1.ogg',
  'preview/voice/voice-zh-male-2.ogg',
  'preview/voice/voice-zh-male-3.ogg',
  'preview/voice/voice-zh-male-4.ogg',
  'preview/voice/voice-zh-male-5.ogg',
]
const PREVIEW_FILES = [
  'preview/ueg.html',
  'preview/assets/jsqr.js',
  'preview/assets/qrcode-gen.js',
  'preview/assets/ueg-land.js',
  'preview/assets/ueg-seal-white.png',
  'preview/assets/ueg-lockup-white.png',
  'preview/assets/wandering-earth.webm',
  ...UEG_VOICE_FILES,
]
const ALLOWED_FILES = [
  'lib',
  'cordis.patch.yml',
  ...PREVIEW_FILES,
  'README.md',
  'README.en.md',
  'CHANGELOG.md',
  'CREDITS.md',
  'THIRD_PARTY_NOTICES.md',
  'LICENSE',
]
const REQUIRED_PACKED = [
  'lib/client.js',
  'lib/index.js',
  'preview/ueg.html',
  'preview/assets/jsqr.js',
  'preview/assets/qrcode-gen.js',
  'preview/assets/ueg-land.js',
  'preview/assets/ueg-seal-white.png',
  'preview/assets/ueg-lockup-white.png',
  'preview/assets/wandering-earth.webm',
  ...UEG_VOICE_FILES,
  'CREDITS.md',
  'THIRD_PARTY_NOTICES.md',
]
const FORBIDDEN = [
  [/(^|[\\/])orbit([\\/]|-|\.|$)/i, 'Orbit 内容'],
  [/(^|[\\/])dsh-start-2([\\/]|$)/i, 'dsh-start-2 路径'],
  [/(?:cmsa|cmse|tiangong|tianlian)/i, '未授权中国载人航天标识/Orbit 素材'],
  [/\.wav$/i, '未压缩 WAV 文件（内置语音应为 Ogg/Opus）'],
  [/^(?!preview\/voice\/voice-(?:zh-)?(?:female|male)-[1-5]\.ogg$).+\.ogg$/i, '未列入白名单的 OGG'],
  [/^[A-Za-z]:[\\/]/, 'Windows 绝对路径'],
  [/^\/(?:Users|home|var|tmp|opt|etc)(?:\/|$)/i, 'POSIX 绝对路径'],
]

const failures = []
const check = (ok, message) => {
  if (!ok) failures.push(message)
}

const files = pkg.files
check(Array.isArray(files), 'package.json files 必须是数组')
for (const entry of Array.isArray(files) ? files : []) {
  check(!entry.includes('*'), `files 必须是明确白名单，拒绝通配符：${entry}`)
  check(entry !== 'preview' && !entry.endsWith('/*'), `files 不得包含整个 preview 目录：${entry}`)
  check(ALLOWED_FILES.includes(entry), `files 含未批准条目：${entry}`)
  for (const [pattern, label] of FORBIDDEN) check(!pattern.test(entry), `files 含${label}：${entry}`)
}
for (const entry of ALLOWED_FILES) check(files.includes(entry), `files 缺少必需条目：${entry}`)

const npmCli = process.env.npm_execpath
const packed = npmCli
  ? spawnSync(process.execPath, [npmCli, 'pack', '--dry-run', '--json', '--ignore-scripts'], {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 32 * 1024 * 1024,
    })
  : spawnSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['pack', '--dry-run', '--json', '--ignore-scripts'], {
      cwd: root,
      encoding: 'utf8',
      // Windows 的 npm 是 npm.cmd；Node 20+ 不带 shell 无法直接启动它。
      shell: process.platform === 'win32',
      maxBuffer: 32 * 1024 * 1024,
    })
if (packed.status !== 0) {
  console.error(packed.stderr || packed.stdout || 'npm pack dry-run failed')
  process.exit(1)
}

let manifest
try {
  manifest = JSON.parse(packed.stdout)[0]
} catch (error) {
  console.error(`无法解析 npm pack dry-run JSON：${String(error?.message ?? error)}`)
  process.exit(1)
}
const paths = (manifest.files ?? []).map((file) => file.path)
check(paths.length > 0, 'npm pack dry-run 清单为空')
for (const path of paths) {
  for (const [pattern, label] of FORBIDDEN) check(!pattern.test(path), `npm pack 清单含${label}：${path}`)
}
for (const path of REQUIRED_PACKED) check(paths.includes(path), `npm pack 清单缺少必需文件：${path}`)

if (failures.length > 0) {
  console.error('release boundary: FAIL')
  for (const failure of failures) console.error('  ✗ ' + failure)
  process.exit(1)
}

console.log(`release boundary: OK (${paths.length} packed files)`)
for (const path of paths) console.log('  ✓ ' + path)
