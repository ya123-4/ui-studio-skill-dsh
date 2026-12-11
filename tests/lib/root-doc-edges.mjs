// A3 · 根文档引用边分类（从 tests/smoke.mjs 抽出，行为零变化）
//
// 这里只有「四个根文档的引用边怎么判」这一件事：常量、单条判定、批量分类、`--debug-edges` 打印。
// 接进门禁的那一层（`checkRootDocEdges` 把 rows 转成 entries、miss → FAIL）仍留在 smoke.mjs，
// 因为它属于 harness 的条目约定，不属于判定逻辑。
//
// 为什么 `walkFiles / exists / readText / SKILL_DIRS` 也在这里而不是留在 smoke.mjs：
// 分类器要用**与 smoke 其余十项完全同一次遍历策略**（同一张 skip 表）建全仓 basename 索引、
// 做逐段大小写比对；两处各留一份实现迟早漂移，一旦 skip 表不同，基名命中数就会变、兜底 WARN
// 跟着变。所以这几个仓库扫描原语一并下沉，由 smoke.mjs 反向 import 复用，保持单一事实源。
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/** 六个 skill 的目录名（SPEC §4）：五个自研 + `apple-design`（vendored 第三方原样副本，MIT）。 */
export const SKILL_DIRS = ['ui-design', 'ui-review', 'ui-craft', 'ui-copy', 'ui-native', 'ui-assembly', 'apple-design']

/** 遍历时整体跳过的目录。 */
export const SKIP_DIRS = new Set(['.git', 'node_modules', '.ui-studio', 'tmp'])

export function exists(root, relativePath) {
  return existsSync(join(root, relativePath))
}

export function readText(root, relativePath) {
  return readFileSync(join(root, relativePath), 'utf8')
}

/** 递归收集文件（跳过大目录与符号链接，避免踩到 profile 里的 node_modules）。 */
export function walkFiles(root) {
  const out = []
  const walk = (dir, prefix) => {
    let entries
    try {
      entries = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name
      if (entry.isSymbolicLink()) continue
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue
        walk(join(dir, entry.name), relativePath)
      } else if (entry.isFile()) {
        out.push(relativePath)
      }
    }
  }
  walk(root, '')
  return out.sort()
}

// ---------------------------------------------------------------------------
// A3 · 根文档引用边分类（S3–S5 之后：已接 `CHECKS` 第 9 项，miss = FAIL；`--debug-edges` 只用于读数）
//
// 为什么不能直接套第 8 项：那一项只扫 skills/**/*.md 且基准一律 fileDir。四个根文档里
// 大量路径是 repo-root 相对（31 条），另有「某个 skill 目录内怎么写」的目录内描述（12 条），
// 只认 fileDir 会造出 86 条假 miss（方案 A3 §1.2 / §2.2）。
//
// 判定类互斥，顺序固定：P1 外部 → P2 模式 → P3 非边 → P4 名称 → P5 路径。
// 三条硬约定：
//   * 大小写逐段 readdirSync 比对（Windows 不区分大小写，包发到 Linux 会炸）；
//   * scope 由「最近一个含 skills/<x>/ 的 ##/### 标题」决定，不随正文片段漂移
//     （否则某节标题里顺手提一句别的 skill，就会把 5 条正确边变成假 miss）；
//   * 兜底只有两种且都必须进清单：基名多命中且非集合名 → ok+WARN(ambiguous)；
//     靠补 skills/ 前缀才过 → ok+WARN(缺前缀)。其余一律 miss。
// ---------------------------------------------------------------------------

/** 四个根文档：显式清单，**不许 glob docs/**（方案文档里的反例路径会被判红）。 */
export const ROOT_DOC_FILES = ['README.md', 'README.zh.md', 'THIRD_PARTY_NOTICES.md', 'docs/SPEC.md']
/** 反引号片段被当作文件引用的判据：无空白且以已知扩展名结尾。 */
const EDGE_FILEISH = /\.(md|mjs|js|json|yml|yaml|ps1|txt)$/i
/** shoot.mjs 运行时写到输出目录的产物，仓库里不存在是对的。 */
const RUNTIME_ARTIFACTS = new Set(['report.json'])
/** 首段落在这些仓库根目录时，仓库根解析失败只能归因 repoRoot，不许改记 skill:<x>。 */
const REPO_ROOT_SEGMENTS = new Set(['tests', 'lib', 'skills', 'docs', '.ui-studio'])
/** 集合名：每个 skill 各一份，多处命中属正确，不 WARN。 */
const COLLECTIVE_BASENAMES = new Set(['SKILL.md'])
/** 外部协议 / 绝对路径 / 家目录 / 纯锚点：不计仓库内边。 */
const EXTERNAL_TARGET = /^(?:[a-z][a-z0-9+.-]*:|\/|~|#)/i

/** 逐段精确比对的解析器：命中返回 true；缓存 readdirSync 结果，117 条边不重复读盘。 */
function makeExactCaseResolver(root) {
  const listings = new Map()
  const listDir = (absolutePath) => {
    if (!listings.has(absolutePath)) {
      let names = null
      try {
        names = new Set(readdirSync(absolutePath))
      } catch {
        names = null
      }
      listings.set(absolutePath, names)
    }
    return listings.get(absolutePath)
  }
  return (relativePath) => {
    const target = String(relativePath ?? '').replace(/\\/g, '/').replace(/^\.\//, '')
    const segments = target.split('/').filter(Boolean)
    if (!segments.length || target.includes('..')) return false
    let current = root
    for (const segment of segments) {
      const names = listDir(current)
      if (!names || !names.has(segment)) return false
      current = join(current, segment)
    }
    return true
  }
}

/** 每行生效的 skill 基准：取**最近一个把 skill 写成标题主语**的 ##/### 标题。
 *
 * 「主语」= 标题里的**第一个反引号路径**，且它以 `skills/<x>/` 开头（§6.1 / §6.8 / §6.9 都是这种写法）。
 * 为什么不是「标题里出现 skills/<x>/ 就算」：反例 M4 正是把 `skills/ui-review/SKILL.md` 塞进
 * §6.2 标题的括号里当补充说明——按出现就算，整节基准会被这句旁白劫持，132/137/144/159×2
 * 五条本来正确的边立刻变假 miss。按主语判定，旁白再多也只算旁白。
 * 为什么需要持久（不是每节重置）：SPEC §6.2–§6.7 的标题只写 `references/xxx.md`，
 * 基准来自 §6.1 的 ui-design；重置会让 117 那类跨 skill 写错落进「全 skill 唯一命中」兜底而被放过。
 */
function rootDocScopePerLine(lines) {
  const marks = []
  for (let i = 0; i < lines.length; i++) {
    const heading = /^#{2,3}\s+(.+)$/.exec(lines[i])
    if (!heading) continue
    const subject = /`([^`\s]+)`/.exec(heading[1])
    if (!subject) continue
    const match = /^skills\/([a-z0-9-]+)\//i.exec(subject[1])
    if (!match || !SKILL_DIRS.includes(match[1])) continue
    marks.push({ line: i, scope: match[1] })
  }
  const scopeAt = new Array(lines.length).fill(null)
  let cursor = -1
  for (let i = 0; i < lines.length; i++) {
    while (cursor + 1 < marks.length && marks[cursor + 1].line <= i) {
      cursor += 1
    }
    scopeAt[i] = cursor >= 0 ? marks[cursor].scope : null
  }
  return scopeAt
}

/** 「本包文件 | 上游文件」表：表头第 2 列指上游仓库，本包没有那个文件。 */
function upstreamColumnLines(lines) {
  const flags = new Array(lines.length).fill(false)
  for (let i = 0; i < lines.length; i++) {
    if (!/^\s*\|/.test(lines[i])) continue
    for (let j = i; j >= 0 && j >= i - 6; j--) {
      if (/\|\s*本包文件\s*\|/.test(lines[j])) {
        flags[i] = /上游文件/.test(lines[j])
        break
      }
      if (!/^\s*\|/.test(lines[j])) break
    }
  }
  return flags
}

/** P0 抽取：markdown 链接 + 反引号里「无空白且是文件类」的片段，按出现位置排序。 */
function collectEdgeCandidates(line) {
  const found = []
  for (const match of line.matchAll(/\[[^\]]*\]\(\s*([^)\s]+?)\s*\)/g)) {
    found.push({ raw: match[1], via: 'link', index: match.index })
  }
  for (const match of line.matchAll(/`([^`\s]+)`/g)) {
    if (!EDGE_FILEISH.test(match[1])) continue
    found.push({ raw: match[1], via: 'tick', index: match.index })
  }
  return found.sort((a, b) => a.index - b.index)
}

/** P2 模式型：返回 null 表示不是模式型，否则返回子型说明。 */
function patternKind(raw) {
  if (/[{}$*?<>]/.test(raw)) {
    if (raw.includes('{')) return 'brace 展开'
    if (/[<>]/.test(raw)) return '占位符'
    if (raw.includes('*')) return 'glob 通配'
    return '通配/占位符'
  }
  if (/\.\.\.|…/.test(raw)) return '省略号'
  if (/^\.[a-z0-9]+$/i.test(raw)) return '扩展名/文件类型'
  return null
}

/** 去掉锚点/查询串并统一正斜杠，得到仓库内相对路径。 */
function normalizeEdgeTarget(raw) {
  return String(raw).replace(/[#?].*$/, '').replace(/\\/g, '/').replace(/^\.\//, '')
}

/** 单条边的判定（互斥；顺序按方案 A3 §3 的 P1 → P5）。 */
function classifyRootDocEdge(context) {
  const { raw, via, file, line, fileDir, scope, inUpstreamColumn, exactCase, basenameIndex } = context
  const base = { file, line, raw, via, kind: null, category: null, base: null, resolved: null, verdict: null }

  // P1 外部 / 绝对 / 锚点
  if (EXTERNAL_TARGET.test(raw)) {
    return { ...base, kind: 'nonedge', category: 'N', base: 'external', verdict: 'skip', note: '外部/绝对/锚点引用，不计仓库内边' }
  }

  // P6 markdown 链接：基准只能是当前文件目录（本批 0 条，规则先独立成立）
  if (via === 'link') {
    const target = normalizeEdgeTarget(raw)
    const resolved = fileDir ? `${fileDir}/${target}` : target
    return {
      ...base,
      kind: 'link',
      category: 'A',
      base: fileDir ? 'fileDir' : 'repoRoot',
      resolved,
      verdict: exactCase(resolved) ? 'ok' : 'miss',
    }
  }

  // P2 模式型
  const reason = patternKind(raw)
  if (reason) return { ...base, kind: 'pattern', category: 'C', base: 'none', verdict: 'skip', note: reason }

  // P3 非边
  if (RUNTIME_ARTIFACTS.has(raw)) {
    return {
      ...base,
      kind: 'nonedge',
      category: 'N',
      base: 'runtime',
      verdict: 'skip',
      note: 'shoot.mjs 运行时写入输出目录的 report.json，不是仓库文件',
    }
  }
  if (inUpstreamColumn) {
    return {
      ...base,
      kind: 'nonedge',
      category: 'N',
      base: 'upstream',
      verdict: 'skip',
      note: '「本包文件 / 上游文件」表的上游列，指上游仓库，不在本包',
    }
  }

  // P4 名称型（无斜杠）：全仓基名索引，命中 ≥1 即过
  if (!raw.includes('/')) {
    const hits = basenameIndex.get(raw) ?? []
    const row = { ...base, kind: 'name', category: 'B', base: 'basenameIndex', resolved: hits.length === 1 ? hits[0] : null, verdict: hits.length ? 'ok' : 'miss', matchCount: hits.length }
    if (hits.length > 1) row.matches = hits
    if (hits.length > 1 && !COLLECTIVE_BASENAMES.has(raw)) {
      row.warn = 'ambiguous'
      row.note = `基名命中 ${hits.length} 处（同名多文件，无法确定指哪一份）`
    } else if (hits.length > 1) {
      row.note = `基名命中 ${hits.length} 处（集合名，多处命中属正确）`
    } else if (!hits.length) {
      row.note = '全仓没有这个文件名（拼写错误）'
    }
    return row
  }

  // P5 路径型（含斜杠），按序探测，命中即返回
  const target = normalizeEdgeTarget(raw)
  const fromFileDir = fileDir ? `${fileDir}/${target}` : target
  if (exactCase(fromFileDir)) {
    return { ...base, kind: 'path', category: 'A', base: fileDir ? 'fileDir' : 'repoRoot', resolved: fromFileDir, verdict: 'ok' }
  }
  if (exactCase(target)) {
    return { ...base, kind: 'path', category: 'A', base: 'repoRoot', resolved: target, verdict: 'ok' }
  }
  const firstSegment = target.split('/')[0]
  if (REPO_ROOT_SEGMENTS.has(firstSegment)) {
    return {
      ...base,
      kind: 'path',
      category: 'A',
      base: 'repoRoot',
      resolved: target,
      verdict: 'miss',
      note: '仓库根相对路径解析不到（首段是仓库根目录，不套 skill 基准）',
    }
  }
  if (SKILL_DIRS.includes(firstSegment) && exactCase(`skills/${target}`)) {
    return {
      ...base,
      kind: 'path',
      category: 'A',
      base: 'repoRoot(补 skills/)',
      resolved: `skills/${target}`,
      verdict: 'ok',
      warn: 'missing-skills-prefix',
      note: `缺 skills/ 前缀（建议改写为 skills/${target}）`,
    }
  }
  if (scope) {
    const inSkill = `skills/${scope}/${target}`
    return exactCase(inSkill)
      ? { ...base, kind: 'dirdesc', category: 'B', base: `skill:${scope}`, resolved: inSkill, verdict: 'ok' }
      : {
          ...base,
          kind: 'dirdesc',
          category: 'B',
          base: `skill:${scope}`,
          resolved: inSkill,
          verdict: 'miss',
          note: `基准已确定为 skill:${scope}，该目录下无此文件（不跨 skill 兜底）`,
        }
  }
  const hits = SKILL_DIRS.map((skill) => `skills/${skill}/${target}`).filter((candidate) => exactCase(candidate))
  if (hits.length === 1) {
    return {
      ...base,
      kind: 'dirdesc',
      category: 'B',
      base: `skill:${hits[0].split('/')[1]}`,
      resolved: hits[0],
      verdict: 'ok',
      note: '上下文未声明基准，靠全 skill 唯一命中',
    }
  }
  if (hits.length > 1) {
    return {
      ...base,
      kind: 'dirdesc',
      category: 'B',
      base: 'ambiguous',
      resolved: hits[0],
      verdict: 'miss',
      matches: hits,
      note: `多个 skill 目录都能解析（${hits.length}），无法定基`,
    }
  }
  return {
    ...base,
    kind: 'path',
    category: 'A',
    base: fileDir ? 'fileDir' : 'repoRoot',
    resolved: fromFileDir,
    verdict: 'miss',
    note: '五种基准都解析不到',
  }
}

/** 对四个根文档跑分类，返回逐条读数（不参与 PASS/FAIL 计数）。 */
export function classifyRootDocEdges(root) {
  const exactCase = makeExactCaseResolver(root)
  const basenameIndex = new Map()
  for (const relativePath of walkFiles(root)) {
    const name = relativePath.slice(relativePath.lastIndexOf('/') + 1)
    if (!basenameIndex.has(name)) basenameIndex.set(name, [])
    basenameIndex.get(name).push(relativePath)
  }
  const rows = []
  for (const file of ROOT_DOC_FILES) {
    if (!exists(root, file)) continue
    const lines = readText(root, file).replace(/\r\n/g, '\n').split('\n')
    const scopeAt = rootDocScopePerLine(lines)
    const upstream = upstreamColumnLines(lines)
    const fileDir = file.includes('/') ? file.slice(0, file.lastIndexOf('/')) : ''
    for (let i = 0; i < lines.length; i++) {
      let tickIndex = 0
      for (const candidate of collectEdgeCandidates(lines[i])) {
        if (candidate.via === 'tick') tickIndex += 1
        rows.push(
          classifyRootDocEdge({
            raw: candidate.raw,
            via: candidate.via,
            file,
            line: i + 1,
            fileDir,
            scope: scopeAt[i],
            inUpstreamColumn: upstream[i] && tickIndex >= 2,
            exactCase,
            basenameIndex,
          }),
        )
      }
    }
  }
  return rows
}

/** `--debug-edges`：按 file/line 顺序打印 117 条，可选把同一份读数写成 JSON。 */
export function printRootDocEdges(root, jsonPath) {
  const rows = classifyRootDocEdges(root)
  const count = (predicate) => rows.filter(predicate).length
  const byCategory = { A: 0, B: 0, C: 0, N: 0 }
  for (const row of rows) byCategory[row.category] += 1
  const totals = {
    edges: rows.length,
    byCategory,
    byVerdict: { ok: count((row) => row.verdict === 'ok'), miss: count((row) => row.verdict === 'miss'), skip: count((row) => row.verdict === 'skip') },
  }
  if (jsonPath) {
    writeFileSync(jsonPath, `${JSON.stringify({ generatedFrom: root, totals, rows }, null, 1)}\n`, 'utf8')
    console.log(`A3 边读数已写入：${jsonPath}`)
  }
  console.log(
    `A3 根文档引用边 · ${totals.edges} 条 · A ${byCategory.A} / B ${byCategory.B} / C ${byCategory.C} / N ${byCategory.N} · ok ${totals.byVerdict.ok} / miss ${totals.byVerdict.miss} / skip ${totals.byVerdict.skip}`,
  )
  console.log('file:line\traw\tkind\tcategory\tbase\tverdict')
  for (const row of rows) {
    console.log([`${row.file}:${row.line}`, row.raw, row.kind, row.category, row.base, row.verdict].join('\t'))
  }
  const flagged = rows.filter((row) => row.warn)
  if (flagged.length) {
    console.log('')
    console.log(`WARN ${flagged.length} 条（兜底必须进清单）：`)
    for (const row of flagged) console.log(`  ! ${row.file}:${row.line} ${row.raw} · ${row.warn} · ${row.note}`)
  }
  const missed = rows.filter((row) => row.verdict === 'miss')
  if (missed.length) {
    console.log('')
    console.log(`MISS ${missed.length} 条（第 9 项已是硬门禁：miss 即 FAIL）：`)
    for (const row of missed) console.log(`  ✗ ${row.file}:${row.line} ${row.raw} · ${row.base} · ${row.note ?? ''}`)
  }
  return rows
}
