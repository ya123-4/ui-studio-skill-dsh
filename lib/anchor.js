// 安装身份解析：本包 `skills/` 目录到底在哪、截图脚本在哪。
//
// 设计边界（拆自 lib/index.js 的头部注释，口径逐字保留）：
//   * 本包 `skills/` 目录按**安装身份**解析，规则是
//     `createRequire(anchor).resolve('ui-studio-skill-dsh/package.json')`
//     （与 cordis.patch.yml 里 bundledSkillDir 用的是同一条表达式）。
//     锚点顺序：本模块自身目录（import.meta.url，一定在包内，装没装进 profile 都成立）
//     → 命令配置的 baseUrl → 宿主 ctx 上可能出现的那几个 baseUrl 字段；
//     不用 process.cwd() 找脚本；允许 config.scriptsPath 覆盖截图脚本位置。
//   * **本文件必须留在 `lib/` 根**：moduleAnchor() 取的是「本模块所在目录」，
//     而这个字符串会原样进用户可见文案（`来源：createRequire(<锚点>)…`、
//     `解析来源：…`）。挪进 `lib/commands/` 会把锚点从 `…/lib/` 变成 `…/lib/commands/`，
//     等于改了文案——所以路径解析单独成文件、且钉在 lib 根。
//
// 命令契约见 docs/SPEC.md §7；命令 API 见 @deepseek-ai/dsh-commands。
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve as resolvePath } from 'node:path'
import { pathToFileURL, fileURLToPath } from 'node:url'

import { messageOf } from './commands/shared.js'

/** 本包在 DSH 里的插件名 / npm 包名。 */
export const PACKAGE_NAME = 'ui-studio-skill-dsh'

/** 截图脚本相对 skillsRoot 的位置（SPEC §7）。 */
const SHOT_SCRIPT_SEGMENTS = ['ui-design', 'scripts', 'shoot.mjs']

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
export function resolveShotScript(settings, ctx) {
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
