import test from "node:test";
import assert from "node:assert/strict";
import { bindSpeech } from "../src/editor/speech.ts";
import { JSDOM } from "jsdom";
const createButton = () =>
  new JSDOM(`<button><svg></svg></button>`).window.document.querySelector(
    "button",
  );
test("online recognition runs first and commits final text", async () => {
  let instance,
    results = [];
  class Recognition {
    constructor() {
      instance = this;
    }
    start() {}
    stop() {
      this.onend();
    }
  }
  const button = createButton();
  const controller = bindSpeech({
    button,
    Recognition,
    capture: () => ({ id: "target" }),
    commit: (t, text) => results.push(text),
    notify: () => {},
    request: () => assert.fail("system used before online"),
  });
  await button.onclick();
  instance.onresult({
    resultIndex: 0,
    results: [Object.assign([{ transcript: "在线识别" }], { isFinal: true })],
  });
  await controller.stop();
  assert.deepEqual(results, ["在线识别"]);
  assert.equal(button.getAttribute("aria-label"), "语音输入");
  assert.ok(button.querySelector("svg"));
});
test("unavailable browser recognition tries system once and stops it", async () => {
  let actions = [];
  const button = createButton();
  const controller = bindSpeech({
    button,
    Recognition: null,
    capture: () => ({}),
    commit: () => {},
    notify: () => {},
    request: async (url, options) => {
      const action = JSON.parse(options.body).action;
      actions.push(action);
      return {
        ok: true,
        json: async () => ({
          state: action === "start" ? "listening" : "idle",
        }),
      };
    },
  });
  await button.onclick();
  await controller.stop();
  assert.deepEqual(actions, ["start", "stop"]);
});

test("network failure preserves final words and then activates system fallback", async () => {
  let instance,
    focused = 0,
    actions = [],
    texts = [];
  class Recognition {
    constructor() {
      instance = this;
    }
    start() {}
  }
  const button = createButton();
  const controller = bindSpeech({
    button,
    Recognition,
    capture: () => ({ focus: () => focused++ }),
    commit: (target, text) => texts.push(text),
    notify: () => {},
    request: async (url, options) => {
      const action = JSON.parse(options.body).action;
      actions.push(action);
      return {
        ok: true,
        json: async () => ({
          state: action === "start" ? "listening" : "idle",
        }),
      };
    },
  });
  await button.onclick();
  instance.onresult({
    resultIndex: 0,
    results: [Object.assign([{ transcript: "保留" }], { isFinal: true })],
  });
  instance.onerror({ error: "network" });
  instance.onend();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(texts, ["保留"]);
  assert.equal(focused, 1);
  await controller.stop();
  assert.deepEqual(actions, ["start", "stop"]);
});

test("offline speech settings display actual model names instead of language names", async () => {
  const React = (await import("react")).default;
  const { renderToStaticMarkup } = await import("react-dom/server");
  const { SpeechSurface } = await import("../src/components/SpeechSurface.tsx");
  const { mountSpeechSettings } = await import("../src/editor/offline-speech.ts");
  const dom = new JSDOM(renderToStaticMarkup(React.createElement(SpeechSurface)), {
    url: "http://127.0.0.1/",
  });
  const priorWindow = globalThis.window;
  const priorDocument = globalThis.document;
  const priorFetch = globalThis.fetch;
  globalThis.window = dom.window;
  globalThis.document = dom.window.document;
  const payload = {
    language: "zh",
    model: "auto",
    customUrl: "https://example.test/models/vosk-model-custom-demo-1.0.zip",
    models: {
      zh: { state: "missing", name: "vosk-model-small-cn-0.22" },
      en: { state: "missing", name: "vosk-model-small-en-us-0.15" },
      "en-in": { state: "missing", name: "vosk-model-small-en-in-0.4" },
      ja: { state: "missing", name: "vosk-model-small-ja-0.22" },
      custom: { state: "missing", name: "vosk-model-custom-demo-1.0" },
    },
  };
  globalThis.fetch = async (_url, options) => {
    if (options?.body) {
      const body = JSON.parse(options.body);
      if (body.action === "selectLanguage") payload.language = body.language;
      if (body.action === "selectModel") payload.model = body.model;
    }
    return { ok: true, json: async () => structuredClone(payload) };
  };
  try {
    const ui = mountSpeechSettings(() => {});
    ui.show();
    await new Promise((resolve) => setTimeout(resolve, 20));
    const options = () => [...document.querySelectorAll("#speechModel option")].map((o) => [o.value, o.textContent]);
    const initial = options();
    assert.deepEqual(initial, [
      ["auto", "跟随识别语言 · vosk-model-small-cn-0.22"],
      ["zh", "vosk-model-small-cn-0.22 · 42 MB"],
      ["en", "vosk-model-small-en-us-0.15 · 40 MB"],
      ["en-in", "vosk-model-small-en-in-0.4 · 36 MB"],
      ["ja", "vosk-model-small-ja-0.22 · 48 MB"],
      ["custom", "自定义下载地址 · vosk-model-custom-demo-1.0"],
    ]);
    for (const [, label] of initial) {
      assert.doesNotMatch(label, /普通话|美式英语|印度英语|日语/);
    }
    const lang = document.getElementById("speechLanguage");
    lang.value = "en";
    lang.dispatchEvent(new dom.window.Event("change"));
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(options()[0][1], "跟随识别语言 · vosk-model-small-en-us-0.15");
    ui.hide();
  } finally {
    globalThis.window = priorWindow;
    globalThis.document = priorDocument;
    globalThis.fetch = priorFetch;
    dom.window.close();
  }
});
