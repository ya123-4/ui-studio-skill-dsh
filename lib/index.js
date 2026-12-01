// ui-studio-skill-dsh — 三个零模型斜杠命令：/ui-shot、/ui-craft 与 /ui-native。
//
// 设计边界：
//   * 命令只把文本交回 UI 与会话日志，不开模型回合，不花 token；
//   * 本文件只留包元信息、Config 与 apply（注册与 ctx 接线）：
//     「包在哪 / 脚本在哪」在 lib/anchor.js（按安装身份解析），
//     三个命令实体在 lib/commands/{shot,craft,native}.js，公共件在 lib/commands/shared.js；
//   * 任何失败都返回 `{ kind: 'error', text }`，绝不抛到命令注册表。
//
// 命令契约见 docs/SPEC.md §7；命令 API 见 @deepseek-ai/dsh-commands。
import { CRAFT_TOPICS, CRAFT_WHITELIST_TEXT, handleCraft } from './commands/craft.js'
import { NATIVE_WHITELIST_TEXT, UI_NATIVE_TOPICS, handleNative } from './commands/native.js'
import { handleShot } from './commands/shot.js'
import { guarded, messageOf } from './commands/shared.js'
import { PACKAGE_NAME, resolveUISkillsRoot } from './anchor.js'

/** 本包在 DSH 里的插件名 / npm 包名。 */
export const name = 'ui-studio-skill-dsh'

export { PACKAGE_NAME, resolveUISkillsRoot }
export { CRAFT_TOPICS, UI_NATIVE_TOPICS }

/** dsh-commands 是硬依赖：没有命令服务，这个插件的 Host 半身没有意义。 */
export const inject = ['commands']

/** Loader 级配置校验：坏配置退回默认值，绝不让插件装载失败。 */
export const Config = {
  '~standard': {
    version: 1,
    vendor: 'ui-studio-skill-dsh',
    validate(value) {
      const input = value && typeof value === 'object' && !Array.isArray(value) ? value : {}
      const text = (key) => (typeof input[key] === 'string' ? input[key].trim() : '')
      return { value: { baseUrl: text('baseUrl'), scriptsPath: text('scriptsPath') } }
    },
  },
}

/**
 * 插件入口：注册三个零模型命令。
 *
 * @param {object} ctx - 插件上下文（需要 commands 服务）。
 * @param {{ baseUrl?: string, scriptsPath?: string }} [config] - 补丁行 config。
 */
export function apply(ctx, config) {
  const settings = { ...Config['~standard'].validate(config).value }

  const register = (definition) => {
    try {
      if (typeof ctx?.commands?.register !== 'function') {
        throw new Error('宿主没有 commands 服务')
      }
      ctx.commands.register(definition)
    } catch (error) {
      try {
        ctx?.logger?.warn?.(`ui-studio-skill-dsh: 命令 /${definition.name} 注册失败：${messageOf(error)}`)
      } catch {
        // 日志本身失败不影响装载
      }
    }
  }

  register({
    name: 'ui-shot',
    description: '截图取证（零模型）：把参数原样透传给 skills/ui-design/scripts/shoot.mjs，回 stdout 末尾 40 行与输出目录',
    input: { hint: '<页面> [shoot.mjs 参数...]，例如 index.html --size desktop --out .ui-studio/login/shots' },
    handler: guarded((invocation) => handleShot(invocation, settings, ctx)),
  })

  register({
    name: 'ui-craft',
    description: `查可判定的界面设计规则（零模型）：列出或打印 ${CRAFT_TOPICS.length} 篇规则中的一篇（${CRAFT_WHITELIST_TEXT}）`,
    input: { hint: `<topic>，${CRAFT_TOPICS.length} 篇之一：${CRAFT_WHITELIST_TEXT}；留空列出全部` },
    handler: guarded((invocation) => handleCraft(invocation, settings, ctx)),
  })

  register({
    name: 'ui-native',
    description: `查 Android / Compose 的设计判断（零模型）：列出或打印 ${UI_NATIVE_TOPICS.length} 篇中的一篇（${NATIVE_WHITELIST_TEXT}）`,
    input: { hint: `<topic>，${UI_NATIVE_TOPICS.length} 篇之一：${NATIVE_WHITELIST_TEXT}；留空列出全部` },
    handler: guarded((invocation) => handleNative(invocation, settings, ctx)),
  })
}
