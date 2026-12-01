// 三个命令共用的执行件：进程、文本、路径与错误收口。
//
// 设计边界（拆自 lib/index.js，口径原样保留）：
//   * 截图脚本用 `spawn(process.execPath, ...)` 跑，windowsHide，180 秒超时，
//     收到命令取消信号就杀子进程；
//   * 任何失败都返回 `{ kind: 'error', text }`，绝不抛到命令注册表（guarded）；
//   * 这里不带任何「包在哪」的判断——那是 lib/anchor.js 的事，本文件只做纯文本/进程活。
import { spawn } from 'node:child_process'
import { readdirSync, statSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join, resolve as resolvePath } from 'node:path'

/** 截图脚本单次运行上限（SPEC §7：180 秒）。 */
export const RUN_TIMEOUT_MS = 180_000

/** 把任意 thrown 值变成一行可读文本。 */
export function messageOf(error) {
  if (error instanceof Error) return error.message
  try {
    return String(error)
  } catch {
    return '<无法渲染的异常值>'
  }
}

/** 按 shell 习惯切参数：支持双引号与单引号包住的空格。 */
export function tokenize(text) {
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
export function parseOutDir(args, cwd) {
  for (let i = 0; i < args.length; i++) {
    if (args[i] !== '--out') continue
    const value = args[i + 1]
    if (typeof value === 'string' && value.trim()) return resolvePath(cwd, value.trim())
  }
  return undefined
}

/** 取文本末尾 n 行，去掉尾部空行。 */
export function tailLines(text, count) {
  const lines = String(text ?? '').replace(/\r\n/g, '\n').split('\n')
  while (lines.length && lines[lines.length - 1].trim() === '') lines.pop()
  if (lines.length <= count) return lines.join('\n')
  return lines.slice(-count).join('\n')
}

/** 列目录里最新的若干文件（只读、失败安静）。 */
export function listRecentFiles(dir, limit = 8) {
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
export function formatSize(bytes) {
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
export function resolveCwd(invocation) {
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
export function runShot(scriptPath, args, signal, cwd) {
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

/** 读文件前 n 行（失败抛错）。 */
export async function readHeadLines(file, limit) {
  const text = await readFile(file, 'utf8')
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  while (lines.length && lines[lines.length - 1].trim() === '') lines.pop()
  return lines.slice(0, limit)
}

/** 包一层：命令处理体任何异常都变成 {kind:'error'}。 */
export function guarded(run) {
  return async (invocation) => {
    try {
      return await run(invocation)
    } catch (error) {
      return { kind: 'error', text: `命令执行失败：${messageOf(error)}` }
    }
  }
}
