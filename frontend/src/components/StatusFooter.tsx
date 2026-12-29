import { t } from "../editor/i18n";
export function StatusFooter() {
  return (
    <footer>
      <span id="status" role="status"></span>
      <span id="saveActions" hidden>
        <button id="retrySave">{t("重试保存")}</button>
        <button id="recoverSave">{t("另存为")}</button>
      </span>
      <span className="keys">{t("Enter 下一条 · Shift+Enter 换行")}</span>
      <span className="spacer"></span>
      <span id="stats"></span>
      <EdgeNavigation id="edgeNavigation" label={t("页面跳转")} />
    </footer>
  );
}

export function EdgeNavigation({ id, label }: { id: string; label: string }) {
  return (
      <nav id={id} aria-label={label}>
        <button
          type="button"
          data-edge="up"
          data-visible="false"
          aria-label={t("到顶部")}
          title={t("到顶部")}
          aria-hidden="true"
          tabIndex={-1}
        >
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M6 5h12M7 13l5-5 5 5M12 8v12"></path>
          </svg>
        </button>
        <button
          type="button"
          data-edge="down"
          data-visible="false"
          aria-label={t("到底部")}
          title={t("到底部")}
          aria-hidden="true"
          tabIndex={-1}
        >
          <svg
            width="20"
            height="20"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.7"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M6 19h12M7 11l5 5 5-5M12 4v12"></path>
          </svg>
        </button>
      </nav>
  );
}
