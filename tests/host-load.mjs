#!/usr/bin/env node
// ui-studio-skill-dsh 宿主调用契约的**进程内加载**测试（A4 替代证据）。
//
// 目的：真宿主 e2e 依赖 codeload.github.com 拉取，会超时；本文件退一步，
// 只证明插件在「宿主调用契约」这一层真的可用：
//   1. 入口能 import、导出面符合插件契约（name / inject / apply）；
//   2. 用假 ctx 调 apply() 能装、三个命令按名字注册；
//   3. 三个 handler 的关键分支返回 {kind, text}，坏输入被 guarded 收成 kind:'error'；
//   4. 规则文件缺失时 /ui-craft 与 /ui-native 回 `规则文件缺失：`，不抛；
//   5. Config 的 ~standard 校验对坏配置退回默认值，绝不把异常抛到注册表；
//   6. cordis.patch.yml 结构合法（文本断言，不引 js-yaml）。
//
// 边界（刻意的）：
//   * 不监听端口、不起服务、不联网，纯进程内加载；
//   * **不真跑 shoot.mjs、不 spawn 任何子进程**：/ui-shot 的用法分支在 `runShot()` 之前
//     就 return（handleShot 里的 `if (!args.length) ...`），参数分支则用**已取消的信号**
//     走 runShot() 自己的 pre-spawn 取消分支（详见文件内 `/ui-shot 传参分支` 注释块）；
//     为了防将来回归成「无参数也 spawn」，额外断言返回文本不含运行报告标志 `状态：`
//     且耗时 < 5s。
//   * handler 的入参照 lib/index.js 的实际契约：
//     `{ rawInput, signal, agent: { session: { header: { cwd } } } }`。
//
// 用法：node tests/host-load.mjs
// 输出：逐条 ok / FAIL 明细 + 末行 `HOST-LOAD PASS · PASS <n> / FAIL 0`；任一 FAIL 退出码 1。
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { isAbsolute, join, dirname } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const ROOT = dirname(HERE)
const PATCH_FILE = join(ROOT, 'cordis.patch.yml')
const PACKAGE_FILE = join(ROOT, 'package.json')

/** 注册表里应当出现的三个命令名（lib/index.js 用的是**不带斜杠**的 name；UI 渲染时加 `/`）。 */
const EXPECTED_COMMANDS = ['ui-shot', 'ui-craft', 'ui-native']

let pass = 0
const failures = []

/** 取一行用于失败信息，避免把整篇规则文档喷到终端。 */
function clip(value, max = 400) {
  const text = String(value ?? '')
  return text.length <= max ? text : `${text.slice(0, max)}…（${text.length} 字符，已截断）`
}

function assert(condition, message) {
  if (!condition) throw new Error(message)
}

function assertIncludes(haystack, needle, label) {
  assert(typeof haystack === 'string', `${label}：期望字符串，实得 ${typeof haystack}`)
  assert(haystack.includes(needle), `${label}：文本里找不到 ${JSON.stringify(needle)}；实得 ${clip(haystack)}`)
}

function assertLines(text, expected, label) {
  const lines = String(text).split('\n')
  for (const line of expected) assert(lines.includes(line), `${label}：缺少整行 ${JSON.stringify(line)}`)
}

function assertSame(actual, expected, label) {
  const a = JSON.stringify(actual)
  const e = JSON.stringify(expected)
  assert(a === e, `${label}：期望 ${e}，实得 ${a}`)
}

/** 每条都 await：handler 是 async，同步 check 会漏掉 promise 里的异常。 */
async function check(label, fn) {
  try {
    const result = await fn()
    assert(result !== false, '检查函数返回 false')
    pass += 1
    console.log(`ok   ${label}`)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    failures.push(`${label} → ${message}`)
    console.log(`FAIL ${label} → ${message}`)
  }
}

/**
 * 假 ctx：只实现 lib/index.js 真正用到的成员（ctx.commands.register / ctx.logger.warn）。
 * 多给一个 ctx.baseUrl 不影响解析（模块自身目录是第一优先锚点）。
 */
function makeCtx({ registerThrows = false } = {}) {
  const registry = new Map()
  const warnings = []
  return {
    registry,
    warnings,
    ctx: {
      commands: {
        register(definition) {
          if (registerThrows) throw new Error('模拟 host register 抛错')
          registry.set(definition.name, definition)
        },
      },
      logger: {
        warn(message) {
          warnings.push(String(message))
        },
      },
    },
  }
}

/** 宿主真实调用形态：commands 服务会传 CommandInvocation。 */
function makeInvocation(rawInput, extra = {}) {
  return {
    rawInput,
    signal: undefined,
    agent: { session: { header: { cwd: ROOT } } },
    ...extra,
  }
}

/**
 * 已经处于 aborted 的假 AbortSignal。
 *
 * runShot() 在 `spawn()` **之前**就先看 `signal?.aborted`，为真则立刻
 * settle({ok:false, cancelled:true})，一个子进程都不会起。用它走 /ui-shot 的传参分支，
 * 就能在不 spawn 的前提下跑完 tokenize → 透传 → --out 解析 → shotReport 拼装。
 */
function cancelledSignal() {
  return {
    aborted: true,
    addEventListener() {},
    removeEventListener() {},
  }
}

/** 通过注册表拿 handler 调一次（顺便断言注册名存在）。 */
async function invoke(registry, name, rawInput, extra) {
  const definition = registry.get(name)
  assert(definition, `注册表里没有 /${name}；实际键：${[...registry.keys()].join(', ') || '（空）'}`)
  assert(typeof definition.handler === 'function', `/${name} 的 handler 不是函数（${typeof definition.handler}）`)
  const result = await definition.handler(makeInvocation(rawInput, extra))
  assert(result && typeof result === 'object', `/${name} 的 handler 没返回对象：${clip(result)}`)
  assert(result.kind === 'success' || result.kind === 'error', `/${name} 返回的 kind 非法：${JSON.stringify(result.kind)}`)
  assert(typeof result.text === 'string' && result.text.trim(), `/${name} 返回的 text 不是非空字符串`)
  return result
}

/** 从「规则目录：<绝对路径>」这类行里取出路径。 */
function pathAfterLabel(text, label) {
  const line = String(text)
    .split('\n')
    .find((item) => item.trim().startsWith(label))
  assert(line, `找不到以 ${label} 开头的行`)
  return line.trim().slice(label.length).trim()
}

/** 从 /ui-shot 用法文本里取出解析到的脚本路径。 */
function shotScriptPathFromUsage(text) {
  const lines = String(text).split('\n')
  const index = lines.findIndex((line) => line.trim() === '解析到的脚本：')
  assert(index >= 0, '用法文本里没有「解析到的脚本：」小节')
  const path = lines[index + 1]?.trim()
  assert(path, '「解析到的脚本：」下一行是空的')
  return path
}

async function main() {
  // ── 1. 入口加载与导出面 ────────────────────────────────────────────────
  const entryUrl = pathToFileURL(join(ROOT, 'lib', 'index.js')).href
  let entry
  await check('import lib/index.js 成功', async () => {
    entry = await import(entryUrl)
    assert(entry && typeof entry === 'object', 'import 结果不是对象')
  })
  if (!entry) {
    failures.push('import lib/index.js 失败 → 后续检查无法进行')
    return
  }

  await check("name === 'ui-studio-skill-dsh'", () => {
    assertSame(entry.name, 'ui-studio-skill-dsh', '导出 name')
    assertSame(entry.PACKAGE_NAME, 'ui-studio-skill-dsh', '导出 PACKAGE_NAME')
  })

  await check("inject 是 ['commands']", () => {
    assert(Array.isArray(entry.inject), `inject 不是数组：${typeof entry.inject}`)
    assertSame(entry.inject, ['commands'], '导出 inject')
  })

  await check('apply 是函数且 arity >= 1', () => {
    assert(typeof entry.apply === 'function', `apply 是 ${typeof entry.apply}`)
    assert(entry.apply.length >= 1, `apply.length = ${entry.apply.length}，宿主会按 (ctx, config) 调用`)
  })

  await check('白名单常量与代码里的清单一致（ui-craft 10 / ui-native 4）', () => {
    assertSame(entry.CRAFT_TOPICS?.length, 10, 'CRAFT_TOPICS 篇数')
    assertSame(entry.UI_NATIVE_TOPICS?.length, 4, 'UI_NATIVE_TOPICS 篇数')
    for (const topic of ['hierarchy', 'spacing', 'typography', 'color', 'depth', 'imagery', 'polish', 'anti-slop', 'a11y', 'desktop']) {
      assert(entry.CRAFT_TOPICS.includes(topic), `CRAFT_TOPICS 缺 ${topic}`)
    }
    for (const topic of ['m3-visual', 'android-density', 'components-craft', 'compose-pitfalls']) {
      assert(entry.UI_NATIVE_TOPICS.includes(topic), `UI_NATIVE_TOPICS 缺 ${topic}`)
    }
    assertSame(entry.resolveUISkillsRoot ? typeof entry.resolveUISkillsRoot : 'missing', 'function', '导出 resolveUISkillsRoot')
  })

  // ── 2. apply()：空配置能装、三个命令按名字注册 ─────────────────────────
  const main_ = makeCtx()
  await check('apply(ctx, {}) 不抛异常', () => {
    entry.apply(main_.ctx, {})
    return true
  })

  await check('注册表正好是 /ui-shot /ui-craft /ui-native（名字不带斜杠）', () => {
    assertSame([...main_.registry.keys()].sort(), [...EXPECTED_COMMANDS].sort(), '注册的命令名')
    for (const name of EXPECTED_COMMANDS) assert(!name.startsWith('/'), `注册名不该带斜杠：${name}`)
  })

  await check('每个命令定义带 description / input.hint / handler', () => {
    for (const name of EXPECTED_COMMANDS) {
      const definition = main_.registry.get(name)
      assert(definition, `缺 /${name}`)
      assert(typeof definition.description === 'string' && definition.description.trim(), `/${name} 的 description 为空`)
      assert(definition.input && typeof definition.input.hint === 'string' && definition.input.hint.trim(), `/${name} 的 input.hint 为空`)
      assert(typeof definition.handler === 'function', `/${name} 的 handler 不是函数`)
    }
  })

  await check('ctx 没有 commands 服务时 apply 不抛，只经 logger.warn 报 3 条', () => {
    const bare = makeCtx()
    delete bare.ctx.commands
    entry.apply(bare.ctx, {})
    assertSame(bare.registry.size, 0, '无 commands 时的注册数')
    assertSame(bare.warnings.length, 3, 'warnings 条数')
    for (const warning of bare.warnings) {
      assertIncludes(warning, 'ui-studio-skill-dsh', 'warn 文本')
      assertIncludes(warning, '注册失败', 'warn 文本')
    }
  })

  await check('host register 抛错时 apply 不抛，3 条 warning', () => {
    const broken = makeCtx({ registerThrows: true })
    entry.apply(broken.ctx, {})
    assertSame(broken.registry.size, 0, 'register 抛错时的注册数')
    assertSame(broken.warnings.length, 3, 'warnings 条数')
  })

  await check('ctx 是空对象（连 logger 都没有）也不抛', () => {
    entry.apply({}, {})
    return true
  })

  // ── 3. /ui-craft 关键分支 ─────────────────────────────────────────────
  await check('/ui-craft 无参数：success + 10 篇规则名 + 每篇绝对路径', async () => {
    const result = await invoke(main_.registry, 'ui-craft', '')
    assertSame(result.kind, 'success', '/ui-craft 无参数 kind')
    assertIncludes(result.text, '（10 篇）', '/ui-craft 无参数')
    const referencesDir = pathAfterLabel(result.text, '规则目录：')
    assert(isAbsolute(referencesDir), `规则目录不是绝对路径：${referencesDir}`)
    assert(existsSync(referencesDir), `规则目录不存在：${referencesDir}`)
    for (const topic of entry.CRAFT_TOPICS) {
      assertIncludes(result.text, `\n${topic.padEnd(11)} `, `/ui-craft 无参数列出 ${topic}`)
      const file = join(referencesDir, `${topic}.md`)
      assertIncludes(result.text, `${file}\n`, `/ui-craft 无参数列出 ${topic} 的绝对路径`)
      assert(existsSync(file), `规则文件不存在：${file}`)
    }
  })

  await check('/ui-craft <非法 topic>：kind=error 且文本含白名单', async () => {
    const result = await invoke(main_.registry, 'ui-craft', 'not-a-topic')
    assertSame(result.kind, 'error', '/ui-craft 非法 topic kind')
    assertIncludes(result.text, '未知 topic', '/ui-craft 非法 topic')
    assertIncludes(result.text, '白名单', '/ui-craft 非法 topic')
    for (const topic of entry.CRAFT_TOPICS) assertIncludes(result.text, `  ${topic.padEnd(11)} `, '/ui-craft 非法 topic 白名单')
  })

  await check('/ui-craft 两个参数：kind=error（一次只看一篇）', async () => {
    const result = await invoke(main_.registry, 'ui-craft', 'color spacing')
    assertSame(result.kind, 'error', '/ui-craft 两参数 kind')
    assertIncludes(result.text, '一次只看一篇', '/ui-craft 两参数')
  })

  await check('/ui-craft color：success + 该篇文件绝对路径 + 已存在', async () => {
    const result = await invoke(main_.registry, 'ui-craft', 'color')
    assertSame(result.kind, 'success', '/ui-craft color kind')
    const lines = result.text.split('\n')
    assertSame(lines[0], 'color.md', '/ui-craft color 首行')
    const file = lines[1]
    assert(isAbsolute(file), `返回的不是绝对路径：${file}`)
    assert(file.endsWith(join('ui-craft', 'references', 'color.md')), `路径不是 ui-craft/references/color.md：${file}`)
    assert(existsSync(file), `返回的规则文件不存在：${file}`)
    assertIncludes(result.text, '（只显示前 80 行', '/ui-craft color 截断提示')
  })

  // ── /ui-native 关键分支 ───────────────────────────────────────────────
  await check('/ui-native 无参数：success + 4 篇规则名 + 绝对路径', async () => {
    const result = await invoke(main_.registry, 'ui-native', '')
    assertSame(result.kind, 'success', '/ui-native 无参数 kind')
    assertIncludes(result.text, '（4 篇）', '/ui-native 无参数')
    const referencesDir = pathAfterLabel(result.text, '规则目录：')
    assert(isAbsolute(referencesDir), `规则目录不是绝对路径：${referencesDir}`)
    for (const topic of entry.UI_NATIVE_TOPICS) {
      assertIncludes(result.text, `${join(referencesDir, `${topic}.md`)}\n`, `/ui-native 无参数列出 ${topic} 的绝对路径`)
      assert(existsSync(join(referencesDir, `${topic}.md`)), `规则文件不存在：${join(referencesDir, `${topic}.md`)}`)
    }
  })

  await check('/ui-native <非法 topic>：kind=error 且文本含白名单', async () => {
    const result = await invoke(main_.registry, 'ui-native', 'material3')
    assertSame(result.kind, 'error', '/ui-native 非法 topic kind')
    assertIncludes(result.text, '未知 topic', '/ui-native 非法 topic')
    for (const topic of entry.UI_NATIVE_TOPICS) assertIncludes(result.text, `  ${topic.padEnd(17)} `, '/ui-native 非法 topic 白名单')
  })

  await check('/ui-native m3-visual：success + 该篇文件绝对路径 + 已存在', async () => {
    const result = await invoke(main_.registry, 'ui-native', 'm3-visual')
    assertSame(result.kind, 'success', '/ui-native m3-visual kind')
    const file = result.text.split('\n')[1]
    assert(isAbsolute(file), `返回的不是绝对路径：${file}`)
    assert(file.endsWith(join('ui-native', 'references', 'm3-visual.md')), `路径不是 ui-native/references/m3-visual.md：${file}`)
    assert(existsSync(file), `返回的规则文件不存在：${file}`)
  })

  // ── 规则文件缺失分支：装得上、但 references 里没有对应 .md ──────────────
  //
  // 构造「装得上但文件不在」：临时 skills 根里只放一个空的 shoot.mjs。
  // resolveShotScript() 见到 scriptsPath 指向**真实存在**的文件，就 dirname 三次当 skillsRoot，
  // 于是 /ui-craft、/ui-native 会去 <tmp>/ui-craft/references、<tmp>/ui-native/references 找文件
  // —— 那两个目录压根不存在。这一路验的是 handleCraft/handleNative 里
  // `if (!existsSync(file)) return { kind: 'error', text: '规则文件缺失：…' }` 那一条。
  //
  // 断言两件事：① 文案是 lib/index.js 里的「规则文件缺失：」+ 期望的绝对路径；
  // ② 不抛 —— 一旦 handler 真抛了，guarded 会把文本换成「命令执行失败：…」，
  //    所以反过来断言文本里**没有**「命令执行失败」，才能证明是缺文件分支而不是异常兜底。
  const missingFixture = mkdtempSync(join(tmpdir(), 'ui-studio-host-load-'))
  try {
    const fixtureScript = join(missingFixture, 'ui-design', 'scripts', 'shoot.mjs')
    mkdirSync(dirname(fixtureScript), { recursive: true })
    writeFileSync(fixtureScript, '// 假 shoot.mjs：只用来让 scriptsPath 反推出 skillsRoot，本测试永不会执行它\n')
    const craftMissingDir = join(missingFixture, 'ui-craft', 'references')
    const nativeMissingDir = join(missingFixture, 'ui-native', 'references')
    const fixtureCtx = makeCtx()

    await check('空脚手架 fixture：apply(scriptsPath) 注册 3 命令，且 references 确实不存在（防假阳性）', () => {
      entry.apply(fixtureCtx.ctx, { scriptsPath: fixtureScript })
      assertSame([...fixtureCtx.registry.keys()].sort(), [...EXPECTED_COMMANDS].sort(), '空脚手架下的注册命令名')
      assert(existsSync(fixtureScript), `fixture 的假脚本没写出来：${fixtureScript}`)
      assert(!existsSync(craftMissingDir), `fixture 里 ${craftMissingDir} 不该存在，否则测不到缺失分支`)
      assert(!existsSync(nativeMissingDir), `fixture 里 ${nativeMissingDir} 不该存在，否则测不到缺失分支`)
      return true
    })

    await check('/ui-craft color 且规则文件缺失：error + 「规则文件缺失：」+ 完整路径，不抛', async () => {
      const result = await invoke(fixtureCtx.registry, 'ui-craft', 'color')
      assertSame(result.kind, 'error', '/ui-craft color（缺文件）kind')
      assertIncludes(result.text, '规则文件缺失：', '/ui-craft color（缺文件）文案')
      assertIncludes(result.text, join(craftMissingDir, 'color.md'), '/ui-craft color（缺文件）应回报期望路径')
      assertIncludes(result.text, '技能文件可能没被完整安装', '/ui-craft color（缺文件）提示')
      assert(
        !result.text.includes('命令执行失败'),
        `/ui-craft color（缺文件）走了 guarded 兜底，说明 handler 真抛了：${clip(result.text)}`,
      )
    })

    await check('/ui-craft 无参数（同一空脚手架）：success，10 篇逐条标「（缺失）」', async () => {
      const result = await invoke(fixtureCtx.registry, 'ui-craft', '')
      assertSame(result.kind, 'success', '/ui-craft 无参（缺文件）kind')
      assertIncludes(result.text, `规则目录：${craftMissingDir}`, '/ui-craft 无参（缺文件）规则目录')
      for (const topic of entry.CRAFT_TOPICS) {
        assertIncludes(result.text, `\n${topic.padEnd(11)} `, `/ui-craft 无参（缺文件）列出 ${topic}`)
      }
      assertSame(
        result.text.split('（缺失）').length - 1,
        entry.CRAFT_TOPICS.length,
        '「（缺失）」标记数应与篇数一致',
      )
    })

    await check('/ui-native 走同一分支：单篇 error「规则文件缺失：」，索引 4 篇全标缺失', async () => {
      const one = await invoke(fixtureCtx.registry, 'ui-native', 'm3-visual')
      assertSame(one.kind, 'error', '/ui-native m3-visual（缺文件）kind')
      assertIncludes(one.text, '规则文件缺失：', '/ui-native m3-visual（缺文件）文案')
      assertIncludes(one.text, join(nativeMissingDir, 'm3-visual.md'), '/ui-native m3-visual（缺文件）应回报期望路径')
      assert(
        !one.text.includes('命令执行失败'),
        `/ui-native m3-visual（缺文件）走了 guarded 兜底，说明 handler 真抛了：${clip(one.text)}`,
      )
      const index = await invoke(fixtureCtx.registry, 'ui-native', '')
      assertSame(index.kind, 'success', '/ui-native 无参（缺文件）kind')
      assertSame(index.text.split('（缺失）').length - 1, entry.UI_NATIVE_TOPICS.length, '「（缺失）」标记数')
    })
  } finally {
    try {
      rmSync(missingFixture, { recursive: true, force: true })
    } catch (error) {
      console.log(`WARN 临时 fixture 没清掉：${missingFixture}（${error instanceof Error ? error.message : String(error)}）`)
    }
  }

  // ── /ui-shot：用法与传参分支，绝不 spawn ──────────────────────────────
  await check('/ui-shot 无参数：success + 用法文本，且不启动子进程', async () => {
    const startedAt = Date.now()
    const result = await invoke(main_.registry, 'ui-shot', '')
    const elapsed = Date.now() - startedAt
    assertSame(result.kind, 'success', '/ui-shot 无参数 kind')
    assertIncludes(result.text, '用法：', '/ui-shot 无参数')
    assertIncludes(result.text, '/ui-shot <页面>', '/ui-shot 无参数')
    assertIncludes(result.text, '可用视口（--size）：', '/ui-shot 无参数')
    assertIncludes(result.text, 'desktop  1440x900', '/ui-shot 无参数')
    // 运行报告才有的标志；出现说明无参数分支真的去跑了 shoot.mjs
    assert(!result.text.includes('状态：'), `/ui-shot 无参数居然产出了运行报告：${clip(result.text)}`)
    assert(elapsed < 5000, `/ui-shot 无参数耗时 ${elapsed}ms，疑似启动了子进程`)
    const scriptPath = shotScriptPathFromUsage(result.text)
    assert(isAbsolute(scriptPath), `解析到的脚本不是绝对路径：${scriptPath}`)
    assert(scriptPath.endsWith(join('ui-design', 'scripts', 'shoot.mjs')), `脚本路径不是 ui-design/scripts/shoot.mjs：${scriptPath}`)
    assert(existsSync(scriptPath), `解析到的截图脚本不存在：${scriptPath}`)
    assertIncludes(result.text, '存在：是', '/ui-shot 无参数')
  })

  await check('/ui-shot help / --help 同样只打印用法', async () => {
    for (const argument of ['help', '--help', '-h']) {
      const result = await invoke(main_.registry, 'ui-shot', argument)
      assertSame(result.kind, 'success', `/ui-shot ${argument} kind`)
      assertIncludes(result.text, '用法：', `/ui-shot ${argument}`)
      assert(!result.text.includes('状态：'), `/ui-shot ${argument} 产出了运行报告`)
    }
  })

  // ── /ui-shot 传参分支：验透传与报告拼装，一次 spawn 都不发生 ────────────
  //
  // 为什么选这种方式（而不是 monkey-patch spawn）：
  //   * lib/index.js 用的是 `import { spawn } from 'node:child_process'`。ESM 命名导入绑定到
  //     模块命名空间，进程内既改不了、也换不掉；去改 `createRequire(...)('node:child_process').spawn`
  //     碰的又是另一个对象，模块内那条绑定不会被影响 —— 桩不掉；
  //   * 拿一个「会立刻失败的假脚本路径」确实能证明失败被收成 kind:'error'，但它会真起一个
  //     node 子进程（违反「不真 spawn」），而且只测到失败收口，测不到参数拼装；
  //   * 所以改用 runShot() 自己的 **pre-spawn 取消分支**：传一个 `aborted === true` 的假
  //     AbortSignal，runShot 在 `spawn()` 之前就 settle({cancelled:true})，随后照常走
  //     shotReport()。这样 tokenize → 原样透传 → --out 解析 → 报告拼装整条路径都被执行，
  //     而子进程数为 0（耗时也断言在 2s 内，任何真 spawn 都过不了这条）。
  //
  // 这个分支**没有**验证到的（刻意的，别把它读成覆盖）：
  //   * shoot.mjs 真的被调用、Chromium 真的起来、参数被脚本自己消费；
  //   * 真实产物落盘与「最近产物」列表、180s 超时终止、退出码 → success/error 的映射。
  //   这三类只能靠真跑 /ui-shot 取证，进程内测试给不了。
  await check('/ui-shot <页面> --size desktop + 已取消信号：参数原样透传、报告拼装、未 spawn', async () => {
    const startedAt = Date.now()
    const result = await invoke(main_.registry, 'ui-shot', 'index.html --size desktop', { signal: cancelledSignal() })
    const elapsed = Date.now() - startedAt
    // 取消 ⇒ run.ok = false ⇒ kind:'error'（这是 lib/index.js 的现状语义，不是理想语义，按实断言）
    assertSame(result.kind, 'error', '/ui-shot 传参（已取消）kind')
    const lines = result.text.split('\n')
    assertSame(lines[0], '/ui-shot index.html --size desktop', '/ui-shot 传参（已取消）回显首行（参数拼装）')
    assertIncludes(result.text, '状态：已取消（收到中断信号，子进程已杀）', '/ui-shot 传参（已取消）状态行')
    assert(
      !result.text.includes('启动失败'),
      `/ui-shot 传参（已取消）不该有启动失败：${clip(result.text)}`,
    )
    assertIncludes(result.text, `工作目录：${ROOT}`, '/ui-shot 传参（已取消）工作目录（取自 invocation.agent.session.header.cwd）')
    assertIncludes(result.text, `输出目录：${join(ROOT, 'shots')}`, '/ui-shot 传参（已取消）默认输出目录回退 <cwd>/shots')
    assertIncludes(result.text, 'stdout：（空）', '/ui-shot 传参（已取消）stdout 应为空')
    assert(elapsed < 2000, `/ui-shot 传参耗时 ${elapsed}ms，疑似真的起了子进程`)
  })

  await check('/ui-shot --out 带引号：引号内空格算一个 token，输出目录按会话工作区解析', async () => {
    for (const raw of ['index.html --out "my shots/login"', "index.html --out 'my shots/login'"]) {
      const result = await invoke(main_.registry, 'ui-shot', raw, { signal: cancelledSignal() })
      assertIncludes(result.text, `输出目录：${join(ROOT, 'my shots', 'login')}`, `/ui-shot ${raw} 输出目录`)
      // 引号若被吞，--out 只会吃到 "my"，输出目录会退化成 <cwd>/my —— 显式排掉这个假通过
      assert(
        !result.text.includes(`输出目录：${join(ROOT, 'my')}\n`),
        `/ui-shot ${raw} 引号被吞成了两个 token：${clip(result.text)}`,
      )
    }
  })

  await check('/ui-shot help <页面>：不当作「要看用法」，仍按参数透传', async () => {
    const result = await invoke(main_.registry, 'ui-shot', 'help index.html', { signal: cancelledSignal() })
    assertSame(result.kind, 'error', '/ui-shot help index.html kind')
    assertIncludes(result.text, '/ui-shot help index.html', '/ui-shot help index.html 回显')
    assert(
      !result.text.includes('可用视口（--size）：'),
      `带页面时不该打印用法（args.length > 1 应透传）：${clip(result.text)}`,
    )
  })

  await check('/ui-shot <页面> 且脚本不存在：error「找不到截图脚本」+ 不 spawn、不抛', async () => {
    const missingCtx = makeCtx()
    const missingScript = join(ROOT, '__no_such_dir__', 'shoot.mjs')
    entry.apply(missingCtx.ctx, { scriptsPath: missingScript })
    const startedAt = Date.now()
    const result = await invoke(missingCtx.registry, 'ui-shot', 'index.html --size desktop')
    const elapsed = Date.now() - startedAt
    assertSame(result.kind, 'error', '/ui-shot 脚本不存在 kind')
    assertIncludes(result.text, `找不到截图脚本：${missingScript}`, '/ui-shot 脚本不存在 文案')
    assertIncludes(result.text, 'scriptsPath', '/ui-shot 脚本不存在 应给出补救办法')
    assert(!result.text.includes('状态：'), `/ui-shot 脚本不存在 却产出了运行报告：${clip(result.text)}`)
    assert(elapsed < 2000, `/ui-shot 脚本不存在耗时 ${elapsed}ms，疑似真的起了子进程`)
  })

  // ── guarded：handler 内的异常收成 kind:'error'，不 reject ──────────────
  await check('handler 抛错时 guarded 返回 kind=error（不 reject 到注册表）', async () => {
    const evil = {
      get rawInput() {
        throw new Error('rawInput getter 炸了（测试桩）')
      },
      signal: undefined,
    }
    const definition = main_.registry.get('ui-craft')
    const result = await definition.handler(evil)
    assertSame(result.kind, 'error', 'guarded 结果的 kind')
    assertIncludes(result.text, '命令执行失败', 'guarded 结果文本')
    assertIncludes(result.text, 'rawInput getter 炸了', 'guarded 结果文本')
  })

  // ── 4. Config 的 ~standard 校验 ───────────────────────────────────────
  const validate = entry.Config?.['~standard']?.validate
  await check('Config 暴露 ~standard.validate（version 1 + vendor）', () => {
    assert(entry.Config && typeof entry.Config === 'object', 'Config 不是对象')
    const standard = entry.Config['~standard']
    assert(standard && typeof standard === 'object', 'Config["~standard"] 不是对象')
    assertSame(standard.version, 1, '~standard.version')
    assertSame(standard.vendor, 'ui-studio-skill-dsh', '~standard.vendor')
    assertSame(typeof validate, 'function', '~standard.validate')
  })

  await check('空配置 / 非对象 → 一致退回 { baseUrl: "", scriptsPath: "" }', () => {
    const defaults = { baseUrl: '', scriptsPath: '' }
    for (const input of [undefined, null, {}, [], 'not-an-object', 42, true]) {
      const result = validate(input)
      assertSame(result?.value, defaults, `validate(${JSON.stringify(input)})`)
      assert(!('issues' in result), `validate(${JSON.stringify(input)}) 不该报 issues`)
    }
  })

  await check('坏类型（数字 / 对象 / 数组）→ 该字段退回空串，不抛', () => {
    const result = validate({ baseUrl: 42, scriptsPath: { nope: true } })
    assertSame(result.value, { baseUrl: '', scriptsPath: '' }, '坏类型校验结果')
    const arrayField = validate({ baseUrl: ['x'], scriptsPath: ['y'] })
    assertSame(arrayField.value, { baseUrl: '', scriptsPath: '' }, '数组类型校验结果')
  })

  await check('字符串字段去首尾空白，但原样保留（不校验存在性）', () => {
    const result = validate({ baseUrl: '  file:///tmp/profile/  ', scriptsPath: '  C:\\tmp\\shoot.mjs  ' })
    assertSame(result.value, { baseUrl: 'file:///tmp/profile/', scriptsPath: 'C:\\tmp\\shoot.mjs' }, 'trim 结果')
  })

  await check('apply 收到坏配置：不抛且照样注册 3 个命令', () => {
    const bad = makeCtx()
    entry.apply(bad.ctx, { baseUrl: 12345, scriptsPath: 67890 })
    assertSame([...bad.registry.keys()].sort(), [...EXPECTED_COMMANDS].sort(), '坏配置下的注册命令名')
    assertSame(bad.warnings.length, 0, '坏配置不该产生 warning')
  })

  await check('apply 收到不存在的 scriptsPath：不抛，craft 按安装身份回退，shot 报「存在：否」', async () => {
    const missing = join(ROOT, '__no_such_dir__', 'shoot.mjs')
    const patched = makeCtx()
    entry.apply(patched.ctx, { scriptsPath: missing })
    assertSame([...patched.registry.keys()].sort(), [...EXPECTED_COMMANDS].sort(), '非存在 scriptsPath 下的注册命令名')

    const craft = await invoke(patched.registry, 'ui-craft', 'color')
    assertSame(craft.kind, 'success', '/ui-craft color（坏 scriptsPath）kind')
    const file = craft.text.split('\n')[1]
    assert(existsSync(file), `回退后指向的规则文件不存在：${file}`)
    assert(file.endsWith(join('ui-craft', 'references', 'color.md')), `回退路径不对：${file}`)

    const shot = await invoke(patched.registry, 'ui-shot', '')
    assertSame(shot.kind, 'success', '/ui-shot 无参数（坏 scriptsPath）kind')
    assertIncludes(shot.text, missing, '/ui-shot 用法里应回报配置的脚本路径')
    assertIncludes(shot.text, '存在：否', '/ui-shot 应标出脚本不存在')
  })

  // ── 5. cordis.patch.yml 结构自检（文本断言，不引 js-yaml）──────────────
  await check('cordis.patch.yml 存在且没有 tab 缩进', () => {
    assert(existsSync(PATCH_FILE), `缺文件：${PATCH_FILE}`)
    const text = readFileSync(PATCH_FILE, 'utf8')
    assert(!/\t/.test(text), 'YAML 里出现 tab 缩进')
    assert(text.includes('- insert:'), '缺 - insert: 行')
  })

  await check('YAML 顶层是数组（首个内容行是 "- "，且顶层只有 1 项）', () => {
    const contentLines = readFileSync(PATCH_FILE, 'utf8')
      .replace(/\r\n/g, '\n')
      .split('\n')
      .filter((line) => line.trim() && !line.trimStart().startsWith('#'))
    assert(contentLines.length > 0, 'YAML 只有注释')
    assert(contentLines[0].startsWith('- '), `首个内容行不是 "- " 开头：${JSON.stringify(contentLines[0])}`)
    const topLevelItems = contentLines.filter((line) => /^-\s/.test(line))
    assertSame(topLevelItems.length, 1, '顶层数组项数')
    for (const line of contentLines) {
      assert(/^\s*-\s/.test(line) || /^\s/.test(line), `不是合法的 YAML 行：${JSON.stringify(line)}`)
    }
  })

  await check('- insert 下正好两条 insert 行，且 id 互不相同', () => {
    const lines = readFileSync(PATCH_FILE, 'utf8').replace(/\r\n/g, '\n').split('\n')
    const insertRows = lines.filter((line) => /^\s{4}-\s+id:\s*\S/.test(line))
    assertSame(insertRows.length, 2, 'insert 行数')
    const ids = insertRows.map((line) => line.replace(/^\s*-\s+id:\s*/, '').trim())
    assertSame(ids.sort(), ['ui-studio-commands', 'ui-studio-skill-filesystem'], 'insert 行的 id')
    assert(new Set(ids).size === ids.length, `id 有重复：${ids.join(', ')}`)
  })

  await check('两条 insert 的 name 分别是 skill-filesystem 供应商与本包', () => {
    const text = readFileSync(PATCH_FILE, 'utf8')
    assertIncludes(text, "name: '@deepseek-ai/dsh-skill-filesystem'", 'patch 文本')
    assertIncludes(text, 'name: ui-studio-skill-dsh', 'patch 文本')
    assertIncludes(text, 'providerName: ui-studio-plugin', 'patch 文本')
  })

  await check('bundledSkillDir 的 !!js 表达式按安装身份解析本包 skills/ 目录', () => {
    const text = readFileSync(PATCH_FILE, 'utf8')
    const line = text
      .split('\n')
      .find((item) => item.trimStart().startsWith('bundledSkillDir:'))
    assert(line, '缺 bundledSkillDir 行')
    assertIncludes(line, '!!js', 'bundledSkillDir 行')
    assertIncludes(line, 'baseUrl', 'bundledSkillDir 行（必须锚在 Loader baseUrl 上）')
    assertIncludes(line, 'createRequire(baseUrl)', 'bundledSkillDir 行')
    assertIncludes(line, "'ui-studio-skill-dsh/package.json'", 'bundledSkillDir 行（按包身份解析）')
    assertIncludes(line, "'skills'", 'bundledSkillDir 行（必须指向 skills 目录）')
    assertIncludes(line, 'node:path', 'bundledSkillDir 行')
    assert(!line.includes('process.cwd()'), 'bundledSkillDir 不能用 process.cwd() 当锚点')
  })

  await check('命令行 config 的 baseUrl / scriptsPath 是空串（走默认锚点）', () => {
    const text = readFileSync(PATCH_FILE, 'utf8')
    assertLines(text, ["        baseUrl: ''", "        scriptsPath: ''"], 'patch 文本')
  })

  await check('package.json 的 dsh.bundle.patch 指向这份 cordis.patch.yml', () => {
    const manifest = JSON.parse(readFileSync(PACKAGE_FILE, 'utf8'))
    assertSame(manifest.name, 'ui-studio-skill-dsh', 'package.json name')
    assertSame(manifest.type, 'module', 'package.json type')
    assertSame(manifest.dsh?.bundle?.patch, './cordis.patch.yml', 'package.json dsh.bundle.patch')
    assert(existsSync(join(ROOT, manifest.dsh.bundle.patch)), 'dsh.bundle.patch 指向的文件不存在')
    assertSame(manifest.exports?.['./package.json'], './package.json', 'package.json exports["./package.json"]（createRequire 自引用要用）')
  })
}

await main()

if (failures.length) {
  console.log('')
  console.log('失败明细：')
  for (const failure of failures) console.log(`  - ${failure}`)
  console.log('')
  console.log(`HOST-LOAD FAIL · PASS ${pass} / FAIL ${failures.length}`)
  process.exitCode = 1
} else {
  console.log('')
  console.log(`HOST-LOAD PASS · PASS ${pass} / FAIL 0`)
}
