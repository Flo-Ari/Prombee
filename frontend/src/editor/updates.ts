import { t } from "./i18n";
import { isMobile } from "./platform";
import { byId as $ } from "./dom";
export function mountUpdates({ beforeInstall, request = fetch }) {
  let timer,
    installRequested = false,
    working = false,
    closing = false,
    started = false,
    disposed = false,
    updateHint = "",
    canStart = false;
  const busy = ["checking", "downloading", "installing", "restart"];
  const controls = [["updatesTab", t("更新")]];
  if (!isMobile) controls.push(["settingsTab", t("设置")]);
  function refreshHints() {
    for (const [id, label] of controls) {
      const button = document.getElementById(id);
      if (!button) continue;
      button.classList.toggle("has-update", Boolean(updateHint));
      button.dataset.updateHint = updateHint;
      button.title = [(button.title || button.dataset.longpressHint || "").split("\n")[0] || label, updateHint]
        .filter(Boolean)
        .join("\n");
      if (updateHint) button.setAttribute("aria-description", updateHint);
      else button.removeAttribute("aria-description");
    }
  }
  async function api(action?: string) {
    const response = await request(
      "/api/update",
      action
        ? {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action }),
          }
        : undefined,
    );
    const value = await response.json();
    if (!response.ok) throw Error(value.error || t("更新失败"));
    return value;
  }
  function error(message) {
    installRequested = false;
    working = false;
    clearTimeout(timer);
    $("updateStatus").textContent = t(message);
    $("checkUpdate").disabled = false;
    $("installUpdate").disabled = !canStart;
  }
  async function paint(value) {
    if (disposed) return;
    const available =
      value.updateAvailable ??
      (!!value.latest &&
        !["current", "installed", "restart"].includes(value.status));
    updateHint = available
      ? t("可更新至 {0}，{1}", value.latest || t("新版本"), value.cached || value.status === "ready" ? t("已缓存，点击安装更新") : value.status === "downloading" ? t("正在后台下载缓存，安装需手动确认") : t("等待下载缓存，安装需手动确认"))
      : "";
    canStart = !!value.canInstall && (available || value.status === "installed");
    refreshHints();
    $("currentVersion").textContent = value.current || "—";
    $("latestVersion").textContent = value.latest
      ? t("最新版本 {0}", value.latest)
      : "";
    $("updateStatus").textContent =
      t(value.message) ||
      (value.canInstall
        ? t("点击检查更新")
        : t("浏览器和开发预览可检查版本，请在桌面版中安装更新"));
    $("updateProgress").hidden = value.status !== "downloading";
    $("updateProgress").value = value.progress || 0;
    $("checkUpdate").disabled = busy.includes(value.status) || working;
    $("installUpdate").disabled = working || busy.includes(value.status) || !canStart;
    if (["current", "error", "installer"].includes(value.status)) {
      installRequested = false;
      working = false;
    }
    if (
      installRequested &&
      ["ready", "installed"].includes(value.status) &&
      !working
    ) {
      working = true;
      try {
        await beforeInstall();
        const next = await api(
          value.status === "ready" ? "install" : "restart",
        );
        working = false;
        return paint(next);
      } catch (e) {
        error(e.message);
        return;
      }
    }
    if (value.status === "restart" && !closing) {
      closing = true;
      window.dispatchEvent(new window.Event("prombee-close"));
      return;
    }
    clearTimeout(timer);
    if (
      busy.includes(value.status) ||
      (installRequested && value.status === "installed")
    )
      timer = setTimeout(() => show(), 700);
  }
  async function show() {
    try {
      await paint(await api());
    } catch (e) {
      error(e.message);
    }
  }
  $("checkUpdate").onclick = async () => {
    try {
      installRequested = false;
      await paint(await api("check"));
    } catch (e) {
      error(e.message);
    }
  };
  $("installUpdate").onclick = async () => {
    try {
      installRequested = true;
      await beforeInstall();
      const value = await api();
      if (value.status === "installer") await paint(await api("install"));
      else if (["ready", "installed"].includes(value.status)) await paint(value);
      else if (busy.includes(value.status)) await paint(value);
      else if (value.updateAvailable || value.status === "available") await paint(await api("download"));
      else { installRequested = false; await paint(value); }
    } catch (e) {
      error(e.message);
    }
  };
  async function online() {
    if (disposed) return;
    try {
      await paint(await api("startup"));
    } catch (e) {
      error(e.message);
    }
  }
  function visible() {
    if (!document.hidden) void online();
  }
  function start() {
    if (started) return;
    started = true;
    window.addEventListener("online", online);
    if (isMobile) document.addEventListener("visibilitychange", visible);
    void (isMobile ? online() : show());
  }
  function stop() {
    disposed = true;
    clearTimeout(timer);
    window.removeEventListener("online", online);
    document.removeEventListener("visibilitychange", visible);
  }
  return { show, start, stop, refreshHints };
}
