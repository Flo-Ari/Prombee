import { byId } from "./dom";
import { t } from "./i18n";

type Target = {
  repository: string; issue: number; available: boolean; legacyPending?: boolean;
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
  const send = byId("sendFeedback");
  const editLegacy = byId("editLegacyFeedback");
  const key = localFeedbackKey();
  const headers = key ? { "X-Prombee-Feedback-Key": key } : {};
  let target: Target | undefined;
  let loading = false;
  let legacyPending = false;
  let sending = false;
  let submissionId: string | null = null;

  function paint() {
    send.disabled = !target?.available || legacyPending || sending || !draft.value.trim();
    editLegacy.hidden = !legacyPending;
    editLegacy.disabled = sending;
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
      legacyPending = info.legacyPending === true;
      targetLabel.textContent = `GitHub · ${info.repository} #${info.issue}`;
      status.textContent = info.available ? "" : t("反馈暂不可发送");
      if (info.draft && (info.draft.id || !draft.value)) {
        draft.value = info.draft.body;
        submissionId = info.draft.id;
        if (legacyPending) status.textContent = t("旧版发送结果未确认，请先核对公开 Issue");
        else if (submissionId && info.available) status.textContent = t("发送结果未确认，可重试");
      }
    } catch {
      status.textContent = t("反馈暂不可发送");
    } finally {
      loading = false;
      paint();
    }
  }

  editLegacy.onclick = async () => {
    if (!legacyPending || sending) return;
    sending = true;
    paint();
    try {
      if (await action({ action: "edit-legacy" }) !== "editable") throw new Error("Draft update failed");
      legacyPending = false;
      submissionId = null;
      status.textContent = target?.available ? "" : t("反馈暂不可发送");
    } catch {
      status.textContent = t("草稿保存失败，可重试");
    } finally {
      sending = false;
      paint();
    }
  };

  draft.oninput = () => {
    if (!sending && target?.available) status.textContent = "";
    paint();
  };

  send.onclick = async () => {
    if (send.disabled) return;
    const body = draft.value;
    if (body.includes("\0") || new TextEncoder().encode(body).length > 16384) {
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
        case "legacy-pending":
          target = undefined;
          await show();
          break;
        case "rate-limited":
          status.textContent = t("发送频率受限，请稍后重试");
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
