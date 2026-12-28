import { t } from "../editor/i18n";

export function FeedbackSurface() {
  return (
    <section id="feedbackPanel" className="settings-card" role="tabpanel" aria-labelledby="feedbackTab" hidden>
      <textarea
        id="feedbackDraft"
        aria-label={t("反馈")}
        placeholder="请编辑您使用本应用的意见和建议，我会尽快更新"
        rows={8}
        maxLength={65536}
      />
      <div className="feedback-actions">
        <span id="feedbackTarget" />
        <button id="authorizeFeedback" type="button" hidden>{t("GitHub 授权")}</button>
        <button id="sendFeedback" type="button" aria-describedby="feedbackTarget" disabled>{t("公开发送")}</button>
      </div>
      <div id="feedbackAuthorization" className="feedback-actions" hidden>
        <code id="feedbackDeviceCode" aria-label={t("授权码")} />
        <button id="openFeedbackAuthorization" type="button">{t("打开 GitHub 授权页")}</button>
        <button id="cancelFeedbackAuthorization" type="button">{t("取消")}</button>
      </div>
      <div id="feedbackStatus" role="status" />
    </section>
  );
}
