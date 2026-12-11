# ui-studio-skill-dsh

A DeepSeek Harness (DSH) skill bundle that adds the two things page-template packs do not give you:
**judgeable design decisions** and a **real screenshot evidence loop**.

MIT · v0.4.1 · DSH profile plugin (7 skills + 3 zero-model slash commands).

## What it installs

| Skill | Use it for | Not for |
|---|---|---|
| `ui-design` | new screens, redesigns, component polish, optimising an existing app, rebuilding from a screenshot | pure business logic, API work, refactors with no visual change, mechanical edits whose approach is already settled |
| `ui-review` | read-only design review of existing UI, scores + fix list, pre-delivery QA | editing files (it is read-only), building UI from scratch |
| `ui-craft` | looking up one measurable rule: which spacing step, how to fix hierarchy, contrast thresholds, how to remove the "AI look" | when a full process is needed (that is `ui-design`) |
| `ui-copy` | writing or rewriting Chinese software UI copy: buttons, menus, empty states, error messages, loading states, confirm dialogs, settings labels, coach marks | marketing long-form and landing-page copy, academic writing and paper polishing, code comments and API docs; it changes words only, never layout or interaction |
| `ui-native` | design judgement for Android / Compose screens: which Material 3 value to pick (tonal surface levels, a 5–7 step type scale, shape and elevation tiers), which component form to use (the four TopAppBar types, 3–5 navigation destinations with Rail / Drawer, FAB, Card), Android-only constraints (48dp touch targets rather than 44px, insets and gesture areas, density tiers, 200% font scaling), and the Compose pitfalls that change what users see | Compose API how-to, recomposition performance, design process or review (that is `ui-design` / `ui-review`); general measurable rules stay in `ui-craft` |
| `apple-design` | reviewing or improving iOS / macOS / cross-platform UI against Apple's Human Interface Guidelines: accessibility, typography, colour, layout, navigation, components, dark mode, Liquid Glass, visual consistency; screenshots, Figma files, wireframes and source all work as input | writing business code, Android / Compose specifics (that is `ui-native`), choosing a direction from scratch (that is `ui-design`). It is a **verbatim third-party copy** of `dickwu/apple-design-skill` (MIT), kept in English and not rewritten |
| `ui-assembly` | **assembly consistency** across screens after each one is built: same-token values for the same element type, a greyscale usage tier with pass/fail contrast, one single danger semantic, shipped screenshots in sync with the current build, motion bound to a product variable, items on one layer sharing look and behaviour, fixed bars leaving enough clearance, and at most three things per row; produces a shape ledger plus a FAIL/WARN/WAIVER verdict | single-screen quality and value lookup (that is `ui-craft`), choosing a direction or running a redesign (that is `ui-design`), read-only five-axis scoring and reports (that is `ui-review`), Android / Compose parameters and component forms (that is `ui-native`); it does not edit code and does not judge functional correctness |

Three slash commands, all **zero-model** (output goes to the UI and session log, never into model context):

```text
/ui-shot                     usage + resolved shoot.mjs path + available viewports
/ui-shot help                same usage (`-h` / `--help` alone work too)
/ui-shot <page> [args...]    pass-through to skills/ui-design/scripts/shoot.mjs
/ui-craft                    list the 10 craft rule files with absolute paths
/ui-craft <topic>            print one rule file (path + first 80 lines)
/ui-native                   list the 4 Android / Compose rule files with absolute paths
/ui-native <topic>           print one rule file (path + first 80 lines)
```

`/ui-craft` topics: `hierarchy spacing typography color depth imagery polish anti-slop a11y desktop`.

`/ui-native` topics: `m3-visual android-density components-craft compose-pitfalls`.

The shot script runs with the **session working directory**
(`invocation.agent.session.header.cwd`, falling back to `process.cwd()`), so `index.html` resolves
against the user's workspace instead of the DSH install directory. File resolution never uses
`process.cwd()`. All three commands locate `skills/` with
`createRequire(anchor).resolve('ui-studio-skill-dsh/package.json')` and try anchors in order:
(1) this module's own directory via `import.meta.url` — always inside the package, so it works even
before the bundle is installed into a profile; (2) a configured `baseUrl`; (3) whatever `baseUrl`
fields the host context exposes. A failing anchor falls through to the next one.

## Division of labour with open-design

`open-design-skills-dsh` supplies breadth: page templates, brand design systems, a craft library.
This bundle supplies depth on two axes only — (1) why a screen is hard to read and which value to pick,
(2) screenshot + checks + an independent reviewer instead of "I think it looks nice".
It does not re-ship templates. When a page template or brand tokens are what you need, use the
open-design template skill; relative links in the skills point that way.

## Install

```powershell
# 1) make the package resolvable from the profile
# <repo-root> = the checkout / unpacked root of this package (the folder holding package.json)
cd $env:USERPROFILE\.dsh\profiles\desktop
pnpm add link:<repo-root>    # or: pnpm add file:<repo-root>

# 2) register the bundle patch (add to package.json -> dsh.profile.bundles)
#    "ui-studio-skill-dsh"

# 3) fully restart DSH, then verify
/ui-craft          # prints the 10 absolute paths under the installed package
/ui-native         # prints the 4 Android / Compose rule paths
/ui-shot           # prints the resolved shoot.mjs path and whether it exists
```

The bundle patch inserts two loader rows: `@deepseek-ai/dsh-skill-filesystem` (skills root =
this package's `skills/`) and this package itself (the three commands). Both resolve their files from
the profile Loader `baseUrl` via `createRequire(baseUrl).resolve('ui-studio-skill-dsh/package.json')`
— never from `process.cwd()`.

## Uninstall

1. Remove `ui-studio-skill-dsh` from `dsh.profile.bundles` in the profile `package.json`.
2. `pnpm remove ui-studio-skill-dsh` in the profile directory.
3. Fully restart DSH. The three commands and all seven skills disappear together.
4. Optional: delete `.ui-studio/` folders in your projects (screenshots and review reports only).

## Self-check

**Source repository only**: `tests/` and `docs/` are development files and are **not published**
with the package, so an installed profile has no `tests/smoke.mjs` to run (expected, not a missing
file). Do not copy these commands into an install directory.

```powershell
# run from the repository root (which has tests/ and docs/SPEC.md)
node tests/smoke.mjs                  # every SPEC §9 check, prints PASS n / FAIL n
node tests/smoke.mjs --root <dir>     # check any directory (used to prove it fails on bad input)
```

## License and third parties

Code is MIT. `skills/ui-design/scripts/{shoot,chrome}.mjs` are verbatim copies of `oil-oil/oil-ui`
(MIT, Copyright (c) 2026 oil-oil); five `ui-design` references are Chinese adaptations of the same
project. The ten `ui-craft` references are all team-written: nine distil ideas from *Refactoring UI*
(Adam Wathan & Steve Schoger) with no translated sentences copied, and `desktop.md` is the team's own
desktop-window rules; two of the nine carry non-book material (team observations in `anti-slop.md`,
WCAG 2.1 AA numbers in `a11y.md`). The four `ui-native` references are all team-written: Material 3
numbers are read from the material3 1.3.1 AAR bytecode constants and the rest is device measurement
plus project-level rules, each listed in the file's own source table.
`skills/apple-design/**` (133 files, 1,296,263 B) is a **verbatim** copy of `dickwu/apple-design-skill`
(MIT, Copyright (c) 2026 Peilin Wu) — its own README, AGENTS.md and LICENSE included, byte for byte, kept
in English and not rewritten. The HIG text under `references/hig/**` stays Apple's copyright: it is a local
copy for on-demand reading, not a relicense, and must not be redistributed.
See `THIRD_PARTY_NOTICES.md` and `PROVENANCE.json` for the per-file ledger.
Full documentation is in `README.zh.md`.
