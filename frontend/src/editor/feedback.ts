import { byId } from "./dom";
import { t } from "./i18n";

type Target = { repository: string; issue: number | null; available: boolean };
type Reply = { status: string; session?: string; code?: string; interval?: number };

export function mountFeedback() {
  const draft = byId("feedbackDraft");
  const targetLabel = byId("feedbackTarget");
  const status = byId("feedbackStatus");
  const authorize = byId("authorizeFeedback");
  const send = byId("sendFeedback");
  const approval = byId("feedbackAuthorization");
  const deviceCode = byId("feedbackDeviceCode");
  let target: Target | undefined;
  let loading = false;
  let authorizing = false;
  let authorized = false;
  let session: string | undefined;
  let sending = false;
  let attempt: { body: string; id: string; uncertain?: boolean } | undefined;

  function paint() {
    authorize.hidden = !target?.available || authorizing || authorized;
    approval.hidden = !authorizing || !session;
    send.disabled = !target?.available || !authorized || sending || !draft.value.trim() ||
      (attempt?.body === draft.value && !!attempt.uncertain);
    draft.readOnly = sending;
  }

  async function action(payload: object): Promise<Reply> {
    const response = await fetch("/api/feedback", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!response.ok) throw new Error("Feedback request failed");
    return response.json();
  }

  async function show() {
    if (loading || target) return;
    loading = true;
    try {
      const response = await fetch("/api/feedback");
      if (!response.ok) throw new Error("Feedback target unavailable");
      const info: Target = await response.json();
      if (typeof info.repository !== "string") throw new Error("Missing feedback target");
      target = info;
      targetLabel.textContent = info.issue ? `GitHub · ${info.repository} #${info.issue}` : "";
      status.textContent = info.available ? "" : t("反馈暂不可发送");
    } catch {
      status.textContent = t("反馈暂不可发送");
    } finally {
      loading = false;
      paint();
    }
  }

  function resetAuthorization() {
    authorized = authorizing = false;
    session = undefined;
    deviceCode.textContent = "";
  }

  async function poll(key: string, interval: number) {
    while (session === key) {
      await new Promise(resolve => setTimeout(resolve, interval * 1000));
      if (session !== key) return;
      const result = await action({ action: "poll", session: key });
      if (session !== key) return;
      if (result.status === "pending" && result.interval) {
        interval = result.interval;
        continue;
      }
      if (result.status !== "authorized") throw new Error("GitHub authorization failed");
      authorizing = false;
      authorized = true;
      deviceCode.textContent = "";
      status.textContent = "";
      paint();
      return;
    }
  }

  authorize.onclick = async () => {
    if (authorize.hidden) return;
    authorizing = true;
    status.textContent = t("等待 GitHub 授权");
    paint();
    let key: string | undefined;
    try {
      const result = await action({ action: "authorize" });
      if (result.status !== "pending" || !result.session || !result.code || !result.interval) {
        throw new Error("Unable to start GitHub authorization");
      }
      session = key = result.session;
      deviceCode.textContent = result.code;
      paint();
      await poll(key, result.interval);
    } catch {
      if (session !== key) return;
      resetAuthorization();
      status.textContent = t("GitHub 授权失败");
      paint();
    }
  };

  byId("openFeedbackAuthorization").onclick = async () => {
    const key = session;
    if (!key || !authorizing) return;
    try {
      const result = await action({ action: "open", session: key });
      if (result.status !== "opened") throw new Error("Unable to open GitHub");
      if (authorizing && session === key) status.textContent = t("等待 GitHub 授权");
    } catch {
      if (authorizing && session === key) status.textContent = t("无法打开 GitHub 授权页");
    }
  };

  byId("cancelFeedbackAuthorization").onclick = () => {
    if (!session || !authorizing) return;
    void action({ action: "cancel", session }).catch(() => {});
    resetAuthorization();
    status.textContent = "";
    paint();
  };

  draft.oninput = () => {
    status.textContent = authorizing ? t("等待 GitHub 授权") : attempt?.uncertain && attempt.body === draft.value
      ? t("发送结果未确认，请查看 GitHub Issue") : target?.available ? "" : t("反馈暂不可发送");
    paint();
  };
  send.onclick = async () => {
    if (send.disabled) return;
    const body = draft.value;
    if (attempt?.body !== body) attempt = { body, id: window.crypto.randomUUID() };
    sending = true;
    status.textContent = t("发送中…");
    paint();
    try {
      const result = await action({ action: "send", issue: target!.issue, session, id: attempt.id, body });
      switch (result.status) {
        case "sent":
          draft.value = "";
          attempt = undefined;
          status.textContent = t("已公开发送");
          break;
        case "uncertain":
          attempt!.uncertain = true;
          status.textContent = t("发送结果未确认，请查看 GitHub Issue");
          break;
        case "unauthorized":
          resetAuthorization();
          status.textContent = t("请重新授权 GitHub");
          break;
        case "unavailable":
          status.textContent = t("反馈暂不可发送");
          break;
        case "invalid":
          status.textContent = t("反馈内容过长或为空");
          break;
        default:
          status.textContent = t("发送失败");
      }
    } catch {
      status.textContent = t("发送失败");
    } finally {
      sending = false;
      paint();
    }
  };
  return { show };
}
