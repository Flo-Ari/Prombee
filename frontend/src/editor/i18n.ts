import { messages } from "./messages";

export const languageOptions = [
  { code: "zh-CN", name: "简体中文" },
  { code: "zh-Hant", name: "繁體中文" },
  { code: "en-US", name: "American English" },
  { code: "en-GB", name: "British English" },
] as const;

type Language = typeof languageOptions[number]["code"];
const defaultLanguage = "zh-CN";
export let interfaceLanguage: Language = defaultLanguage;

export async function loadInterfaceLanguage(request = fetch) {
  interfaceLanguage = defaultLanguage;
  try {
    const response = await request("/api/other?preferences=1");
    if (response.ok) {
      const { language } = await response.json();
      interfaceLanguage = languageOptions.find(option => option.code === language)?.code ?? defaultLanguage;
    }
  } catch {
    // The developer preview can start before the local API.
  }
  document.documentElement.lang = interfaceLanguage;
}

export function t(message: string, ...values: Array<string | number>): string {
  if (!message) return "";
  const key = message.trim().replace(/\s+/g, " ");
  const variants = Object.hasOwn(messages, key) ? messages[key] : undefined;
  let text = message;
  if (interfaceLanguage !== defaultLanguage && variants) {
    const [american, traditional, british] = variants;
    const translation = interfaceLanguage === "zh-Hant" ? traditional
      : interfaceLanguage === "en-GB" ? british ?? american : american;
    text = message.replace(/\S[\s\S]*\S|\S/, () => translation);
  }
  return values.length ? text.replace(/\{(\d+)\}/g, (token, index) => String(values[Number(index)] ?? token)) : text;
}

// Visible labels for controls with limited space. Use t() for their full descriptions.
const shortLabels: Record<string, Partial<Record<Language, string>>> = {
  "Markdown 预览": { "zh-CN": "渲染", "zh-Hant": "呈現", "en-US": "Rendered" },
  "原始 Markdown": { "zh-CN": "源码", "zh-Hant": "原始碼", "en-US": "Source" },
  "临时词集": { "en-US": "Temp set" },
  "历史": { "en-US": "Log" },
  "历史层级": { "en-US": "From round" },
  "取消全选": { "en-US": "Deselect" },
  "右侧轮次": { "zh-CN": "之后", "zh-Hant": "之後", "en-US": "After" },
  "左侧轮次": { "zh-CN": "之前", "zh-Hant": "之前", "en-US": "Before" },
  "应用跳转": { "en-US": "Auto-open" },
  "思源宋体": { "en-US": "Han Serif" },
  "思源等宽": { "en-US": "Han Mono" },
  "思源黑体": { "en-US": "Han Sans" },
  "悬浮球": { "en-US": "Bee" },
  "排除空项": { "en-US": "Skip blanks" },
  "收起空标题": { "en-US": "Fold empty" },
  "改变条目顺序": { "zh-CN": "重排条目", "zh-Hant": "重排項目", "en-US": "Reorder" },
  "更新层级": { "en-US": "Apply" },
  "格式": { "en-US": "Style" },
  "清除格式": { "en-US": "Clear" },
  "预览": { "en-US": "View" },
};

export function shortLabel(message: string): string {
  const language = interfaceLanguage === "en-GB" ? "en-US" : interfaceLanguage;
  return shortLabels[message]?.[language] ?? t(message);
}

export function localizedRoundName(name: string): string {
  const round = name.match(/^第(\d+)轮$/);
  return round ? t("第{0}轮", round[1]) : name;
}
