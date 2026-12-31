import { interfaceLanguage, t } from "./i18n";

type Language = "en" | "zh";
type Model = Language | "en-in" | "ja" | "custom";
type ModelState = { state: "missing" | "downloading" | "preparing" | "ready" | "error"; bytes?: number; total?: number; error?: string; archiveId?: string; name?: string };
type Settings = { language: "auto" | Language; model: "auto" | Model; customUrl: string; models: Record<Model, ModelState> };

const MODEL_NAMES: Record<Exclude<Model, "custom">, string> = {
  zh: "vosk-model-small-cn-0.22",
  en: "vosk-model-small-en-us-0.15",
  "en-in": "vosk-model-small-en-in-0.4",
  ja: "vosk-model-small-ja-0.22",
};
const MODEL_SIZES: Record<Exclude<Model, "custom">, string> = {
  zh: "42 MB",
  en: "40 MB",
  "en-in": "36 MB",
  ja: "48 MB",
};

function customModelName(address: string) {
  if (!URL.canParse(address)) return "";
  try {
    const segment = new URL(address).pathname.split("/").pop() || "";
    return decodeURIComponent(segment).trim().replace(/\.zip$/i, "");
  } catch {
    return "";
  }
}

async function speechSettings(payload?: object): Promise<Settings> {
  const response = await fetch("/api/speech", payload && {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const value = await response.json();
  if (!response.ok) throw Error(value.error || "语音设置不可用");
  return value;
}

function resolvedLanguage(language: Settings["language"]): Language {
  return language === "auto" ? (interfaceLanguage.startsWith("zh") ? "zh" : "en") : language;
}

export function mountSpeechSettings(syncDropdowns: () => void) {
  const language = document.querySelector<HTMLSelectElement>("#speechLanguage");
  const model = document.querySelector<HTMLSelectElement>("#speechModel");
  const url = document.querySelector<HTMLInputElement>("#speechModelUrl");
  const source = document.getElementById("speechCustomSource");
  const form = document.querySelector<HTMLFormElement>("#speechDownload");
  const button = document.querySelector<HTMLButtonElement>("#speechDownloadButton");
  const progress = document.querySelector<HTMLProgressElement>("#speechDownloadProgress");
  const status = document.getElementById("speechModelStatus");
  const feedback = document.getElementById("speechSettingsStatus");
  let saved: Settings | undefined;
  let visible = false;
  let pending = false;
  let requestId = 0;
  let timer: ReturnType<typeof setTimeout>;

  function currentModel() {
    return model.value === "auto" ? resolvedLanguage(language.value as Settings["language"]) : model.value as Model;
  }

  function paint() {
    source.hidden = model.value !== "custom";
    const resolved = resolvedLanguage(language.value as Settings["language"]);
    const hasNewUrl = model.value === "custom" && url.value.trim() !== saved?.customUrl;
    for (const option of model.options) {
      if (option.value === "auto") {
        const name = saved?.models[resolved]?.name || MODEL_NAMES[resolved];
        option.textContent = `${t("跟随识别语言")} · ${name}`;
      } else if (option.value === "custom") {
        const customName = hasNewUrl
          ? customModelName(url.value.trim())
          : saved?.models.custom?.name || customModelName(url.value.trim());
        option.textContent = customName
          ? `${t("自定义下载地址")} · ${customName}`
          : t("自定义下载地址");
      } else if (option.value in MODEL_NAMES) {
        const key = option.value as Exclude<Model, "custom">;
        const name = saved?.models[key]?.name || MODEL_NAMES[key];
        option.textContent = `${name} · ${MODEL_SIZES[key]}`;
      }
    }
    const state = hasNewUrl ? undefined : saved?.models[currentModel()];
    const busy = state?.state === "downloading" || state?.state === "preparing";
    language.disabled = model.disabled = pending || !saved;
    url.disabled = pending || !saved;
    button.disabled = pending || !saved || busy || state?.state === "ready";
    button.textContent = t(state?.state === "error" ? "重试下载" : "下载模型");
    progress.hidden = !busy;
    if (state?.state === "downloading" && state.total > 0) {
      progress.max = state.total;
      progress.value = state.bytes;
    } else progress.removeAttribute("value");
    const labels = {
      missing: "尚未下载", downloading: "正在下载模型", preparing: "正在准备模型",
      ready: "可离线识别", error: "模型下载失败",
    };
    status.textContent = state ? t(labels[state.state]) + (state.error ? " · " + t(state.error) : "") : "";
    syncDropdowns();
  }

  async function update(payload?: object) {
    if (pending) return;
    const id = ++requestId;
    clearTimeout(timer);
    pending = Boolean(payload) || !saved;
    paint();
    try {
      const settings = await speechSettings(payload);
      if (id !== requestId) return;
      // Polling refreshes progress while leaving an in-progress URL edit intact.
      if (!saved || payload) {
        if (!saved || settings.customUrl !== saved.customUrl) url.value = settings.customUrl;
        model.value = settings.model;
        language.value = settings.language;
      }
      saved = settings;
      if (payload || !feedback.textContent || feedback.dataset.pollError) {
        feedback.textContent = "";
        delete feedback.dataset.pollError;
      }
    } catch (error) {
      if (id !== requestId) return;
      if (saved && payload) {
        model.value = saved.model;
        language.value = saved.language;
      }
      if (!payload) feedback.dataset.pollError = "true";
      feedback.textContent = t(error.message);
    } finally {
      if (id === requestId) {
        pending = false;
        paint();
        const busy = saved && Object.values(saved.models).some(value => ["downloading", "preparing"].includes(value.state));
        if (visible && busy) timer = setTimeout(() => void update(), 500);
      }
    }
  }

  language.onchange = () => void update({ action: "selectLanguage", language: language.value });
  model.onchange = () => void update({ action: "selectModel", model: model.value });
  url.oninput = () => {
    feedback.textContent = "";
    paint();
  };
  form.onsubmit = event => {
    event.preventDefault();
    if (button.disabled) return;
    const choice = currentModel();
    let address = url.value.trim();
    if (choice === "custom") {
      const parsed = URL.canParse(address) ? new URL(address) : null;
      if (!/^https?:\/\//i.test(address) || /[\s\\]/.test(address) || !parsed?.hostname
          || parsed.username || parsed.password || parsed.port === "0" || parsed.hash) {
        feedback.textContent = t("请输入有效的 HTTP 或 HTTPS 下载地址");
        url.focus();
        return;
      }
      address = parsed.href;
    }
    void update({ action: "downloadModel", model: choice, ...(choice === "custom" && { url: address }) });
  };
  return {
    show() { visible = true; void update(); },
    hide() { visible = false; clearTimeout(timer); },
  };
}

export async function configuredRecognizer() {
  const settings = await speechSettings();
  const language = resolvedLanguage(settings.language);
  const model = settings.model === "auto" ? language : settings.model;
  const local = settings.models[model];
  return {
    language: settings.language === "auto" ? null : language === "zh" ? "zh-CN" : "en-US",
    recognition: local?.state === "ready" ? new LocalRecognition(local.archiveId || model) : null,
  };
}

class LocalRecognition {
  onresult: (event: { resultIndex: number; results: Array<{ isFinal: boolean; 0: { transcript: string } }> }) => void;
  onend: () => void;
  onerror: (event: { error: string }) => void;
  private ended = false;
  private context: AudioContext;
  private stream: MediaStream;
  private processor: ScriptProcessorNode;
  private worker: Worker;
  private chunks: Float32Array[] = [];
  private count = 0;
  private stopping: Promise<void>;
  private cancelDecode: () => void;

  constructor(private model: string) {}

  start() { void this.record(); }

  private async record() {
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("audio-capture");
      this.context = new AudioContext({ sampleRate: 16000 });
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1 }, video: false });
      if (this.ended) { stream.getTracks().forEach(track => track.stop()); return; }
      this.stream = stream;
      const source = this.context.createMediaStreamSource(stream);
      const processor = this.processor = this.context.createScriptProcessor(4096, 1, 1);
      // A zero-gain output keeps the processor scheduled without feeding the microphone back.
      const silent = this.context.createGain();
      silent.gain.value = 0;
      source.connect(processor);
      processor.connect(silent).connect(this.context.destination);
      processor.onaudioprocess = ({ inputBuffer }) => {
        const chunk = new Float32Array(inputBuffer.getChannelData(0));
        this.chunks.push(chunk);
        this.count += chunk.length;
        if (this.count >= this.context.sampleRate * 90) void this.stop();
      };
      await this.context.resume();
    } catch (error) {
      if (!this.ended) this.fail(["NotAllowedError", "SecurityError"].includes(error.name) ? "not-allowed" : "audio-capture");
    }
  }

  stop() {
    if (!this.stopping) this.stopping = this.finish();
    return this.stopping;
  }

  private async finish() {
    if (this.ended) return;
    const rate = this.context?.sampleRate;
    this.closeAudio();
    if (!this.count) { this.abort(); return; }
    try {
      const samples = new Float32Array(this.count);
      let offset = 0;
      for (const chunk of this.chunks) { samples.set(chunk, offset); offset += chunk.length; }
      this.chunks = [];
      const url = new URL("/api/speech/model/" + this.model, location.href).href;
      const worker = this.worker = new Worker("/assets/prombee-speech-worker.js");
      const text = await this.decode(worker, url, rate, samples);
      if (!this.ended) {
        if (text) this.onresult?.({ resultIndex: 0, results: [{ isFinal: true, 0: { transcript: text } }] });
        else this.onerror?.({ error: "no-speech" });
        this.abort();
      }
    } catch {
      if (!this.ended) this.fail("local-recognition");
    }
  }

  private decode(worker: Worker, modelUrl: string, sampleRate: number, samples: Float32Array): Promise<string> {
    return new Promise((resolve, reject) => {
      const words: string[] = [];
      const recognizerId = "dictation";
      let finishing = false;
      const timer = setTimeout(() => fail(), 90000);
      const fail = () => { clearTimeout(timer); reject(Error("Offline recognition failed")); };
      this.cancelDecode = fail;
      worker.onerror = fail;
      worker.onmessage = ({ data: message }) => {
        if (message?.event === "error") { fail(); return; }
        if (message?.event === "load") {
          if (!message.result) { fail(); return; }
          worker.postMessage({ action: "create", recognizerId, sampleRate });
          // Kaldi expects float samples scaled to the signed 16-bit PCM range.
          const data = samples.map(value => value * 32768);
          worker.postMessage({ action: "audioChunk", recognizerId, sampleRate, data }, [data.buffer]);
        } else if (message?.event === "result" || message?.event === "partialresult") {
          if (message.event === "result" && message.result.text) words.push(message.result.text);
          if (!finishing) {
            finishing = true;
            worker.postMessage({ action: "retrieveFinalResult", recognizerId });
            return;
          }
          clearTimeout(timer);
          this.cancelDecode = null;
          resolve(words.join(" "));
        }
      };
      worker.postMessage({ action: "set", key: "logLevel", value: -1 });
      worker.postMessage({ action: "load", modelUrl });
    });
  }

  private closeAudio() {
    this.stream?.getTracks().forEach(track => track.stop());
    this.processor?.disconnect();
    if (this.processor) this.processor.onaudioprocess = null;
    if (this.context && this.context.state !== "closed") {
      const context = this.context;
      this.context = null;
      void context.close().catch(() => {});
    }
  }

  private fail(error: string) {
    this.onerror?.({ error });
    this.abort();
  }

  abort() {
    if (this.ended) return;
    this.ended = true;
    this.closeAudio();
    this.cancelDecode?.();
    this.worker?.terminate();
    this.chunks = [];
    this.onend?.();
  }
}
