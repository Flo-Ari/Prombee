import { t } from "../editor/i18n";

export function FeedbackSurface() {
  return (
    <section id="feedbackPanel" className="settings-card" role="tabpanel" aria-labelledby="feedbackTab" hidden>
      <textarea
        id="feedbackDraft"
        aria-label={t("反馈")}
        placeholder="请编辑您使用本应用的意见和建议，我会尽快更新"
        rows={8}
        maxLength={16384}
      />
      <div className="feedback-actions">
        <span id="feedbackTarget" />
        <button id="editLegacyFeedback" type="button" hidden>{t("继续编辑旧草稿")}</button>
        <button id="sendFeedback" type="button" aria-describedby="feedbackTarget" disabled>{t("公开发送")}</button>
      </div>
      <div id="feedbackStatus" role="status" />
    </section>
  );
}
