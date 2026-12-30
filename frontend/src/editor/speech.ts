import { interfaceLanguage, t } from "./i18n";
export function bindSpeech({
  button,
  capture,
  commit,
  notify,
  offline = null,
  systemFallback = true,
  request = fetch,
  Recognition = globalThis.window?.SpeechRecognition ||
    globalThis.window?.webkitSpeechRecognition,
}) {
  let recognition,
    target,
    transcript = "",
    running = false,
    system = false,
    busy = false,
    stopping = false;
  const paint = (value) => {
    running = value;
    button.setAttribute("aria-label", value ? t("停止听写") : t("语音输入"));
    button.dataset.shortcutName = value ? t("停止听写") : t("语音输入");
    button.setAttribute("aria-pressed", String(value));
  };
  const action = async (name) => {
    const response = await request("/api/speech", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: name }),
    });
    if (!response.ok) throw new Error();
    return response.json();
  };
  const finish = () => {
    if (transcript && target) commit(target, transcript);
    transcript = "";
    target = null;
    recognition = null;
    if (!system) paint(false);
  };
  const fallback = async () => {
    if (stopping || system) return;
    if (!systemFallback) {
      finish();
      notify(t("设备没有可用的语音服务，请在设置 → 语音下载模型"));
      return;
    }
    system = true;
    target?.focus?.();
    try {
      const value = await action("start");
      if (value.state !== "listening") throw new Error();
      paint(true);
    } catch {
      system = false;
      finish();
      notify(t(offline ? "设备没有可用的语音服务，请在设置 → 语音下载模型" : "语音输入不可用"));
    }
  };
  button.onmousedown = (event) => event.preventDefault();
  button.onclick = async () => {
    if (busy) return;
    if (running) {
      await stop();
      return;
    }
    target = capture();
    if (!target) {
      notify(t("请选择条目"));
      return;
    }
    busy = true;
    stopping = false;
    transcript = "";
    try {
      const configured = await offline?.().catch(() => null);
      if (stopping) { finish(); return; }
      const local = configured?.recognition;
      if (!Recognition && !local) {
        await fallback();
        return;
      }
      const instance = recognition = local ?? new Recognition();
      recognition.lang = configured?.language || (interfaceLanguage === "zh-Hant" ? "zh-HK" : interfaceLanguage);
      recognition.continuous = true;
      recognition.interimResults = false;
      recognition.onresult = (event) => {
        if (recognition !== instance) return;
        for (
          let index = event.resultIndex;
          index < event.results.length;
          index++
        )
          if (event.results[index].isFinal) {
            const next = event.results[index][0].transcript.trim();
            const space = /[a-z0-9]$/i.test(transcript) && /^[a-z0-9]/i.test(next) ? " " : "";
            transcript += space + next;
          }
      };
      recognition.onerror = (event) => {
        if (recognition !== instance) return;
        if (
          !local &&
          ["network", "service-not-allowed", "language-not-supported"].includes(
            event.error,
          )
        ) {
          const destination = target;
          finish();
          target = destination;
          fallback();
        } else {
          finish();
          if (event.error !== "aborted")
            notify(
              t({
                "not-allowed": "麦克风未授权",
                "audio-capture": "无法打开麦克风",
                "local-recognition": "离线识别失败，请检查语音模型并重试",
              }[event.error] || "未识别到语音"),
            );
        }
      };
      recognition.onend = () => {
        if (recognition === instance) finish();
      };
      recognition.start();
      paint(true);
    } catch {
      await fallback();
    } finally {
      busy = false;
    }
  };
  async function stop() {
    stopping = true;
    if (system) {
      try {
        await action("stop");
      } catch {}
      system = false;
      finish();
      paint(false);
    } else if (recognition) {
      await recognition.stop();
      for (let attempt = 0; recognition && attempt < 30; attempt++)
        await new Promise((resolve) => setTimeout(resolve, 50));
      if (recognition) {
        recognition.abort();
        finish();
      }
    }
  }
  return { stop };
}
