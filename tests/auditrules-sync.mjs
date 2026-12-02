#!/usr/bin/env node
// `.auditrules.yml` 的 rules 段 ⇄ 上游 `rules/default.yml` 的同步校验（上游基线 + 受控本地增量）。
//
// 为什么需要它：审计引擎（lib/engine/rules.mjs 的 loadRuleset）要求项目规则面
// **整份替换**内置规则，不是叠加。所以本仓 rules 段必须守住「上游判据一条不少、
// 一个字符没改」——上游一改版，这份副本就静默过期，判据悄悄变旧，报告上仍然
// 「干净」。这个测试把这种漂移当场变红，并指出**哪条规则哪个字段**变了。
//
// 2026-12-01 起判据从「整段逐字节副本」升级为「上游基线 + 受控本地增量」，
// 以下几层任何一层红都算 FAIL：
//   1) 上游基线（逐字段）：default.yml 里每条规则都必须在本仓原样存在，逐字段比
//      id/dimension/severity/message/kind/pattern/flags/metric/threshold/
//      include/exclude/secret（以及引擎不认识的多余字段）。删一条、改一个
//      severity、改一个字符都报红。
//   2) 上游基线（逐字节块）：同一条规则的规则块（`- id: …` 到下一个规则项之前，
//      去掉尾部空行）与上游逐字节一致。声明过 LOCAL_OVERRIDES 的规则允许差异：
//      比字节时忽略注释行/空行，并去掉声明追加的列表条目行，其余仍须逐字节一致。
//   3) 项目本地新增：允许本仓自己补规则，但必须紧贴上方带 `# @project-local`
//      标记注释。新增规则逐字段校验完整性：id 非空且 kebab-case、dimension/
//      severity/kind 在引擎枚举内、message 非空、pattern 非空且能编译、include
//      非空且条目是无空白/无 `..`/无绝对路径的 glob、metric 类要有合法
//      metric+threshold、不得带引擎不认识的字段。多出来的规则若没有标记就报红：
//      那既可能是新增忘了盖章，也可能是上游删了这条、本仓还在执行旧判据——
//      两种都必须人看一眼，不能自动判绿。
//   4) 规则间骨架：规则块与标记块之外的注释/空行序列也必须与上游逐字节一致，
//      防止「规则之间的说明文字漂移」从字节层溜走。
//
// 允许的本地改写只有 LOCAL_OVERRIDES 里显式声明的那几处，且形态受限：只允许给
// 列表字段**追加**条目（include 扩面 / exclude 摘单条规则），不许删条目、不许改
// severity/pattern/flags/name；上游没有该字段时，本仓新增的 `exclude:` 键行也算
// 声明过的改写（frozen 断言：多写没声明的条目、声明了却没写，都报红）。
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

/** 引擎认可的枚举（镜像 <audit 包>/lib/engine/rules.mjs 的 DIMENSIONS / SEVERITIES / METRICS）。 */
const DIMENSIONS = ['quality', 'security', 'architecture', 'performance', 'dependencies', 'compliance']
const SEVERITIES = ['critical', 'high', 'medium', 'low']
const KINDS = ['pattern', 'metric']
const METRICS = ['file-lines', 'line-length', 'todo-count', 'nesting-depth']

/** 项目本地新增规则的标记：紧贴规则上方的注释块里必须出现它（见 .auditrules.yml 维护约定）。 */
const LOCAL_ADDITION_MARKER = '@project-local'

/**
 * 唯一允许的「本地改写上游规则」口子：只允许给列表字段**追加**条目。
 * 声明在这里 = 同步测试认可这种差异；没声明的任何字节变化照样报红。
 * 追加条目还必须真的出现在规则里（声明了却没写 = 报红，声明过期不能静默）。
 *
 * 两类用法（2026-12-02）：
 *   * include 追加：扩大覆盖面（over-long-line 加 .md/.json）。上游本来就有 include
 *     键，去掉追加的条目行后自然回到上游形态。
 *   * exclude 追加：把 vendored verbatim 文件从**单条**规则里摘出去，而不是整文件
 *     豁免（三条尺寸类规则各摘 skills/ui-design/scripts/shoot.mjs）。上游这三条都
 *     没有 exclude 键，所以字节比对除了去掉追加的条目行，还要去掉本仓新增的
 *     `exclude:` 键行本身（见 removeDeclaredFieldHeader）；上游本来有该字段时键行
 *     保留。护栏不变：删条目、删字段、改 severity/pattern、多写没声明的条目，全红。
 */
const VENDORED_SHOOT = 'skills/ui-design/scripts/shoot.mjs'
const LOCAL_OVERRIDES = new Map([
  [
    'over-long-line',
    {
      include: { additions: ['**/*.md', '**/*.json'] },
      exclude: { additions: [VENDORED_SHOOT] },
    },
  ],
  ['over-long-file', { exclude: { additions: [VENDORED_SHOOT] } }],
  ['deep-nesting', { exclude: { additions: [VENDORED_SHOOT] } }],
])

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

/** 声明过 LOCAL_OVERRIDES 的列表字段：只允许追加，不许删/改顺序。 */
function compareListAdditive(field, label, localList, upstreamList, additions) {
  const problems = []
  const missing = upstreamList.filter((item) => !localList.includes(item))
  const absent = additions.filter((item) => !localList.includes(item))
  const extra = localList.filter((item) => !upstreamList.includes(item) && !additions.includes(item))
  if (missing.length) {
    problems.push(`${label}（${field}）删掉了上游条目：${show(missing)} —— 本地只允许追加，不许删`)
  }
  if (absent.length) {
    problems.push(
      `${label}（${field}）LOCAL_OVERRIDES 声明的追加条目不在规则里：${show(absent)}（声明过期要一起改）`,
    )
  }
  if (extra.length) {
    problems.push(`${label}（${field}）多了既不在上游也没声明的条目：${show(extra)}`)
  }
  const localOrder = localList.filter((item) => upstreamList.includes(item))
  if (
    missing.length === 0 &&
    extra.length === 0 &&
    localOrder.join('\u0000') !== upstreamList.join('\u0000')
  ) {
    problems.push(
      `${label}（${field}）上游条目顺序被改动：本仓 ${show(localOrder)} / 上游 ${show(upstreamList)}`,
    )
  }
  return problems
}

/** 逐字段比较一条规则；`override` 是该规则的 LOCAL_OVERRIDES 声明（没声明就是 undefined）。 */
function compareRule(local, upstream, override) {
  const label = `[${upstream.id}]`
  const problems = []
  for (const [field, fieldLabel] of RULE_FIELDS) {
    if (field === 'id') continue
    const localValue = local[field]
    const upstreamValue = upstream[field]
    const policy = override?.[field]
    if (policy && Array.isArray(policy.additions)) {
      problems.push(
        ...compareListAdditive(field, label, localValue ?? [], upstreamValue ?? [], policy.additions),
      )
      continue
    }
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
 * 本地新增规则的完整性校验（上游没有这条，所以没有「副本」可比，只能按引擎契约
 * 自证）：id/severity/dimension/kind/pattern/include 必须齐且合法，否则这条规则
 * 要么根本加载不了，要么悄悄退化成「扫全树」——两种都是假绿来源。
 */
function validateLocalAddition(rule) {
  const label = `[+${rule.id}]`
  const problems = []
  if (!DIMENSIONS.includes(rule.dimension)) {
    problems.push(`${label} dimension 非法：${show(rule.dimension)}（引擎枚举 ${DIMENSIONS.join(' / ')}）`)
  }
  if (!SEVERITIES.includes(rule.severity)) {
    problems.push(`${label} severity 非法：${show(rule.severity)}（引擎枚举 ${SEVERITIES.join(' / ')}）`)
  }
  if (!KINDS.includes(rule.kind)) {
    problems.push(`${label} kind 非法：${show(rule.kind)}（引擎枚举 ${KINDS.join(' / ')}）`)
  }
  if (!/^[a-z][a-z0-9-]*$/.test(rule.id)) {
    problems.push(`${label} id 不是 kebab-case（小写字母开头，只含小写字母/数字/短横线）：${show(rule.id)}`)
  }
  if (typeof rule.message !== 'string' || rule.message.trim() === '') {
    problems.push(`${label} message 缺失（引擎会退回用 id 当文案，报告里看不出问题是什么）`)
  }
  if (rule.kind === 'pattern') {
    if (typeof rule.pattern !== 'string' || rule.pattern.trim() === '') {
      problems.push(`${label} kind=pattern 但 pattern 缺失或为空`)
    } else {
      if (typeof rule.flags !== 'string' || !/^[dgimsuvy]*$/.test(rule.flags)) {
        problems.push(`${label} flags 非法：${show(rule.flags)}（只允许 dgimsuvy）`)
      } else {
        try {
          new RegExp(rule.pattern, rule.flags)
        } catch (error) {
          problems.push(`${label} pattern 不是合法正则：${error.message}`)
        }
      }
    }
    // normalizeRule 对「没写」的 metric/threshold 给出 null 或 undefined（两者都是
    // 「未写」），这里必须一起判，否则会把正常规则误判成写错字段。
    if (rule.metric !== null && rule.metric !== undefined) {
      problems.push(`${label} kind=pattern 却写了 metric（引擎会忽略，属于写错）`)
    }
    if (rule.threshold !== null && rule.threshold !== undefined) {
      problems.push(`${label} kind=pattern 却写了 threshold（引擎会忽略，属于写错）`)
    }
  } else if (rule.kind === 'metric') {
    if (!METRICS.includes(rule.metric)) {
      problems.push(`${label} metric 非法：${show(rule.metric)}（引擎枚举 ${METRICS.join(' / ')}）`)
    }
    if (typeof rule.threshold !== 'number' || !Number.isFinite(rule.threshold)) {
      problems.push(`${label} threshold 缺失或不是有限数字：${show(rule.threshold)}`)
    }
  }
  if (rule.include.length === 0) {
    problems.push(`${label} include 为空 —— 会退化成「扫全树」，本地新增必须写清覆盖面`)
  }
  for (const entry of rule.include) {
    if (typeof entry !== 'string' || entry.trim() === '') {
      problems.push(`${label} include 里有空条目`)
      continue
    }
    if (/\s/.test(entry)) problems.push(`${label} include 条目含空白：${show(entry)}`)
    if (entry.startsWith('/') || /^[A-Za-z]:/.test(entry)) {
      problems.push(`${label} include 条目是绝对路径：${show(entry)}`)
    }
    if (entry.split('/').includes('..')) problems.push(`${label} include 条目含 ..：${show(entry)}`)
  }
  if (rule.include.length > 0 && !rule.include.some((entry) => entry.includes('*'))) {
    problems.push(`${label} include 没有一条带通配符 —— 覆盖面几乎必然写错`)
  }
  if (rule.unknown.length > 0) {
    problems.push(`${label} 多出引擎不认识的字段：${rule.unknown.join(', ')}（引擎会忽略，规则不会按预期生效）`)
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
// 规则块切分：规则项 / 本地标记块 / 规则之间的骨架
//
// extractRulesBlock 只给出整段文本；判断「哪条规则块和上游不一致」需要行级下标。
// 约定（与 .auditrules.yml 的写法一致）：
//   * 规则项起始行 = `  - id: xxx`（短横线后紧跟 `id:`）；
//   * 第 i 条规则块的行区间 = [它自己的起始行, 下一条规则起始行)；
//   * 本地标记块 = 紧贴规则上方的连续注释行（含 `# @project-local`）到该规则块结束，
//     即标记块把「自己的注释 + 自己的规则块」整段吞掉；
//   * 骨架 = 既不属于规则块也不属于标记块的行（`rules:` 行本身、规则之间的注释与空行）。
// ---------------------------------------------------------------------------

/** 一行是否是 `- id: xxx` 形态的规则项起始行；是就返回 { indent, id }。 */
function itemStart(lineText) {
  const dash = /^([ \t]*)-[ \t]+(.*)$/.exec(lineText)
  if (!dash) return null
  const entry = splitEntry(dash[2])
  if (!entry || entry.key !== 'id') return null
  if (typeof entry.value !== 'string' || entry.value.trim() === '') return null
  return { indent: dash[1].replace(/\t/g, ' ').length, id: entry.value.trim() }
}

/** 把 rules 段切成 { block, lines, items, spans }；没有 rules: 段时返回 null。 */
function analyzeRulesBlock(text) {
  const block = extractRulesBlock(text)
  if (block === null) return null
  const lines = block.split('\n')
  const items = []
  for (let index = 0; index < lines.length; index += 1) {
    const start = itemStart(lines[index])
    if (!start) continue
    // 紧贴该规则上方的连续注释行属于它（可能是本地标记块，也可能只是上游说明），
    // 所以规则块右侧边界取**下一条规则的注释块起点**，避免把别人的注释算进本条。
    let leadStart = index
    let cursor = index - 1
    while (cursor >= 0 && /^[ \t]*#/.test(lines[cursor])) {
      leadStart = cursor
      cursor -= 1
    }
    items.push({ id: start.id, indent: start.indent, start: index, leadStart, end: lines.length })
  }
  for (let index = 0; index < items.length - 1; index += 1) {
    items[index].end = items[index + 1].leadStart
  }
  const spans = []
  for (const item of items) {
    if (item.leadStart === item.start) continue
    if (!lines.slice(item.leadStart, item.start).join('\n').includes(LOCAL_ADDITION_MARKER)) continue
    spans.push({ start: item.leadStart, end: item.end, ids: [item.id] })
  }
  for (const span of spans) {
    for (const item of items) {
      if (item.start > span.start && item.start < span.end && !span.ids.includes(item.id)) {
        span.ids.push(item.id)
      }
    }
  }
  return { block, lines, items, spans }
}

/** 规则块原文：从规则项起始行到下一条规则之前，去掉尾部空行。 */
function ruleBlockText(lines, item) {
  const slice = lines.slice(item.start, item.end)
  while (slice.length > 0 && slice[slice.length - 1].trim() === '') slice.pop()
  return slice.join('\n')
}

/** 去掉注释行与空行 —— 注释不换判据，声明过 override 的规则块比字节时用它。 */
function stripCommentsAndBlanks(text) {
  return text
    .split('\n')
    .filter((line) => line.trim() !== '' && !/^[ \t]*#/.test(line))
    .join('\n')
}

/**
 * 按 LOCAL_OVERRIDES 的声明去掉「追加的列表条目行」。
 * 只认 `- "<条目>"` / `- '<条目>'` / `- 条目` 三种写法（本仓用双引号）。
 * 返回 { text, missing }；missing 是声明了却没在规则里找到的条目（声明过期要报红）。
 */
function removeDeclaredEntries(text, additions) {
  const kept = []
  const seen = new Set()
  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    let removed = false
    for (const entry of additions) {
      if (
        trimmed === `- ${JSON.stringify(entry)}` ||
        trimmed === `- '${entry}'` ||
        trimmed === `- ${entry}`
      ) {
        seen.add(entry)
        removed = true
        break
      }
    }
    if (!removed) kept.push(line)
  }
  return { text: kept.join('\n'), missing: additions.filter((entry) => !seen.has(entry)) }
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** 规则块里有没有某个字段（`field:` 起的行，块序列与行内值都算）。 */
function hasField(text, field) {
  return new RegExp(`^[ \\t]*${escapeRegExp(field)}:`, 'm').test(text)
}

/**
 * 去掉一个「只有键、值在下方列表块」的字段行（`exclude:` / `include:`）。
 * 只在按 override 去掉追加条目之后、且**上游没有该字段**时调用：本仓新增的键行
 * 本身也是声明过的改写的一部分，不是「多了个字段」。（上游有该字段时键行必须
 * 保留，删掉它是真漂移。）
 */
function removeDeclaredFieldHeader(text, field) {
  const pattern = new RegExp(`^[ \\t]*${escapeRegExp(field)}:[ \\t]*$`)
  return text
    .split('\n')
    .filter((line) => !pattern.test(line))
    .join('\n')
}

/** 骨架行：既不属于规则块也不属于标记块的行（末尾空行去掉）。 */
function skeletonLines(analysis) {
  const skip = new Set()
  for (const item of analysis.items) {
    for (let index = item.start; index < item.end; index += 1) skip.add(index)
  }
  for (const span of analysis.spans) {
    for (let index = span.start; index < span.end; index += 1) skip.add(index)
  }
  const kept = []
  for (let index = 0; index < analysis.lines.length; index += 1) {
    if (skip.has(index)) continue
    kept.push(analysis.lines[index])
  }
  while (kept.length > 0 && kept[kept.length - 1].trim() === '') kept.pop()
  return kept
}

/** 两段文本第一处不同的行号与内容（截断），用于「比字节不一致」的可读报错。 */
function firstDiff(localText, upstreamText) {
  const left = localText.split('\n')
  const right = upstreamText.split('\n')
  const limit = Math.max(left.length, right.length)
  for (let index = 0; index < limit; index += 1) {
    const a = left[index]
    const b = right[index]
    if (a === b) continue
    const cut = (value) => (value === undefined ? '（无此行）' : show(value, 120))
    return `首个不同在第 ${index + 1} 行：本仓 ${cut(a)} / 上游 ${cut(b)}`
  }
  return '两份文本逐行相同（差异只在行尾换行/空行）'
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

  const localAnalysis = analyzeRulesBlock(local.text)
  const upstreamAnalysis = analyzeRulesBlock(upstream.text)
  const localBlock = localAnalysis?.block ?? null
  const upstreamBlock = upstreamAnalysis?.block ?? null
  const localSha = localBlock === null ? null : sha256(localBlock)
  const upstreamSha = upstreamBlock === null ? null : sha256(upstreamBlock)

  const describeBlock = (block, digest) =>
    block === null
      ? '未找到顶格 rules: 行'
      : `${block.length} 字符 / ${Buffer.byteLength(block, 'utf8')} 字节 · sha256 ${digest}`

  console.log(`rules 段 · 本仓：${describeBlock(localBlock, localSha)}`)
  console.log(`rules 段 · 上游：${describeBlock(upstreamBlock, upstreamSha)}`)

  const localIds = local.rules.map((rule) => rule.id)
  const upstreamIds = upstream.rules.map((rule) => rule.id)
  const localById = new Map(local.rules.map((rule) => [rule.id, rule]))
  const localItems = new Map((localAnalysis?.items ?? []).map((item) => [item.id, item]))
  const upstreamItems = new Map((upstreamAnalysis?.items ?? []).map((item) => [item.id, item]))
  const addedIds = localIds.filter((id) => !upstreamIds.includes(id))
  const markedIds = new Set((localAnalysis?.spans ?? []).flatMap((span) => span.ids))
  const checkCount = upstream.rules.length + 1 + addedIds.length + 1

  console.log(
    `规则条数：上游 ${upstream.rules.length} 条 / 本仓 ${local.rules.length} 条` +
      `（本地新增 ${addedIds.length} 条：${addedIds.length > 0 ? addedIds.join(' / ') : '无'}）`,
  )
  console.log(
    `判定共 ${checkCount} 项：逐上游规则 ${upstream.rules.length}（字段 + 规则块字节）` +
      ` + 集合顺序 1 + 本地新增 ${addedIds.length} + 规则间骨架 1`,
  )
  console.log('')

  // 1) 逐上游规则：字段比较 + 规则块字节比较
  const ruleChecks = []
  for (const upstreamRule of upstream.rules) {
    const override = LOCAL_OVERRIDES.get(upstreamRule.id)
    const problems = []
    const localRule = localById.get(upstreamRule.id)
    if (!localRule) {
      problems.push('上游有这条规则，本仓 rules 段没有 → 该判据在本仓根本不会执行（按上游同名规则整块重抄）')
    } else {
      problems.push(...compareRule(localRule, upstreamRule, override))
      const localItem = localItems.get(upstreamRule.id)
      const upstreamItem = upstreamItems.get(upstreamRule.id)
      if (!localItem || !upstreamItem) {
        problems.push('rules 段不是「- id: …」块序列，拿不到规则块边界 → 比不了字节')
      } else {
        const localText = ruleBlockText(localAnalysis.lines, localItem)
        const upstreamText = ruleBlockText(upstreamAnalysis.lines, upstreamItem)
        if (override) {
          // 声明过的本地改写：忽略注释/空行，只允许出现声明追加的列表条目。
          let stripped = stripCommentsAndBlanks(localText)
          const expected = stripCommentsAndBlanks(upstreamText)
          const declared = Object.entries(override).filter(([, policy]) =>
            Array.isArray(policy.additions),
          )
          for (const [field, policy] of declared) {
            const removed = removeDeclaredEntries(stripped, policy.additions)
            if (removed.missing.length > 0) {
              problems.push(
                `LOCAL_OVERRIDES 声明给 ${field} 追加的条目没在规则块里找到：${show(removed.missing)}（声明过期要一起改）`,
              )
            }
            stripped = removed.text
            // 上游没有这个字段时（本次三条尺寸规则的 exclude 都是这种），本仓新增的
            // `exclude:` 键行也属于声明过的改写，比对时一并去掉；上游有该字段（如
            // over-long-line 的 include）时键行必须保留，否则说明本地删了字段。
            if (!hasField(expected, field)) stripped = removeDeclaredFieldHeader(stripped, field)
          }
          if (stripped.trimEnd() !== expected.trimEnd()) {
            problems.push(
              `规则块正文与上游不一致（已忽略注释/空行，并去掉声明追加的 ${declared.map(([field]) => field).join('/')} 条目）` +
                `：${firstDiff(stripped, expected)}`,
            )
          }
        } else if (localText !== upstreamText) {
          problems.push(
            `规则块与上游不是逐字节一致：${firstDiff(localText, upstreamText)}` +
              '（按上游同名规则整块重抄，不要逐条手改字段）',
          )
        }
      }
    }
    ruleChecks.push({
      label: `[${upstreamRule.id}]`,
      problems,
      detail:
        `${upstreamRule.dimension} · ${upstreamRule.severity} · ${upstreamRule.kind}` +
        (upstreamRule.flags ? ` · flags ${upstreamRule.flags}` : '') +
        (upstreamRule.metric ? ` · ${upstreamRule.metric} ≥ ${upstreamRule.threshold}` : '') +
        (override ? ' · 本地改写（LOCAL_OVERRIDES 已声明）' : ''),
    })
  }

  // 2) 集合与顺序：上游一条不少、相对顺序不变；多出来的必须是带标记的本地新增
  const sequenceProblems = []
  const missingIds = upstreamIds.filter((id) => !localIds.includes(id))
  if (missingIds.length > 0) {
    sequenceProblems.push(`本仓缺少上游规则：${missingIds.join(' / ')}`)
  }
  const localOrder = localIds.filter((id) => upstreamIds.includes(id))
  if (missingIds.length === 0 && localOrder.join('\u0000') !== upstreamIds.join('\u0000')) {
    sequenceProblems.push(
      `上游规则的相对顺序被改动：本仓 ${localOrder.join(' → ')} / 上游 ${upstreamIds.join(' → ')}`,
    )
  }
  const unmarked = addedIds.filter((id) => !markedIds.has(id))
  if (unmarked.length > 0) {
    sequenceProblems.push(
      `本仓多出上游没有的规则，且上方没有 ${LOCAL_ADDITION_MARKER} 标记：${unmarked.join(' / ')} —— ` +
        '要么是本地新增忘了盖章（紧贴该规则上方写一行 `# @project-local` 注释），' +
        '要么是上游已删除这条而本仓还在执行旧判据（删掉本仓这条）。两种都必须人看一眼',
    )
  }
  const markedUpstream = [...markedIds].filter((id) => upstreamIds.includes(id))
  if (markedUpstream.length > 0) {
    sequenceProblems.push(
      `上游已有的规则被标成 ${LOCAL_ADDITION_MARKER}：${markedUpstream.join(' / ')}（该标记只用于上游没有的规则）`,
    )
  }
  add('规则集合与顺序', sequenceProblems, `${localIds.length} 条 · ${localIds.join(' → ')}`)

  // 3) 本地新增规则：逐字段完整性（上游没有这条，没有「副本」可比，只能按引擎契约自证）
  for (const id of addedIds) {
    const localRule = localById.get(id)
    const problems = validateLocalAddition(localRule)
    if (!markedIds.has(id)) {
      problems.push(`缺少紧贴规则上方的 ${LOCAL_ADDITION_MARKER} 标记注释（见 .auditrules.yml 维护约定）`)
    }
    add(
      `[+${id}] 本地新增规则完整性`,
      problems,
      `${localRule.dimension} · ${localRule.severity} · ${localRule.kind}` +
        (localRule.include.length > 0 ? ` · include ${localRule.include.length} 项` : ' · include 为空'),
    )
  }

  // 4) 规则间骨架：规则块与标记块之外的注释/空行也必须与上游逐字节一致
  const skeletonProblems = []
  if (!localAnalysis || !upstreamAnalysis) {
    skeletonProblems.push('两份文件都必须有一个顶格的 rules: 段')
  } else {
    const localSkeleton = skeletonLines(localAnalysis).join('\n')
    const upstreamSkeleton = skeletonLines(upstreamAnalysis).join('\n')
    if (localSkeleton !== upstreamSkeleton) {
      skeletonProblems.push(
        `规则之间的注释/空行骨架与上游不同：${firstDiff(localSkeleton, upstreamSkeleton)}` +
          '（标记块已排除；其余规则间的说明文字也应与上游一致）',
      )
    }
  }
  add('规则间骨架（非规则行）逐字节一致', skeletonProblems, `${upstreamIds.length + 1} 段 · 标记块已排除`)

  // 输出：逐规则在前面，随后是集合/本地新增/骨架
  checks.unshift(...ruleChecks)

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
      `AUDITRULES-SYNC PASS · PASS ${pass} / FAIL ${fail}（上游 ${upstream.rules.length} 条规则 × ${RULE_FIELDS.length - 1} 个字段` +
        ' + 规则块字节 + 集合顺序 + 本地新增 ' +
        `${addedIds.length} 条 + 规则间骨架 全一致）`,
    )
    return 0
  }

  console.log('✗ 判据漂移。修法按情形选：')
  console.log('  1) 上游规则改了 → 用上游 rules/default.yml 里那条规则**整块**替换本仓同名规则块（不要逐条手改字段）；')
  console.log(
    `  2) 本仓要新增规则 → 紧贴规则上方写一行 \`# ${LOCAL_ADDITION_MARKER}\` 标记注释，再逐字段写全（id/severity/dimension/kind/pattern/include）；`,
  )
  console.log('  3) 要改上游规则的字段 → 不允许直接改；只允许给列表字段追加条目，且必须先在 LOCAL_OVERRIDES 里声明。')
  console.log(`  上游 rules 段 sha256：${upstreamSha ?? '（上游没有 rules: 段）'}`)
  console.log(`  本仓 rules 段 sha256：${localSha ?? '（本仓没有 rules: 段）'}`)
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
