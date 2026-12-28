import { t } from "./i18n";
import { isMobile } from "./platform";
export function mountMobileBridge() {
  if (!isMobile) return;
  document.documentElement.classList.add("mobile");
  const native = (window as any).PrombeeAndroid;
  if (!native) return;
  const menuTarget = (event: Event) => {
    const field = (event.target as HTMLElement).closest<HTMLElement>("#paper .content[contenteditable=true]");
    native.entryMenuTarget(field?.dataset.id || "", t("收藏"));
  };
  document.addEventListener("pointerdown", menuTarget, true);
  document.addEventListener("focusin", menuTarget, true);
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
      native.speech(this.id, this.lang);
    }
    stop() { native.stopSpeech(); }
    abort() {
      window.removeEventListener("prombee-android-speech", this.listener as EventListener);
      native.stopSpeech();
    }
  }
  (window as any).SpeechRecognition = MobileRecognition;
  window.pywebview = { api: {
    async shareAttachments(files: string[]) {
      const response = await fetch("/api/native", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "shareAttachments", files }),
      });
      const result = await response.json();
      if (!response.ok) throw Error(result.error || t("分享附件失败"));
    },
    clipboard: (text, files = []) => new Promise<void>((resolve, reject) => {
      const id = crypto.randomUUID();
      const done = (event: CustomEvent) => {
        if (event.detail?.id !== id) return;
        clearTimeout(timer); window.removeEventListener("prombee-android-copy", done as EventListener);
        event.detail.ok ? resolve() : reject(Error(event.detail.error));
      };
      const timer = setTimeout(() => {
        window.removeEventListener("prombee-android-copy", done as EventListener);
        reject(Error(t("复制超时")));
      }, 15000);
      window.addEventListener("prombee-android-copy", done as EventListener);
      native.copy(text, JSON.stringify(files), id);
    }),
  }};
  window.webkit = { messageHandlers: { close: { postMessage: () => native.closeFinished() } } } as any;
}
