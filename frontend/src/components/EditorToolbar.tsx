import { shortLabel, t } from "../editor/i18n";
import { isMobile } from "../editor/platform";
// Existing markup and identifiers are preserved for desktop integration.
export function EditorToolbar() {
  const formatControls = (
    <>
      <select id="font" aria-label={t("字体")}>
        <option value="Noto Sans CJK SC" data-short-label={shortLabel("思源黑体")}>{t("思源黑体")}</option>
        <option value="Noto Serif CJK SC" data-short-label={shortLabel("思源宋体")}>{t("思源宋体")}</option>
        <option value="Noto Sans Mono CJK SC" data-short-label={shortLabel("思源等宽")}>{t("思源等宽")}</option>
        <option value="sans-serif">{t("无衬线")}</option>
        <option value="serif">{t("衬线")}</option>
        <option value="monospace">{t("等宽")}</option>
      </select>
      <input
        id="size"
        type="number"
        min="9"
        max="96"
        defaultValue="14"
        aria-label={t("字号")}
      />
      <button id="bold" title={t("粗体 Ctrl+B")}>
        <b>{"B"}</b>
      </button>
      <button id="italic" title={t("斜体 Ctrl+I")}>
        <i>{"I"}</i>
      </button>
      <label className="color-control" title={t("文字颜色")}>
        <span>{"A"}</span>
        <input
          id="color"
          type="color"
          defaultValue="#2563eb"
          aria-label={t("文字颜色")}
        />
      </label>
      <button id="clear" aria-label={t("清除格式")} title={t("清除格式")}>{shortLabel("清除格式")}</button>
    </>
  );
  return (
    <div
      id="editorToolbar"
      className="toolbar app-bar"
      role="toolbar"
      aria-label={t("文字格式")}
    >
      <button id="outlineToggle" aria-controls="outline" aria-pressed="false"
        aria-label={isMobile ? t("目录") : undefined} title={isMobile ? t("目录") : undefined}>
        {isMobile ? <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor"
          strokeWidth="1.5" aria-hidden="true">
          <path d="M2 4h2m2 0h10M4 9h2m2 0h8M6 14h2m2 0h6" />
        </svg> : t("目录")}
      </button>
      {isMobile && <button id="mobileFormatting" aria-controls="mobileFormatControls" aria-expanded="false"
        aria-label={t("格式")} title={t("格式")} onClick={event => {
        const expanded = event.currentTarget.closest(".toolbar")!.classList.toggle("formatting-open");
        event.currentTarget.setAttribute("aria-expanded", String(expanded));
      }}>{shortLabel("格式")}</button>}
      <button
        id="voiceInput"
        aria-pressed="false"
        aria-label={t("语音输入")}
        title={t("语音输入")}
      >
        <svg
          viewBox="0 0 24 24"
          width="18"
          height="18"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          aria-hidden="true"
        >
          <rect x="9" y="2" width="6" height="12" rx="3"></rect>
          <path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3M8 22h8"></path>
        </svg>
      </button>
      <button id="multiSelect">{t("选择")}</button>
      <button id="undo" title={t("撤销 Ctrl+Z")} aria-label={t("撤销")}>
        {"↶"}
      </button>
      <button id="redo" title={t("重做 Ctrl+Shift+Z")} aria-label={t("重做")}>
        {"↷"}
      </button>
      <span className="separator"></span>
      {isMobile ? (
        <div id="mobileFormatControls">{formatControls}</div>
      ) : formatControls}
      <span className="separator"></span>
      <select id="headingLevel" aria-label={t("条目等级")}>
        <option value="0">{t("正文")}</option>
        <option value="1">{t("一级标题")}</option>
        <option value="2">{t("二级标题")}</option>
        <option value="3">{t("三级标题")}</option>
        <option value="4">{t("四级标题")}</option>
        <option value="5">{t("五级标题")}</option>
        <option value="6">{t("六级标题")}</option>
      </select>
      <select id="listType" aria-label={t("正文序号")} defaultValue="all-unordered">
        <optgroup label={t("局部")}>
          <option value="unordered">{t("局部无序")}</option>
          <option value="ordered">{t("局部有序")}</option>
          <option value="none">{t("局部取消")}</option>
        </optgroup>
        <optgroup label={t("全部")}>
          <option value="all-ordered">{t("全部有序")}</option>
          <option value="all-unordered">{t("全部无序")}</option>
          <option value="all-none">{t("全部取消")}</option>
        </optgroup>
      </select>
      <div id="batchControls" hidden={true}>
        <span id="selectedCount"></span>
        <button id="batchFavorite">{t("加入收藏")}</button>
        <button id="batchDelete">{t("删除")}</button>
      </div>
      <textarea
        id="speechResult"
        aria-label={t("听写结果")}
        hidden={true}
        readOnly={true}
      ></textarea>
      <button id="copyAll" hidden={true}>
        {t("全部复制")}
      </button>
      <div className="spacer"></div>
      <div id="hierarchyControls" hidden={true}>
        <label>
          {shortLabel("历史层级")}
          <select id="hierarchyRound" aria-label={t("历史层级轮次")}></select>
        </label>
        <button id="copyHierarchy" aria-label={t("更新层级")} title={t("更新层级")}>{shortLabel("更新层级")}</button>
      </div>
    </div>
  );
}
