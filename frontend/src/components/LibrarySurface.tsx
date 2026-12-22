import { shortLabel, t } from "../editor/i18n";
import { isMobile } from "../editor/platform";
export function LibrarySurface() {
  return (
    <section id="libraryPanel" role="tabpanel" hidden={true}>
      <aside id="libraryGroups" className="library-card app-bar">
        <h2 className="groups-heading">
          {t("\n            分组")}
          <button id="newGroup" aria-label={t("新建分组")} title={t("新建分组")}>
            {"\n              ＋\n            "}
          </button>
        </h2>
        <div id="groupsList"></div>
      </aside>
      <div id="libraryDisplay">
        <div id="libraryForm" className="library-card">
          <h2 id="libraryFormTitle">{t("新建词集")}</h2>
          <span id="libraryStatus" role="status"></span>
          <div className="library-create-row">
            <label id="libraryNameLabel">
              <input
                id="libraryName"
                className="普通输入样式 input-standard"
                placeholder={t("词集名称")}
                aria-label={t("词集名称")}
                maxLength={100}
              />
            </label>
            <button id="chooseLocation" title={t("选择新词集保存的位置")}>
              {t("\n                选择保存位置")}
            </button>
            <button id="openFile" title={t("打开设备上的 TXT 词集")}>
              {t("\n                打开文件")}
            </button>
            <button id="libraryCreate" className="primary" disabled={true}>
              {t("\n                创建词集\n              ")}
            </button>
            <button
              id="createTemporarySet"
              aria-label={t("临时词集")}
              title={t("新建临时词集，保存到软件目录下的 ./data，无需选择位置")}
            >
              {shortLabel("临时词集")}
            </button>
          </div>
          <span id="chosenLocation" hidden={isMobile}>{t("尚未选择保存位置")}</span>
        </div>
        <div className="library-card set-list-card">
          <h2>{t("提示词集")}</h2>
          <div id="setsList"></div>
        </div>
      </div>
    </section>
  );
}
