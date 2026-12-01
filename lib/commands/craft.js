// /ui-craft —— 查可判定的界面设计规则（零模型）：列出或打印 ui-craft/references 里的一篇。
//
// 设计边界（拆自 lib/index.js，口径逐字保留）：
//   * 命令只把文本交回 UI 与会话日志，不开模型回合，不花 token；
//   * 任何失败都返回 `{ kind: 'error', text }`，绝不抛到命令注册表。
import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { resolveShotScript } from '../anchor.js'
import { messageOf, readHeadLines, tokenize } from './shared.js'

/** /ui-craft 单篇回给 UI 的行数上限（SPEC §7：前 80 行）。 */
export const CRAFT_DOC_LINE_LIMIT = 80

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

export const CRAFT_WHITELIST_TEXT = CRAFT_TOPICS.join(' ')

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

/** /ui-craft 处理体：永不抛错。 */
export async function handleCraft(invocation, settings, ctx) {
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
