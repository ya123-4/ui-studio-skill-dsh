#!/usr/bin/env node
// ui-studio-skill-dsh 结构自检 —— 逐条实现 docs/SPEC.md §9 的 10 项：
// 第 1–7 项为文件/篇幅/禁词/链接等结构检查；第 8 项扫上架 skill 内容的引用边（G1），
// 第 9 项扫四个根文档的引用边（G2，miss = FAIL）；第 10 项以子进程方式跑
// tests/host-load.mjs，把宿主调用契约（进程内 apply / 配置回退 / cordis.patch 结构）
// 也纳入每次 `npm test` 的回归范围 —— 断言数以 `tests/host-load.mjs` 自身输出为准，这里不复制。
//
// 用法：
//   node tests/smoke.mjs                 # 检查本仓库（默认 root = 本文件的上一级）
//   node tests/smoke.mjs --root <目录>    # 检查任意目录（用于反例验证：坏输入必须 FAIL）
//
// 输出逐条明细 + `PASS n / FAIL n`，任一 FAIL 退出码 1。
//
// 判据纪律（不要为了变绿改这些数字）：
//   * description 长度按**字符数**计（Array.from），不是字节数；
//   * 禁词扫描覆盖"上架文件"，唯一豁免是扫描器自己（本文件持有针列表）；
//   * `package.json` 的 files 必须覆盖除 package.json / .gitignore / docs/ 之外的
//     所有仓库文件——漏列的文件不会进 npm 包，属真实缺陷。
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const USAGE = [
  'ui-studio-skill-dsh 结构自检（SPEC §9 十项：第 1–7 项结构检查 + 第 8–9 项引用边 + 第 10 项宿主调用契约）',
  '',
  '  node tests/smoke.mjs                 检查本仓库',
  '  node tests/smoke.mjs --root <目录>    检查指定目录（反例验证用）',
  '  node tests/smoke.mjs --debug-edges   只打印四个根文档的 117 条引用边读数（不参与 PASS/FAIL）',
  '  node tests/smoke.mjs --debug-edges-json <文件>  同上，并把读数写成 JSON',
].join('\n')

/** SPEC §5.3：篇幅上限。 */
const SKILL_MD_MAX_BYTES = 12 * 1024
const REFERENCE_MD_MAX_BYTES = 8 * 1024
/** SPEC §6.8：report-template.md 更严的 6KB（不在 §9 的 10 项里，只记 WARN）。 */
const REPORT_TEMPLATE_MAX_BYTES = 6 * 1024
/** SPEC §5.2：description 字符数区间。 */
const DESCRIPTION_MIN_CHARS = 200
const DESCRIPTION_MAX_CHARS = 400

/** 五个 skill 的目录名（SPEC §4）。 */
const SKILL_DIRS = ['ui-design', 'ui-review', 'ui-craft', 'ui-copy', 'ui-native']

/** SPEC §5.5 / §9.4：全文禁词。 */
const BANNED_TOKENS = ['CLAUDE_SKILL_DIR', 'allowed-tools', 'oilloil.org', 'recommend_once', 'OIL_UPDATE_CHECK']

/** 扫描器自己持有针列表，必须排除在外，否则针被自己的检查搜到。 */
const BANNED_SCAN_EXEMPT = new Set(['tests/smoke.mjs'])

/** 不会进 npm 包、也不参与 §9 检查的路径。
 *
 * `tests/` 也在其中：本文件是**开发仓库里的门禁**，它的必填清单里含
 * `docs/SPEC.md`（内部契约）与 `.gitignore`（npm 永不打包）这类按设计不会进包的文件，
 * 所以它不随包发布——否则装好的包里跑它必然红，那是陷阱而不是校验。
 * 仓库根照跑不误：`node tests/smoke.mjs`。
 *
 * `.auditrules.yml` 同理：仓库根的审计规则配置是开发门禁用，npm 不打包根目录
 * dotfile，`package.json` 的 files 也不列它 —— 与 `.gitignore` 同一类。
 */
const NOT_SHIPPED_EXACT = new Set(['package.json', '.gitignore', '.auditrules.yml'])
const NOT_SHIPPED_PREFIXES = ['docs/', 'tests/', '.git/', 'node_modules/', '.ui-studio/']
/** 构建产物：`npm pack` 出来的 tarball 不是上架源文件（.gitignore 同样忽略 *.tgz），不参与 files 覆盖检查。 */
const NOT_SHIPPED_SUFFIXES = ['.tgz', '.tar.gz', '.zip']

/** 遍历时整体跳过的目录。 */
const SKIP_DIRS = new Set(['.git', 'node_modules', '.ui-studio', 'tmp'])

/** SPEC §3 全清单（root 相对路径，正斜杠）。 */
const REQUIRED_FILES = [
  'package.json',
  'cordis.patch.yml',
  'lib/index.js',
  'LICENSE',
  'THIRD_PARTY_NOTICES.md',
  'PROVENANCE.json',
  'README.md',
  'README.zh.md',
  '.gitignore',
  'docs/SPEC.md',
  'tests/smoke.mjs',
  // ui-design
  'skills/ui-design/SKILL.md',
  'skills/ui-design/references/direction.md',
  'skills/ui-design/references/structure.md',
  'skills/ui-design/references/evidence.md',
  'skills/ui-design/references/review-protocol.md',
  'skills/ui-design/references/visual-language.md',
  'skills/ui-design/references/motion.md',
  'skills/ui-design/references/scroll-narrative.md',
  'skills/ui-design/references/media.md',
  'skills/ui-design/references/layout-and-viewport.md',
  'skills/ui-design/scripts/shoot.mjs',
  'skills/ui-design/scripts/chrome.mjs',
  // ui-review
  'skills/ui-review/SKILL.md',
  'skills/ui-review/references/scoring.md',
  'skills/ui-review/references/report-template.md',
  // ui-craft
  'skills/ui-craft/SKILL.md',
  'skills/ui-craft/references/hierarchy.md',
  'skills/ui-craft/references/spacing.md',
  'skills/ui-craft/references/typography.md',
  'skills/ui-craft/references/color.md',
  'skills/ui-craft/references/depth.md',
  'skills/ui-craft/references/imagery.md',
  'skills/ui-craft/references/polish.md',
  'skills/ui-craft/references/anti-slop.md',
  'skills/ui-craft/references/a11y.md',
  // ui-copy
  'skills/ui-copy/SKILL.md',
  'skills/ui-copy/references/patterns.md',
  // ui-native
  'skills/ui-native/SKILL.md',
  'skills/ui-native/references/m3-visual.md',
  'skills/ui-native/references/android-density.md',
  'skills/ui-native/references/components-craft.md',
  'skills/ui-native/references/compose-pitfalls.md',
]

// ---------------------------------------------------------------------------
// 小工具
// ---------------------------------------------------------------------------

function toPosix(path) {
  return path.split(sep).join('/')
}

function exists(root, relativePath) {
  return existsSync(join(root, relativePath))
}

function readText(root, relativePath) {
  return readFileSync(join(root, relativePath), 'utf8')
}

/** 递归收集文件（跳过大目录与符号链接，避免踩到 profile 里的 node_modules）。 */
function walkFiles(root) {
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

function isShipped(relativePath) {
  if (NOT_SHIPPED_EXACT.has(relativePath)) return false
  if (NOT_SHIPPED_SUFFIXES.some((suffix) => relativePath.endsWith(suffix))) return false
  return !NOT_SHIPPED_PREFIXES.some((prefix) => relativePath.startsWith(prefix))
}

/** 极简 YAML frontmatter 解析：够用于 name / description（含 > | 块标量与引号）。 */
function parseFrontmatter(text) {
  const lines = String(text ?? '').replace(/\r\n/g, '\n').split('\n')
  if (lines.length === 0 || lines[0].trim() !== '---') {
    return { ok: false, reason: '首行不是 ---' }
  }
  const end = lines.findIndex((line, index) => index > 0 && line.trim() === '---')
  if (end === -1) return { ok: false, reason: '缺少结束的 ---' }

  const meta = {}
  const body = lines.slice(1, end)
  for (let i = 0; i < body.length; i++) {
    const match = /^([A-Za-z0-9_-]+):(.*)$/.exec(body[i])
    if (!match) continue
    const key = match[1]
    let value = match[2].trim()
    if (value === '' || /^[|>][-+]?$/.test(value)) {
      const collected = []
      while (i + 1 < body.length && /^\s+\S/.test(body[i + 1])) collected.push(body[++i].trim())
      value = collected.join(' ')
    } else if (value.length >= 2 && value[0] === value[value.length - 1] && (value[0] === '"' || value[0] === "'")) {
      value = value.slice(1, -1).replace(/\\(.)/g, '$1')
    }
    meta[key] = value
  }
  return { ok: true, meta }
}

/** 字符数（SPEC §5.2 的"字"）：按码点计，中日韩各算 1。 */
function charCount(text) {
  return Array.from(String(text ?? '')).length
}

/** npm files 条目匹配：文件、目录前缀、或含 * / ** 的 glob。 */
function matchesFilesEntry(relativePath, entry) {
  const target = String(entry).replace(/^\.\//, '').replace(/\/+$/, '')
  if (!target) return false
  if (relativePath === target) return true
  if (relativePath.startsWith(`${target}/`)) return true
  if (!/[*?]/.test(target)) return false
  const pattern = target
    .split('')
    .map((char) => (char === '*' ? '*' : char.replace(/[.+^${}()|[\]\\]/g, '\\$&')))
    .join('')
    .replace(/\*\*\/?/g, '\u0000')
    .replace(/\*/g, '[^/]*')
    .replace(/\u0000/g, '(?:.*/)?')
  try {
    return new RegExp(`^${pattern}$`).test(relativePath)
  } catch {
    return false
  }
}

// ---------------------------------------------------------------------------
// 结构检查（第 1–7 项）：每项返回 { ok, label, detail? }[]，ok=false 计 FAIL
// ---------------------------------------------------------------------------

function checkRequiredFiles(root) {
  return REQUIRED_FILES.map((relativePath) => ({
    ok: exists(root, relativePath),
    label: relativePath,
    detail: exists(root, relativePath) ? undefined : '文件不存在',
  }))
}

function checkSkillFrontmatter(root) {
  const entries = []
  for (const dir of SKILL_DIRS) {
    const relativePath = `skills/${dir}/SKILL.md`
    if (!exists(root, relativePath)) {
      entries.push({ ok: false, label: relativePath, detail: 'SKILL.md 缺失，无法校验 frontmatter' })
      continue
    }
    const parsed = parseFrontmatter(readText(root, relativePath))
    if (!parsed.ok) {
      entries.push({ ok: false, label: `${relativePath} · frontmatter`, detail: parsed.reason })
      continue
    }
    const { name: skillName, description } = parsed.meta
    entries.push({
      ok: typeof skillName === 'string' && skillName.trim() === dir,
      label: `${relativePath} · name = 目录名（期望「${dir}」）`,
      detail: typeof skillName === 'string' ? `实得「${skillName}」` : 'frontmatter 里没有 name',
    })

    const text = typeof description === 'string' ? description.trim() : ''
    const count = charCount(text)
    entries.push({
      ok: count >= DESCRIPTION_MIN_CHARS && count <= DESCRIPTION_MAX_CHARS,
      label: `${relativePath} · description 字符数 ${count}（要求 ${DESCRIPTION_MIN_CHARS}–${DESCRIPTION_MAX_CHARS}）`,
      detail:
        count >= DESCRIPTION_MIN_CHARS && count <= DESCRIPTION_MAX_CHARS
          ? undefined
          : count === 0
            ? 'frontmatter 里没有 description'
            : `超出区间 ${count < DESCRIPTION_MIN_CHARS ? DESCRIPTION_MIN_CHARS - count : count - DESCRIPTION_MAX_CHARS} 字`,
    })

    const missing = ['用于', '不用于'].filter((token) => !text.includes(token))
    entries.push({
      ok: missing.length === 0,
      label: `${relativePath} · description 含「用于」与「不用于」`,
      detail: missing.length ? `缺少：${missing.join('、')}` : undefined,
    })
  }
  return entries
}

function checkSizes(root) {
  const entries = []
  const targets = []
  for (const dir of SKILL_DIRS) {
    const skillPath = `skills/${dir}/SKILL.md`
    if (exists(root, skillPath)) targets.push({ path: skillPath, limit: SKILL_MD_MAX_BYTES })
    const referencesDir = join(root, 'skills', dir, 'references')
    let names = []
    try {
      names = readdirSync(referencesDir)
    } catch {
      names = []
    }
    for (const name of names.filter((item) => item.endsWith('.md')).sort()) {
      targets.push({ path: `skills/${dir}/references/${name}`, limit: REFERENCE_MD_MAX_BYTES })
    }
  }
  for (const { path: relativePath, limit } of targets) {
    const bytes = statSync(join(root, relativePath)).size
    entries.push({
      ok: bytes <= limit,
      label: `${relativePath} · ${bytes}B（上限 ${limit}B）`,
      detail: bytes <= limit ? undefined : `超出 ${bytes - limit}B`,
    })
  }
  // SPEC §6.8 的 6KB 是 §9 之外的更严约束：只记 WARN，不改变 PASS/FAIL。
  const templatePath = 'skills/ui-review/references/report-template.md'
  if (exists(root, templatePath)) {
    const bytes = statSync(join(root, templatePath)).size
    if (bytes > REPORT_TEMPLATE_MAX_BYTES) {
      entries.push({
        ok: true,
        warn: true,
        label: `${templatePath} · ${bytes}B 超过 SPEC §6.8 的 6KB（不在 §9 十项内，仅提示）`,
      })
    }
  }
  return entries
}

function checkBannedTokens(root) {
  const entries = []
  const files = walkFiles(root).filter((relativePath) => isShipped(relativePath) && !BANNED_SCAN_EXEMPT.has(relativePath))
  // 只在被豁免的文件确实落在扫描集合里时才提示；tests/ 不再随包发布，通常不会出现在这里。
  const exempt = [...BANNED_SCAN_EXEMPT].filter((relativePath) => files.includes(relativePath))
  if (exempt.length) {
    entries.push({
      ok: true,
      warn: true,
      label: `豁免扫描：${exempt.join('、')}（本文件持有禁词列表，不能搜自己）`,
    })
  }
  for (const relativePath of files) {
    let text
    try {
      text = readText(root, relativePath)
    } catch {
      continue
    }
    for (const token of BANNED_TOKENS) {
      const index = text.indexOf(token)
      if (index === -1) continue
      const line = text.slice(0, index).split('\n').length
      entries.push({
        ok: false,
        label: `${relativePath}:${line} · 命中禁词「${token}」`,
        detail: `SPEC §5.5：禁止 Claude Code 专有语法与推广/联网检查语法`,
      })
    }
  }
  entries.push({
    ok: true,
    label: `扫描 ${files.length} 个上架文件 × ${BANNED_TOKENS.length} 个禁词`,
  })
  return entries
}

function checkReferenceLinks(root) {
  const entries = []
  // 只认带斜杠的路径：裸 `spacing.md` 是文字引用，不是相对链接（那会误报）。
  const pattern = /(?:^|[\s`'"([{（【])((?:\.{1,2}\/|[\w.-]+\/)[\w./-]*\.md)/g
  for (const dir of SKILL_DIRS) {
    const relativePath = `skills/${dir}/SKILL.md`
    if (!exists(root, relativePath)) {
      entries.push({ ok: false, label: `${relativePath} · 相对链接`, detail: 'SKILL.md 缺失，无法校验链接' })
      continue
    }
    const text = readText(root, relativePath).replace(/\r\n/g, '\n')
    let count = 0
    for (const match of text.matchAll(pattern)) {
      const link = match[1]
      count += 1
      const line = text.slice(0, match.index).split('\n').length
      const expected = resolve(dirname(join(root, relativePath)), link)
      const ok = existsSync(expected)
      entries.push({
        ok,
        label: `${relativePath}:${line} · ${link}`,
        detail: ok ? undefined : `解析不到：${expected}`,
      })
    }
    entries.push({
      ok: true,
      label: `${relativePath} · 共 ${count} 条 references ../ 相对链接`,
    })
  }
  return entries
}

/** 第 8 项：全仓 skill `.md` 之间的相对引用边必须真实存在。
 *
 * 与第 5 项分工不同：第 5 项只看 **SKILL.md 正文**里带斜杠的 `../` 链接；
 * 这一项扫 **4 个 SKILL.md + 全部 references/*.md** 之间的引用边。
 *
 * 本仓大量引用写在反引号里（``见 `references/ugly-signals.md` ``），不全是 markdown 链接语法，
 * 两种都抓：
 *   * markdown 链接 `[text](path.md)` 与反引号里**含 `/`** 的片段 —— 按路径语义严格解析
 *     （相对当前文件所在目录），目标不存在即 FAIL；
 *   * 反引号里的**裸文件名**（如 `` `ugly-signals.md` ``）—— 本仓拿它当"规则名"引用，
 *     常跨 skill 指向（ui-design 的正文引 ui-craft 的 typography.md），所以按名字判定：
 *     同目录 → 同级 references/ → 全仓同名 `.md`，三处都没有才 FAIL（抓拼错）。
 * 过滤：协议/绝对路径/`~`/锚点、含 `<>{}$*?` 的模板占位、含空白的片段（如 `` `spacing.md R3` ``、
 * `` `node tests/smoke.mjs` ``）。
 * 出处行（`>` 引用块且写明「改编自/摘自/来源」）的路径指向上游项目，本包内本就不存在，
 * 不做存在性判定，只记 WARN，不静默吞掉。
 */
const REF_EDGE_ATTRIBUTION = /(改编自|改编于|译自|摘自|来源[:：]|adapted from|translated from)/i

/** 仓库内全部 `.md` 的基名索引（裸文件名引用的兜底判定依据）。 */
function collectMarkdownBasenames(root) {
  const byBasename = new Map()
  for (const relativePath of walkFiles(root)) {
    if (!relativePath.endsWith('.md')) continue
    const name = relativePath.slice(relativePath.lastIndexOf('/') + 1)
    if (!byBasename.has(name)) byBasename.set(name, [])
    byBasename.get(name).push(relativePath)
  }
  return byBasename
}

/** 反引号/链接里的片段是不是"相对 .md 引用"；返回 null 表示跳过，否则给出去掉锚点后的目标。 */
function normalizeReferenceTarget(raw, isLink) {
  if (!isLink && /\s/.test(raw)) return null // `spacing.md R3`、命令行片段
  if (/[<>{}$*?`]/.test(raw)) return null // 模板占位 / glob
  if (/^(?:[A-Za-z][A-Za-z0-9+.-]*:|\/|~|#)/.test(raw)) return null // http(s):、mailto:、绝对路径、~、锚点
  const target = raw.replace(/[#?].*$/, '')
  if (!/\.md$/i.test(target)) return null
  return target
}

function checkMarkdownReferenceEdges(root) {
  const entries = []
  // 只扫上架 skill 内容：README / THIRD_PARTY_NOTICES / docs 里的 `.md` 多为第三方上游列、
  // 目录树示意与散文路径，不是本包内的导航边（见验收报告「扫不到什么」）。
  const files = walkFiles(root).filter((relativePath) => relativePath.startsWith('skills/') && relativePath.endsWith('.md'))
  const byBasename = collectMarkdownBasenames(root)
  const LINK_PATTERN = /\[[^\]]*\]\(\s*([^)\s]+?)\s*\)/g
  const TICK_PATTERN = /`([^`\n]+)`/g
  let edges = 0
  let filtered = 0

  for (const relativePath of files) {
    let text
    try {
      text = readText(root, relativePath).replace(/\r\n/g, '\n')
    } catch {
      continue
    }
    const lines = text.split('\n')
    const baseDir = relativePath.includes('/') ? relativePath.slice(0, relativePath.lastIndexOf('/')) : ''
    const found = []
    for (const [pattern, isLink] of [
      [LINK_PATTERN, true],
      [TICK_PATTERN, false],
    ]) {
      for (const match of text.matchAll(pattern)) {
        const raw = match[1]
        const target = normalizeReferenceTarget(raw, isLink)
        if (!target) {
          if (raw.includes('.md')) filtered += 1
          continue
        }
        found.push({ raw, target, isLink, line: text.slice(0, match.index).split('\n').length })
      }
    }

    for (const { raw, target, line } of found.sort((a, b) => a.line - b.line)) {
      edges += 1
      const resolved = resolve(root, baseDir, target)
      const sourceLine = lines[line - 1] ?? ''
      if (existsSync(resolved)) continue

      const bare = !target.includes('/')
      const siblingRef = bare && byBasename.get(target)
      const ok = Boolean(siblingRef && siblingRef.length)
      if (ok) continue
      if (/^\s*>/.test(sourceLine) && REF_EDGE_ATTRIBUTION.test(sourceLine)) {
        entries.push({
          ok: true,
          warn: true,
          label: `${relativePath}:${line} · ${raw}`,
          detail: '出处行（`>` 引用块）指向上游项目路径，未做存在性判定',
        })
        continue
      }
      entries.push({
        ok: false,
        label: `${relativePath}:${line} · ${raw}`,
        detail: bare
          ? `解析不到 → ${resolved}（同目录、同级 references/ 与全仓都没有同名 .md，疑似拼错）`
          : `解析不到 → ${resolved}`,
      })
    }
  }

  entries.push({
    ok: true,
    label: `扫描 ${files.length} 个 .md · 共 ${edges} 条相对引用边${filtered ? `（另跳过 ${filtered} 个非路径片段）` : ''}`,
  })
  return entries
}

function checkNodeCheck(root) {
  const entries = []
  const targets = new Set()
  if (exists(root, 'lib/index.js')) targets.add('lib/index.js')
  for (const relativePath of walkFiles(root)) {
    if (relativePath.endsWith('.mjs')) targets.add(relativePath)
  }
  const sorted = [...targets].sort()
  if (!sorted.length) {
    entries.push({ ok: false, label: '没有可做 node --check 的文件' })
    return entries
  }
  for (const relativePath of sorted) {
    const result = spawnSync(process.execPath, ['--check', join(root, relativePath)], { encoding: 'utf8' })
    const ok = result.status === 0
    entries.push({
      ok,
      label: `node --check ${relativePath}`,
      detail: ok ? undefined : [result.stdout, result.stderr].filter(Boolean).join('\n').trim() || `退出码 ${result.status}`,
    })
  }
  return entries
}

function checkFilesCoverage(root) {
  const entries = []
  const manifestPath = join(root, 'package.json')
  if (!existsSync(manifestPath)) {
    return [{ ok: false, label: 'package.json', detail: '不存在，无法校验 files 覆盖' }]
  }
  let manifest
  try {
    manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  } catch (error) {
    return [{ ok: false, label: 'package.json', detail: `JSON 解析失败：${error.message}` }]
  }
  const files = Array.isArray(manifest.files) ? manifest.files : []
  entries.push({
    ok: files.length > 0,
    label: `package.json · files 条目 ${files.length} 个`,
    detail: files.length ? undefined : 'files 为空，npm pack 只会带默认文件',
  })

  const missing = []
  for (const relativePath of walkFiles(root)) {
    if (!isShipped(relativePath)) continue
    if (files.some((entry) => matchesFilesEntry(relativePath, entry))) continue
    missing.push(relativePath)
  }
  entries.push({
    ok: missing.length === 0,
    label: `package.json · files 覆盖全部上架文件（漏 ${missing.length} 个）`,
    detail: missing.length ? missing.join('\n') : undefined,
  })
  return entries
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
const ROOT_DOC_FILES = ['README.md', 'README.zh.md', 'THIRD_PARTY_NOTICES.md', 'docs/SPEC.md']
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
function classifyRootDocEdges(root) {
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
function printRootDocEdges(root, jsonPath) {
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

// ---------------------------------------------------------------------------
// 运行
// ---------------------------------------------------------------------------

/** S5：把 4 个根文档的引用边分类接进主流程，并**收紧为 FAIL**（方案 §8.1 S5）。
 *
 * miss → ok:false，计 FAIL 并让退出码为 1；两种兜底（ambiguous / missing-skills-prefix）
 * 仍是 ok+WARN，只提示不拦截；skip（C 模式型 / N 非边）既不算通过也不算失败，只计入
 * detail 的边数读数。分类器自身抛错仍按 harness 默认 FAIL，不许吞掉。
 * 计数只挂在**第一条**条目上：不额外制造通过条目，无 miss 时 PASS 计数保持 174。
 */
function checkRootDocEdges(root) {
  const rows = classifyRootDocEdges(root)
  const count = (predicate) => rows.filter(predicate).length
  const byCategory = { A: 0, B: 0, C: 0, N: 0 }
  for (const row of rows) byCategory[row.category] += 1
  const scannedDocs = ROOT_DOC_FILES.filter((file) => exists(root, file)).length
  const summary =
    `扫描 ${scannedDocs} 个根文档 · ${rows.length} 条边（A ${byCategory.A} / B ${byCategory.B} / C ${byCategory.C} / N ${byCategory.N}）` +
    ` · ok ${count((row) => row.verdict === 'ok')} / miss ${count((row) => row.verdict === 'miss')} / skip ${count((row) => row.verdict === 'skip')}`

  const entries = []
  for (const row of rows) {
    if (row.verdict !== 'miss') continue
    entries.push({
      ok: false,
      label: `${row.file}:${row.line} ${row.raw} · base=${row.base} · ${row.note ?? '无说明'}`,
    })
  }
  for (const row of rows) {
    if (!row.warn) continue
    entries.push({ ok: true, warn: true, label: `${row.file}:${row.line} ${row.raw} · ${row.warn} · ${row.note ?? ''}` })
  }
  if (!entries.length) return [{ ok: true, label: `${rows.length} 条边全部 ok/skip，无 miss 也无兜底 WARN`, detail: summary }]
  entries[0].detail = summary
  return entries
}

// ---------------------------------------------------------------------------
// 宿主调用契约（第 10 项）：把独立可跑的宿主加载测试当子进程接进回归
//
// tests/host-load.mjs 是**单一事实源**（断言数以它自身输出为准，`node tests/host-load.mjs` 可单独跑），
// 这里刻意不复制它的任何断言：接进来只是为了让 `npm test` 每次都真的跑到它。
// 判据比退出码更细一层 —— 末行必须同时给出 PASS 与 FAIL 0。只看退出码的话，
// 「某条断言挂掉」「脚本直接崩掉」「压根没输出」三种情况长得一样，detail 里也说不清。
// 路径由 root 派生（默认 root = resolve(HERE, '..')），不硬编码绝对路径，`--root <副本>`
// 时跑的就是副本自己的宿主契约测试。
// ---------------------------------------------------------------------------

/** 子进程超时：host-load 实测 < 2 s，30 s 足够，且不会把挂死的子进程拖成整轮卡住。 */
const HOST_LOAD_TIMEOUT_MS = 30_000
/** 失败时贴进 detail 的末尾行数：够看出「失败明细」里的断言名，又不淹没其余项。 */
const HOST_LOAD_TAIL_LINES = 12

/** 取 stdout/stderr 末尾若干行（去掉行尾 \r 与纯空行）。 */
function tailLines(text, count) {
  return String(text ?? '')
    .split('\n')
    .map((line) => line.replace(/\r$/, ''))
    .filter((line) => line.trim())
    .slice(-count)
}

function checkHostLoad(root) {
  const relativePath = 'tests/host-load.mjs'
  const scriptPath = join(root, relativePath)
  if (!existsSync(scriptPath)) {
    return [
      {
        ok: false,
        label: `子进程 ${relativePath}`,
        detail: `root 下找不到 ${relativePath}，无法验证宿主调用契约（本项不接受「文件不在所以跳过」）`,
      },
    ]
  }
  const result = spawnSync(process.execPath, [scriptPath], { encoding: 'utf8', timeout: HOST_LOAD_TIMEOUT_MS })
  const stdout = result.stdout ?? ''
  const stderr = result.stderr ?? ''
  const summary = /HOST-LOAD\s+(PASS|FAIL)\b[^\n]*PASS\s+(\d+)\s*\/\s*FAIL\s+(\d+)/.exec(stdout)
  const timedOut = Boolean(result.error && result.error.code === 'ETIMEDOUT')
  const ok = !timedOut && result.status === 0 && Boolean(summary) && summary[1] === 'PASS' && summary[3] === '0'
  const label = `子进程 node ${relativePath}（宿主调用契约：import / apply / 配置回退 / cordis.patch）`
  if (ok) return [{ ok: true, label, detail: `${summary[2]} 条断言全过` }]

  const detail = []
  if (timedOut) detail.push(`子进程超时（> ${HOST_LOAD_TIMEOUT_MS / 1000} s），宿主契约测试未跑完`)
  if (result.error && !timedOut) detail.push(`spawn 失败：${result.error.message}`)
  detail.push(
    `退出码 ${String(result.status)}${result.signal ? ` · 信号 ${result.signal}` : ''}` +
      `${summary ? ` · ${summary[0].trim()}` : ' · 输出里没有 HOST-LOAD 汇总行'}`,
  )
  for (const line of tailLines(stdout, HOST_LOAD_TAIL_LINES)) detail.push(`stdout| ${line}`)
  for (const line of tailLines(stderr, HOST_LOAD_TAIL_LINES)) detail.push(`stderr| ${line}`)
  return [{ ok: false, label, detail: detail.join('\n') }]
}

const CHECKS = [
  { id: 1, title: '必填文件存在（SPEC §3 全清单）', run: checkRequiredFiles },
  { id: 2, title: 'SKILL.md frontmatter / name / description 200–400 字符', run: checkSkillFrontmatter },
  { id: 3, title: '篇幅上限：SKILL.md ≤ 12KB，references/*.md ≤ 8KB', run: checkSizes },
  { id: 4, title: '全文禁词扫描', run: checkBannedTokens },
  { id: 5, title: 'SKILL.md 相对链接真实存在', run: checkReferenceLinks },
  { id: 6, title: 'node --check 通过 lib/index.js 与全部 .mjs', run: checkNodeCheck },
  { id: 7, title: 'package.json files 覆盖全部上架文件', run: checkFilesCoverage },
  { id: 8, title: '全仓 .md 相对引用边真实存在（markdown 链接 + 反引号路径）', run: checkMarkdownReferenceEdges },
  { id: 9, title: '根文档（README/README.zh/SPEC/TPN）引用边：miss = FAIL，兜底 WARN', run: checkRootDocEdges },
  { id: 10, title: '宿主调用契约（进程内 apply / 配置回退 / cordis.patch 结构）', run: checkHostLoad },
]

function parseArgv(argv) {
  let root = resolve(HERE, '..')
  let debugEdges = false
  let debugEdgesJson = null
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--root') {
      const value = argv[i + 1]
      if (!value) {
        console.error('--root 需要一个目录参数')
        process.exit(2)
      }
      root = resolve(value)
      i += 1
    } else if (arg.startsWith('--root=')) {
      root = resolve(arg.slice('--root='.length))
    } else if (arg === '--debug-edges') {
      debugEdges = true
    } else if (arg === '--debug-edges-json') {
      const value = argv[i + 1]
      if (!value) {
        console.error('--debug-edges-json 需要一个文件路径')
        process.exit(2)
      }
      debugEdgesJson = resolve(value)
      i += 1
    } else if (arg.startsWith('--debug-edges-json=')) {
      debugEdgesJson = resolve(arg.slice('--debug-edges-json='.length))
    } else if (arg === '--help' || arg === '-h') {
      console.log(USAGE)
      process.exit(0)
    } else {
      console.error(`不认识的参数：${arg}\n\n${USAGE}`)
      process.exit(2)
    }
  }
  return { root, debugEdges, debugEdgesJson }
}

const { root: ROOT, debugEdges: DEBUG_EDGES, debugEdgesJson: DEBUG_EDGES_JSON } = parseArgv(process.argv.slice(2))
if (!existsSync(ROOT)) {
  console.error(`root 不存在：${ROOT}`)
  process.exit(2)
}

// 已进 CHECKS（第 9 项），miss 改变 PASS/FAIL 与退出码；下面这段只是 `--debug-edges` 的读数打印出口。
if (DEBUG_EDGES || DEBUG_EDGES_JSON) {
  printRootDocEdges(ROOT, DEBUG_EDGES_JSON)
  process.exit(0)
}

console.log(`ui-studio-skill-dsh smoke · root: ${ROOT}`)

let pass = 0
let fail = 0
let warn = 0

for (const check of CHECKS) {
  let entries
  try {
    entries = check.run(ROOT)
  } catch (error) {
    entries = [{ ok: false, label: '检查自身抛错', detail: error instanceof Error ? error.message : String(error) }]
  }
  const failed = entries.filter((entry) => !entry.ok).length
  const warned = entries.filter((entry) => entry.ok && entry.warn).length
  console.log(`\n[${check.id}] ${check.title} — ${entries.length - failed} 通过 / ${failed} 失败`)
  for (const entry of entries) {
    const mark = entry.ok ? (entry.warn ? '!' : '✓') : '✗'
    console.log(`  ${mark} ${entry.label}`)
    if (entry.detail) {
      for (const line of String(entry.detail).split('\n')) console.log(`      ${line}`)
    }
  }
  pass += entries.length - failed
  fail += failed
  warn += warned
}

console.log('')
console.log(`${fail === 0 ? 'SMOKE PASS' : 'SMOKE FAIL'} · PASS ${pass} / FAIL ${fail}${warn ? ` / WARN ${warn}` : ''}`)
console.log(`root: ${ROOT} · 上架文件 ${walkFiles(ROOT).filter(isShipped).length} 个`)
process.exit(fail === 0 ? 0 : 1)
