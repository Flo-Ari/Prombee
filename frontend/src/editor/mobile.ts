import { isMobile } from "./platform";
export function mountMobileBridge() {
  if (!isMobile) return;
  document.documentElement.classList.add("mobile");
  const native = (window as any).PrombeeAndroid;
  if (!native) {
    if (new URLSearchParams(location.search).get("platform") === "ios") {
      window.pywebview = {api: {clipboard: async (text, files = []) => {
        const response = await fetch("/api/native", {method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({action:"copy",text,files})});
        const result = await response.json(); if (!response.ok) throw Error(result.error || "复制失败");
      }}};
    }
    return;
  }
  // Delegate microphone permissions and recognition UI to the system provider.
  class MobileRecognition {
    lang = ""; continuous = false; interimResults = false;
    onresult: any; onerror: any; onend: any;
    private id = "";
    private listener = (event: CustomEvent) => {
      if (event.detail?.id !== this.id) return;
      window.removeEventListener("prombee-android-speech", this.listener as EventListener);
      if (event.detail.error) this.onerror?.({error:event.detail.error});
      else this.onresult?.({resultIndex:0,results:[Object.assign([{transcript:event.detail.text}],{isFinal:true})]});
      this.onend?.();
    };
    start() {
      this.id = crypto.randomUUID();
      window.addEventListener("prombee-android-speech", this.listener as EventListener);
      native.speech(this.id);
    }
    stop() { native.stopSpeech(); }
    abort() {
      window.removeEventListener("prombee-android-speech", this.listener as EventListener);
      native.stopSpeech();
    }
  }
  (window as any).SpeechRecognition = MobileRecognition;
  window.pywebview = { api: {
    clipboard: (text, files = []) => new Promise<void>((resolve, reject) => {
      const id = crypto.randomUUID();
      const done = (event: CustomEvent) => {
        if (event.detail?.id !== id) return;
        clearTimeout(timer); window.removeEventListener("prombee-android-copy", done as EventListener);
        event.detail.ok ? resolve() : reject(Error(event.detail.error));
      };
      const timer = setTimeout(() => {
        window.removeEventListener("prombee-android-copy", done as EventListener);
        reject(Error("复制超时"));
      }, 15000);
      window.addEventListener("prombee-android-copy", done as EventListener);
      native.copy(text, JSON.stringify(files), id);
    }),
  }};
  window.webkit = { messageHandlers: { close: { postMessage: () => native.closeFinished() } } } as any;
}
