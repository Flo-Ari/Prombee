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

export function localizedRoundName(name: string): string {
  const round = name.match(/^第(\d+)轮$/);
  return round ? t("第{0}轮", round[1]) : name;
}
