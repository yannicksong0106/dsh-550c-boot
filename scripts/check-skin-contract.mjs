#!/usr/bin/env node
/**
 * 跨仓库接口检查：dsh-550c-boot ↔ dsh-550c-skin。
 *
 * 两个包各自独立发布、互不 import，唯一的连接是**稳定契约区**
 * （两边各存一份 src/page-contract.js，内容必须逐字相同）：
 *
 *   ① 页面协调协议：谁先加载谁创建 `settings.section` 页面，后到者只按 slot 挂行；
 *      owner 释放（disposer / 插件 teardown）时立刻重新选举，页面不永久空白
 *   ② 三个稳定 slot：`settings.550c.item`（外观）、`settings.550c.anim.550c`（550C 片头）、
 *      `settings.550c.anim.ueg`（UEG 授权）。第三方可按 slot 挂载；不提供 orbit slot
 *   ③ 号段（按插槽分）：外观页皮肤占 10..59、boot 兜底 ≥90；
 *      片头 / UEG 页 boot 占 50..89、皮肤不碰
 *   ④ 皮肤在场信号：`__dsh550cSkinVersion`（宿主半边注入）
 *   ⑤ 分段控件选中态那条 CSS 两边逐字相同
 *
 * 皮肤仓库不在（CI、单独 clone）就跳过，在就逐条核对，不合规直接退出 1。
 *
 * 用法：
 *   node scripts/check-skin-contract.mjs
 *   DSH_550C_SKIN=<path> node scripts/check-skin-contract.mjs
 */
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const SKIN = process.env.DSH_550C_SKIN ?? resolve(root, '../dsh-550c-skin')

if (!existsSync(SKIN)) {
  process.stdout.write('skin-contract: no dsh-550c-skin next door; skipping (this is fine for CI).\n')
  process.stdout.write('skin-contract: set DSH_550C_SKIN=<path> to check a checkout elsewhere.\n')
  process.exit(0)
}

let failures = 0
const check = (name, ok, detail) => {
  if (ok) {
    process.stdout.write('  ok   ' + name + (detail === undefined ? '' : '  (' + detail + ')') + '\n')
    return
  }
  failures += 1
  process.stdout.write('  FAIL ' + name + (detail === undefined ? '' : '  (' + detail + ')') + '\n')
}

const bootClient = readFileSync(resolve(root, 'src/client.js'), 'utf8')
const bootState = readFileSync(resolve(root, 'src/state.js'), 'utf8')
const bootContract = readFileSync(resolve(root, 'src/page-contract.js'), 'utf8')
const skinClient = readFileSync(resolve(SKIN, 'src/client.js'), 'utf8')
const skinContract = readFileSync(resolve(SKIN, 'src/page-contract.js'), 'utf8')

/** 去掉注释与空白后的规范化文本：比对「结构等价」而不是行尾/缩进。 */
function normalise(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1')
    .replace(/\s+/g, '')
}
const sha = (text) => createHash('sha256').update(text).digest('hex').slice(0, 16)

/** 取某个插槽上注册的所有 order（register 对象是单行的，够用）。 */
function ordersFor(text, slot) {
  const pattern = new RegExp("name: '" + slot + "'[^}]*order: (\\d+)", 'g')
  const out = []
  let match = pattern.exec(text)
  while (match !== null) {
    out.push(Number(match[1]))
    match = pattern.exec(text)
  }
  return out
}

const SLOTS = ['settings.550c.item', 'settings.550c.anim.550c', 'settings.550c.anim.ueg']

process.stdout.write('\nskin contract (boot ↔ skin)\n')

/* ① 页面 shell 与协议：两边逐字/结构相同 */
check(
  'page contract file is identical in both repos',
  normalise(bootContract) === normalise(skinContract),
  'boot ' + sha(normalise(bootContract)) + ' vs skin ' + sha(normalise(skinContract)),
)
for (const [label, text] of [['boot', bootContract], ['skin', skinContract]]) {
  check(label + ' contract declares all three stable slots', SLOTS.every((slot) => text.includes("'" + slot + "'")))
  check(label + ' contract declares no orbit slot', !text.includes('settings.550c.anim.orbit'))
  check(label + ' contract exposes the public coordinator key', text.includes("'__dsh550cSettingsPage'"))
  check(label + ' contract declares the three tabs', ['look', 'boot550c', 'ueg'].every((id) => text.includes("id: '" + id + "'")))
  check(label + ' contract keeps tablist / tab / tabpanel', text.includes("role: 'tablist'") && text.includes("role: 'tab'") && text.includes("role: 'tabpanel'"))
  check(label + ' contract never throws on duplicate id', text.includes('function dsh550cSafeRegister(') && text.includes('catch (error)'))
  check(label + ' contract re-elects after the owner leaves', text.includes('function dsh550cPageElect('))
}

/* ② 平等选举：两边都 claim，都不 gate 在皮肤在场与否上 */
check('boot claims the page through the coordinator', bootClient.includes('dsh550cClaimPage(ctx'))
check('skin claims the page through the coordinator', skinClient.includes('dsh550cClaimPage(ctx'))
check('boot rows inject into the series slots', bootClient.includes("ctx.slots.inject('settings.550c.anim.550c'") && bootClient.includes("ctx.slots.inject('settings.550c.anim.ueg'"))
check('skin rows inject into the look slot', skinClient.includes("ctx.slots.inject('settings.550c.item'"))
check('boot keeps no General-ledger fallback', !bootClient.includes("name: 'settings.general.item'"))
check('skin keeps no General-ledger fallback', !skinClient.includes("name: 'settings.general.item'"))

/* ③ 号段 */
const skinItemOrders = ordersFor(skinClient, 'settings.550c.item')
const bootPageOrders = ordersFor(bootClient, 'settings.550c.anim.550c')
const bootLookOrders = ordersFor(bootClient, 'settings.550c.item')
// 号段是【按插槽】分的，不是全局一条线：
//   「外观」页由皮肤填（10..59），boot 只在这页放兜底行（≥90）
//   「开机动画 / UEG」两页由 boot 填（50..89），皮肤不碰
check('skin uses the 10..59 band on the look page', skinItemOrders.length > 0 && skinItemOrders.every((n) => n >= 10 && n <= 59), skinItemOrders.join(','))
check('boot uses the 50..89 band on the animation page', bootPageOrders.length > 0 && bootPageOrders.every((n) => n >= 50 && n <= 89), bootPageOrders.join(','))
check('boot fallback rows stay at 90+ on the look page', bootLookOrders.every((n) => n >= 90), bootLookOrders.join(',') || 'none')

/* ④ 皮肤在场信号 */
check('skin injects the version global boot reads', skinClient.includes("'__dsh550cSkinVersion'"))
check('boot reads the same global', bootState.includes("'__dsh550cSkinVersion'"))
check('boot no longer keeps a boot-exclusive page flag', !bootState.includes('bootPageOwned') && !bootClient.includes('bootPageOwned'))

/* ⑤ 选中态配色：两边逐字相同 */
const RULE = '.dsh550c-seg button.on{background:#111;color:#fff;font-weight:600}'
const SKIN_RULE = '.dsh550c-skin-seg button.on{background:#111;color:#fff;font-weight:600}'
check('boot keeps the black-on-white active rule', bootClient.includes(RULE))
check('skin keeps the same active rule', skinClient.includes(SKIN_RULE), SKIN_RULE)

process.stdout.write(failures === 0 ? '\nskin contract: all checks pass\n' : '\nskin contract: ' + String(failures) + ' FAILURES\n')
process.exit(failures === 0 ? 0 : 1)
