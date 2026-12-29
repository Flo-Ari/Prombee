import { shortLabel, t } from "../editor/i18n";
import { isMobile } from "../editor/platform";
export function OtherSurface() {
  return (
    <section
      id="otherPanel"
      className="settings-card"
      role="tabpanel"
      aria-label={isMobile ? t("设置") : t("其他设置")}
      hidden={true}
    >
      <h2>{isMobile ? t("设置") : t("其他")}</h2>
      <div className="setting-options" role="tablist" aria-label={t("其他设置")}>
        <button id="otherGeneralTab" role="tab" aria-selected="true" aria-controls="otherGeneral">{t("常规")}</button>
        <button id="speechSettingsTab" role="tab" aria-selected="false" aria-controls="speechSettings">{t("语音")}</button>
      </div>
      <div id="otherGeneral" role="tabpanel" aria-labelledby="otherGeneralTab">
      <section className="other-section agent-settings">
        <h3>{t("技能")}</h3>
        <select id="targetAgent" aria-label={t("目标智能体")}>
          <option value="codex">{"Codex"}</option>
          <option value="claude-code">{"Claude Code"}</option>
          <option value="hermes">{"Hermes"}</option>
          <option value="deepseek-harness">{"DeepSeek Harness"}</option>
          <option value="grok-bot">{"Grok Bot"}</option>
          <option value="muse">{"Muse"}</option>
          <option value="gemini-cli">{"Gemini CLI"}</option>
          <option value="opencode">{"OpenCode"}</option>
        </select>
        <div className="skill-folder">
          <button id="chooseSkillFolder">{t("技能目录")}</button>
          <span id="skillFolderPath"></span>
        </div>
      </section>
      <section className="other-section">
        <h3>{t("条目内容")}</h3>
        <div className="setting-options">
          <label
            className="setting-switch"
            title={t("自动把正文中的 Markdown 标题与列表整合为条目层级；关闭后按原始文字保留")}
          >
            <input id="recognizeMarkdown" type="checkbox" defaultChecked={true} />
            {t("识别md")}
          </label>
          <label
            className="setting-switch"
            title={t("输入中英文引号、括号或反引号时自动补齐另一半，光标置于中间")}
          >
            <input id="pairDelimiters" type="checkbox" defaultChecked={true} />
            {t("成对输入")}
          </label>
        </div>
      </section>
      <section className="other-section">
        <h3>{t("新轮次")}</h3>
        <div className="setting-options">
          <label className="setting-switch" title={t("新建一轮时，收起上一轮没有正文的标题及其子层级；不修改上一轮")}>
            <input id="collapseEmptyHeadings" type="checkbox" defaultChecked={true} aria-label={t("收起空标题")} />
            {shortLabel("收起空标题")}
          </label>
          <label
            className="setting-switch"
            title={t("新建一轮时，把上一轮无正文的标题及子层级移到父层级末尾；原有内容不删除")}
          >
            <input id="autoSort" type="checkbox" defaultChecked={false} aria-label={t("改变条目顺序")} />
            {shortLabel("改变条目顺序")}
          </label>
        </div>
      </section>
      <section className="other-section">
        <h3>{t("复制提示词")}</h3>
        <div className="setting-options">
          <button id="deleteEmpty" aria-pressed="true" aria-label={t("跳过空项")} title={t("复制时跳过空标题和空正文；保留原始条目")}>{shortLabel("跳过空项")}</button>
          <label
            className="setting-switch"
            title={t("复制提示词成功后，切换到选择的已打开窗口、应用或网页；剪切条目不触发")}
          >
            <input id="copyJumpEnabled" type="checkbox" defaultChecked={true} aria-label={t("应用跳转")} />
            {shortLabel("应用跳转")}
          </label>
        </div>
        <div className="copy-jump-target">
          <label htmlFor="copyJumpSearch">{t("跳转目标")}</label>
          <select id="copyJumpTarget" aria-label={t("跳转目标")}></select>
          <button id="refreshJumpTargets">{t("刷新")}</button>
        </div>
        <label id="copyJumpUrlRow" hidden={true}>
          {t("网页地址\n            ")}
          <input
            id="copyJumpUrl"
            type="url"
            placeholder="https://"
            aria-label={t("网页地址")}
          />
        </label>
        <p className="muted">
          {
            isMobile ? t("选择本机已安装的应用；网页可填写地址，复制成功后打开，再自行粘贴。") : t("窗口列表包含系统可识别的已打开窗口，浏览器页面以窗口当前标签为准。")
          }
        </p>
      </section>
      {isMobile && <section className="other-section mobile-theme" aria-label={t("主题")}>
        <h3>{t("主题")}</h3>
        <div role="tablist" aria-label={t("主题选项")}>{[["light",t("浅色")],["dark",t("深色")],["system",t("根据系统")]].map(([value,label]) =>
          <button key={value} data-mobile-theme={value} className="状态类样式 button-state" role="tab" aria-selected={value === "system"}>{label}</button>
        )}</div>
      </section>}
      <button
        id="clearUserData"
        title={t("重置设置、分组与最近记录；保留磁盘上的 TXT 词集和附件")}
      >
        {t("\n          清除用户数据\n        ")}
      </button>
      <p id="otherStatus" role="status" aria-live="polite"></p>
      </div>
      <section id="speechSettings" className="other-section" role="tabpanel" aria-labelledby="speechSettingsTab" hidden>
        <label htmlFor="speechLanguage">{t("识别语言")}</label>
        <select id="speechLanguage" data-native="">
          <option value="auto">{t("跟随界面语言")}</option>
          <option value="zh">{t("中文")}</option>
          <option value="en">{t("英语")}</option>
        </select>
        <p>{t("下载模型后可离线听写。点击语音输入开始，再点一次识别。")}</p>
        {[["zh", "中文"], ["en", "英语"]].map(([id, label]) =>
          <div className="speech-model setting-options" data-speech-model={id} key={id}>
            <span>{t(label)}</span>
            <button type="button">{t("下载模型")}</button>
            <progress aria-label={t("模型下载进度")} hidden />
            <span role="status"></span>
          </div>
        )}
        <p id="speechSettingsStatus" role="status"></p>
      </section>
    </section>
  );
}
