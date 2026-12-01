// /ui-native —— 查 Android / Compose 的设计判断（零模型）：列出或打印 ui-native/references 里的一篇。
//
// 设计边界（拆自 lib/index.js，口径逐字保留）：
//   * 命令只把文本交回 UI 与会话日志，不开模型回合，不花 token；
//   * 任何失败都返回 `{ kind: 'error', text }`，绝不抛到命令注册表。
import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { resolveShotScript } from '../anchor.js'
import { messageOf, readHeadLines, tokenize } from './shared.js'

/** /ui-native 单篇回给 UI 的行数上限（与 /ui-craft 同口径）。 */
export const NATIVE_DOC_LINE_LIMIT = 80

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

export const NATIVE_WHITELIST_TEXT = UI_NATIVE_TOPICS.join(' ')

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

/** /ui-native 处理体：永不抛错。 */
export async function handleNative(invocation, settings, ctx) {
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
