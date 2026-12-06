/**
 * 「550C」设置页的 boot 侧外壳。
 *
 * 页面壳、tabs、子 slot 声明与选举协议都在 src/page-contract.js（与 skin 逐字相同）；
 * 这里只提供 boot 自己的两件事：
 *
 *   SectionHead   统一的分组标题线（与 dsh-550c-skin 视觉完全对齐）
 *   Panel550cBoot 把 boot 的状态摘要与默认页签喂给共享页壳
 *
 * 注意：本文件会被 build.mjs 拼进一个模板字符串里，
 * 所以【绝对不能出现反引号或美元加大括号】—— 那会把外层字符串当场撕开。
 */

/** 统一分组标题线：小字标签 + 发丝线，与 dsh-550c-skin 的 SectionRow 完全对齐。 */
function SectionHead(props) {
  return React.createElement(
    'div',
    { className: 'dsh550c-section-head' },
    React.createElement('span', { className: 'dsh550c-section-name' }, props.title),
    React.createElement('span', { className: 'dsh550c-section-rule' }),
  )
}

/** 读取当前生效的开机演出摘要，显示在页壳顶部。 */
function activeBootLabel() {
  const login = typeof readLoginScreen === 'function' ? readLoginScreen() : 'off'
  const boot = typeof readMode === 'function' ? readMode() : 'simple'
  const chained = typeof readLoginChain === 'function' && readLoginChain() === 'on'
  if (login === 'ueg' && chained && boot !== 'off') return '550C 片头 → UEG'
  if (login === 'ueg') return 'UEG 登录授权'
  if (boot === 'full') return '550C 片头 · 完整'
  if (boot === 'simple') return '550C 片头 · 简易'
  return '已关闭'
}

/** 读取当前皮肤方案名称，供顶部摘要展示。 */
function activeSkinLabel() {
  if (!dsh550cSkinInstalled()) return '未安装皮肤'
  const id = document.documentElement.dataset['550c'] || ''
  const map = {
    amber: '550C · 琥珀',
    green: '550C · 绿',
    cyan: '550C · 青',
    white: '550C · 白',
    paper: '550C · 纸白',
  }
  return map[id] || 'DSH 默认'
}

/** 默认停在哪个页签：有皮肤停外观，没皮肤看哪个演出开着。 */
function defaultPanelTab() {
  if (dsh550cSkinInstalled()) return 'look'
  return 'boot550c'
}

/** boot 登记页面时用的组件：共享页壳 + boot 的摘要。 */
function Panel550cBoot(props) {
  return React.createElement(
    Panel550c,
    Object.assign({}, props, {
      summary: () => [
        { label: '皮肤', value: activeSkinLabel() },
        { label: '启动', value: activeBootLabel() },
      ],
      defaultTab: defaultPanelTab,
      subscribe: (refresh) => {
        window.addEventListener('dsh550c:boot-mode-changed', refresh)
        const obs = new MutationObserver(refresh)
        obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-550c'] })
        return () => {
          window.removeEventListener('dsh550c:boot-mode-changed', refresh)
          obs.disconnect()
        }
      },
    }),
  )
}
