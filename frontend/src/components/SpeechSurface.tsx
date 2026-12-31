import { t } from "../editor/i18n";

export function SpeechSurface() {
  return (
    <section id="speechSettings" className="settings-card" role="tabpanel" aria-labelledby="speechSettingsTab" hidden>
      <h2>{t("语音")}</h2>
      <p>{t("下载模型后可离线听写。点击语音输入开始，再点一次识别。")}</p>
      <div className="speech-field">
        <label htmlFor="speechLanguage">{t("系统识别语言")}</label>
        <select id="speechLanguage">
          <option value="auto">{t("跟随界面语言")}</option>
          <option value="zh">{t("中文")}</option>
          <option value="en">{t("英语")}</option>
        </select>
      </div>
      <form id="speechDownload" noValidate>
        <div className="speech-field">
          <label htmlFor="speechModel">{t("离线语音模型")}</label>
          <select id="speechModel">
            <option value="auto">{t("跟随识别语言")}</option>
            <option value="zh">vosk-model-small-cn-0.22 · 42 MB</option>
            <option value="en">vosk-model-small-en-us-0.15 · 40 MB</option>
            <option value="en-in">vosk-model-small-en-in-0.4 · 36 MB</option>
            <option value="ja">vosk-model-small-ja-0.22 · 48 MB</option>
            <option value="custom">{t("自定义下载地址")}</option>
          </select>
        </div>
        <div id="speechCustomSource" className="speech-field" hidden>
          <label htmlFor="speechModelUrl">{t("模型下载地址")}</label>
          <input id="speechModelUrl" type="url" placeholder="https://" aria-describedby="speechCustomHelp" />
          <small id="speechCustomHelp">{t("请输入 Vosk 模型 ZIP 文件的 HTTP 或 HTTPS 下载地址。")}</small>
        </div>
        <div className="speech-actions">
          <button id="speechDownloadButton" type="submit">{t("下载模型")}</button>
          <progress id="speechDownloadProgress" aria-label={t("模型下载进度")} hidden />
          <span id="speechModelStatus" role="status"></span>
        </div>
      </form>
      <p id="speechSettingsStatus" role="status"></p>
    </section>
  );
}
