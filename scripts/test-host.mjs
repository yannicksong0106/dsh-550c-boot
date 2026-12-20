/**
 * Host-half tests: the npm update check, the update service, the version
 * comparison, and the wiring apply() performs. Pure node — no browser, no DSH —
 * so CI always runs it.
 *
 * The handlers are module-private on purpose (the plugin exposes one apply()), so
 * the test lifts them out of the built lib/index.js and drives them with fake
 * req/res objects and a fake child process. That keeps the risky parts covered
 * without a running profile: the mirror-first lookup and its fallback, the
 * desktop-profile refusal, the install argv, and the routes that get registered.
 */
import { existsSync, readFileSync } from 'node:fs'
import { EventEmitter } from 'node:events'
import { dirname, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const LIB = resolve(here, '../lib/index.js')
const source = readFileSync(LIB, 'utf8')

const lift = (from, to, name) => {
  const start = source.indexOf(from)
  const end = source.indexOf(to, start)
  if (start < 0 || end < 0) throw new Error(`cannot lift ${name}`)
  // `import.meta` is not available inside new Function(); packageVersion() only
  // uses it to locate package.json, and the stub below does that itself.
  return source.slice(start, end).replaceAll('import.meta.url', 'globalThis.__metaUrl')
}

/** A child process that reports the exit code the test wants. */
function fakeSpawn(code, output) {
  return () => {
    const child = new EventEmitter()
    child.stdout = new EventEmitter()
    child.stderr = new EventEmitter()
    child.kill = () => {}
    setTimeout(() => {
      if (output !== '') {
        child.stdout.emit('data', Buffer.from(output, 'utf8'))
      }
      child.emit('close', code)
    }, 0)
    return child
  }
}

const factory = new Function(
  'fetch',
  'readFileSync',
  'existsSync',
  'spawn',
  lift('const VERSION_GLOBAL', 'const FIRST_FRAME_CSS', 'helpers') +
    '; return { compareVersions, updateHandler, applyHandler, latestPublished, profileInfo, installCommand, packageVersion }',
)

const readFileSyncStub = (path, encoding) =>
  readFileSync(path instanceof URL ? fileURLToPath(path) : String(path), encoding)
globalThis.__metaUrl = import.meta.url

const load = (fetchImpl, options = {}) =>
  factory(
    fetchImpl,
    readFileSyncStub,
    options.existsSync ?? (() => true),
    options.spawn ?? fakeSpawn(0, ''),
  )

const registryOk = (version) => async (url) => {
  if (!String(url).startsWith(REGISTRY)) throw new Error(`unexpected url ${String(url)}`)
  return { ok: true, status: 200, json: async () => ({ version, dist: { tarball: `https://x/${version}.tgz` } }) }
}
const REGISTRY = 'https://registry.npmmirror.com'
const OFFICIAL = 'https://registry.npmjs.org'

/** Answer the mirror and the official registry differently, to prove the order. */
const bothRegistries = (mirror, official) => async (url) => {
  const target = String(url).startsWith(REGISTRY) ? mirror : String(url).startsWith(OFFICIAL) ? official : null
  if (target === null) throw new Error(`unexpected url ${String(url)}`)
  if (target instanceof Error) throw target
  return { ok: true, status: 200, json: async () => ({ version: target, dist: { tarball: `https://x/${target}.tgz` } }) }
}

const fakeResponse = () => {
  const out = { status: null, headers: null, body: null, ended: false }
  return {
    out,
    res: {
      writeHead(status, headers) {
        out.status = status
        out.headers = headers ?? null
      },
      end(body) {
        out.ended = true
        out.body = body ?? null
      },
    },
  }
}

const fakeRequest = (method, body = '') => ({
  method,
  async *[Symbol.asyncIterator]() {
    if (body !== '') yield Buffer.from(body, 'utf8')
  },
})

let failures = 0
const check = (label, condition, detail) => {
  if (!condition) failures += 1
  console.log(`  ${condition ? 'ok  ' : 'FAIL'} ${label}${detail === undefined ? '' : `  (${detail})`}`)
}

console.log('version comparison')
{
  const { compareVersions } = load(registryOk('0.0.1'))
  for (const [a, b, want] of [
    ['0.2.0', '0.1.4', 1],
    ['0.1.4', '0.2.0', -1],
    ['0.1.4', '0.1.4', 0],
    ['v0.1.5', '0.1.4', 1],
    ['0.2.0-rc.1', '0.1.4', 1],
  ['0.2.0-rc.2', '0.2.0-rc.1', 1],
  ['0.2.0-rc.2', '0.2.0', -1],
    ['0.1.4', '0.1.4-rc.1', 1],
    ['0.1.10', '0.1.9', 1],
    ['nonsense', '0.1.4', 0],
  ]) {
    check(`compare(${a}, ${b}) = ${String(want)}`, compareVersions(a, b) === want, `got ${String(compareVersions(a, b))}`)
  }
}

console.log('\npackage version')
{
  const { packageVersion } = load(registryOk('0.0.1'))
  check('reads the installed package.json', /^\d+\.\d+\.\d+/.test(String(packageVersion())), String(packageVersion()))
}

console.log('\nregistry lookup (mirror first)')
{
  const { latestPublished } = load(bothRegistries('9.9.9', '8.8.8'))
  const found = await latestPublished()
  check('prefers the mirror', found.source === 'npmmirror' && found.latest === '9.9.9', JSON.stringify(found))

  const { latestPublished: fallback } = load(bothRegistries(new Error('mirror down'), '8.8.8'))
  const second = await fallback()
  check('falls back to the official registry', second.source === 'npmjs' && second.latest === '8.8.8', JSON.stringify(second))

  const { latestPublished: broken } = load(
    bothRegistries(new Error('mirror down'), new Error('official down')),
  )
  let threw = null
  try {
    await broken()
  } catch (error) {
    threw = error
  }
  check('reports both failures', threw !== null && String(threw.message).includes('mirror down') && String(threw.message).includes('official down'))

  let calls = 0
  const { latestPublished: cached } = load(async (url) => {
    calls += 1
    return { ok: true, status: 200, json: async () => ({ version: '9.9.9', dist: {} }) }
  })
  await cached()
  await cached()
  check('a second press reuses the cache', calls === 1, `upstream calls ${String(calls)}`)
}

console.log('\nprofile handling')
{
  // The environment the CLI path is derived from has to be pinned: on this
  // machine DSH_HOME and DSH_PROFILE_DIR are inherited from the running app, but
  // CI has neither, and the argv assertion below would then compare against an
  // empty path.
  const saved = { DSH_PROFILE: process.env.DSH_PROFILE, DSH_HOME: process.env.DSH_HOME, DSH_PROFILE_DIR: process.env.DSH_PROFILE_DIR }
  process.env.DSH_HOME = '/tmp/dsh-home'
  process.env.DSH_PROFILE_DIR = '/tmp/dsh-home/profiles/web'

  const { profileInfo, installCommand } = load(registryOk('0.0.1'))
  process.env.DSH_PROFILE = 'web'
  const web = profileInfo()
  check('web profile may be updated by the host', web.canApply === true && web.profile === 'web', JSON.stringify(web))
  const command = installCommand('web')
  check('install argv targets the CLI', String(command.args[0]).endsWith('dsh/lib/bin.js'), String(command.args[0]))
  check('install argv adds the package at latest', command.args.join(' ') === `${command.args[0]} plugin --profile web add dsh-550c-boot@latest`, command.args.join(' '))

  process.env.DSH_PROFILE = 'desktop'
  const desktop = profileInfo()
  check('desktop is refused before spawning anything', desktop.canApply === false && desktop.reason === 'desktop-profile', JSON.stringify(desktop))

  delete process.env.DSH_PROFILE
  const unknown = profileInfo()
  check('unknown profile is refused', unknown.canApply === false && unknown.reason === 'unknown-profile', JSON.stringify(unknown))

  for (const [key, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
}

console.log('\nupdate route')
{
  const { updateHandler } = load(bothRegistries('9.9.9', '8.8.8'))
  const refused = fakeResponse()
  await updateHandler(fakeRequest('POST'), refused.res)
  check('POST is refused with 405', refused.out.status === 405, `status ${String(refused.out.status)}`)

  const probe = fakeResponse()
  await updateHandler(fakeRequest('GET'), probe.res)
  const payload = JSON.parse(String(probe.out.body))
  check('GET answers 200 JSON', probe.out.status === 200 && probe.out.headers['content-type'].includes('json'))
  check('newer version -> outdated', payload.state === 'outdated' && payload.latest === '9.9.9', JSON.stringify(payload))
  check('names the source registry', payload.source === 'npmmirror')
  check('reports the running version', typeof payload.current === 'string' && payload.current.length > 0)
  check('points at the npm page', String(payload.url).includes('npmjs.com/package/dsh-550c-boot'))
  check('no-store', probe.out.headers['cache-control'] === 'no-store')

  const { updateHandler: same } = load(bothRegistries('0.0.1', '0.0.1'))
  const answer = fakeResponse()
  await same(fakeRequest('GET'), answer.res)
  check('older version -> current', JSON.parse(String(answer.out.body)).state === 'current')

  const { updateHandler: unknown } = load(bothRegistries(new Error('x'), new Error('y')))
  const down = fakeResponse()
  await unknown(fakeRequest('GET'), down.res)
  const downPayload = JSON.parse(String(down.out.body))
  check('both registries down -> unknown + error', downPayload.state === 'unknown' && String(downPayload.error).includes('x'))
}

console.log('\nupdate service')
{
  // Same reason as above: the CLI path comes from the environment, so pin it here
  // too rather than relying on whatever the developer's shell happens to carry.
  const savedEnv = {
    DSH_PROFILE: process.env.DSH_PROFILE,
    DSH_HOME: process.env.DSH_HOME,
    DSH_PROFILE_DIR: process.env.DSH_PROFILE_DIR,
  }
  process.env.DSH_HOME = '/tmp/dsh-home'
  process.env.DSH_PROFILE_DIR = '/tmp/dsh-home/profiles/web'
  process.env.DSH_PROFILE = 'desktop'
  const { applyHandler } = load(registryOk('0.0.1'), { spawn: fakeSpawn(0, 'should not run') })
  const desktop = fakeResponse()
  await applyHandler(fakeRequest('POST'), desktop.res)
  const desktopPayload = JSON.parse(String(desktop.out.body))
  check('desktop is refused with 409', desktop.out.status === 409 && desktopPayload.ok === false, `status ${String(desktop.out.status)}`)
  check('the refusal explains the in-app route', String(desktopPayload.hint).includes('设置 → 插件'), String(desktopPayload.hint))
  check('nothing was spawned', desktopPayload.output === undefined)

  process.env.DSH_PROFILE = 'web'
  const { applyHandler: allowed } = load(registryOk('0.0.1'), { spawn: fakeSpawn(0, 'added 1 package') })
  const ok = fakeResponse()
  await allowed(fakeRequest('POST'), ok.res)
  const okPayload = JSON.parse(String(ok.out.body))
  check('allowed profile -> 200 ok', ok.out.status === 200 && okPayload.ok === true, JSON.stringify(okPayload))
  check('the CLI output is passed through', String(okPayload.output).includes('added 1 package'), String(okPayload.output))
  check('restart is required', okPayload.restart === true)
  check('the version comes from the cached lookup', typeof okPayload.version === 'string', String(okPayload.version))

  const { applyHandler: failed } = load(registryOk('0.0.1'), { spawn: fakeSpawn(1, 'ERR_PNPM_NO_MATCHING_VERSION') })
  const bad = fakeResponse()
  await failed(fakeRequest('POST'), bad.res)
  const badPayload = JSON.parse(String(bad.out.body))
  check('a failing install -> 500 with the output', bad.out.status === 500 && String(badPayload.output).includes('ERR_PNPM'), JSON.stringify(badPayload.output).slice(0, 80))

  const { applyHandler: wrongMethod } = load(registryOk('0.0.1'))
  const method = fakeResponse()
  await wrongMethod(fakeRequest('GET'), method.res)
  check('GET is refused with 405', method.out.status === 405)

  const { applyHandler: noCli } = load(registryOk('0.0.1'), { existsSync: () => false })
  const missing = fakeResponse()
  await noCli(fakeRequest('POST'), missing.res)
  check('no CLI -> 409 no-cli', missing.out.status === 409 && JSON.parse(String(missing.out.body)).reason === 'no-cli')

  for (const [key, value] of Object.entries(savedEnv)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  }
}

console.log('\nplugin wiring')
{
  const { apply } = await import(pathToFileURL(LIB).href)
  const events = new Map()
  const routes = []
  let injected = null
  const ctx = {
    on(name, handler) {
      events.set(name, handler)
      return () => {}
    },
    inject(deps, callback) {
      injected = deps
      callback({
        effect(fn) {
          const route = fn()
          if (route !== null && typeof route === 'object' && 'path' in route) routes.push(route)
        },
        webServer: {
          register(route) {
            return route
          },
        },
      })
    },
  }
  apply(ctx)

  const table = []
  const injectHandler = events.get('webserver/index-inject')
  check('listens to webserver/index-inject', typeof injectHandler === 'function')
  injectHandler(table)
  check('injects style + script + global', table.map((row) => row.kind).join(',') === 'style,script,global', table.map((row) => row.kind).join(','))
  check('global is __dsh550cVersion', table.find((row) => row.kind === 'global')?.name === '__dsh550cVersion')
  check('global carries a version', /^\d+\.\d+\.\d+/.test(String(table.find((row) => row.kind === 'global')?.value)))
  check('script row is head-placed', table.find((row) => row.kind === 'script')?.placement === 'head')
  check('cover css mentions the splash background', String(table[0].text).includes('#050403'))

  check('injects webServer optionally', JSON.stringify(injected) === '["webServer"]', JSON.stringify(injected))
  const paths = routes.map((route) => `${route.kind} ${route.path}`)
  check(
    'registers the check and the update route',
    paths.includes('prefix /ueg') &&
      paths.includes('exact /dsh-550c-boot/update') &&
      paths.includes('exact /dsh-550c-boot/update/apply'),
    paths.join(', '),
  )
  check('both handlers are functions', routes.every((route) => typeof route.handler === 'function'))

  const uegRoute = routes.find((route) => route.path === '/ueg')
  const updateRoute = routes.find((route) => route.path === '/dsh-550c-boot/update')
  const applyRoute = routes.find((route) => route.path === '/dsh-550c-boot/update/apply')
  check('ueg static route allows anonymous auth for DSH 0.3.x', uegRoute?.auth === 'anonymous', String(uegRoute?.auth))
  check('update routes keep default required auth', updateRoute?.auth === undefined && applyRoute?.auth === undefined)
  if (uegRoute) {
    const htmlRes = fakeResponse()
    uegRoute.handler({ method: 'GET', url: '/ueg/', headers: {} }, htmlRes.res)
    check('ueg route serves html at /ueg/', htmlRes.out.status === 200 && String(htmlRes.out.headers['content-type']).includes('text/html') && String(htmlRes.out.body).includes('id="gateButton"'))

    const headRes = fakeResponse()
    uegRoute.handler({ method: 'HEAD', url: '/ueg/', headers: {} }, headRes.res)
    check('ueg route answers HEAD with 200 and empty body', headRes.out.status === 200 && headRes.out.body === null)

    const postRes = fakeResponse()
    uegRoute.handler({ method: 'POST', url: '/ueg/', headers: {} }, postRes.res)
    check('ueg route refuses POST with 405', postRes.out.status === 405, `status ${String(postRes.out.status)}`)

    const badEscRes = fakeResponse()
    uegRoute.handler({ method: 'GET', url: '/ueg/%E0%A4%A', headers: {} }, badEscRes.res)
    check('ueg route rejects malformed percent encoding with 400', badEscRes.out.status === 400, `status ${String(badEscRes.out.status)}`)

    const oggRes = fakeResponse()
    uegRoute.handler({ method: 'GET', url: '/ueg/voice/voice-female-1.ogg', headers: {} }, oggRes.res)
    const oggBuf = Buffer.isBuffer(oggRes.out.body) ? oggRes.out.body : Buffer.from(String(oggRes.out.body ?? ''))
    check(
      'ueg route serves ogg voice with audio/ogg and OggS header',
      oggRes.out.status === 200 &&
        oggRes.out.headers['content-type'] === 'audio/ogg' &&
        oggBuf.subarray(0, 4).toString('ascii') === 'OggS',
      `status ${String(oggRes.out.status)} ct=${String(oggRes.out.headers['content-type'])}`,
    )

    const rangeRes = fakeResponse()
    uegRoute.handler({ method: 'GET', url: '/ueg/assets/wandering-earth.webm', headers: { range: 'bytes=0-1023' } }, rangeRes.res)
    check(
      'ueg route supports 206 Range for wandering-earth.webm',
      rangeRes.out.status === 206 &&
        rangeRes.out.headers['content-type'] === 'video/webm' &&
        String(rangeRes.out.headers['content-range']).startsWith('bytes 0-1023/') &&
        rangeRes.out.headers['accept-ranges'] === 'bytes' &&
        Buffer.isBuffer(rangeRes.out.body) &&
        rangeRes.out.body.length === 1024,
      `status ${String(rangeRes.out.status)} cr=${String(rangeRes.out.headers['content-range'])}`,
    )

    const traversalRes = fakeResponse()
    uegRoute.handler({ method: 'GET', url: '/ueg/..%2fpackage.json', headers: {} }, traversalRes.res)
    check('ueg route blocks encoded path traversal with 403', traversalRes.out.status === 403, `status ${String(traversalRes.out.status)}`)

    const missingRes = fakeResponse()
    uegRoute.handler({ method: 'GET', url: '/ueg/voice/does-not-exist.ogg', headers: {} }, missingRes.res)
    check('ueg route returns 404 for missing voice', missingRes.out.status === 404, `status ${String(missingRes.out.status)}`)
  }
}

// The settings rows are rendered and asserted by the browser suite
// (scripts/harness/rows.js + the "settings rows · rendered text" case): they live in
// the client bundle, which only runs inside a page.

// ── 客户端 bundle 的结构断言 ────────────────────────────────────────────────
// 这些不是"风格检查"，是三条真 bug 的看门人：
//   ① 有个页面归属旗子从来没人写入，却有两处代码拿它做判断（默认页签 / 页归属）
//   ② 归属定时器没有清理路径，插件禁用后还在跑
//   ③ 皮肤判定散在三个地方，各自读不同的键
// 结构一退回去，这里立刻红。
console.log('\nbundle structure')

const CLIENT = readFileSync(resolve(here, '../lib/client.js'), 'utf8')
/** 按 //#region <file> 切出一段源码在 bundle 里的样子；缺文件直接抛。 */
const regionOf = (name) => {
  const marker = '//#region ' + name
  const start = CLIENT.indexOf(marker)
  if (start < 0) throw new Error('bundle is missing region ' + name)
  const end = CLIENT.indexOf('//#endregion', start)
  if (end < 0) throw new Error('bundle region ' + name + ' is not closed')
  return CLIENT.slice(start, end)
}

check('bundle has the state module', CLIENT.includes('//#region src/state.js'))
check('state module declares the single skin check', regionOf('src/state.js').includes('function dsh550cSkinInstalled'))
check(
  'dead page-owner key is gone',
  !CLIENT.includes('__dsh550cPageOwner'),
  'still referenced somewhere in the bundle',
)
for (const retired of ['__dsh550cApplied', '__dsh550cBootPage', '__dsh550cRowsOnSeries', '__dsh550cSplashPlayed']) {
  check('retired global is gone: ' + retired, !CLIENT.includes(retired))
}
check('state root exists', CLIENT.includes('__dsh550cState'))
check(
  'state module comes first',
  CLIENT.indexOf('//#region src/state.js') < CLIENT.indexOf('//#region src/panel.js') &&
    CLIENT.indexOf('//#region src/state.js') < CLIENT.indexOf('//#region src/client.js'),
)
check(
  'panel default tab asks the state module',
  regionOf('src/panel.js').includes('dsh550cSkinInstalled()') && !regionOf('src/panel.js').includes('__dsh550c'),
)
const claimRegion = regionOf('src/client.js')
// 页面归属：平等选举。皮肤与 boot 都可能先加载，所以两边都必须在同一轮里 claim，
// 且【不许】拿皮肤在场与否去 gate —— 让位的结果是两边都装时整页消失。
/** 只取 installPageClaim 自己的函数体：别的函数里出现皮肤判定是正常的。 */
const claimBody = CLIENT.slice(CLIENT.indexOf('function installPageClaim('), CLIENT.indexOf('function installLoginWithoutSplash('))
check(
  'page claim goes through the shared coordinator',
  claimBody.includes('dsh550cClaimPage(ctx') && !claimBody.includes('dsh550cSkinInstalled'),
  claimBody.includes('dsh550cSkinInstalled') ? 'claim still gated on the skin' : 'ok',
)
check('page claim leaves no timer behind', !claimBody.includes('setInterval'))
check(
  'page contract region is in the bundle, before panel and client',
  CLIENT.includes('//#region src/page-contract.js') &&
    CLIENT.indexOf('//#region src/page-contract.js') < CLIENT.indexOf('//#region src/panel.js') &&
    CLIENT.indexOf('//#region src/page-contract.js') < CLIENT.indexOf('//#region src/client.js'),
)
const contractRegion = regionOf('src/page-contract.js')
check('contract declares the three stable slots', ['settings.550c.item', 'settings.550c.anim.550c', 'settings.550c.anim.ueg'].every((slot) => contractRegion.includes("'" + slot + "'")))
check('contract declares no orbit slot', !contractRegion.includes('settings.550c.anim.orbit'))
check('contract exposes the public coordinator key', contractRegion.includes("'__dsh550cSettingsPage'"))
check('contract re-elects when the owner leaves', contractRegion.includes('function dsh550cPageElect(') && contractRegion.includes('dsh550cPageElect()'))
check('duplicate registration never throws', contractRegion.includes('function dsh550cSafeRegister(') && contractRegion.includes('catch (error)'))
check('the master-slave general fallback is gone', !CLIENT.includes("name: 'settings.general.item'"), 'still registering into the shared General ledger')
check('boot rows only touch the series slots', !claimRegion.includes("name: 'settings.550c.item', id: 'boot-550c'"))
check('page shell keeps tablist / tab / tabpanel', contractRegion.includes("role: 'tablist'") && contractRegion.includes("role: 'tab'") && contractRegion.includes("role: 'tabpanel'"))
check('splash fade uses the measured duration for the selected version',
  claimRegion.includes('scheduleBootFade(Math.round(readSplashMs(mode) / speed))') &&
  claimRegion.includes("reason === 'played' && record.startedAt > 0") &&
  claimRegion.includes('rememberSplashMs(mode, (performance.now() - record.startedAt) * (record.speed || DEFAULT_SPEED))'))

// ── 组件预算：拆开的壳不许再长回去 ──────────────────────────────────────────
// 巨型函数是这轮的主要债务。断言行数不是为了"好看"：外壳一旦重新长到 200 行，
// 说明写的人又把业务塞回渲染函数里了，下一次改动就得再读两百行。
console.log('\ncomponent budgets')

/** 量一段源码的行数（从 from 到 to，不含 to 之后）。 */
const spanLines = (text, from, to) => {
  const start = text.indexOf(from)
  const end = text.indexOf(to, start + 1)
  if (start < 0 || end < 0) throw new Error('cannot measure ' + from + ' .. ' + to)
  return text.slice(start, end).split('\n').length
}

const musicRowLines = spanLines(CLIENT, 'function MusicRow()', 'function MusicToggle(')
check('MusicRow shell stays under 160 lines', musicRowLines < 160, String(musicRowLines) + ' lines')
for (const part of ['function MusicToggle(', 'function MusicTransport(', 'function MusicLibrary(', 'function MusicTrackItem(', 'function MusicEmptyHint(']) {
  check('music block is split: ' + part.trim(), CLIENT.includes(part))
}

const loginRowLines = spanLines(CLIENT, 'function LoginRow()', 'function ScreenModeRow(')
check('LoginRow shell stays under 160 lines', loginRowLines < 160, String(loginRowLines) + ' lines')
for (const part of ['function ScreenModeRow(', 'function AutoplayRow(', 'function VoiceRow(', 'function QrRow(', 'function CardFields(', 'async function decodeQrImage(']) {
  check('login block is split: ' + part.trim(), CLIENT.includes(part))
}
check('qr decode returns a result instead of setting state', CLIENT.includes('return { ok: true, text: result.data }'))
check(
  'card fields are driven by LOGIN_CARD_KEYS',
  CLIENT.includes('for (const field of LOGIN_CARD_KEYS)') && CLIENT.includes('readLoginPref(LOGIN_CARD_KEY(name),'),
)

const dispatchLines = spanLines(CLIENT, 'function mountLoginGate(force)', 'function mountTerminalGate(screen)')
check('mountLoginGate is a dispatcher, not the whole phase', dispatchLines < 60, String(dispatchLines) + ' lines')
check('terminal phase has its own entry', CLIENT.includes('function mountTerminalGate(screen)'))
check('ueg phase lives in its own region', CLIENT.includes('//#region src/login-ueg.js') && CLIENT.includes('function mountUegCinema()'))
check(
  'ueg region comes before the gate region',
  CLIENT.indexOf('//#region src/login-ueg.js') < CLIENT.indexOf('//#region src/login-gate.js'),
)
check('dispatcher routes all three states', CLIENT.includes("if (screen === 'ueg') return mountUegCinema()") && CLIENT.includes("if (screen === 'off') return null"))

// ── 功能清单：结构随便改，功能一个都不许少 ──────────────────────────────────
// 这张表是"用户可以感知到的能力"的最小索引。重构时最容易出的事故不是语法错，
// 而是某段代码没人引用了、被顺手删掉，测试又只盯着被改过的地方。
// 每加一个功能就往这里加一行；删功能必须先删这一行（让 diff 里看得见）。
console.log('\nfeature manifest')

const FEATURES = [
  ['片头三档（关闭 / 简易 / 完整）', "MODE_VALUES = ['off', 'simple', 'full']"],
  ['片头预览按钮', "mountOverlay(true)"],
  ['Esc 跳过', "event.key === 'Escape'"],
  ['点击跳过', "host.addEventListener('click', record.skip)"],
  ['两段式交接', "dsh550c-out"],
  ['宿主首帧遮蔽', "__dsh550cFirstFrame"],
  ['看门狗兜底', 'watchdog fired'],
  ['桌面标题栏透明', 'dsw-specific-sidebar-fill'],
  ['全屏让位', 'data-fullscreen'],
  ['窗口拖拽带', 'dsh550c-dragband'],
  ['四套配色', "SCHEME_VALUES = ['amber', 'green', 'cyan', 'white']"],
  ['配色落到 data-scheme', 'host.dataset.scheme'],
  ['片头播放倍速', 'SPEED_VALUES = [0.75, 1, 1.5, 2, 3]'],
  ['开机音乐导入', 'importBgmFile'],
  ['曲目试听', 'previewBgm'],
  ['曲目重命名', 'commitRename'],
  ['曲目删除', 'removeTrack'],
  ['音量写入', 'writeBgmVolume'],
  ['淡出时长写入', 'writeBgmFade'],
  ['曲库容量上限', 'BGM_CAP_BYTES'],
  ['曲目列表', 'MusicTrackItem'],
  ['空库提示', 'MusicEmptyHint'],
  ['UEG 三幕登录', 'mountUegCinema'],
  ['终端档五步授权', 'mountTerminalGate'],
  ['语音播报', 'SpeechSynthesisUtterance'],
  ['音效合成', 'AudioContext'],
  ['二维码本地识别', 'decodeQrImage'],
  ['二维码本地编码', 'makeQrPayload'],
  ['身份卡七项字段', 'LOGIN_CARD_KEYS'],
  ['头像缩略存储', "toDataURL('image/jpeg', 0.85)"],
  ['自动播放开关', 'LOGIN_AUTOPLAYS'],
  ['配音三档', 'LOGIN_VOICES'],
  ['UEG 配音语言切换（英文 / 中文）', 'LOGIN_VOICE_LANGS'],
  ['UEG 背景音乐与人声闪避', 'function duckUegMusic('],
  ['550C → UEG 无缝连播交接', 'dsh550c-chain-reveal'],
  ['连播模式自定义背景音乐', 'function ChainMusicRow()'],
  ['550C Logo 原始错峰绘制', 'function playBoot()'],
  ['550C Logo 保留平滑滤镜', 'url(#despike)'],
  ['登录档位白名单', "LOGIN_VALUES = ['off', 'ueg']"],
  ['iframe 头像递送', 'ueg:need-photo'],
  ['iframe 二维码递送', 'ueg:need-qr'],
  ['550C 设置页声明', 'PANEL_SLOTS'],
  ['550C 页归属', 'installPageClaim'],
  ['皮肤推荐行', 'SkinPromoRow'],
  ['检查更新', 'UPDATE_ROUTE'],
  ['一键更新', 'APPLY_ROUTE'],
  ['版本号注入', '__dsh550cVersion'],
  ['片头结束事件', 'dsh550c:boot-done'],
  ['登录完成事件', 'dsh550c:login-done'],
]
const missing = FEATURES.filter(([, needle]) => !CLIENT.includes(needle))
check('every feature still exists in the bundle', missing.length === 0, missing.map(([name]) => name).join(', '))
check('feature manifest is not shrinking', FEATURES.length >= 42, String(FEATURES.length) + ' features tracked')

const applyLines = spanLines(CLIENT, 'function apply(ctx)', 'const bootSplash = mountOverlay(false)')
check('apply is a 15-line entry point', applyLines < 40, String(applyLines) + ' lines')
check('settings rows installer exists', CLIENT.includes('function installSettingsRows(ctx)'))
check('page claim installer exists', CLIENT.includes('function installPageClaim(ctx)'))
check('login-without-splash installer exists', CLIENT.includes('function installLoginWithoutSplash(ctx)'))
check('teardown installer exists', CLIENT.includes('function installTeardown(ctx, releaseRows, releasePage)'))
const versionRowLines = spanLines(CLIENT, 'function VersionRow()', 'function useVersionCheck(')
// 90 而不是 60：这一版是纯 createElement 的 markup（没有 JSX），逻辑已经全在 hook 里，
// 剩下的行数就是「标题 + 描述 + 两个按钮」的字面量。再往上加才说明有人又塞逻辑回来了。
check('VersionRow shell stays markup-only (under 90)', versionRowLines < 90, String(versionRowLines) + ' lines')
check('version note is a pure function', CLIENT.includes('function versionNote(view)'))
check('version row state lives in a hook', CLIENT.includes('function useVersionCheck()'))

// 片头挂载 / 卸载：两条路径各一条断言，防止拆分时把某一半弄丢
const overlayLines = spanLines(CLIENT, 'function mountOverlay(force)', 'function overlayMountSteps(')
check('mountOverlay is an entry point, not the whole splash', overlayLines < 60, String(overlayLines) + ' lines')
check('mount steps are declared once, apart from the entry point', CLIENT.includes('function overlayMountSteps(mode, force)'))
check('mount steps route through the shared failsafe orchestrator', CLIENT.includes('mountSplashSafely(overlayMountSteps(mode, force))'))
check('overlay DOM assembly is its own function', CLIENT.includes('function buildOverlayShell('))
check('overlay lifecycle is its own function', CLIENT.includes('function createOverlaySession('))
check('overlay timeline is its own function', CLIENT.includes('function startOverlayShow('))
check(
  'mount path appends both nodes',
  CLIENT.includes('document.body.appendChild(host)') && CLIENT.includes('document.body.appendChild(dragBand)'),
)
check(
  'unmount path removes both nodes and clears the live handle',
  CLIENT.includes('dragBand.remove()') && CLIENT.includes('host.remove()') && CLIENT.includes('if (liveOverlay === record) liveOverlay = null'),
)
check('first frame retires in the mounting task', CLIENT.includes("endFirstFrame('splash-mounted')"))

// 登录档位：只开放「关闭 / UEG」。终端档（mountTerminalGate）是 0.4 之前的遗留实现，
// 当前 UI 不可达；这条断言把产品决定钉住 —— 想重新开放它，先改这里，再补全流程探针。
check('login offers exactly off and ueg', CLIENT.includes("LOGIN_VALUES = ['off', 'ueg']"))
check('terminal phase is documented as legacy', CLIENT.includes('当前不可达'))

// 二维码：加载器、编码器、解码器三个都在，且两条路径都真的调了加载器。
// 这条是 0.5.2 的回归看门人 —— 当时定义被删掉，调用点还在，静态"符号存在"检查没抓到。
check('qr script loader is defined', /function loadQrScript\(/.test(CLIENT))
check('qr generation loads its encoder', CLIENT.includes("loadQrScript('qrcode-gen.js')"))
check('qr recognition loads its decoder', CLIENT.includes("loadQrScript('jsqr.js')"))

// 身份卡默认点阵必须铺满 146 的框：写死 4px 格子 + 2px 间距 = 124，四边各空 20px。
const uegHtml = readFileSync(resolve(here, '../preview/ueg.html'), 'utf8')
check('default qr grid stretches to the frame', uegHtml.includes('grid-template-columns:repeat(21,1fr)'))
check('default qr grid no longer pins 4px cells', !uegHtml.includes("repeat(21, 4px)"))

check('ueg page stops voice when hidden', uegHtml.includes("document.addEventListener('visibilitychange'"))
check('ueg page catches up when visible again', uegHtml.includes('if (!gateOpened && ready)'))
check('ueg id card wipes clip-path open instead of staying clipped', uegHtml.includes('.stage.play .idcard2{animation:l-card'))
check('550c intro scales timing with playback speed', CLIENT.includes('function SpeedRow()') && CLIENT.includes("'--dsh550c-speed'"))
// UEG 徽记、锁定版式与 MiMo 合成女声/男声 Ogg Opus 语音随包发布；缺失时回落系统 TTS。
for (const asset of ['ueg-seal-white.png', 'ueg-lockup-white.png', 'wandering-earth.webm']) {
  check('ueg page references bundled asset: ' + asset, uegHtml.includes('assets/' + asset))
  check('ueg asset exists on disk: ' + asset, existsSync(resolve(here, '../preview/assets', asset)))
}
for (const variant of ['female', 'male', 'zh-female', 'zh-male']) {
  for (let i = 1; i <= 5; i += 1) {
    const ogg = `voice-${variant}-${String(i)}.ogg`
    check('ueg voice ogg exists on disk: ' + ogg, existsSync(resolve(here, '../preview/voice', ogg)))
  }
}
check('login voice selector exposes off/female/male', CLIENT.includes("id: 'female', label: '女声'") && CLIENT.includes("id: 'male', label: '男声'"))
check('login voice language exposes en/zh', CLIENT.includes("id: 'en', label: '英文'") && CLIENT.includes("id: 'zh', label: '中文'"))
check('ueg iframe forwards selected voice variant and language', CLIENT.includes("params.set('voice', voiceChoice)") && CLIENT.includes("params.set('lang', 'zh')"))
check('ueg music row and ducking bridge exist', CLIENT.includes('function UegMusicRow()') && CLIENT.includes('duckUegMusic(true)') && uegHtml.includes("notifyParent('ueg:voice-start')"))
check('chain music row and uninterrupted handoff exist', CLIENT.includes('function ChainMusicRow()') && CLIENT.includes('function shouldUseChainBgm('))
check('ueg voice falls back to system speech', uegHtml.includes('function speakLine(n)') && uegHtml.includes('new SpeechSynthesisUtterance'))
check('ueg voice failure cannot stall the timeline', uegHtml.includes("audio.addEventListener('error', fallback") && uegHtml.includes('fallback()'))

// Orbit 发布隔离看门人：开发态源码与预览页仅限本机开发存在，bundle、设置页与宿主路由
// 一处都不能引用它；否则未授权的几何/UI 会随 npm 包或公开仓库发布。
const orbitSourcePath = resolve(here, '../src/orbit-boot.js')
if (existsSync(orbitSourcePath)) {
  const orbitSource = readFileSync(orbitSourcePath, 'utf8')
  check('orbit development source is retained', orbitSource.includes('function mountOrbitCinema'))
}
if (existsSync(resolve(here, '../preview/orbit'))) {
  check('orbit page is retained for development only', existsSync(resolve(here, '../preview/orbit/index.html')))
}
check('orbit source is excluded from the bundle', !CLIENT.includes('//#region src/orbit-boot.js'))
for (const forbidden of ['mountOrbitCinema', 'OrbitRow', 'readOrbitMode', 'writeOrbitMode', 'dsh550c-orbit-cinema']) {
  check('bundle does not publish orbit symbol: ' + forbidden, !CLIENT.includes(forbidden))
}
check('settings panel does not expose orbit', !regionOf('src/panel.js').includes('orbit'))
check('host does not register the orbit route', !source.includes("path: ORBIT_PREFIX") && !source.includes('function orbitHandler'))
check('host first frame does not read orbit preference', !source.includes('dsh-550c-boot:orbit-mode'))

console.log(failures === 0 ? '\nall cases pass' : `\n${String(failures)} FAILURES`)
process.exitCode = failures === 0 ? 0 : 1
