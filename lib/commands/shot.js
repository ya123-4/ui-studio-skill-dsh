// /ui-shot —— 截图取证（零模型）：参数原样透传给 skills/ui-design/scripts/shoot.mjs。
//
// 设计边界（拆自 lib/index.js，口径逐字保留）：
//   * 命令只把文本交回 UI 与会话日志，不开模型回合，不花 token；
//   * 截图脚本的 cwd = 当前会话工作区（invocation.agent.session.header.cwd），
//     拿不到才回退 process.cwd()——宿主进程 cwd 是 DSH 安装目录，相对路径在它下面必然找不到；
//   * 任何失败都返回 `{ kind: 'error', text }`，绝不抛到命令注册表。
import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { resolveShotScript } from '../anchor.js'
import {
  RUN_TIMEOUT_MS,
  formatSize,
  listRecentFiles,
  messageOf,
  parseOutDir,
  resolveCwd,
  runShot,
  tailLines,
  tokenize,
} from './shared.js'

/** 回给 UI 的 stdout 行数上限（SPEC §7：末尾 40 行）。 */
const STDOUT_TAIL_LINES = 40
/** stderr 只回末尾几行，够定位失败原因即可。 */
const STDERR_TAIL_LINES = 12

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

/** /ui-shot 处理体：永不抛错。 */
export async function handleShot(invocation, settings, ctx) {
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
