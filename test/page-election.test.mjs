/**
 * 「550C」设置页的平等幂等注册 —— 协调协议的行为测试。
 *
 * 协议本身在 src/page-contract.js（与 dsh-550c-boot 逐字相同）。这里把它当成
 * 一个真实模块跑起来：给它一个假的 ctx / window，验证六件事：
 *
 *   ① settings.section 尚未声明时，claim 不抛、页面等待
 *   ② 声明后首个 claimant 立刻成为 owner 并注册页面
 *   ③ 两个插件同时 claim：先到先得，后者待命且只挂自己的行
 *   ④ owner disposer 释放 → 立刻重新选举，页面重建（不永久空白）
 *   ⑤ 重复 apply / 重复 claim 幂等；同一 id 重复注册不抛
 *   ⑥ 单装 skin / 单装 boot 都有完整入口
 *
 * 没有 react-dom：这里只断言注册与释放的记账，不渲染组件。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const CONTRACT = readFileSync(resolve(root, 'src', 'page-contract.js'), 'utf8')

/**
 * 把 page-contract.js 装进一个独立的 vm 上下文当模块跑。
 * 它引用 window / React / console / ensureRowStyle（可选），这里都给假的。
 */
function loadContract() {
  const sandbox = {
    console: { warn() {}, error() {}, info() {} },
    window: {},
    React: {
      createElement: (type, props, ...children) => ({ type, props: props ?? {}, children }),
      useState: (initial) => [typeof initial === 'function' ? initial() : initial, () => {}],
      useEffect: () => {},
    },
  }
  sandbox.globalThis = sandbox
  const context = vm.createContext(sandbox)
  // 顶层 function/const 声明在脚本里就是全局绑定，够用。
  new vm.Script(CONTRACT + '\n;globalThis.__api = { PANEL_TABS, PANEL_SLOTS, PANEL_SHELL_CSS, PANEL_ID, DSH550C_PAGE_KEY, Panel550c, dsh550cClaimPage, dsh550cSafeRegister, dsh550cPageElect };').runInContext(context)
  return { api: sandbox.__api, window: sandbox.window }
}

/**
 * 一个会记账的假插槽系统。
 *
 * - `declared` 控制哪些 slot 已经声明；未声明的 inject 会挂起（模拟真实等待）
 * - register 同一个 (name,id) 第二次会抛，和真实 core 一样 —— 用来验证
 *   dsh550cSafeRegister 把重复注册吞掉
 */
function fakeSlots() {
  const entries = []
  const declared = new Set(['root'])
  const pending = new Map()
  return {
    entries,
    declared,
    /** 声明一个 slot：立刻兑现所有在等的 inject。 */
    declare(name) {
      declared.add(name)
      const waiting = pending.get(name) ?? []
      pending.delete(name)
      for (const factory of waiting) factory()
    },
    inject(name, factory) {
      if (!declared.has(name)) {
        const list = pending.get(name) ?? []
        list.push(factory)
        pending.set(name, list)
        return () => {
          const at = list.indexOf(factory)
          if (at >= 0) list.splice(at, 1)
        }
      }
      const dispose = factory()
      return typeof dispose === 'function' ? dispose : () => {}
    },
    register(spec, component) {
      if (!declared.has(spec.name)) throw new Error(`slot '${spec.name}' is not declared`)
      if (entries.some((entry) => entry.name === spec.name && entry.id === spec.id)) {
        throw new Error(`duplicate entry '${spec.id}' in '${spec.name}'`)
      }
      const entry = { name: spec.name, id: spec.id, order: spec.order, component, children: spec.children }
      entries.push(entry)
      return () => {
        const at = entries.indexOf(entry)
        if (at >= 0) entries.splice(at, 1)
      }
    },
  }
}

const pageEntries = (slots) => slots.entries.filter((entry) => entry.name === 'settings.section')

test('the contract declares the three stable slots and no orbit slot', () => {
  const { api } = loadContract()
  assert.equal(Object.keys(api.PANEL_SLOTS).sort().join(','), [
    'settings.550c.anim.550c',
    'settings.550c.anim.ueg',
    'settings.550c.item',
  ].join(','))
  assert.equal(
    api.PANEL_TABS.map((tab) => tab.slot).join(','),
    'settings.550c.item,settings.550c.anim.550c,settings.550c.anim.ueg',
  )
  assert.equal(api.PANEL_ID, '550c')
  assert.equal(api.DSH550C_PAGE_KEY, '__dsh550cSettingsPage')
  assert.ok(!api.PANEL_SHELL_CSS.includes('orbit'))
})

test('a claim before settings.section is declared waits instead of throwing', () => {
  const { api, window } = loadContract()
  const slots = fakeSlots()
  const ctx = { slots }
  let release
  assert.doesNotThrow(() => {
    release = api.dsh550cClaimPage(ctx, { id: 'dsh-550c-skin', order: 30, label: () => '550C', Component: () => null })
  })
  assert.equal(pageEntries(slots).length, 0, 'nothing may be registered before the slot exists')
  assert.equal(window[api.DSH550C_PAGE_KEY].claimants.length, 1)
  // 声明之后，同一个 claim 立刻兑现。
  slots.declare('settings.section')
  assert.equal(pageEntries(slots).length, 1)
  release()
})

test('the first claimant owns the page, the second only mounts its own rows', () => {
  const { api, window } = loadContract()
  const slots = fakeSlots()
  slots.declare('settings.section')
  const ctx = { slots }
  const releaseSkin = api.dsh550cClaimPage(ctx, { id: 'dsh-550c-skin', order: 30, label: () => '550C', Component: () => null })
  const releaseBoot = api.dsh550cClaimPage(ctx, { id: 'dsh-550c-boot', order: 30, label: () => '550C', Component: () => null })

  assert.equal(pageEntries(slots).length, 1, 'exactly one page, whoever came first')
  assert.equal(window[api.DSH550C_PAGE_KEY].owner.id, 'dsh-550c-skin')
  assert.equal(window[api.DSH550C_PAGE_KEY].claimants.length, 2)
  // 后到者不抢页面，但它的行照样挂得上（子 slot 由页面声明）。
  assert.doesNotThrow(() =>
    api.dsh550cSafeRegister(ctx, { name: 'settings.550c.anim.550c', id: 'boot-550c', order: 52 }, () => null),
  )
  releaseBoot()
  releaseSkin()
})

test('when the owner leaves, a surviving plugin re-elects and rebuilds the page', () => {
  const { api, window } = loadContract()
  const slots = fakeSlots()
  slots.declare('settings.section')
  const ctx = { slots }
  const releaseSkin = api.dsh550cClaimPage(ctx, { id: 'dsh-550c-skin', order: 30, label: () => '550C', Component: () => null })
  const releaseBoot = api.dsh550cClaimPage(ctx, { id: 'dsh-550c-boot', order: 30, label: () => '550C', Component: () => null })
  assert.equal(window[api.DSH550C_PAGE_KEY].owner.id, 'dsh-550c-skin')

  releaseSkin()
  assert.equal(window[api.DSH550C_PAGE_KEY].owner?.id, 'dsh-550c-boot', 'the survivor must take over')
  assert.equal(pageEntries(slots).length, 1, 'the page must be rebuilt, not left blank')
  assert.equal(pageEntries(slots)[0].component !== null, true)

  // 两个都走光：页面随之消失，但不会有残留 claimant。
  releaseBoot()
  assert.equal(window[api.DSH550C_PAGE_KEY].owner, null)
  assert.equal(window[api.DSH550C_PAGE_KEY].claimants.length, 0)
  assert.equal(pageEntries(slots).length, 0)
})

test('repeat apply and repeat claim are idempotent, and a duplicate id never throws', () => {
  const { api, window } = loadContract()
  const slots = fakeSlots()
  slots.declare('settings.section')
  slots.declare('settings.550c.item')
  const ctx = { slots }
  const claim = { id: 'dsh-550c-skin', order: 30, label: () => '550C', Component: () => null }
  const first = api.dsh550cClaimPage(ctx, claim)
  const second = api.dsh550cClaimPage(ctx, claim)
  assert.equal(first, second, 'the same claimant must get the same release function')
  assert.equal(window[api.DSH550C_PAGE_KEY].claimants.length, 1)
  assert.equal(pageEntries(slots).length, 1)

  // 同一 id 再注册一次：必须被吞掉，不能抛（热重载的表现）。
  assert.doesNotThrow(() => {
    api.dsh550cSafeRegister(ctx, { name: 'settings.550c.item', id: 'skin-550c', order: 11 }, () => null)
    api.dsh550cSafeRegister(ctx, { name: 'settings.550c.item', id: 'skin-550c', order: 11 }, () => null)
  })
  assert.equal(slots.entries.filter((entry) => entry.id === 'skin-550c').length, 1)

  // 重复释放也是幂等的。
  assert.doesNotThrow(() => {
    first()
    first()
  })
  assert.equal(pageEntries(slots).length, 0)
})

test('either plugin alone gets the full 550C entry', () => {
  for (const only of ['dsh-550c-skin', 'dsh-550c-boot']) {
    const { api, window } = loadContract()
    const slots = fakeSlots()
    slots.declare('settings.section')
    const release = api.dsh550cClaimPage({ slots }, { id: only, order: 30, label: () => '550C', Component: () => null })
    assert.equal(pageEntries(slots).length, 1, only + ' alone must own the page')
    assert.equal(window[api.DSH550C_PAGE_KEY].owner.id, only)
    assert.equal(Object.keys(pageEntries(slots)[0].children).sort().join(','), [
      'settings.550c.anim.550c',
      'settings.550c.anim.ueg',
      'settings.550c.item',
    ].join(','))
    release()
  }
})

test('the page shell keeps its accessible tab structure', () => {
  const { api } = loadContract()
  const tree = api.Panel550c({ renderSlot: () => null, summary: () => [], defaultTab: () => 'look' })
  const flat = []
  const walk = (node) => {
    if (node === null || typeof node !== 'object') return
    if (Array.isArray(node)) return node.forEach(walk)
    flat.push(node)
    walk(node.children)
  }
  walk(tree)
  const roles = flat.map((node) => node.props?.role).filter(Boolean)
  assert.ok(roles.includes('tablist'))
  assert.ok(roles.includes('tab'))
  assert.ok(roles.includes('tabpanel'))
  const tabs = flat.filter((node) => node.props?.role === 'tab')
  assert.equal(tabs.length, 3)
  assert.deepEqual(
    tabs.map((node) => node.props['aria-selected']),
    [true, false, false],
  )
})
