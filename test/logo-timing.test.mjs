import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import vm from 'node:vm'

const source = readFileSync(new URL('../src/show.js', import.meta.url), 'utf8')

// Exercise the generated show against a deterministic clock, including both
// animation frames. Give the paths a different DOM order from their x order.
function setup(mode, speed) {
  const timers = new Map()
  const frames = new Map()
  let now = 0
  let id = 0
  const paths = [1, 0, 2, 3, 5, 4].map(x => ({ style: {}, getBBox: () => ({ x }) }))
  const nodes = Object.fromEntries(['#logo', '#bootText', '#boot', '#app'].map(key => [key, { classList: new Set() }]))
  nodes['#logo'].querySelectorAll = () => paths
  const createShow = vm.runInNewContext(source + '\ncreateShow', {
    performance: { now: () => now },
    setTimeout(fn, ms) { timers.set(++id, { fn, at: now + ms }); return id },
    clearTimeout: key => timers.delete(key),
    requestAnimationFrame(fn) { frames.set(++id, fn); return id },
    cancelAnimationFrame: key => frames.delete(key),
  })
  const show = createShow({ querySelector: key => nodes[key] ?? null }, { mode, speed, cancelled: 'skip' })
  const done = show.start()
  function tick(at) {
    const [key, timer] = [...timers].sort((a, b) => a[1].at - b[1].at)[0]
    assert.equal(timer.at, Math.round(at / speed))
    timers.delete(key)
    now = timer.at
    timer.fn()
  }
  function frame() {
    const batch = [...frames.values()]
    frames.clear()
    for (const fn of batch) fn()
  }
  return { show, done, timers, frames, paths, nodes, tick, frame }
}

for (const speed of [0.75, 1, 1.5, 2, 3]) {
  test(`550C at ${speed}× scales each stroke, glow and simple playback once`, async () => {
    const { paths, nodes, tick, frame, done, timers } = setup('simple', speed)
    const ms = value => Math.round(value / speed)
    for (const [i, index] of [1, 0, 2, 3, 5, 4].entries()) {
      const { style } = paths[index]
      assert.equal(style.opacity, '0.08')
      tick(250 + 300 * i)
      assert.equal(style.clipPath, 'inset(0 100% 0 0)')
      frame()
      assert.equal(style.opacity, '0.08')
      frame()
      assert.equal(style.opacity, '1')
      assert.equal(style.clipPath, 'inset(0 0 0 0)')
      assert.equal(style.transition, `clip-path ${ms(600)}ms cubic-bezier(.4,0,.2,1), opacity ${ms(350)}ms ease`)
    }
    tick(2400)
    assert.ok(nodes['#bootText'].classList.has('show'))
    tick(2450)
    assert.ok(nodes['#logo'].classList.has('finished'))
    tick(3350)
    await Promise.resolve()
    tick(3950)
    await done
    assert.equal(timers.size, 0)
  })
}

test('full playback hands off to the HUD at the scaled cue and cancels cleanly', async () => {
  const { nodes, tick, done, show, timers } = setup('full', 3)
  for (const cue of [250, 550, 850, 1150, 1450, 1750, 2400, 2450, 3350]) tick(cue)
  await Promise.resolve()
  assert.ok(nodes['#app'].classList.has('visible'))
  assert.ok(nodes['#boot'].classList.has('fade'))
  show.cancel()
  await assert.rejects(done, err => err === 'skip')
  assert.equal(timers.size, 0)
})

test('skip between draw frames cancels the second frame and pending cues', async () => {
  const { tick, frame, show, done, timers, frames, paths } = setup('simple', 1)
  tick(250)
  frame()
  assert.equal(frames.size, 1)
  show.cancel()
  await assert.rejects(done, err => err === 'skip')
  assert.equal(frames.size + timers.size, 0)
  assert.equal(paths[1].style.opacity, '0.08')
})
