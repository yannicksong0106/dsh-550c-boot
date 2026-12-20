/**
 * 开机 / UEG / 连播背景音乐设置页 UI（React 组件与样式）。
 *
 * 与 src/music.js 的职责分工：
 *   src/music.js     纯音频引擎、存储读写、闪避与跨阶段无缝接力（零 React 依赖）
 *   src/music-ui.js  设置页组件树（useMusicLibrary / MusicRow / UegMusicRow / ChainMusicRow）
 *
 * 依赖关系：由 scripts/build.mjs 紧接在 src/music.js 之后拼入同一模块作用域。
 * 注意：不得出现反引号或模板插值符号。
 */
/**
 * 把连续变化的值延迟写进存储（滑杆拖动时别每像素写一次）。
 *
 * 依赖数组只放 value：write 是模块级函数，换它没有意义 —— 这一点和原来的两段
 * useEffect 完全一致，只是把重复的两份合成一份。
 */
function useDebouncedWrite(value, write) {
  React.useEffect(() => {
    const timer = window.setTimeout(() => write(value), 200)
    return () => window.clearTimeout(timer)
  }, [value])
}

/**
 * 重命名后的新索引；名字为空 / 没变化 / 找不到 id 都返回 null（调用方据此不落盘）。
 *
 * 抽成纯函数的理由：这段判断是曲库唯一有点分支的地方，留在回调里只能靠手点验。
 */
function renameInIndex(index, id, name) {
  const track = index.find((item) => item.id === id)
  if (track === undefined || name === '' || name === track.name) return null
  return index.map((item) => (item.id === id ? Object.assign({}, item, { name: name }) : item))
}

/* ── 设置页组件 ────────────────────────────────────────────────────────── */

const MUSIC_STYLE_ID = 'dsh550c-boot-music-style'

/** 开机音乐区块自己的样式表：跟随 DSH 的明暗主题，只用中性底 + 一处强调色。 */
const MUSIC_CSS = [
  '.dsh550c-music{display:flex;flex-direction:column;gap:10px;padding:12px 0 4px;min-width:0}',
  '.dsh550c-music-controls{display:flex;align-items:center;gap:16px;flex-wrap:wrap;min-width:0}',
  '.dsh550c-music-slider{display:flex;align-items:center;gap:8px;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary,#666);white-space:nowrap}',
  '.dsh550c-music-slider input[type=range]{width:120px;accent-color:var(--dsw-alias-brand-primary,#4d6bfe)}',
  '.dsh550c-music-value{font-variant-numeric:tabular-nums;min-width:40px;text-align:right;color:var(--dsw-alias-label-primary,#191919)}',
  '.dsh550c-music-list{display:flex;flex-direction:column;gap:8px;min-width:0}',
  '.dsh550c-music-item{border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.35));border-radius:8px;padding:10px 12px;display:flex;flex-direction:column;gap:8px;min-width:0}',
  '.dsh550c-music-head{display:flex;align-items:baseline;gap:10px;flex-wrap:wrap;min-width:0}',
  '.dsh550c-music-name{font-size:13px;line-height:1.5;font-weight:600;color:var(--dsw-alias-label-primary,#191919);word-break:break-all;min-width:0}',
  '.dsh550c-music-meta{font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary,#666);white-space:nowrap;margin-left:auto}',
  '.dsh550c-music-tag{font-size:11px;line-height:1.6;color:var(--dsw-alias-brand-primary,#4d6bfe);border:1px solid var(--dsw-alias-border-l2,rgba(127,127,127,.35));border-radius:4px;padding:0 5px}',
  '.dsh550c-music-acts{display:flex;align-items:center;gap:8px;flex-wrap:wrap}',
  '.dsh550c-music-empty{font-size:12px;line-height:1.6;color:var(--dsw-alias-label-secondary,#666)}',
].join('\n')

function ensureMusicStyle() {
  if (document.getElementById(MUSIC_STYLE_ID) !== null) return
  const style = document.createElement('style')
  style.id = MUSIC_STYLE_ID
  style.textContent = MUSIC_CSS
  document.head.appendChild(style)
}

/** 文件选择框的 id 序号：同一个设置页可能同时挂着两份（通用页 + 550C 页）。 */
let bgmFileSeq = 0

/**
 * 「开机音乐」区块的组件树。
 *
 * 这块原来是一个 295 行的函数：开关、导入、两个滑杆、曲库列表、每首曲目的
 * 试听 / 重命名 / 删除、空库提示，全挤在一个闭包里 —— 改一处要顺着往下读两百行。
 *
 * 现在拆成六块，状态只留在外壳：
 *
 *   MusicRow         外壳：持有全部状态与副作用（存储去抖、播放状态订阅）
 *   MusicToggle      开关（关闭 / 开启）
 *   MusicTransport   导入按钮 + 音量 + 淡出
 *   MusicLibrary     曲库容器（逐首下发）
 *   MusicTrackItem   单首：试听 / 设为开机 / 重命名 / 删除
 *   MusicEmptyHint   空库提示
 *
 * 规矩：子组件不读也不写 localStorage，一律由外壳通过 props 下发状态与回调。
 * 以前"同一份状态被五处各自读一遍"，改一次要改五处 —— 别再退回去。
 */
/**
 * 曲库的状态与写入口，一个自定义 hook。
 *
 * 为什么单独抽：这堆东西（9 个状态 / 4 个 effect / 9 个回调）跟渲染没有关系，
 * 留在组件里只会让"外壳"重新长成两百行 —— 也就是这轮要消掉的那种结构。
 * 抽出来之后，外壳只负责拼装，逻辑要单测也能单独喂。
 */
function useMusicLibrary(scope) {
  const isUeg = scope === 'ueg'
  const isChain = scope === 'chain'
  const readEnabled = isChain ? readChainBgmEnabled : (isUeg ? readUegBgmEnabled : readBgmEnabled)
  const writeEnabled = isChain ? writeChainBgmEnabled : (isUeg ? writeUegBgmEnabled : writeBgmEnabled)
  const readCurrent = isChain ? readChainBgmCurrent : (isUeg ? readUegBgmCurrent : readBgmCurrent)
  const writeCurrent = isChain ? writeChainBgmCurrent : (isUeg ? writeUegBgmCurrent : writeBgmCurrent)
  const readVolume = isChain ? readChainBgmVolume : (isUeg ? readUegBgmVolume : readBgmVolume)
  const writeVolume = isChain ? writeChainBgmVolume : (isUeg ? writeUegBgmVolume : writeBgmVolume)
  const readFade = isChain ? readChainBgmFade : (isUeg ? readUegBgmFade : readBgmFade)
  const writeFade = isChain ? writeChainBgmFade : (isUeg ? writeUegBgmFade : writeBgmFade)
  const readDuck = isChain ? readChainBgmDuck : readUegBgmDuck
  const writeDuck = isChain ? writeChainBgmDuck : writeUegBgmDuck

  const [enabled, setEnabled] = React.useState(readEnabled)
  const [volume, setVolume] = React.useState(readVolume)
  const [fade, setFade] = React.useState(readFade)
  const [duck, setDuck] = React.useState(readDuck)
  const [index, setIndex] = React.useState(readBgmIndex)
  const [current, setCurrent] = React.useState(readCurrent)
  const [note, setNote] = React.useState(null)
  const [editing, setEditing] = React.useState(null)
  const [confirming, setConfirming] = React.useState(null)
  const [previewing, setPreviewing] = React.useState(readPreviewTrackId)
  const [fileId] = React.useState(() => 'dsh550c-bgm-file-' + String(++bgmFileSeq))

  React.useEffect(() => {
    ensureRowStyle()
    ensureMusicStyle()
  }, [])

  // 老曲库搬进 IndexedDB：只在设置页打开时跑一次，幂等。
  // 失败不提示（下次打开再试），成功也不提示（用户不需要知道存储层换了）。
  React.useEffect(() => {
    migrateBgmLibrary().then(() => {
      // 搬完之后对一次账：IndexedDB 里有没有索引里已经没有的孤儿。
      // 只读不删 —— 删除不可逆，宁可留一点垃圾也不误删用户的歌。
      findOrphanBgmBlobs(readBgmIndex().map((item) => item.id)).then((orphans) => {
        if (orphans.length === 0) return
        console.info('[dsh-550c-boot] 发现 ' + String(orphans.length) + ' 首孤儿曲目，已保留未删')
      })
    })
  }, [])

  // 播放状态是模块里的，界面靠这个订阅跟着变（试听按钮在「试听 / 停止」之间切）。
  React.useEffect(() => {
    const listener = () => setPreviewing(readPreviewTrackId())
    bgmListeners.add(listener)
    return () => {
      bgmListeners.delete(listener)
    }
  }, [])

  // 550C 与 UEG 页签共享曲库：任一侧导入/改名/删歌后，另一侧立即刷新列表。
  React.useEffect(() => {
    const syncLib = () => {
      setIndex(readBgmIndex())
      setCurrent(readCurrent())
    }
    bgmLibraryListeners.add(syncLib)
    return () => {
      bgmLibraryListeners.delete(syncLib)
    }
  }, [])

  // 滑杆是连续拖动的：写存储按 200ms 收一次，不然拖一次写几十次。
  useDebouncedWrite(volume, writeVolume)
  useDebouncedWrite(fade, writeFade)

  /* ── 唯一的写入口：子组件只调这些，不碰存储 ───────────────────────── */

  const toggleEnabled = (next) => {
    writeEnabled(next)
    setEnabled(next)
  }

  const toggleDuck = (next) => {
    writeDuck(next)
    setDuck(readDuck())
  }

  const pickFile = () => {
    const input = document.getElementById(fileId)
    if (input === null) return
    input.click()
  }

  const onFilePicked = (event) => {
    const input = event.target
    const file = input.files && input.files[0]
    // 选同一个文件不会再触发 change，先把值清空。
    input.value = ''
    if (!file) return
    const wasEmpty = readBgmIndex().length === 0
    const wasEnabled = readEnabled()
    importBgmFile(file).then((result) => {
      if (result.ok) {
        if (isChain && result.id) writeChainBgmCurrent(result.id)
        else if (isUeg && result.id) writeUegBgmCurrent(result.id)
        if ((wasEmpty || isUeg || isChain) && !wasEnabled) {
          writeEnabled(true)
          setEnabled(true)
          result.text = result.text + (
            isChain
              ? '已设为连播背景曲目并开启。'
              : (isUeg ? '已设为 UEG 背景曲目并开启。' : '已设为开机曲目，开机音乐已打开。')
          )
        }
        setIndex(readBgmIndex())
        setCurrent(readCurrent())
        notifyBgmLibrary()
      }
      setNote({ ok: result.ok, text: result.text })
    })
  }

  const setCurrentTrack = (id) => {
    writeCurrent(id)
    setCurrent(id)
    setNote({
      ok: true,
      text: isChain ? '已设为连播背景曲目。' : (isUeg ? '已设为 UEG 背景曲目。' : '已设为开机曲目。'),
    })
  }

  const startRename = (id) => {
    setConfirming(null)
    setEditing(id)
  }

  const commitRename = (id, value) => {
    const next = renameInIndex(readBgmIndex(), id, String(value ?? '').trim())
    setEditing(null)
    if (next !== null && writeBgmIndex(next)) {
      setIndex(next)
      notifyBgmLibrary()
    }
  }

  const removeTrack = async (id) => {
    const track = readBgmIndex().find((item) => item.id === id)
    stopPreviewBgm()
    // 索引先落盘，Blob 后删：反过来的话，索引写失败会留下悬空条目。
    const next = readBgmIndex().filter((item) => item.id !== id)
    writeBgmIndex(next)
    if (readBgmCurrent() === id) writeBgmCurrent(next.length > 0 ? next[0].id : '')
    try {
      if (window.localStorage.getItem(UEG_BGM_CURRENT_KEY) === id) {
        writeUegBgmCurrent(next.length > 0 ? next[0].id : '')
      }
      if (window.localStorage.getItem(CHAIN_BGM_CURRENT_KEY) === id) {
        writeChainBgmCurrent(next.length > 0 ? next[0].id : '')
      }
    } catch (error) {
      /* private mode */
    }
    try {
      await deleteBgmBlob(id)
    } catch (error) {
      /* 删不掉最多留一点垃圾，不影响功能 */
    }
    setIndex(next)
    setCurrent(readCurrent())
    setConfirming(null)
    notifyBgmLibrary()
    setNote({ ok: true, text: '已删除' + (track === undefined ? '' : '「' + track.name + '」') + '。' })
  }

  const togglePreview = async (track) => {
    if (previewing === track.id) {
      stopPreviewBgm()
      setPreviewing(null)
      return
    }
    // 试听和开机配乐互斥：开新的之前先停旧的。
    const started = await previewBgm(track)
    if (!started) {
      setNote({ ok: false, text: '这条曲目的音频数据读不出来，删掉重导一次。' })
      return
    }
    setPreviewing(track.id)
  }

  const used = index.reduce((sum, item) => sum + (Number(item.bytes) || 0), 0)

  return {
    enabled: enabled,
    volume: volume,
    fade: fade,
    duck: duck,
    index: index,
    current: current,
    note: note,
    editing: editing,
    confirming: confirming,
    previewing: previewing,
    fileId: fileId,
    used: used,
    setVolume: setVolume,
    setFade: setFade,
    toggleDuck: toggleDuck,
    setConfirming: setConfirming,
    toggleEnabled: toggleEnabled,
    pickFile: pickFile,
    onFilePicked: onFilePicked,
    setCurrentTrack: setCurrentTrack,
    startRename: startRename,
    commitRename: commitRename,
    removeTrack: removeTrack,
    togglePreview: togglePreview,
  }
}

function MusicRow() {
  const music = useMusicLibrary()
  return React.createElement(
    'div',
    { className: 'dsh550c-music' },
    React.createElement(MusicToggle, { enabled: music.enabled, onToggle: music.toggleEnabled }),
    React.createElement(
      'div',
      { className: 'dsh550c-note' },
      '无需提前裁剪：完整档约 17 秒 · 简易档约 4 秒，完整音频可直接导入本机曲库（IndexedDB，上限 200 MB），超出片头部分自动渐弱淡出。',
    ),
    React.createElement(MusicTransport, {
      fileId: music.fileId,
      volume: music.volume,
      fade: music.fade,
      onPickFile: music.pickFile,
      onFilePicked: music.onFilePicked,
      onVolume: music.setVolume,
      onFade: music.setFade,
    }),
    // 导入结果紧跟在操作行下面：反馈离动作越近越好，
    // 隔着一行容量信息的话，导入失败时用户会先去找别的问题。
    music.note === null
      ? null
      : React.createElement('div', { className: 'dsh550c-note ' + (music.note.ok ? 'up' : 'bad') }, music.note.text),
    React.createElement(
      'div',
      { className: 'dsh550c-note' },
      '曲库已用 ' + formatBgmSize(music.used) + ' / ' + String(Math.round(BGM_TOTAL_MAX_BYTES / 1024 / 1024 * 10) / 10) + ' MB',
    ),
    music.index.length === 0
      ? React.createElement(MusicEmptyHint)
      : React.createElement(MusicLibrary, {
          tracks: music.index,
          current: music.current,
          editing: music.editing,
          confirming: music.confirming,
          previewing: music.previewing,
          onPreview: music.togglePreview,
          onSetCurrent: music.setCurrentTrack,
          onStartRename: music.startRename,
          onCommitRename: music.commitRename,
          onConfirm: music.setConfirming,
          onRemove: music.removeTrack,
        }),
  )
}

/** 开关行：关闭 / 开启。 */
function MusicToggle(props) {
  const options = [
    { value: false, label: '关闭' },
    { value: true, label: '开启' },
  ]
  return React.createElement(
    'div',
    { className: 'dsh550c-row' },
    React.createElement(
      'div',
      { className: 'dsh550c-row-text' },
      React.createElement('div', { className: 'dsh550c-row-title' }, '开机音乐'),
      React.createElement('div', { className: 'dsh550c-row-desc' }, '片头播放时播放该音频，片头结束前渐弱淡出。音乐要比片头长 2 秒以上，否则会先播完。'),
    ),
    React.createElement(
      'div',
      { className: 'dsh550c-row-ctrl' },
      React.createElement(
        'div',
        { className: 'dsh550c-seg' },
        options.map((option) =>
          React.createElement(
            'button',
            {
              key: String(option.value),
              type: 'button',
              className: props.enabled === option.value ? 'on' : '',
              onClick: () => props.onToggle(option.value),
            },
            option.label,
          ),
        ),
      ),
    ),
  )
}

/** 操作行：导入按钮（+ 隐藏的文件框）、音量、淡出。 */
function MusicTransport(props) {
  return React.createElement(
    'div',
    { className: 'dsh550c-row' },
    React.createElement(
      'div',
      { className: 'dsh550c-music-controls' },
      React.createElement('button', { type: 'button', className: 'dsh550c-preview', onClick: props.onPickFile }, '导入音频'),
      React.createElement('input', {
        type: 'file',
        id: props.fileId,
        accept: 'audio/*',
        style: { display: 'none' },
        onChange: props.onFilePicked,
      }),
      React.createElement(
        'label',
        { className: 'dsh550c-music-slider' },
        '音量',
        React.createElement('input', {
          type: 'range',
          min: 0,
          max: 1,
          step: 0.05,
          value: props.volume,
          onChange: (event) => props.onVolume(Number(event.target.value)),
        }),
        React.createElement('span', { className: 'dsh550c-music-value' }, Math.round(props.volume * 100) + '%'),
      ),
      React.createElement(
        'label',
        { className: 'dsh550c-music-slider' },
        '淡出',
        React.createElement('input', {
          type: 'range',
          min: BGM_FADE_MIN_MS,
          max: BGM_FADE_MAX_MS,
          step: 100,
          value: props.fade,
          onChange: (event) => props.onFade(Number(event.target.value)),
        }),
        React.createElement('span', { className: 'dsh550c-music-value' }, (props.fade / 1000).toFixed(1) + 's'),
      ),
    ),
  )
}

/** 曲库容器：只管遍历，不持有状态。 */
function MusicLibrary(props) {
  return React.createElement(
    'div',
    { className: 'dsh550c-music-list' },
    props.tracks.map((track) =>
      React.createElement(MusicTrackItem, {
        key: track.id,
        track: track,
        isCurrent: props.current === track.id,
        selectLabel: props.selectLabel || '设为开机',
        isEditing: props.editing === track.id,
        isConfirming: props.confirming === track.id,
        isPreviewing: props.previewing === track.id,
        onPreview: props.onPreview,
        onSetCurrent: props.onSetCurrent,
        onStartRename: props.onStartRename,
        onCommitRename: props.onCommitRename,
        onConfirm: props.onConfirm,
        onRemove: props.onRemove,
      }),
    ),
  )
}

/** 单首曲目：试听 / 设为当前 / 重命名（Enter 或失焦提交）/ 删除（二次确认）。 */
function MusicTrackItem(props) {
  const track = props.track
  return React.createElement(
    'div',
    { className: 'dsh550c-music-item' },
    React.createElement(
      'div',
      { className: 'dsh550c-music-head' },
      props.isEditing
        ? React.createElement('input', {
            className: 'dsh550c-input',
            type: 'text',
            defaultValue: track.name,
            autoFocus: true,
            onKeyDown: (event) => {
              if (event.key === 'Enter') props.onCommitRename(track.id, event.target.value)
            },
            onBlur: (event) => props.onCommitRename(track.id, event.target.value),
          })
        : React.createElement('span', { className: 'dsh550c-music-name' }, track.name),
      React.createElement(
        'span',
        { className: 'dsh550c-music-meta' },
        formatBgmDuration(track.duration) + ' · ' + formatBgmSize(track.bytes) + ' MB',
      ),
      props.isCurrent ? React.createElement('span', { className: 'dsh550c-music-tag' }, '当前') : null,
    ),
    React.createElement(
      'div',
      { className: 'dsh550c-music-acts' },
      React.createElement(
        'button',
        { type: 'button', className: 'dsh550c-preview', onClick: () => props.onPreview(track) },
        props.isPreviewing ? '停止' : '试听',
      ),
      props.isCurrent
        ? null
        : React.createElement(
            'button',
            { type: 'button', className: 'dsh550c-preview', onClick: () => props.onSetCurrent(track.id) },
            props.selectLabel || '设为开机',
          ),
      props.isEditing
        ? null
        : React.createElement(
            'button',
            { type: 'button', className: 'dsh550c-preview', onClick: () => props.onStartRename(track.id) },
            '重命名',
          ),
      props.isConfirming
        ? React.createElement(
            'button',
            { type: 'button', className: 'dsh550c-preview', onClick: () => props.onRemove(track.id) },
            '确认删除？',
          )
        : React.createElement(
            'button',
            { type: 'button', className: 'dsh550c-preview', onClick: () => props.onConfirm(track.id) },
            '删除',
          ),
    ),
  )
}

/** 空库提示。 */
function MusicEmptyHint() {
  return React.createElement('div', { className: 'dsh550c-music-empty' }, '曲库为空。点「导入音频」选一个本地音频文件。')
}

/** UEG 背景音乐区块：与 550C 共用本机 IndexedDB 曲库，但拥有独立开关 / 选曲 / 音量 / 淡出 / 语音闪避。 */
function UegMusicRow() {
  const music = useMusicLibrary('ueg')
  const toggleOptions = [
    { value: false, label: '关闭' },
    { value: true, label: '开启' },
  ]
  const duckOptions = [
    { value: 'on', label: '自动压低' },
    { value: 'off', label: '保持原音量' },
  ]
  return React.createElement(
    'div',
    { className: 'dsh550c-music' },
    React.createElement(
      'div',
      { className: 'dsh550c-row' },
      React.createElement(
        'div',
        { className: 'dsh550c-row-text' },
        React.createElement('div', { className: 'dsh550c-row-title' }, 'UEG 背景音乐'),
        React.createElement('div', { className: 'dsh550c-row-desc' }, '与 550C 共享本地曲库，可独立选曲、调音量与淡出；与 550C 连播同曲时无缝衔接，不同曲自动切换。'),
      ),
      React.createElement(
        'div',
        { className: 'dsh550c-row-ctrl' },
        React.createElement(
          'div',
          { className: 'dsh550c-seg' },
          toggleOptions.map((option) =>
            React.createElement(
              'button',
              {
                key: String(option.value),
                type: 'button',
                className: music.enabled === option.value ? 'on' : '',
                onClick: () => music.toggleEnabled(option.value),
              },
              option.label,
            ),
          ),
        ),
      ),
    ),
    React.createElement(
      'div',
      { className: 'dsh550c-row' },
      React.createElement(
        'div',
        { className: 'dsh550c-row-text' },
        React.createElement('div', { className: 'dsh550c-row-title' }, '人声闪避'),
        React.createElement('div', { className: 'dsh550c-row-desc' }, 'UEG 语音播报时自动把背景音乐平滑压低至 25%，说完自动回升，防止与人声冲突。'),
      ),
      React.createElement(
        'div',
        { className: 'dsh550c-row-ctrl' },
        React.createElement(
          'div',
          { className: 'dsh550c-seg' },
          duckOptions.map((option) =>
            React.createElement(
              'button',
              {
                key: option.value,
                type: 'button',
                className: music.duck === option.value ? 'on' : '',
                onClick: () => music.toggleDuck(option.value),
              },
              option.label,
            ),
          ),
        ),
      ),
    ),
    React.createElement(MusicTransport, {
      fileId: music.fileId,
      volume: music.volume,
      fade: music.fade,
      onPickFile: music.pickFile,
      onFilePicked: music.onFilePicked,
      onVolume: music.setVolume,
      onFade: music.setFade,
    }),
    music.note === null
      ? null
      : React.createElement('div', { className: 'dsh550c-note ' + (music.note.ok ? 'up' : 'bad') }, music.note.text),
    React.createElement(
      'div',
      { className: 'dsh550c-note' },
      '共享曲库已用 ' + formatBgmSize(music.used) + ' / ' + String(Math.round(BGM_TOTAL_MAX_BYTES / 1024 / 1024 * 10) / 10) + ' MB',
    ),
    music.index.length === 0
      ? React.createElement(MusicEmptyHint)
      : React.createElement(MusicLibrary, {
          tracks: music.index,
          current: music.current,
          selectLabel: '设为 UEG',
          editing: music.editing,
          confirming: music.confirming,
          previewing: music.previewing,
          onPreview: music.togglePreview,
          onSetCurrent: music.setCurrentTrack,
          onStartRename: music.startRename,
          onCommitRename: music.commitRename,
          onConfirm: music.setConfirming,
          onRemove: music.removeTrack,
        }),
  )
}

/** 连播模式背景音乐区块：550C → UEG 连播全程一首贯通配乐，共享本机 IndexedDB 曲库。 */
function ChainMusicRow() {
  const music = useMusicLibrary('chain')
  const [chainMode, setChainMode] = React.useState(() =>
    typeof readLoginChain === 'function' ? readLoginChain() : 'off',
  )
  React.useEffect(() => {
    const sync = () => {
      if (typeof readLoginChain === 'function') setChainMode(readLoginChain())
    }
    window.addEventListener('dsh550c:boot-mode-changed', sync)
    return () => window.removeEventListener('dsh550c:boot-mode-changed', sync)
  }, [])
  const toggleOptions = [
    { value: false, label: '关闭' },
    { value: true, label: '开启' },
  ]
  const duckOptions = [
    { value: 'on', label: '自动压低' },
    { value: 'off', label: '保持原音量' },
  ]
  return React.createElement(
    'div',
    { className: 'dsh550c-music' },
    React.createElement(
      'div',
      { className: 'dsh550c-row' },
      React.createElement(
        'div',
        { className: 'dsh550c-row-text' },
        React.createElement('div', { className: 'dsh550c-row-title' }, '连播背景音乐'),
        React.createElement('div', { className: 'dsh550c-row-desc' }, '开启「550C → UEG 连播」时从 550C 首帧一路贯通播到 UEG 收尾，优先于两段各自的背景音乐；关闭则沿用原各自配乐。'),
      ),
      React.createElement(
        'div',
        { className: 'dsh550c-row-ctrl' },
        React.createElement(
          'div',
          { className: 'dsh550c-seg' },
          toggleOptions.map((option) =>
            React.createElement(
              'button',
              {
                key: String(option.value),
                type: 'button',
                className: music.enabled === option.value ? 'on' : '',
                onClick: () => music.toggleEnabled(option.value),
              },
              option.label,
            ),
          ),
        ),
      ),
    ),
    chainMode !== 'on'
      ? React.createElement(
          'div',
          { className: 'dsh550c-note' },
          '当前衔接模式为「独立」；将上方「与 550C 片头衔接」切为「连播」后，启动时自动播放此处指定的连播音轨。',
        )
      : null,
    React.createElement(
      'div',
      { className: 'dsh550c-row' },
      React.createElement(
        'div',
        { className: 'dsh550c-row-text' },
        React.createElement('div', { className: 'dsh550c-row-title' }, '连播人声闪避'),
        React.createElement('div', { className: 'dsh550c-row-desc' }, '连播进入 UEG 语音播报时自动将背景音乐平滑压低至 25%，说完自动回升。'),
      ),
      React.createElement(
        'div',
        { className: 'dsh550c-row-ctrl' },
        React.createElement(
          'div',
          { className: 'dsh550c-seg' },
          duckOptions.map((option) =>
            React.createElement(
              'button',
              {
                key: option.value,
                type: 'button',
                className: music.duck === option.value ? 'on' : '',
                onClick: () => music.toggleDuck(option.value),
              },
              option.label,
            ),
          ),
        ),
      ),
    ),
    React.createElement(MusicTransport, {
      fileId: music.fileId,
      volume: music.volume,
      fade: music.fade,
      onPickFile: music.pickFile,
      onFilePicked: music.onFilePicked,
      onVolume: music.setVolume,
      onFade: music.setFade,
    }),
    music.note === null
      ? null
      : React.createElement('div', { className: 'dsh550c-note ' + (music.note.ok ? 'up' : 'bad') }, music.note.text),
    React.createElement(
      'div',
      { className: 'dsh550c-note' },
      '共享曲库已用 ' + formatBgmSize(music.used) + ' / ' + String(Math.round(BGM_TOTAL_MAX_BYTES / 1024 / 1024 * 10) / 10) + ' MB',
    ),
    music.index.length === 0
      ? React.createElement(MusicEmptyHint)
      : React.createElement(MusicLibrary, {
          tracks: music.index,
          current: music.current,
          selectLabel: '设为连播',
          editing: music.editing,
          confirming: music.confirming,
          previewing: music.previewing,
          onPreview: music.togglePreview,
          onSetCurrent: music.setCurrentTrack,
          onStartRename: music.startRename,
          onCommitRename: music.commitRename,
          onConfirm: music.setConfirming,
          onRemove: music.removeTrack,
        }),
  )
}
