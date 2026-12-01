// ui-studio-skill-dsh — 三个零模型斜杠命令：/ui-shot、/ui-craft 与 /ui-native。
//
// 设计边界：
//   * 命令只把文本交回 UI 与会话日志，不开模型回合，不花 token；
//   * 本包 `skills/` 目录按**安装身份**解析，规则是
//     `createRequire(anchor).resolve('ui-studio-skill-dsh/package.json')`
//     （与 cordis.patch.yml 里 bundledSkillDir 用的是同一条表达式）。
//     锚点顺序：本模块自身目录（import.meta.url，一定在包内，装没装进 profile 都成立）
//     → 命令配置的 baseUrl → 宿主 ctx 上可能出现的那几个 baseUrl 字段；
//     不用 process.cwd() 找脚本；允许 config.scriptsPath 覆盖截图脚本位置；
//   * 截图脚本的 cwd = 当前会话工作区（invocation.agent.session.header.cwd），
//     拿不到才回退 process.cwd()——宿主进程 cwd 是 DSH 安装目录，相对路径在它下面必然找不到；
//   * 截图脚本用 `spawn(process.execPath, ...)` 跑，windowsHide，180 秒超时，
//     收到命令取消信号就杀子进程；
//   * 任何失败都返回 `{ kind: 'error', text }`，绝不抛到命令注册表。
//
// 命令契约见 docs/SPEC.md §7；命令 API 见 @deepseek-ai/dsh-commands。
import { spawn } from 'node:child_process'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join, resolve as resolvePath } from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'

/** 本包在 DSH 里的插件名 / npm 包名。 */
export const name = 'ui-studio-skill-dsh'
export const PACKAGE_NAME = 'ui-studio-skill-dsh'

/** dsh-commands 是硬依赖：没有命令服务，这个插件的 Host 半身没有意义。 */
export const inject = ['commands']

/** 截图脚本单次运行上限（SPEC §7：180 秒）。 */
const RUN_TIMEOUT_MS = 180_000
/** 回给 UI 的 stdout 行数上限（SPEC §7：末尾 40 行）。 */
const STDOUT_TAIL_LINES = 40
/** stderr 只回末尾几行，够定位失败原因即可。 */
const STDERR_TAIL_LINES = 12
/** /ui-craft 单篇回给 UI 的行数上限（SPEC §7：前 80 行）。 */
const CRAFT_DOC_LINE_LIMIT = 80
/** /ui-native 单篇回给 UI 的行数上限（与 /ui-craft 同口径）。 */
const NATIVE_DOC_LINE_LIMIT = 80

/** 白名单：/ui-craft 只接受下面这些 topic（SPEC §7；数量以本数组为准，别在文案里写死）。 */
export const CRAFT_TOPICS = Object.freeze([
  'hierarchy',
  'spacing',
  'typography',
  'color',
  'depth',
  'imagery',
  'polish',
  'anti-slop',
  'a11y',
  'desktop',
])

/** 每个 topic 的一句话用途（/ui-craft 不带参数时打印）。 */
const CRAFT_TOPIC_USAGE = Object.freeze({
  hierarchy: '层级不只是字号：颜色 / 字重 / 留白 / 字号四种手段怎么选，怎么"去强调"',
  spacing: '间距阶梯怎么定、组内与组间的比例、16px 基准与"别用随手编的数值"',
  typography: '字号档数、行长 45–75ch、行高区间、字重档数、长文本与数字对齐',
  color: '先定 8–10 档灰阶、主色相数量、对比度阈值、语义色、暗色模式怎么做',
  depth: '阴影还是边框、光源方向、两层阴影、层级深度上限',
  imagery: '图承担主信息还是情绪、裁切怎么保焦点、图与背景怎么融合、什么时候不该用图',
  polish: '交付前收尾：对齐、空状态、加载与骨架、错误与重试、焦点环、圆角与描边',
  'anti-slop': '"一眼看出是 AI 做的"的那些具体特征，每条给替代做法',
  a11y: '对比度、焦点可见、键盘可达、语义标签、reduced-motion、200% 缩放',
  desktop: '桌面窗口口径：行高 32/40/48、焦点环 2px + 1px、三栏宽度、窗口记忆、设置页与暗色',
})

/** 截图脚本相对 skillsRoot 的位置（SPEC §7）。 */
const SHOT_SCRIPT_SEGMENTS = ['ui-design', 'scripts', 'shoot.mjs']

const CRAFT_WHITELIST_TEXT = CRAFT_TOPICS.join(' ')

/** 白名单：/ui-native 只接受下面这些 topic（SPEC §7；数量以本数组为准，别在文案里写死）。 */
export const UI_NATIVE_TOPICS = Object.freeze([
  'm3-visual',
  'android-density',
  'components-craft',
  'compose-pitfalls',
])

/** 每个 topic 的一句话用途（/ui-native 不带参数时打印）。 */
const UI_NATIVE_TOPIC_USAGE = Object.freeze({
  'm3-visual': 'M3 视觉参数取哪一档：tonal surface 层级、type scale 只用 5–7 档、shape 与 elevation 分档',
  'android-density': 'Android 独有约束：48dp 触摸目标、edge-to-edge inset 与手势区、密度档、200% 字体缩放',
  'components-craft': '组件选型而非 API：TopAppBar 四型、导航 3–5 项与 Rail / Drawer、FAB、Card、BottomSheet / Snackbar',
  'compose-pitfalls': '设计视角的 Compose 陷阱：Modifier 顺序改点击区、LazyColumn key、语义缺失、rememberSaveable',
})

const NATIVE_WHITELIST_TEXT = UI_NATIVE_TOPICS.join(' ')

/** 把任意 thrown 值变成一行可读文本。 */
function messageOf(error) {
  if (error instanceof Error) return error.message
  try {
    return String(error)
  } catch {
    return '<无法渲染的异常值>'
  }
}

/**
 * 把 Loader 锚点规范成 createRequire 能吃的 URL。
 *
 * Loader 一般给 `file:///.../profiles/desktop/` 这样的 URL 字符串，但也可能是
 * Windows / POSIX 路径。两种都接住；解析不出来返回 undefined。
 */
function normalizeAnchor(value) {
  const raw = typeof value === 'string' ? value.trim() : ''
  if (!raw) return undefined
  // Windows 盘符路径（C:\... / D:/...）先于 URL 判断，否则 "D:" 会被当成 scheme。
  if (/^[a-zA-Z]:[\\/]/.test(raw)) {
    try {
      const absolute = resolvePath(raw)
      const asDirectory = /[\\/]$/.test(absolute) ? absolute : `${absolute}\\`
      return pathToFileURL(asDirectory).href
    } catch {
      return undefined
    }
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) {
    try {
      const url = new URL(raw)
      if (!url.pathname.endsWith('/')) url.pathname = `${url.pathname}/`
      return url.href
    } catch {
      return undefined
    }
  }
  try {
    const absolute = resolvePath(raw)
    return pathToFileURL(absolute.endsWith('/') || absolute.endsWith('\\') ? absolute : `${absolute}/`).href
  } catch {
    return undefined
  }
}

/**
 * 本模块自身所在目录的锚点（`<包根>/lib/`）。
 *
 * 这是**第一优先**锚点，也是最硬的一个：模块就是从本包加载的，这个目录一定在包内，
 * 所以 `createRequire(anchor).resolve('ui-studio-skill-dsh/package.json')` 走的是 Node 的
 * 包自引用（package.json 有 `exports`），装没装进 profile、有没有宿主 baseUrl 都能解析到。
 * 宿主上下文的 baseUrl 是可变字段，不一定有；拿它当唯一依据会让"包明明装好了"却报解析失败。
 */
function moduleAnchor() {
  try {
    const libDir = dirname(fileURLToPath(import.meta.url))
    return pathToFileURL(`${libDir}/`).href
  } catch {
    return undefined
  }
}

/** 收集所有可能的 profile 锚点（去重后按优先级排列：模块自身 → 配置 → 宿主字段）。 */
function collectAnchors(settings, ctx) {
  const anchors = []
  const seen = new Set()
  const push = (value) => {
    const anchor = normalizeAnchor(value)
    if (!anchor || seen.has(anchor)) return
    seen.add(anchor)
    anchors.push(anchor)
  }
  push(moduleAnchor())
  push(settings?.baseUrl)
  push(ctx?.baseUrl)
  push(ctx?.loader?.baseUrl)
  push(ctx?.loader?.ctx?.baseUrl)
  return anchors
}

/**
 * 按安装身份解析本包 `skills/` 目录。
 *
 * @param {string} profileBaseUrl - DSH profile 的 Loader 锚点（URL 或路径）。
 * @returns {string} `<包根>/skills` 的绝对路径。
 */
export function resolveUISkillsRoot(profileBaseUrl) {
  const anchor = normalizeAnchor(profileBaseUrl)
  if (!anchor) {
    throw new Error(`${PACKAGE_NAME}: 需要 DSH profile 的 baseUrl（Loader 锚点）才能按安装身份解析`)
  }
  const manifestPath = createRequire(anchor).resolve(`${PACKAGE_NAME}/package.json`)
  return join(dirname(manifestPath), 'skills')
}

/** 在宿主里解析 skillsRoot，失败抛错（由调用方转成 {kind:'error'}）。 */
function resolveSkillsRoot(settings, ctx) {
  const anchors = collectAnchors(settings, ctx)
  const failures = []
  for (const anchor of anchors) {
    try {
      const manifestPath = createRequire(anchor).resolve(`${PACKAGE_NAME}/package.json`)
      return {
        skillsRoot: join(dirname(manifestPath), 'skills'),
        source: `createRequire(${anchor}).resolve('${PACKAGE_NAME}/package.json')`,
      }
    } catch (error) {
      failures.push(`  ${anchor} → ${messageOf(error)}`)
    }
  }
  if (!anchors.length) {
    throw new Error(
      `连本模块自身的目录都算不出来（import.meta.url 不可用），无法定位 ${PACKAGE_NAME}/package.json。` +
        `\n请在命令配置里显式给 scriptsPath。`,
    )
  }
  throw new Error(
    `所有锚点都解析不到 ${PACKAGE_NAME}/package.json：\n${failures.join('\n')}` +
      `\n（第一行是本模块自身目录，逻辑上一定在包内；它能失败通常说明 package.json 缺 exports 或包被裁剪过。）`,
  )
}

/**
 * 解析截图脚本位置与 skillsRoot。
 *
 * scriptsPath 覆盖时只在文件**真的存在**时才用它反推 skillsRoot（`<skills>/ui-design/scripts/shoot.mjs`
 * 上推三级）；配置了但文件不存在时，脚本路径照旧回报（好让报错指向用户填的值），
 * skillsRoot 退回按安装身份解析——否则一个写错的 scriptsPath 会让 /ui-craft 去读一片不存在的目录。
 */
function resolveShotScript(settings, ctx) {
  const override = typeof settings?.scriptsPath === 'string' ? settings.scriptsPath.trim() : ''
  if (override) {
    const scriptPath = resolvePath(override)
    if (existsSync(scriptPath)) {
      return { scriptPath, skillsRoot: dirname(dirname(dirname(scriptPath))), source: `config.scriptsPath（${override}）` }
    }
    let fallback = null
    try {
      fallback = resolveSkillsRoot(settings, ctx).skillsRoot
    } catch {
      fallback = null
    }
    return { scriptPath, skillsRoot: fallback, source: `config.scriptsPath（${override}，文件不存在）` }
  }
  const resolved = resolveSkillsRoot(settings, ctx)
  return {
    scriptPath: join(resolved.skillsRoot, ...SHOT_SCRIPT_SEGMENTS),
    skillsRoot: resolved.skillsRoot,
    source: resolved.source,
  }
}

/** /ui-craft 读的规则目录；解析不到就抛错（由调用方转成 {kind:'error'}）。 */
function resolveCraftReferencesDir(settings, ctx) {
  const resolved = resolveShotScript(settings, ctx)
  if (!resolved.skillsRoot) {
    throw new Error(
      `config.scriptsPath 指向的脚本不存在（${resolved.scriptPath}），按安装身份也解析不到本包，无法定位 ui-craft/references。`,
    )
  }
  return join(resolved.skillsRoot, 'ui-craft', 'references')
}

/** /ui-native 读的规则目录；解析不到就抛错（由调用方转成 {kind:'error'}）。 */
function resolveNativeReferencesDir(settings, ctx) {
  const resolved = resolveShotScript(settings, ctx)
  if (!resolved.skillsRoot) {
    throw new Error(
      `config.scriptsPath 指向的脚本不存在（${resolved.scriptPath}），按安装身份也解析不到本包，无法定位 ui-native/references。`,
    )
  }
  return join(resolved.skillsRoot, 'ui-native', 'references')
}

/** 按 shell 习惯切参数：支持双引号与单引号包住的空格。 */
function tokenize(text) {
  const raw = typeof text === 'string' ? text.trim() : ''
  if (!raw) return []
  const tokens = []
  const pattern = /"([^"]*)"|'([^']*)'|(\S+)/g
  let match
  while ((match = pattern.exec(raw)) !== null) {
    if (match[1] !== undefined) tokens.push(match[1])
    else if (match[2] !== undefined) tokens.push(match[2])
    else tokens.push(match[3])
  }
  return tokens
}

/** 从参数里找 `--out <目录>`（shoot.mjs 只接受空格分隔形式）。 */
function parseOutDir(args, cwd) {
  for (let i = 0; i < args.length; i++) {
    if (args[i] !== '--out') continue
    const value = args[i + 1]
    if (typeof value === 'string' && value.trim()) return resolvePath(cwd, value.trim())
  }
  return undefined
}

/** 取文本末尾 n 行，去掉尾部空行。 */
function tailLines(text, count) {
  const lines = String(text ?? '').replace(/\r\n/g, '\n').split('\n')
  while (lines.length && lines[lines.length - 1].trim() === '') lines.pop()
  if (lines.length <= count) return lines.join('\n')
  return lines.slice(-count).join('\n')
}

/** 列目录里最新的若干文件（只读、失败安静）。 */
function listRecentFiles(dir, limit = 8) {
  try {
    return readdirSync(dir)
      .map((entry) => {
        const full = join(dir, entry)
        try {
          const stat = statSync(full)
          if (!stat.isFile()) return undefined
          return { name: entry, size: stat.size, mtimeMs: stat.mtimeMs }
        } catch {
          return undefined
        }
      })
      .filter(Boolean)
      .sort((a, b) => b.mtimeMs - a.mtimeMs)
      .slice(0, limit)
  } catch {
    return []
  }
}

/** 人类可读的大小。 */
function formatSize(bytes) {
  if (!Number.isFinite(bytes)) return '?'
  if (bytes < 1024) return `${bytes}B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)}MB`
}

/**
 * 截图脚本的工作目录。
 *
 * 宿主进程的 cwd 是 DSH 安装目录（`…\DeepSeek Harness\resources\app`），不是用户的会话工作区；
 * 用它当 cwd 会让 `/ui-shot index.html` 这种最自然的相对路径必然找不到文件。
 * 正确来源是 `CommandInvocation.agent.session.header.cwd`（见 @deepseek-ai/dsh-commands 的
 * CommandInvocation / SessionHeader 声明）。整条字段链都可能不存在，任何一层缺失或抛错
 * 都退回 process.cwd()，绝不抛。
 */
function resolveCwd(invocation) {
  try {
    const cwd = invocation?.agent?.session?.header?.cwd
    if (typeof cwd === 'string' && cwd.trim()) return cwd.trim()
  } catch {
    // 字段链上的 getter 抛错也只是拿不到，继续回退
  }
  try {
    return process.cwd()
  } catch {
    return '.'
  }
}

/**
 * 跑 shoot.mjs。永远 resolve，不 reject。
 *
 * @returns {Promise<{ok:boolean, code:number|null, timedOut:boolean, cancelled:boolean, launchError?:string, stdout:string, stderr:string}>}
 */
function runShot(scriptPath, args, signal, cwd) {
  return new Promise((resolvePromise) => {
    let settled = false
    let child
    let timer
    const stdoutChunks = []
    const stderrChunks = []

    function settle(payload) {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      try {
        signal?.removeEventListener?.('abort', onAbort)
      } catch {
        // 取消订阅失败不影响结果
      }
      resolvePromise({ ...payload, stdout: stdoutChunks.join(''), stderr: stderrChunks.join('') })
    }

    function onAbort() {
      try {
        child?.kill()
      } catch {
        // 子进程可能已经退出
      }
      settle({ ok: false, code: null, timedOut: false, cancelled: true })
    }

    if (signal?.aborted) {
      settle({ ok: false, code: null, timedOut: false, cancelled: true })
      return
    }

    try {
      child = spawn(process.execPath, [scriptPath, ...args], {
        cwd,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    } catch (error) {
      settle({ ok: false, code: null, timedOut: false, cancelled: false, launchError: messageOf(error) })
      return
    }

    try {
      signal?.addEventListener?.('abort', onAbort, { once: true })
    } catch {
      // 没有可用的取消信号就退化成单纯超时
    }

    timer = setTimeout(() => {
      try {
        child?.kill()
      } catch {
        // 已经退出
      }
      settle({ ok: false, code: null, timedOut: true, cancelled: false })
    }, RUN_TIMEOUT_MS)
    timer.unref?.()

    child.stdout?.setEncoding?.('utf8')
    child.stderr?.setEncoding?.('utf8')
    child.stdout?.on('data', (chunk) => stdoutChunks.push(chunk))
    child.stderr?.on('data', (chunk) => stderrChunks.push(chunk))
    child.on('error', (error) => {
      settle({ ok: false, code: null, timedOut: false, cancelled: false, launchError: messageOf(error) })
    })
    child.on('close', (code) => {
      settle({
        ok: code === 0,
        code: typeof code === 'number' ? code : null,
        timedOut: false,
        cancelled: false,
      })
    })
  })
}

/** 单独出现的帮助词：只在这一个 token 时当作"要看用法"，其余情况一律原样透传。 */
const SHOT_HELP_TOKENS = new Set(['help', '-h', '--help'])

/** /ui-shot 不带参数时的用法说明。 */
function shotUsage(resolved) {
  const exists = existsSync(resolved.scriptPath)
  const lines = [
    '/ui-shot — 零模型截图取证（参数原样透传给 shoot.mjs，不解析、不改写）',
    '',
    '用法：',
    '  /ui-shot                       打印本用法、解析出的脚本路径与可用视口',
    '  /ui-shot <页面> [参数...]       原样透传给 shoot.mjs；cwd = 当前会话工作区（拿不到时回退宿主进程 cwd）',
    '                                  相对路径按会话工作区解析，例如 index.html --size desktop --out .ui-studio/login/shots',
    '',
    '解析到的脚本：',
    `  ${resolved.scriptPath}`,
    `  来源：${resolved.source}`,
    `  存在：${exists ? '是' : '否（技能文件可能没装全）'}`,
    '',
    '可用视口（--size）：',
    '  desktop  1440x900  主判据，工作区与后台必须在这个尺寸下成立',
    '  mobile   390x844   窄屏与中文换行（phone 等价）',
    '  也可直接写数字尺寸，如 --size "1280x800"，或用逗号混用：--size "desktop,mobile"',
    '',
    '常用参数（shoot.mjs 自己的，本命令原样透传）：',
    '  --out <目录>      输出目录，默认 ./shots；证据建议落 .ui-studio/<任务名>/shots',
    '  --steps "<动作>"  交互状态，如 "click .open; wait 300"',
    '  --frames <n>      动效序列帧',
    '  --mark "1=<选择器>;..."  给指定元素画框编号',
    '  --stitch <图>     拼前后对比图',
    '',
    `超时：${RUN_TIMEOUT_MS / 1000} 秒；收到取消会杀掉子进程。`,
    '',
    '帮助：',
    '  /ui-shot 与 `/ui-shot help`（或 -h / --help 单独出现）都打印本说明；',
    `  要看 shoot.mjs 自己的完整参数说明，直接跑脚本：node "${resolved.scriptPath}" --help`,
  ]
  return lines.join('\n')
}

/** /ui-shot 结果文本。 */
function shotReport(args, run, outDir, cwd) {
  const lines = []
  const status = run.ok
    ? '成功'
    : run.timedOut
      ? `超时（${RUN_TIMEOUT_MS / 1000} 秒，已终止）`
      : run.cancelled
        ? '已取消（收到中断信号，子进程已杀）'
        : run.launchError
          ? `启动失败：${run.launchError}`
          : `失败（退出码 ${run.code ?? '?'}）`

  lines.push(`/ui-shot ${args.join(' ')}`)
  lines.push(`状态：${status}`)
  lines.push(`工作目录：${cwd}`)
  lines.push(`输出目录：${outDir}${existsSync(outDir) ? '' : '（当前不存在）'}`)
  const files = listRecentFiles(outDir)
  if (files.length) {
    lines.push('最近产物：')
    for (const file of files) lines.push(`  ${file.name}  ${formatSize(file.size)}`)
  } else {
    lines.push('最近产物：（目录里还没读到文件）')
  }
  if (run.stdout.trim()) {
    lines.push('')
    lines.push(`stdout 末尾 ${STDOUT_TAIL_LINES} 行：`)
    lines.push(tailLines(run.stdout, STDOUT_TAIL_LINES))
  } else {
    lines.push('')
    lines.push('stdout：（空）')
  }
  if (!run.ok && run.stderr.trim()) {
    lines.push('')
    lines.push(`stderr 末尾 ${STDERR_TAIL_LINES} 行：`)
    lines.push(tailLines(run.stderr, STDERR_TAIL_LINES))
  }
  lines.push('')
  lines.push('提示：截图落盘 ≠ 已经看过；lint 清零 ≠ 好看。读图与判据见 references/evidence.md。')
  return lines.join('\n')
}

/** /ui-craft 不带参数时列出全部规则篇目（数量取 CRAFT_TOPICS）。 */
function craftIndex(referencesDir) {
  const lines = [
    `/ui-craft — 可判定的界面设计规则库（${CRAFT_TOPICS.length} 篇）`,
    '',
    `规则目录：${referencesDir}`,
    '',
  ]
  for (const topic of CRAFT_TOPICS) {
    const file = join(referencesDir, `${topic}.md`)
    const mark = existsSync(file) ? '' : '  （缺失）'
    lines.push(`${topic.padEnd(11)} ${CRAFT_TOPIC_USAGE[topic]}${mark}`)
    lines.push(`            ${file}`)
  }
  lines.push('')
  lines.push(`用法：/ui-craft <topic>  — 校验 topic 在下面白名单内，打印该篇绝对路径与前 ${CRAFT_DOC_LINE_LIMIT} 行`)
  lines.push(`白名单：${CRAFT_WHITELIST_TEXT}`)
  return lines.join('\n')
}

/** /ui-native 不带参数时列出全部规则篇目（数量取 UI_NATIVE_TOPICS）。 */
function nativeIndex(referencesDir) {
  const lines = [
    `/ui-native — Android / Compose 的设计判断（${UI_NATIVE_TOPICS.length} 篇）`,
    '',
    `规则目录：${referencesDir}`,
    '',
  ]
  for (const topic of UI_NATIVE_TOPICS) {
    const file = join(referencesDir, `${topic}.md`)
    const mark = existsSync(file) ? '' : '  （缺失）'
    lines.push(`${topic.padEnd(17)} ${UI_NATIVE_TOPIC_USAGE[topic]}${mark}`)
    lines.push(`                  ${file}`)
  }
  lines.push('')
  lines.push(`用法：/ui-native <topic>  — 校验 topic 在下面白名单内，打印该篇绝对路径与前 ${NATIVE_DOC_LINE_LIMIT} 行`)
  lines.push(`白名单：${NATIVE_WHITELIST_TEXT}`)
  return lines.join('\n')
}

/** 读文件前 n 行（失败抛错）。 */
async function readHeadLines(file, limit) {
  const text = await readFile(file, 'utf8')
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  while (lines.length && lines[lines.length - 1].trim() === '') lines.pop()
  return lines.slice(0, limit)
}

/** /ui-shot 处理体：永不抛错。 */
async function handleShot(invocation, settings, ctx) {
  const args = tokenize(invocation?.rawInput)
  const signal = invocation?.signal
  let resolved
  try {
    resolved = resolveShotScript(settings, ctx)
  } catch (error) {
    return {
      kind: 'error',
      text: `无法解析本包的 skills 目录，/ui-shot 不能运行：${messageOf(error)}`,
    }
  }
  if (!args.length) return { kind: 'success', text: shotUsage(resolved) }
  // 只有一个 help 词才当"要看用法"；带页面或其他参数时仍原样透传，避免和 shoot.mjs 的参数打架。
  if (args.length === 1 && SHOT_HELP_TOKENS.has(args[0])) return { kind: 'success', text: shotUsage(resolved) }
  if (!existsSync(resolved.scriptPath)) {
    return {
      kind: 'error',
      text: [
        `找不到截图脚本：${resolved.scriptPath}`,
        `解析来源：${resolved.source}`,
        '',
        '技能文件可能没被完整安装（skills/ui-design/scripts/shoot.mjs 缺失）。',
        '要么重装本包，要么在命令配置里用 scriptsPath 指向实际脚本。',
      ].join('\n'),
    }
  }
  const cwd = resolveCwd(invocation)
  const outDir = parseOutDir(args, cwd) ?? join(cwd, 'shots')
  const run = await runShot(resolved.scriptPath, args, signal, cwd)
  const text = shotReport(args, run, outDir, cwd)
  return { kind: run.ok ? 'success' : 'error', text }
}

/** /ui-craft 处理体：永不抛错。 */
async function handleCraft(invocation, settings, ctx) {
  const tokens = tokenize(invocation?.rawInput)
  let referencesDir
  try {
    referencesDir = resolveCraftReferencesDir(settings, ctx)
  } catch (error) {
    return {
      kind: 'error',
      text: `无法解析本包的 skills 目录，/ui-craft 不能运行：${messageOf(error)}`,
    }
  }
  if (!tokens.length) return { kind: 'success', text: craftIndex(referencesDir) }
  if (tokens.length > 1) {
    return {
      kind: 'error',
      text: [
        `一次只看一篇规则，收到 ${tokens.length} 个参数：${tokens.join(' ')}`,
        '',
        `白名单：${CRAFT_WHITELIST_TEXT}`,
      ].join('\n'),
    }
  }
  const topic = tokens[0]
  if (!CRAFT_TOPICS.includes(topic)) {
    return {
      kind: 'error',
      text: [
        `未知 topic："${topic}"`,
        '',
        `白名单（${CRAFT_TOPICS.length} 篇，逐字匹配）：`,
        ...CRAFT_TOPICS.map((item) => `  ${item.padEnd(11)} ${CRAFT_TOPIC_USAGE[item]}`),
        '',
        `不带参数运行 /ui-craft 可以看绝对路径与用法。`,
      ].join('\n'),
    }
  }
  const file = join(referencesDir, `${topic}.md`)
  if (!existsSync(file)) {
    return { kind: 'error', text: `规则文件缺失：${file}\n技能文件可能没被完整安装。` }
  }
  let head
  try {
    head = await readHeadLines(file, CRAFT_DOC_LINE_LIMIT)
  } catch (error) {
    return { kind: 'error', text: `读取失败：${file}\n${messageOf(error)}` }
  }
  return {
    kind: 'success',
    text: [`${topic}.md`, file, '', ...head, '', `（只显示前 ${CRAFT_DOC_LINE_LIMIT} 行，全文见上面路径）`].join('\n'),
  }
}

/** /ui-native 处理体：永不抛错。 */
async function handleNative(invocation, settings, ctx) {
  const tokens = tokenize(invocation?.rawInput)
  let referencesDir
  try {
    referencesDir = resolveNativeReferencesDir(settings, ctx)
  } catch (error) {
    return {
      kind: 'error',
      text: `无法解析本包的 skills 目录，/ui-native 不能运行：${messageOf(error)}`,
    }
  }
  if (!tokens.length) return { kind: 'success', text: nativeIndex(referencesDir) }
  if (tokens.length > 1) {
    return {
      kind: 'error',
      text: [
        `一次只看一篇，收到 ${tokens.length} 个参数：${tokens.join(' ')}`,
        '',
        `白名单：${NATIVE_WHITELIST_TEXT}`,
      ].join('\n'),
    }
  }
  const topic = tokens[0]
  if (!UI_NATIVE_TOPICS.includes(topic)) {
    return {
      kind: 'error',
      text: [
        `未知 topic："${topic}"`,
        '',
        `白名单（${UI_NATIVE_TOPICS.length} 篇，逐字匹配）：`,
        ...UI_NATIVE_TOPICS.map((item) => `  ${item.padEnd(17)} ${UI_NATIVE_TOPIC_USAGE[item]}`),
        '',
        `不带参数运行 /ui-native 可以看绝对路径与用法。`,
      ].join('\n'),
    }
  }
  const file = join(referencesDir, `${topic}.md`)
  if (!existsSync(file)) {
    return { kind: 'error', text: `规则文件缺失：${file}\n技能文件可能没被完整安装。` }
  }
  let head
  try {
    head = await readHeadLines(file, NATIVE_DOC_LINE_LIMIT)
  } catch (error) {
    return { kind: 'error', text: `读取失败：${file}\n${messageOf(error)}` }
  }
  return {
    kind: 'success',
    text: [`${topic}.md`, file, '', ...head, '', `（只显示前 ${NATIVE_DOC_LINE_LIMIT} 行，全文见上面路径）`].join('\n'),
  }
}

/** Loader 级配置校验：坏配置退回默认值，绝不让插件装载失败。 */
export const Config = {
  '~standard': {
    version: 1,
    vendor: 'ui-studio-skill-dsh',
    validate(value) {
      const input = value && typeof value === 'object' && !Array.isArray(value) ? value : {}
      const text = (key) => (typeof input[key] === 'string' ? input[key].trim() : '')
      return { value: { baseUrl: text('baseUrl'), scriptsPath: text('scriptsPath') } }
    },
  },
}

/** 包一层：命令处理体任何异常都变成 {kind:'error'}。 */
function guarded(run) {
  return async (invocation) => {
    try {
      return await run(invocation)
    } catch (error) {
      return { kind: 'error', text: `命令执行失败：${messageOf(error)}` }
    }
  }
}

/**
 * 插件入口：注册三个零模型命令。
 *
 * @param {object} ctx - 插件上下文（需要 commands 服务）。
 * @param {{ baseUrl?: string, scriptsPath?: string }} [config] - 补丁行 config。
 */
export function apply(ctx, config) {
  const settings = { ...Config['~standard'].validate(config).value }

  const register = (definition) => {
    try {
      if (typeof ctx?.commands?.register !== 'function') {
        throw new Error('宿主没有 commands 服务')
      }
      ctx.commands.register(definition)
    } catch (error) {
      try {
        ctx?.logger?.warn?.(`ui-studio-skill-dsh: 命令 /${definition.name} 注册失败：${messageOf(error)}`)
      } catch {
        // 日志本身失败不影响装载
      }
    }
  }

  register({
    name: 'ui-shot',
    description: '截图取证（零模型）：把参数原样透传给 skills/ui-design/scripts/shoot.mjs，回 stdout 末尾 40 行与输出目录',
    input: { hint: '<页面> [shoot.mjs 参数...]，例如 index.html --size desktop --out .ui-studio/login/shots' },
    handler: guarded((invocation) => handleShot(invocation, settings, ctx)),
  })

  register({
    name: 'ui-craft',
    description: `查可判定的界面设计规则（零模型）：列出或打印 ${CRAFT_TOPICS.length} 篇规则中的一篇（${CRAFT_WHITELIST_TEXT}）`,
    input: { hint: `<topic>，${CRAFT_TOPICS.length} 篇之一：${CRAFT_WHITELIST_TEXT}；留空列出全部` },
    handler: guarded((invocation) => handleCraft(invocation, settings, ctx)),
  })

  register({
    name: 'ui-native',
    description: `查 Android / Compose 的设计判断（零模型）：列出或打印 ${UI_NATIVE_TOPICS.length} 篇中的一篇（${NATIVE_WHITELIST_TEXT}）`,
    input: { hint: `<topic>，${UI_NATIVE_TOPICS.length} 篇之一：${NATIVE_WHITELIST_TEXT}；留空列出全部` },
    handler: guarded((invocation) => handleNative(invocation, settings, ctx)),
  })
}
