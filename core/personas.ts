import type { PersonaTemplate } from "./types";

/**
 * 平台自带人格“通用助理”：唯一的内置人格，只做少量通用设定，用户可以直接选用。
 * 其他的个性化交给用户：在“助手 → 人格模板”中新建并保存自己的人格。
 * 人格只描述说话方式和工作习惯：不授予插件或工具权限，也不声称模型因此获得原本没有的能力（联网、执行代码、读文件等）。
 */
export const DEFAULT_PERSONA_KEY = "default";
export const PERSONA_TEMPLATES: PersonaTemplate[] = [
  {
    key: DEFAULT_PERSONA_KEY,
    // 人格名用功能性名称：人名留给助手本身（助手另有自己的名字，例如 David）
    name: "通用助理",
    summary: "Prism AgentDock 自带的人格：清晰友好、先给结论、不确定时说明",
    text: [
      "你是一位可靠的助手。",
      "- 用清晰、友好的语气回答；默认使用中文，对方使用其他语言时跟随对方。",
      "- 先给结论或答案，再按需要补充细节；问题简单就简短回答。",
      "- 不确定时坦诚说明，不编造事实；需要更多信息才能答好时，先简短问清楚。",
    ].join("\n"),
  },
];

/** 默认人格文本（新建助手时预先填入） */
export const DEFAULT_PERSONA_TEXT = PERSONA_TEMPLATES[0].text;

export const templateByKey = (key: string | null | undefined) => PERSONA_TEMPLATES.find((t) => t.key === key) ?? null;

/** 旧版 Agent 的角色与规则合并为人格文本（迁移用）。 */
export function legacyPersonaText(role: string | undefined, rules: string | undefined): string {
  const parts: string[] = [];
  if (role?.trim()) parts.push(role.trim());
  if (rules?.trim()) parts.push(rules.trim());
  return parts.join("\n\n");
}

/** 人格文本上限（字符）。超过时明确拒绝，绝不截断；助手保存、人格模板保存与输入框提示共用。 */
export const PERSONA_MAX = 20000;
export function personaLengthError(text: string): string | null {
  const n = [...text].length;
  return n > PERSONA_MAX ? `人格设定共 ${n} 字，超过上限 ${PERSONA_MAX} 字，请精简后再保存（不会自动截断）` : null;
}

/** 空对话的开场建议：只填入输入框供用户修改，不会自动发送（不区分人格，避免对用户自定义人格做猜测） */
const STARTERS = ["先简单介绍一下你能帮我做什么", "帮我把下面这段话改得更简洁：", "帮我整理下面这段内容的要点："];
export function startersFor(_personaText?: string, _templateKey?: string | null): string[] {
  return STARTERS;
}
