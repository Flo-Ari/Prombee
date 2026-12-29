import { byId } from "./dom";
import { t } from "./i18n";

type Target = {
  repository: string; issue: number; available: boolean; authorized: boolean;
  draft?: { body: string; id: string | null };
};

function localFeedbackKey() {
  const url = new URL(window.location.href);
  const supplied = url.searchParams.get("feedbackKey");
  if (supplied) {
    url.searchParams.delete("feedbackKey");
    window.history.replaceState(window.history.state, "", url);
  }
  try {
    if (supplied) window.sessionStorage.setItem("prombee-local-feedback-key", supplied);
    return supplied || window.sessionStorage.getItem("prombee-local-feedback-key") || "";
  } catch {
    return supplied || "";
  }
}

export function mountFeedback() {
  const draft = byId("feedbackDraft");
  const targetLabel = byId("feedbackTarget");
  const status = byId("feedbackStatus");
  const authorize = byId("authorizeFeedback");
  const send = byId("sendFeedback");
  const cancel = byId("cancelFeedbackAuthorization");
  const key = localFeedbackKey();
  const headers = key ? { "X-Prombee-Feedback-Key": key } : {};
  let target: Target | undefined;
  let loading = false;
  let authorizing = false;
  let authorized = false;
  let authorizationRun = 0;
  let sending = false;
  let submissionId: string | null = null;

  function paint() {
    authorize.hidden = !target?.available || authorizing || authorized;
    send.disabled = !target?.available || !authorized || sending || !draft.value.trim();
    cancel.hidden = !authorizing;
    draft.readOnly = sending || submissionId !== null;
  }

  async function action(payload: object) {
    const response = await fetch("/api/feedback", {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!response.ok) throw new Error("Feedback request failed");
    return (await response.json()).status;
  }

  async function show() {
    if (loading || target) return;
    loading = true;
    try {
      const response = await fetch("/api/feedback", key ? { headers } : undefined);
      if (!response.ok) throw new Error("Feedback target unavailable");
      const info: Target = await response.json();
      if (typeof info.repository !== "string" || !Number.isInteger(info.issue)) throw new Error("Missing feedback target");
      target = info;
      authorized = info.authorized === true;
      targetLabel.textContent = `GitHub · ${info.repository} #${info.issue}`;
      status.textContent = info.available ? "" : t("反馈暂不可发送");
      if (info.draft && (info.draft.id || !draft.value)) {
        draft.value = info.draft.body;
        submissionId = info.draft.id;
        if (submissionId && info.available) status.textContent = t("发送结果未确认，可重试");
      }
    } catch {
      status.textContent = t("反馈暂不可发送");
    } finally {
      loading = false;
      paint();
    }
  }

  authorize.onclick = async () => {
    if (authorize.hidden) return;
    const run = ++authorizationRun;
    authorizing = true;
    cancel.disabled = true;
    status.textContent = t("等待 GitHub 授权");
    paint();
    try {
      let result = await action({ action: "authorize" });
      cancel.disabled = false;
      while (result === "pending" && authorizationRun === run) {
        await new Promise(resolve => setTimeout(resolve, 2000));
        if (authorizationRun !== run) return;
        result = await action({ action: "poll" });
      }
      if (authorizationRun !== run) return;
      authorized = result === "authorized";
      status.textContent = authorized ? "" : result === "storage-unavailable"
        ? t("安全存储不可用") : t("GitHub 授权失败");
    } catch {
      if (authorizationRun === run) status.textContent = t("GitHub 授权失败");
    } finally {
      if (authorizationRun === run) {
        authorizing = false;
        paint();
      }
    }
  };

  cancel.onclick = async () => {
    if (!authorizing || cancel.disabled) return;
    ++authorizationRun;
    cancel.disabled = true;
    try {
      await action({ action: "cancel" });
      status.textContent = "";
    } catch {
      status.textContent = t("GitHub 授权失败");
    } finally {
      authorizing = false;
      paint();
    }
  };

  draft.oninput = () => {
    if (!sending && authorized) status.textContent = "";
    paint();
  };

  send.onclick = async () => {
    if (send.disabled) return;
    const body = draft.value;
    if (new TextEncoder().encode(body).length > 16384) {
      status.textContent = t("反馈内容过长或为空");
      return;
    }
    submissionId ??= Array.from(window.crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join("");
    sending = true;
    status.textContent = t("发送中…");
    paint();
    try {
      const result = await action({ action: "send", id: submissionId, body });
      switch (result) {
        case "sent":
          draft.value = "";
          submissionId = null;
          status.textContent = t("已公开发送");
          break;
        case "unauthorized":
        case "wrong-account":
          authorized = false;
          status.textContent = t(result === "wrong-account" ? "请使用原 GitHub 账号授权后重试" : "请重新授权 GitHub");
          break;
        case "storage-unavailable":
          status.textContent = t("安全存储不可用");
          break;
        case "draft-unavailable":
          status.textContent = t("草稿保存失败，可重试");
          break;
        case "unavailable":
          status.textContent = t("反馈暂不可发送");
          break;
        case "invalid":
          submissionId = null;
          status.textContent = t("反馈内容过长或为空");
          break;
        case "rejected":
          submissionId = null;
          status.textContent = t("反馈未被接受，可编辑后重试");
          break;
        case "conflict":
          status.textContent = t("提交编号与原文不匹配");
          break;
        default:
          status.textContent = t("发送结果未确认，可重试");
      }
    } catch {
      status.textContent = t("发送结果未确认，可重试");
    } finally {
      sending = false;
      paint();
    }
  };
  return { show };
}
