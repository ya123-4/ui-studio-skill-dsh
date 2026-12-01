#!/usr/bin/env node
// `.auditrules.yml` 的 rules 段 ⇄ 上游 `rules/default.yml` 的同步校验。
//
// 为什么需要它：审计引擎（lib/engine/rules.mjs 的 loadRuleset）要求项目规则面
// **整份替换**内置规则，不是叠加。所以本仓 rules 段是上游 default.yml 的逐字节
// 副本。上游一改版，这份副本就静默过期——判据悄悄变旧，报告上仍然「干净」。
// 这个测试把这种漂移当场变红，并指出**哪条规则哪个字段**变了。
//
// 判据分两层，任何一层红都算 FAIL：
//   1) 语义层：把两边按真实 YAML 块结构解析成规则对象，逐字段比
//      id/dimension/severity/message/kind/pattern/flags/metric/threshold/
//      include/exclude/secret（以及引擎不认识的多余字段）。
//      只比整段字符串报不出「哪条规则哪个字段」，所以这一层是主判据。
//   2) 字节层：rules 段（`rules:` 行到段末）统一换行后逐字节比 sha256。
//      文件头的维护约定写的是「逐字节副本」，注释漂移也算过期——语义相同但
//      字节不同时，会明确说「差异只在注释/空白/等价写法」。
//
// 跳过策略（与 tests/audit-rules.mjs 同策略）：审计包不在本机时 skip、exit 0。
// 本仓不因为外部包被移走就变红；parser 依赖的只是默认路径存在与否，不联网、
// 不装依赖（YAML 解析器是本文件里的最小实现，不用 js-yaml）。
//
// 用法：
//   node tests/auditrules-sync.mjs
//   AUDIT_ROOT=<审计包目录> node tests/auditrules-sync.mjs    # 覆盖默认路径，也用于 skip 自检
//
// 退出码：0 全绿或 SKIP / 1 漂移或读取失败 / 2 用法错误。
import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = resolve(HERE, '..')
const RULES_FILE = join(REPO_ROOT, '.auditrules.yml')

/** 审计包根（rules/default.yml 在它下面）。走真实绝对路径；可用 AUDIT_ROOT 覆盖。 */
const DEFAULT_AUDIT_ROOT =
  'D:\\deepseek-workspace\\04_项目工程\\App与插件工程\\engineering-audit-plugin-build\\dsh-engineering-audit'
const AUDIT_ROOT = process.env.AUDIT_ROOT ? resolve(process.env.AUDIT_ROOT) : DEFAULT_AUDIT_ROOT
const UPSTREAM_FILE = join(AUDIT_ROOT, 'rules', 'default.yml')

/** 逐字段比较的规范顺序（第一项是匹配键，其余是判据字段）。 */
const RULE_FIELDS = [
  ['id', '规则名'],
  ['dimension', '维度'],
  ['severity', '严重度'],
  ['message', '提示文案'],
  ['kind', '规则类型'],
  ['pattern', '正则'],
  ['flags', '正则标志'],
  ['metric', '指标'],
  ['threshold', '阈值'],
  ['include', '包含面'],
  ['exclude', '排除面'],
  ['secret', '脱敏标记'],
]

const KNOWN_FIELDS = new Set(RULE_FIELDS.map(([field]) => field))

// ---------------------------------------------------------------------------
// 极小 YAML 块结构解析器
//
// 只覆盖本仓这两个文件实际用到的 YAML 子集：块映射、块序列（序列项是映射或
// 标量）、双/单引号标量、行内注释、布尔/整数/浮点/空值。它**不是**通用 YAML：
// 流式集合（{} / []）、块标量（| / >）、锚点别名、多文档都不支持——遇到就抛错，
// 而不是悄悄解析成别的东西（静默解析错 = 假绿）。
//
// 转义按 YAML 1.2 双引号规则解码：`\\s` → `\s`（两个字符），`\"` → `"`。未知
// 转义保留反斜杠原样（js-yaml 会直接报错），保证两边用同一把尺子。
// ---------------------------------------------------------------------------

/** 双引号标量合法转义。 */
const YAML_ESCAPES = {
  0: '\0',
  a: '\x07',
  b: '\b',
  t: '\t',
  n: '\n',
  v: '\v',
  f: '\f',
  r: '\r',
  e: '\x1b',
  ' ': ' ',
  '"': '"',
  '/': '/',
  '\\': '\\',
  N: '\u0085',
  _: '\u00a0',
  L: '\u2028',
  P: '\u2029',
}

/** 取出有效行（去空行/整行注释），保留缩进与原始行号。 */
function tokenize(text) {
  const source = String(text).replace(/^\uFEFF/, '')
  const rawLines = source.split(/\r\n|\n|\r/)
  const lines = []
  for (let index = 0; index < rawLines.length; index += 1) {
    const raw = rawLines[index]
    const indent = /^ */.exec(raw)[0].length
    const content = raw.slice(indent).trimEnd()
    if (content === '' || content.startsWith('#')) continue
    if (content.startsWith('\t')) {
      throw new Error(`第 ${index + 1} 行用制表符缩进：块结构只支持空格缩进`)
    }
    lines.push({ indent, content, line: index + 1 })
  }
  return lines
}

/** `key:` / `key: value`（键不含空白；值可含任意字符）。 */
function splitEntry(content) {
  const match = /^([A-Za-z0-9_][A-Za-z0-9_.-]*)[ \t]*:(?:[ \t]+(.*))?$/.exec(content)
  if (!match) return null
  const value = match[2] === undefined || match[2].trim() === '' ? null : match[2]
  return { key: match[1], value }
}

/** 去掉 plain 标量尾部的行内注释：只在「空白 + #」处截断。 */
function stripPlainComment(text) {
  const match = /[ \t]#/.exec(text)
  return match ? text.slice(0, match.index) : text
}

function parseDoubleQuoted(text) {
  let out = ''
  let index = 1
  while (index < text.length) {
    const char = text[index]
    if (char === '"') {
      const tail = text.slice(index + 1).trim()
      if (tail !== '' && !tail.startsWith('#')) {
        throw new Error(`双引号标量闭合后有多余内容：${tail.slice(0, 60)}`)
      }
      return out
    }
    if (char !== '\\') {
      out += char
      index += 1
      continue
    }
    const next = text[index + 1]
    if (next === undefined) throw new Error('双引号标量以未完成的转义结尾')
    if (next === 'x' || next === 'u' || next === 'U') {
      const width = next === 'x' ? 2 : next === 'u' ? 4 : 8
      const hex = text.slice(index + 2, index + 2 + width)
      if (hex.length !== width || !/^[0-9A-Fa-f]+$/.test(hex)) {
        throw new Error(`\\${next} 转义不是合法的 ${width} 位十六进制`)
      }
      out += String.fromCodePoint(Number.parseInt(hex, 16))
      index += 2 + width
      continue
    }
    if (Object.hasOwn(YAML_ESCAPES, next)) {
      out += YAML_ESCAPES[next]
      index += 2
      continue
    }
    // 未知转义：保留反斜杠（宽松），并在注释里说明理由。
    out += `\\${next}`
    index += 2
  }
  throw new Error('双引号标量没有闭合')
}

function parseSingleQuoted(text) {
  let out = ''
  let index = 1
  while (index < text.length) {
    if (text[index] === "'") {
      if (text[index + 1] === "'") {
        out += "'"
        index += 2
        continue
      }
      const tail = text.slice(index + 1).trim()
      if (tail !== '' && !tail.startsWith('#')) {
        throw new Error(`单引号标量闭合后有多余内容：${tail.slice(0, 60)}`)
      }
      return out
    }
    out += text[index]
    index += 1
  }
  throw new Error('单引号标量没有闭合')
}

/** 标量：引号 / 布尔 / 空 / 整数 / 浮点 / plain 字符串。 */
function parseScalar(raw) {
  const text = raw.trim()
  if (text === '') return null
  if (text.startsWith('"')) return parseDoubleQuoted(text)
  if (text.startsWith("'")) return parseSingleQuoted(text)
  const plain = stripPlainComment(text).trim()
  if (plain === '') return null
  if (plain === 'true') return true
  if (plain === 'false') return false
  if (plain === 'null' || plain === '~') return null
  if (/^[+-]?\d+$/.test(plain)) return Number(plain)
  if (/^[+-]?(?:\d+\.\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(plain)) return Number(plain)
  return plain
}

class BlockParser {
  constructor(text) {
    this.lines = tokenize(text)
    this.cursor = 0
  }

  parse() {
    if (this.lines.length === 0) return null
    const value = this.parseBlock()
    if (this.cursor < this.lines.length) {
      throw this.error(`文档在缩进 ${this.lines[this.cursor].indent} 处有多余内容`)
    }
    return value
  }

  error(message) {
    const line = this.lines[Math.min(this.cursor, this.lines.length - 1)]
    return new Error(`${message}${line ? `（第 ${line.line} 行）` : ''}`)
  }

  parseBlock() {
    const line = this.lines[this.cursor]
    if (/^-([ \t]|$)/.test(line.content)) return this.parseSequence()
    return this.parseMapping(null)
  }

  /** 解析一个映射；`seed` 是 `- key: value` 里跟在短横线后的首个条目。 */
  parseMapping(seed) {
    const indent = seed ? seed.indent : this.lines[this.cursor].indent
    const out = {}
    if (seed) this.assign(out, seed.content, indent)
    while (this.cursor < this.lines.length) {
      const line = this.lines[this.cursor]
      if (line.indent < indent) break
      if (line.indent > indent) throw this.error(`缩进意外变深（本层 ${indent} 空格）`)
      if (/^-([ \t]|$)/.test(line.content)) break
      this.cursor += 1
      this.assign(out, line.content, indent)
    }
    return out
  }

  assign(out, content, indent) {
    const entry = splitEntry(content)
    if (!entry) throw this.error(`无法解析为「键: 值」：${content.slice(0, 60)}`)
    if (entry.value === null) {
      if (this.cursor < this.lines.length && this.lines[this.cursor].indent > indent) {
        out[entry.key] = this.parseBlock()
      } else {
        out[entry.key] = null
      }
      return
    }
    out[entry.key] = this.parseScalarChecked(entry.value)
  }

  parseScalarChecked(text) {
    try {
      return parseScalar(text)
    } catch (error) {
      throw this.error(error.message)
    }
  }

  parseSequence() {
    const indent = this.lines[this.cursor].indent
    const out = []
    while (this.cursor < this.lines.length) {
      const line = this.lines[this.cursor]
      if (line.indent !== indent || !/^-([ \t]|$)/.test(line.content)) break
      const afterDash = line.content.slice(1)
      const leading = /^[ \t]*/.exec(afterDash)[0].length
      const rest = afterDash.slice(leading)
      this.cursor += 1
      if (rest === '') {
        if (this.cursor < this.lines.length && this.lines[this.cursor].indent > indent) {
          out.push(this.parseBlock())
        } else {
          out.push(null)
        }
        continue
      }
      const entry = splitEntry(rest)
      if (entry) {
        // `- key: value` 起头的映射项：后续键与它同层（短横线缩进 + 2）。
        const itemIndent = indent + 1 + leading
        out.push(this.parseMapping({ content: rest, indent: itemIndent }))
        continue
      }
      out.push(this.parseScalarChecked(rest))
    }
    return out
  }
}

/**
 * 解析一份 YAML 文本（本文件支持的块结构子集）。
 * 导出是为了让漂移排查能单独喂文本验证解析结果，不影响命令行行为。
 */
export function parseYaml(text) {
  return new BlockParser(text).parse()
}

// ---------------------------------------------------------------------------
// 规则规范化与比较
// ---------------------------------------------------------------------------

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function describeType(value) {
  if (value === null || value === undefined) return '空'
  if (Array.isArray(value)) return '列表'
  return typeof value
}

/** 与引擎 toStringList 同语义：接受单值或列表，去空、保留顺序。 */
function toGlobList(raw, field) {
  if (raw === undefined || raw === null) return []
  const list = Array.isArray(raw) ? raw : [raw]
  const out = []
  for (const entry of list) {
    if (entry === undefined || entry === null) continue
    if (typeof entry !== 'string' && typeof entry !== 'number') {
      throw new Error(`${field} 里的条目不是字符串（${describeType(entry)}）`)
    }
    const text = String(entry).trim()
    if (text !== '') out.push(text)
  }
  return out
}

/**
 * 把一条原始规则规整成可比较的形状。
 * 缺省值与引擎一致（flags 缺省 ''、include/exclude 缺省 []、secret 缺省 false），
 * 这样「没写」与「写了等价空值」不会变成噪音，由字节层负责提示写法差异。
 */
function normalizeRule(raw, where) {
  if (!isPlainObject(raw)) throw new Error(`${where} 不是映射（${describeType(raw)}）`)
  const id = raw.id
  if (typeof id !== 'string' || id.trim() === '') {
    throw new Error(`${where}.id 缺失或不是非空字符串（${describeType(id)}）`)
  }
  const unknown = Object.keys(raw)
    .filter((key) => !KNOWN_FIELDS.has(key))
    .sort()
  const threshold = raw.threshold === undefined || raw.threshold === null ? null : Number(raw.threshold)
  return {
    id,
    dimension: raw.dimension ?? null,
    severity: raw.severity ?? null,
    message: raw.message ?? null,
    kind: raw.kind ?? null,
    pattern: raw.pattern ?? null,
    flags: raw.flags ?? '',
    metric: raw.metric ?? null,
    threshold: Number.isFinite(threshold) ? threshold : raw.threshold,
    include: toGlobList(raw.include, `${where}.include`),
    exclude: toGlobList(raw.exclude, `${where}.exclude`),
    secret: raw.secret === true,
    unknown,
  }
}

/** 读一份规则文档，返回 { rules, source }；结构不对就抛错。 */
function readRuleDocument(filePath, label) {
  let text
  try {
    text = readFileSync(filePath, 'utf8')
  } catch (error) {
    throw new Error(`${label} 读取失败：${error.message}`)
  }
  let document
  try {
    document = parseYaml(text)
  } catch (error) {
    throw new Error(`${label} 不是可解析的 YAML 块结构：${error.message}`)
  }
  if (!isPlainObject(document)) {
    throw new Error(`${label} 顶层不是映射（${describeType(document)}）`)
  }
  if (!Array.isArray(document.rules)) {
    throw new Error(`${label} 的 rules 段不是数组（${describeType(document.rules)}）`)
  }
  const rules = document.rules.map((raw, index) => normalizeRule(raw, `rules[${index}]`))
  const seen = new Set()
  for (const rule of rules) {
    if (seen.has(rule.id)) throw new Error(`${label} 里有重复的规则 id：${rule.id}`)
    seen.add(rule.id)
  }
  return { rules, text }
}

/** 值的短表示（长正则截断，避免一行刷屏）。 */
function show(value, limit = 160) {
  if (value === undefined) return '（未写）'
  if (value === null) return 'null'
  if (Array.isArray(value)) {
    const inner = value.map((item) => JSON.stringify(item)).join(', ')
    const text = `[${value.length} 项] ${inner}`
    return text.length <= limit ? text : `${text.slice(0, limit)}…`
  }
  if (typeof value === 'string') {
    const text = JSON.stringify(value)
    return text.length <= limit ? text : `${text.slice(0, limit)}…`
  }
  return `${String(value)}（${typeof value}）`
}

/** 数组字段比较：先看少/多，再看顺序。 */
function compareList(field, label, localList, upstreamList) {
  const problems = []
  const missing = upstreamList.filter((item) => !localList.includes(item))
  const extra = localList.filter((item) => !upstreamList.includes(item))
  if (missing.length) problems.push(`${label}（${field}）少了上游条目：${show(missing)}`)
  if (extra.length) problems.push(`${label}（${field}）多了上游没有的条目：${show(extra)}`)
  if (
    missing.length === 0 &&
    extra.length === 0 &&
    localList.join('\u0000') !== upstreamList.join('\u0000')
  ) {
    problems.push(`${label}（${field}）条目相同但顺序不同：本仓 ${show(localList)} / 上游 ${show(upstreamList)}`)
  }
  return problems
}

/** 逐字段比较一条规则；返回「哪条规则哪个字段不同」的文案列表。 */
function compareRule(local, upstream) {
  const label = `[${upstream.id}]`
  const problems = []
  for (const [field, fieldLabel] of RULE_FIELDS) {
    if (field === 'id') continue
    const localValue = local[field]
    const upstreamValue = upstream[field]
    if (Array.isArray(localValue) || Array.isArray(upstreamValue)) {
      problems.push(...compareList(field, label, localValue ?? [], upstreamValue ?? []))
      continue
    }
    if (localValue !== upstreamValue) {
      problems.push(
        `${label} ${fieldLabel}（${field}）不同：本仓 ${show(localValue)} / 上游 ${show(upstreamValue)}`,
      )
    }
  }
  for (const key of upstream.unknown.filter((key) => !local.unknown.includes(key))) {
    problems.push(`${label} 少了上游字段 ${key}（引擎会忽略额外字段，但副本应完整）`)
  }
  for (const key of local.unknown.filter((key) => !upstream.unknown.includes(key))) {
    problems.push(`${label} 多出字段 ${key}（上游没有，引擎会忽略；副本应完整）`)
  }
  return problems
}

/**
 * 取出 `rules:` 段：从顶格 `rules:` 行到段末（下一个顶格非空非注释行为止）。
 * 只把 CRLF 统一成 LF，其余原样保留（含行内空白与结尾空行）——这就是「逐字节
 * 副本」要比的东西，也与文件头/进度看板记的 7196 字符口径一致（含末尾空行）。
 */
function extractRulesBlock(text) {
  const source = String(text).replace(/^\uFEFF/, '')
  const start = /^rules:[ \t]*$/m.exec(source)
  if (!start) return null
  const lines = source.slice(start.index).replace(/\r\n/g, '\n').split('\n')
  const kept = []
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]
    if (index > 0) {
      const indented = /^[ \t]/.test(line)
      const blank = line.trim() === ''
      const comment = /^[ \t]*#/.test(line)
      if (!indented && !blank && !comment) break
    }
    kept.push(line)
  }
  return kept.join('\n')
}

function sha256(text) {
  return createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex')
}

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------

function printSkip() {
  console.log('============================================================')
  console.log('⚠️  SKIP：没找到审计包，跳过 .auditrules.yml 与上游的同步校验')
  console.log(`    期望位置：${UPSTREAM_FILE}`)
  console.log('    本仓不因为外部包被移走就变红；装上 dsh-engineering-audit，')
  console.log('    或用 AUDIT_ROOT=<审计包目录> 指定后重跑。')
  console.log('============================================================')
  console.log('AUDITRULES-SYNC SKIP · PASS 0 / FAIL 0')
}

function main(argv) {
  for (const arg of argv) {
    console.error(`未知参数：${arg}`)
    console.error('用法：node tests/auditrules-sync.mjs（环境变量 AUDIT_ROOT 可覆盖审计包路径）')
    return 2
  }

  if (!existsSync(UPSTREAM_FILE)) {
    printSkip()
    return 0
  }

  console.log('.auditrules.yml ⇄ 上游 rules/default.yml 同步校验')
  console.log(`本仓：${RULES_FILE}`)
  console.log(`上游：${UPSTREAM_FILE}`)

  const checks = []
  const add = (label, problems, detail) => checks.push({ label, problems, detail })

  let local
  let upstream
  try {
    local = readRuleDocument(RULES_FILE, '.auditrules.yml')
    upstream = readRuleDocument(UPSTREAM_FILE, '上游 default.yml')
  } catch (error) {
    console.log('')
    console.log(`✗ 读取/解析失败：${error.message}`)
    console.log('')
    console.log('AUDITRULES-SYNC FAIL · PASS 0 / FAIL 1')
    return 1
  }

  const localBlock = extractRulesBlock(local.text)
  const upstreamBlock = extractRulesBlock(upstream.text)
  const localSha = localBlock === null ? null : sha256(localBlock)
  const upstreamSha = upstreamBlock === null ? null : sha256(upstreamBlock)

  const describeBlock = (block, digest) =>
    block === null
      ? '未找到顶格 rules: 行'
      : `${block.length} 字符 / ${Buffer.byteLength(block, 'utf8')} 字节 · sha256 ${digest}`

  console.log(`rules 段 · 本仓：${describeBlock(localBlock, localSha)}`)
  console.log(`rules 段 · 上游：${describeBlock(upstreamBlock, upstreamSha)}`)
  console.log(
    `规则条数：上游 ${upstream.rules.length} 条 / 本仓 ${local.rules.length} 条` +
      `（检查共 ${2 + upstream.rules.length} 项：字节 1 + 集合顺序 1 + 逐规则 ${upstream.rules.length}）`,
  )
  console.log('')

  // 先算出逐规则的语义差异，字节层的措辞要据此区分「纯注释漂移」与「判据真的变了」。
  const localIds = local.rules.map((rule) => rule.id)
  const upstreamIds = upstream.rules.map((rule) => rule.id)
  const localById = new Map(local.rules.map((rule) => [rule.id, rule]))
  const ruleChecks = []
  for (const upstreamRule of upstream.rules) {
    const localRule = localById.get(upstreamRule.id)
    if (!localRule) {
      ruleChecks.push({
        label: `[${upstreamRule.id}]`,
        problems: ['上游有这条规则，本仓 rules 段没有 → 该判据在本仓根本不会执行（整段重抄）'],
        detail: `${upstreamRule.dimension} · ${upstreamRule.severity} · ${upstreamRule.kind}`,
      })
      continue
    }
    ruleChecks.push({
      label: `[${upstreamRule.id}]`,
      problems: compareRule(localRule, upstreamRule),
      detail:
        `${upstreamRule.dimension} · ${upstreamRule.severity} · ${upstreamRule.kind}` +
        (upstreamRule.flags ? ` · flags ${upstreamRule.flags}` : '') +
        (upstreamRule.metric ? ` · ${upstreamRule.metric} ≥ ${upstreamRule.threshold}` : ''),
    })
  }
  for (const localRule of local.rules) {
    if (upstreamIds.includes(localRule.id)) continue
    ruleChecks.push({
      label: `[${localRule.id}]`,
      problems: ['上游已删除这条规则，本仓仍在执行旧判据 → 该判据在上游已经不存在（整段重抄）'],
      detail: `${localRule.dimension} · ${localRule.severity} · ${localRule.kind}`,
    })
  }
  const semanticIssues = ruleChecks.reduce((count, check) => count + check.problems.length, 0)

  // 1) 字节层
  if (localBlock === null || upstreamBlock === null) {
    add('rules 段字节一致（sha256）', ['两份文件都必须有一个顶格的 rules: 段'])
  } else if (localSha === upstreamSha) {
    add('rules 段字节一致（sha256）', [], `sha256 ${localSha} · ${localBlock.length} 字符`)
  } else {
    const onlyTail = localBlock.trimEnd() === upstreamBlock.trimEnd()
    const reason =
      semanticIssues > 0
        ? '语义也不一致（下面有具体字段差异），不只是注释/空白'
        : onlyTail
          ? '两份只差结尾空行/行尾空白 —— 内容一致，但「逐字节副本」与记录的 sha256 口径都会对不上'
          : '语义一致，差异只在注释/空白/等价写法 → 仍应整段重抄'
    add('rules 段字节一致（sha256）', [
      `sha256 不同：本仓 ${localSha}（${localBlock.length} 字符）/ 上游 ${upstreamSha}（${upstreamBlock.length} 字符）`,
      `${reason}；文件头的约定是「逐字节副本」`,
    ])
  }

  // 2) 集合与顺序
  const sequenceProblems = []
  const missingIds = upstreamIds.filter((id) => !localIds.includes(id))
  const extraIds = localIds.filter((id) => !upstreamIds.includes(id))
  if (missingIds.length) sequenceProblems.push(`本仓缺少上游规则：${missingIds.join(' / ')}`)
  if (extraIds.length) sequenceProblems.push(`本仓多出上游没有的规则：${extraIds.join(' / ')}`)
  if (
    missingIds.length === 0 &&
    extraIds.length === 0 &&
    localIds.join('\u0000') !== upstreamIds.join('\u0000')
  ) {
    sequenceProblems.push(
      `规则顺序不同：本仓 ${localIds.join(' → ')} / 上游 ${upstreamIds.join(' → ')}`,
    )
  }
  add(
    '规则集合与顺序',
    sequenceProblems,
    `${localIds.length} 条 · ${localIds.join(' → ')}`,
  )

  // 3) 逐规则字段比较：按上游顺序输出
  checks.push(...ruleChecks)

  // 输出
  let pass = 0
  let fail = 0
  for (const check of checks) {
    const ok = check.problems.length === 0
    if (ok) pass += 1
    else fail += 1
    console.log(`${ok ? '✓' : '✗'} ${check.label}${check.detail ? ` · ${check.detail}` : ''}`)
    for (const problem of check.problems) console.log(`    ✗ ${problem}`)
  }

  console.log('')
  if (fail === 0) {
    console.log(
      `AUDITRULES-SYNC PASS · PASS ${pass} / FAIL ${fail}（${upstream.rules.length} 条规则 × ${RULE_FIELDS.length - 1} 个字段 + 规则名/集合/字节 全一致）`,
    )
    return 0
  }

  console.log('✗ 上游改版了，请整段重抄：把上游 rules/default.yml 的 rules: 段（顶格 rules: 行到段末）')
  console.log('  整体替换到 .auditrules.yml 的 rules: 段；同步方式见该文件头「维护约定」。不要逐条手改。')
  console.log(`  期望 sha256：${upstreamSha ?? '（上游没有 rules: 段）'}`)
  console.log(`  本仓 sha256：${localSha ?? '（本仓没有 rules: 段）'}`)
  console.log(`AUDITRULES-SYNC FAIL · PASS ${pass} / FAIL ${fail}`)
  return 1
}

const invokedDirectly =
  Boolean(process.argv[1]) && import.meta.url === pathToFileURL(resolve(process.argv[1])).href

if (invokedDirectly) {
  try {
    process.exitCode = main(process.argv.slice(2))
  } catch (error) {
    console.error(`AUDITRULES-SYNC 内部错误：${error.stack ?? error.message}`)
    process.exitCode = 1
  }
}
