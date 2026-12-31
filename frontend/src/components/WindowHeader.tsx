import { shortLabel, t } from "../editor/i18n";
import { isMobile } from "../editor/platform";
// Existing markup and identifiers are preserved for desktop integration.
export function WindowHeader() {
  const settingsButton = (
    <button
      id="settingsTab"
      aria-label={t("设置")}
      title={t("设置")}
      role="tab"
      aria-controls="settingsToolbar"
    >
      <svg
        viewBox="0 0 24 24"
        width="18"
        height="18"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        aria-hidden="true"
      >
        <path d="m9 3-1 3-3 1-2 5 2 5 3 1 1 3h6l1-3 3-1 2-5-2-5-3-1-1-3Z"></path>
        <circle cx="12" cy="12" r="3.5"></circle>
      </svg>
      {!isMobile && <span className="update-dot" aria-hidden="true" />}
    </button>
  );
  const templateTab = <button id="template" role="tab" aria-controls="editorPanel">{t("模板")}</button>;
  const libraryTab = (
    <button id="libraryTab" role="tab" aria-controls="libraryPanel" aria-label={t("文件")} title={t("文件")}>
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
        <path d="M3 6a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1Z" />
      </svg>
    </button>
  );
  const addRound = <button id="newDoc" aria-label={t("新建")} title={t("新建")}>＋</button>;
  const rounds = <select id="documents" aria-label={t("切换文档")}></select>;
  const removeRound = <button id="deleteRound" aria-label={t("删除")} title={t("删除")}>−</button>;
  const recentSets = <select id="recentSets" aria-label={t("最近使用的提示词集")}></select>;
  const pageTabs = (
    <>
      <button id="compare" role="tab" aria-controls="comparePanel"
        aria-label={isMobile ? t("历史") : undefined} title={isMobile ? t("历史") : undefined}>
        {isMobile ? shortLabel("历史") : t("历史")}
      </button>
      <button id="preview" role="tab" aria-controls="previewPanel"
        aria-label={isMobile ? t("预览") : undefined} title={isMobile ? t("预览") : undefined}>
        {isMobile ? shortLabel("预览") : t("预览")}
      </button>
      <button id="commonTab" role="tab" aria-controls="editorPanel"
        aria-label={isMobile ? t("收藏") : undefined} title={isMobile ? t("收藏") : undefined}>
        {isMobile ? <span aria-hidden="true">★</span> : t("收藏")}
      </button>
    </>
  );
  const editorTab = (
    <button
      id="editorTab"
      className="brand"
      role="tab"
      aria-controls="editorPanel"
      aria-label={t("编写")}
      title={t("编写")}
    >
      <img className="brand-lockup" src={isMobile ? "logo.svg" : "brand-lockup.svg"} alt="" />
      <span className="logo-glitch" aria-hidden="true"></span>
      <span className="visually-hidden" data-app-name="">
        {"提示蜂"}
      </span>
    </button>
  );
  const copyButton = (
    <button id="copy" aria-label={t("复制提示词")} title={t("复制提示词")}>
      <span className="copy-circle" aria-hidden="true"></span>
      <svg
        className="copy-icon copy-arr-1"
        viewBox="0 0 24 24"
        aria-hidden="true"
      >
        <path d="M8 8h12v13H8zM4 16H2V2h13v3"></path>
      </svg>
      <svg
        className="copy-icon copy-arr-2"
        viewBox="0 0 24 24"
        aria-hidden="true"
      >
        <path d="M8 8h12v13H8zM4 16H2V2h13v3"></path>
      </svg>
      <svg className="copy-check" viewBox="0 0 24 24" aria-hidden="true">
        <path d="m5 12 4 4L20 5"></path>
      </svg>
    </button>
  );
  return (
    <header className="window-chrome app-bar">
      <div className="window-header">
        {isMobile ? (
          <>
            <div className="mobile-header-row">
              {editorTab}
              {copyButton}
              {libraryTab}
              {recentSets}
              <div className="round-controls">{removeRound}{rounds}{addRound}</div>
            </div>
            <div className="mobile-header-tabs">
              <div className="window-page-tabs">
                {templateTab}
                {pageTabs}
                <button id="updatesTab" role="tab" aria-controls="updatesPanel">{t("更新")}<span className="update-dot" aria-hidden="true" /></button>
              </div>
              {settingsButton}
            </div>
          </>
        ) : (
          <>
            {editorTab}
            {copyButton}
            {libraryTab}
            {recentSets}
            <span className="separator header-separator" aria-hidden="true" />
            {addRound}{rounds}{removeRound}{templateTab}
            <span className="separator header-separator" aria-hidden="true" />
            {pageTabs}
          </>
        )}
        <div className="spacer drag-space" aria-hidden="true"></div>
      </div>
      <div className="window-controls">
        {!isMobile && settingsButton}
        <button
          id="theme"
          className="theme-switch"
          role="switch"
          aria-checked="true"
          aria-label={t("主题")}
          title={t("主题")}
        >
          <span className="theme-toggle">
            <span className="theme-led"></span>
          </span>
        </button>
        <button
          id="minimizeWindow"
          data-shortcut-action="collapse"
          data-shortcut-name={t("最小化")}
          title={t("最小化")}
          aria-label={t("最小化")}
        >
          {"\n          −\n        "}
        </button>
        <button
          id="maximizeWindow"
          title={t("最大化 / 还原")}
          aria-label={t("最大化或还原")}
        >
          {"\n          □\n        "}
        </button>
        <button id="closeWindow" title={t("关闭")} aria-label={t("关闭")}>
          {"×"}
        </button>
      </div>
    </header>
  );
}
