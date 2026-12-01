#!/usr/bin/env node
// 审计规则负例回归 —— 锁死 dsh-engineering-audit 里「从没验过会不会报」的 7 条规则。
//
// 判据来源：<audit 包>/rules/default.yml（每条都已按原文核对，不是猜的）
//   no-eval                       high    `\beval\s*\(`，include 8 个代码扩展名（无 .md）
//   child-process-string-command  high    `exec('字面量' + ...)` 拼接形态，include js/cjs/mjs/ts
//   tls-verification-disabled     high    NODE_TLS_REJECT_UNAUTHORIZED = 0 / strict-ssl = false / rejectUnauthorized: false
//   npmrc-auth-token              high    `.npmrc` 里 _authToken=真令牌（值必须是令牌字符集，`${...}` 放行）
//   yarnrc-auth-token             high    `.yarnrc.yml` 里 npmAuthToken: 真令牌
//   private-key-block             high    PEM 私钥块，exclude **/*.md 等文档面
//   leftover-debugger             medium  `^\s*debugger\s*;?\s*$`（独占一行）
//
// 用法：
//   node tests/audit-rules.mjs
//   node tests/audit-rules.mjs --break no-eval     反例自检：把该条 fixture 写坏，必须变红
//   AUDIT_BIN=<audit.mjs 绝对路径> node tests/audit-rules.mjs
//
// 做法：每条规则一个临时子目录（os.tmpdir()），只放它自己的最小 fixture，跑真实 CLI
// （--format json --no-deps），断言：
//   1) 该 ruleId 出现在 findings 里，且 severity 与 rules/default.yml 一致；
//   2) 目录里的正对照探针 canary/todo.md（leftover-todo · low）必须被报出来 ——
//      探针不出现说明这次扫描压根没覆盖到该目录，用例不作结论（也不算通过）。
//      这样「没扫到」不会被当成「规则没报」；
//   3) 除「被测规则 + 探针」外不得出现别的 ruleId（fixture 噪音会把断言变成假绿）；
//   4) 规则 include/exclude 收窄的地方另放一份 .md 反例，必须不被报。
//
// 注意：审计 CLI 必须用真实绝对路径。走 profile 的 junction 会 exit 0 且零输出，
// 看着像通过其实没跑（2026-11 实测）。
//
// 退出码：0 全绿（或 CLI 缺席而 SKIP）/ 1 有用例失败 / 2 用法错误。
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

/** 审计 CLI 真实路径（junction 会假通过，所以写死；可用 AUDIT_BIN 覆盖）。 */
const DEFAULT_AUDIT_BIN =
  'D:\\deepseek-workspace\\04_项目工程\\App与插件工程\\engineering-audit-plugin-build\\dsh-engineering-audit\\bin\\audit.mjs'
const AUDIT_BIN = process.env.AUDIT_BIN ?? DEFAULT_AUDIT_BIN

/** 每组 fixture 都放的扫描探针：leftover-todo 无 include 限制，任何文件都会被扫。 */
const CANARY_REL = 'canary/todo.md'
const CANARY_BODY = 'TODO 扫描探针：这条必须被 leftover-todo 报出来，否则说明这次扫描没跑到本目录\n'
const CANARY_RULE = 'leftover-todo'

// ---------------------------------------------------------------------------
// 用例表
//   file/body        负例 fixture：必须被 testCase.rule 报出来
//   brokenBody       反例 mode（--break <id>）用的写法：必须不被报 → 该用例变红
//   docFile/docBody  同名规则的 include/exclude 文档反例：不得出现在 findings 里
//   why              判据出处（rules/default.yml 行号 + 关键 pattern 片段）
// ---------------------------------------------------------------------------
const CASES = [
  {
    id: 'no-eval',
    rule: 'no-eval',
    severity: 'high',
    file: 'app.mjs',
    body: 'const total = eval("1+1")\nconsole.log(total)\n',
    brokenBody: 'const total = evalX("1+1")\nconsole.log(total)\n',
    docFile: 'notes.md',
    docBody: '反模式示例（不执行）：eval("1+1") 在文档里只是引用\n',
    why: 'default.yml:70 `\\beval\\s*\\(`；include 8 个代码扩展名 + 无 .md',
  },
  {
    id: 'child-process-string-command',
    rule: 'child-process-string-command',
    severity: 'high',
    file: 'run.mjs',
    body:
      "const { exec } = require('node:child_process')\n" +
      "const dir = process.argv[2]\nexec('ls ' + dir)\n",
    // 纯字面量、无拼接：不是该规则要抓的形态（规则注释：arg-array 与字面量放行）
    brokenBody: "const { exec } = require('node:child_process')\nexec('ls -la')\n",
    why: 'default.yml:94 `\\b(?:exec|execSync)\\s*\\(\\s*[`\'"][^`\'"\\n]*[`\'"]\\s*\\+`',
  },
  {
    id: 'tls-verification-disabled',
    rule: 'tls-verification-disabled',
    severity: 'high',
    file: 'https-client.mjs',
    body: "process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'\n",
    brokenBody: "process.env.NODE_TLS_REJECT_UNAUTHORIZED = '1'\n",
    why: 'default.yml:188 变量名可出现在行中间；`[:=]` 覆盖 env 与 compose；flags i',
  },
  {
    id: 'npmrc-auth-token',
    rule: 'npmrc-auth-token',
    severity: 'high',
    file: '.npmrc',
    body: '//registry.npmjs.org/:_authToken=npm_AbCdEf123456\n',
    // 插值是安全写法（规则注释明写「插值/模板自动放行」）→ 必须不报
    brokenBody: '//registry.npmjs.org/:_authToken=${NPM_TOKEN}\n',
    why: 'default.yml:141 值必须是令牌字符集 `[A-Za-z0-9+/=_.@:!%#~-]{8,}`，`$` 不在集合内',
  },
  {
    id: 'yarnrc-auth-token',
    rule: 'yarnrc-auth-token',
    severity: 'high',
    file: '.yarnrc.yml',
    body: 'npmRegistryServer: "https://registry.npmjs.org"\nnpmAuthToken: abcdefgh1234\n',
    brokenBody: 'npmRegistryServer: "https://registry.npmjs.org"\nnpmAuthToken: ${YARN_NPM_TOKEN}\n',
    why: 'default.yml:154 冒号分隔的 npmAuthToken；include 仅 `.yarnrc.yml` / `**/.yarnrc.yml`',
  },
  {
    id: 'private-key-block',
    rule: 'private-key-block',
    severity: 'high',
    file: 'id_rsa.txt',
    body: '-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA0fakefakefake\n-----END RSA PRIVATE KEY-----\n',
    brokenBody: '-----BEGIN PUBLIC KEY-----\nMIIBfakefakefake\n-----END PUBLIC KEY-----\n',
    docFile: 'readme.md',
    docBody: '文档里的 PEM armor 引用：\n-----BEGIN RSA PRIVATE KEY-----\nMIIEfakefakefake\n-----END RSA PRIVATE KEY-----\n',
    why: 'default.yml:168 全扫 + exclude `**/*.md`；无扩展名白名单（故意覆盖 id_rsa/粘进 .txt 的内容）',
  },
  {
    id: 'leftover-debugger',
    rule: 'leftover-debugger',
    severity: 'medium',
    file: 'worker.mjs',
    body: 'function work(x) {\n  debugger;\n  return x + 1\n}\nconsole.log(work(1))\n',
    // `debugger` 只作为标识符的一部分出现：独占一行才报
    brokenBody: 'function work(debuggerName) {\n  return debuggerName + 1\n}\nconsole.log(work(1))\n',
    why: 'default.yml:208 `^\\s*debugger\\s*;?\\s*$`；include js/cjs/mjs/ts；severity medium',
  },
]

/** 统一斜杠，Windows 上 findings.file 用的是 `/`，但别赌。 */
const norm = (path) => String(path ?? '').replace(/\\/g, '/')

/** 写文本文件（自动建父目录）。 */
function writeText(filePath, text) {
  mkdirSync(dirname(filePath), { recursive: true })
  writeFileSync(filePath, text, 'utf8')
}

/** 跑一次真实审计 CLI，返回解析后的 JSON。 */
function runAudit(dir) {
  const result = spawnSync(
    process.execPath,
    [AUDIT_BIN, '--path', dir, '--format', 'json', '--no-deps'],
    { encoding: 'utf8', timeout: 120_000, maxBuffer: 32 * 1024 * 1024 },
  )
  if (result.error) throw new Error(`audit.mjs 启动失败：${result.error.message}`)
  const stdout = result.stdout ?? ''
  if (result.status !== 0 && result.status !== 1) {
    const detail = [stdout, result.stderr].filter(Boolean).join('\n').trim()
    throw new Error(`audit.mjs 退出码 ${result.status}（期望 0/1）\n${detail.slice(0, 800)}`)
  }
  if (stdout.trim() === '') {
    // junction 假通过的典型症状：exit 0 + 零输出
    throw new Error(`audit.mjs 零输出（exit ${result.status}），多半是走了 junction；请用真实绝对路径`)
  }
  let parsed
  try {
    parsed = JSON.parse(stdout)
  } catch (error) {
    throw new Error(`stdout 不是合法 JSON（${error.message}）\n${stdout.slice(0, 400)}`)
  }
  if (!Array.isArray(parsed.findings)) throw new Error('JSON 里没有 findings 数组（CLI 契约变了？）')
  return parsed
}

/** `--break <ruleId>` 反例模式。 */
function parseArgs(argv) {
  const options = { breakId: null }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--break') {
      options.breakId = argv[i + 1] ?? ''
      i += 1
    } else if (arg.startsWith('--break=')) {
      options.breakId = arg.slice('--break='.length)
    } else {
      console.error(`未知参数：${arg}`)
      console.error('用法：node tests/audit-rules.mjs [--break <ruleId>]')
      process.exit(2)
    }
  }
  if (options.breakId !== null && !CASES.some((testCase) => testCase.id === options.breakId)) {
    console.error(`--break 的值不认识：${options.breakId}`)
    console.error(`可选：${CASES.map((testCase) => testCase.id).join(' / ')}`)
    process.exit(2)
  }
  return options
}

const options = parseArgs(process.argv.slice(2))

if (!existsSync(AUDIT_BIN)) {
  console.log('============================================================')
  console.log('⚠️  SKIP：没找到审计 CLI，跳过 7 条规则的负例回归')
  console.log(`    期望路径：${AUDIT_BIN}`)
  console.log('    本仓不因为外部包被移走就变红；装上 dsh-engineering-audit，')
  console.log('    或用 AUDIT_BIN=<audit.mjs 绝对路径> 指定后重跑。')
  console.log('============================================================')
  console.log('AUDIT-RULES SKIP · PASS 0 / FAIL 0')
  process.exit(0)
}

const root = mkdtempSync(join(tmpdir(), 'ui-audit-rules-'))
console.log(`审计规则负例回归 · CLI: ${AUDIT_BIN}`)
console.log(`临时目录：${root}`)
console.log(
  `规则：${CASES.length} 条 · 反例模式：${options.breakId ? `--break ${options.breakId}（该条必须变红）` : '关'}`,
)
console.log(`每组都带正对照探针：${CANARY_REL}（${CANARY_RULE}，必须被报出来）\n`)

let pass = 0
let fail = 0
const problemsOf = (testCase, run, findings) => {
  const problems = []
  const targets = findings.filter((finding) => finding.ruleId === testCase.rule)
  const canary = findings.find(
    (finding) => finding.ruleId === CANARY_RULE && norm(finding.file).includes('canary/todo.md'),
  )
  const unexpected = findings.filter(
    (finding) => finding.ruleId !== testCase.rule && finding.ruleId !== CANARY_RULE,
  )
  const docHits = testCase.docFile
    ? findings.filter((finding) => norm(finding.file) === norm(testCase.docFile))
    : []

  if (!canary) {
    problems.push(
      `探针没出现：${CANARY_REL} 没有被 ${CANARY_RULE} 报出来，这次扫描没覆盖到本目录，本用例不作结论`,
    )
  }
  if (targets.length === 0) {
    problems.push(`漏报：${testCase.file} 里的负例没有被 ${testCase.rule} 报出来`)
  } else {
    const actual = [...new Set(targets.map((finding) => finding.severity))]
    if (actual.length !== 1 || actual[0] !== testCase.severity) {
      problems.push(
        `严重度不符：实测 ${actual.join('/')}，rules/default.yml 里是 ${testCase.severity}`,
      )
    }
    const all = run.severityAll ?? {}
    if ((all[testCase.severity] ?? 0) < targets.length) {
      problems.push(
        `severityAll 与 findings 不一致：severityAll.${testCase.severity} = ${all[testCase.severity] ?? '缺失'}，但该规则报了 ${targets.length} 条`,
      )
    }
  }
  for (const finding of unexpected) {
    problems.push(
      `fixture 噪音：意外报出 ${finding.ruleId}（${norm(finding.file)}:${finding.line}）—— fixture 不最小，断言不可信`,
    )
  }
  for (const finding of docHits) {
    problems.push(
      `误报：${finding.ruleId} 报了 ${testCase.docFile}，但该规则的 include/exclude 排除文档面（${norm(finding.file)}:${finding.line}）`,
    )
  }
  return problems
}

try {
  for (const testCase of CASES) {
    const broken = options.breakId === testCase.id
    const caseDir = join(root, testCase.id)
    writeText(join(caseDir, testCase.file), broken ? testCase.brokenBody : testCase.body)
    if (testCase.docFile) writeText(join(caseDir, testCase.docFile), testCase.docBody)
    writeText(join(caseDir, CANARY_REL), CANARY_BODY)

    const problems = []
    let observed = '无'
    try {
      const run = runAudit(caseDir)
      const findings = run.findings.filter((finding) => typeof finding?.ruleId === 'string')
      observed =
        findings.length === 0
          ? '无'
          : findings
              .map(
                (finding) => `${finding.ruleId}(${finding.severity}) ${norm(finding.file)}:${finding.line}`,
              )
              .join(' · ')
      problems.push(...problemsOf(testCase, run, findings))
    } catch (error) {
      problems.push(error.message)
    }

    const ok = problems.length === 0
    console.log(`${ok ? '✓' : '✗'} [${testCase.id}] ${testCase.rule} · 期望 severity ${testCase.severity}`)
    console.log(`    实测：${observed}`)
    console.log(
      `    判定：${ok ? 'PASS' : 'FAIL'}${broken ? '（反例模式：该条本应 FAIL）' : ''} · fixture ${testCase.file}${testCase.docFile ? ` + 文档反例 ${testCase.docFile}` : ''}`,
    )
    console.log(`    依据：${testCase.why}`)
    for (const problem of problems) console.log(`    ✗ ${problem}`)
    console.log('')

    if (ok) pass += 1
    else fail += 1
  }
} finally {
  rmSync(root, { recursive: true, force: true })
  console.log(`临时目录清理：${root} → ${existsSync(root) ? '仍存在（删除失败）' : '已删除'}`)
}

if (options.breakId) {
  // 反例模式的判据是「被写坏的那一条必须变红」，所以此刻的期望恰好是 1 FAIL。
  console.log(
    `反例自检：--break ${options.breakId} → ${fail === 1 && pass === CASES.length - 1 ? '符合预期（1 红 6 绿）' : `不符合预期（PASS ${pass} / FAIL ${fail}，期望 PASS ${CASES.length - 1} / FAIL 1）`}`,
  )
  console.log('AUDIT-RULES BREAK · PASS ' + pass + ' / FAIL ' + fail)
  process.exit(fail === 1 && pass === CASES.length - 1 ? 0 : 1)
}

console.log(`AUDIT-RULES ${fail === 0 ? 'PASS' : 'FAIL'} · PASS ${pass} / FAIL ${fail}`)
process.exit(fail === 0 ? 0 : 1)
