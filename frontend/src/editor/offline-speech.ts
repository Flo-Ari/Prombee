import { interfaceLanguage, t } from "./i18n";

type Language = "en" | "zh";
type ModelState = { state: "missing" | "downloading" | "preparing" | "ready" | "error"; bytes?: number; total?: number; error?: string };
type Settings = { language: "auto" | Language; models: Record<Language, ModelState> };

async function speechSettings(payload?: object): Promise<Settings> {
  const response = await fetch("/api/speech", payload && {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const value = await response.json();
  if (!response.ok) throw Error(value.error || t("语音设置不可用"));
  return value;
}

export function mountSpeechSettings() {
  const tab = document.querySelector<HTMLButtonElement>("#speechSettingsTab");
  if (!tab) return;
  const general = document.querySelector<HTMLButtonElement>("#otherGeneralTab");
  const audio = document.getElementById("speechSettings");
  const preferences = document.getElementById("otherGeneral");
  const language = document.querySelector<HTMLSelectElement>("#speechLanguage");
  const feedback = document.getElementById("speechSettingsStatus");
  let timer: ReturnType<typeof setTimeout>;
  const localModels = [...audio.querySelectorAll<HTMLElement>("[data-speech-model]")];
  function paint(settings: Settings) {
    language.value = settings.language;
    let busy = false;
    for (const row of localModels) {
      const value = settings.models[row.dataset.speechModel];
      const status = row.querySelector("[role=status]");
      const progress = row.querySelector("progress");
      const button = row.querySelector("button");
      const active = ["preparing", "downloading"].includes(value.state);
      busy ||= active;
      button.hidden = value.state === "ready";
      button.disabled = active;
      button.textContent = t(value.state === "error" ? "重新下载" : "下载模型");
      progress.hidden = !active;
      if (value.total && value.state === "downloading") {
        progress.max = value.total;
        progress.value = value.bytes;
      } else progress.removeAttribute("value");
      const text = {
        missing: "尚未下载", downloading: "正在下载模型", preparing: "正在准备模型",
        ready: "可离线识别", error: "模型下载失败",
      }[value.state];
      status.textContent = t(text) + (value.error ? " · " + t(value.error) : "");
    }
    clearTimeout(timer);
    if (busy && !audio.hidden) timer = setTimeout(() => void update(), 500);
  }
  async function update(payload?: object) {
    try {
      paint(await speechSettings(payload));
      feedback.textContent = "";
    } catch (error) {
      feedback.textContent = error.message;
    }
  }
  function show(voice: boolean) {
    general.setAttribute("aria-selected", String(!voice));
    tab.setAttribute("aria-selected", String(voice));
    audio.hidden = !voice;
    preferences.hidden = voice;
    if (voice) void update();
    else clearTimeout(timer);
  }
  general.onclick = () => show(false);
  tab.onclick = () => show(true);
  language.onchange = () => void update({ action: "selectLanguage", language: language.value });
  for (const row of localModels) {
    row.querySelector("button").onclick = () =>
      void update({ action: "downloadModel", model: row.dataset.speechModel });
  }
}

export async function configuredRecognizer() {
  const settings = await speechSettings();
  const automatic = interfaceLanguage.startsWith("zh") ? "zh" : "en";
  const language = settings.language === "auto" ? automatic : settings.language;
  return {
    language: settings.language === "auto" ? null : language === "zh" ? "zh-CN" : "en-US",
    recognition: settings.models[language]?.state === "ready" ? new LocalRecognition(language) : null,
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

  constructor(private language: Language) {}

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
      const url = new URL("/api/speech/model/" + this.language, location.href).href;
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
