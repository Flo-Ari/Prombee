import { t } from "./i18n";
import { isMobile } from "./platform";
import { byId as $ } from "./dom";
export function mountOtherSettings({
  request = fetch,
  onMarkdownChange = (_enabled?: boolean) => {},
  onAgentChange = (_agent?: string) => {},
  onThemeChange = (_theme?: string) => {},
} = {}) {
  let preferences = {
      theme: "system",
      enabled: true,
      target: null,
      recognizeMarkdown: true,
      pairDelimiters: true,
      autoSort: false,
      collapseEmptyHeadings: true,
      targetAgent: "codex",
      agentSkillFolders: {},
      roles: [] as string[],
    },
    entries = [],
    tail = Promise.resolve(),
    urlTimer;
  async function api(payload?: unknown) {
    const r = await request(
      "/api/other",
      payload
        ? {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          }
        : undefined,
    );
    const value = await r.json();
    if (!r.ok) throw Error(t(value.error || "设置保存失败"));
    return value;
  }
  function values(value) {
    return {
      theme: ["light","dark","system"].includes(value.theme) ? value.theme : "system",
      enabled: value.enabled !== false,
      target: value.target || null,
      recognizeMarkdown: value.recognizeMarkdown !== false,
      pairDelimiters: value.pairDelimiters !== false,
      autoSort: value.autoSort === true,
      collapseEmptyHeadings: value.collapseEmptyHeadings !== false,
      targetAgent: value.targetAgent || "codex",
      agentSkillFolders: value.agentSkillFolders || {},
      roles: Array.isArray(value.roles) ? value.roles : [],
    };
  }
  function paint(value) {
    preferences = values(value);
    onThemeChange(preferences.theme);
    document.querySelectorAll<HTMLElement>("[data-mobile-theme]").forEach(button => { const selected = String(button.dataset.mobileTheme === preferences.theme); button.setAttribute("aria-selected", selected); button.setAttribute("aria-pressed", selected); });
    $("copyJumpEnabled").checked = preferences.enabled;
    $("recognizeMarkdown").checked = preferences.recognizeMarkdown;
    $("pairDelimiters").checked = preferences.pairDelimiters;
    $("autoSort").checked = preferences.autoSort;
    $("collapseEmptyHeadings").checked = preferences.collapseEmptyHeadings;
    $("targetAgent").value = preferences.targetAgent;
    $("skillFolderPath").textContent =
      preferences.agentSkillFolders[preferences.targetAgent] || "";
    const select = $("copyJumpTarget");
    select.replaceChildren();
    entries = [];
    const option = (parent, text, value) => {
      const o = document.createElement("option");
      o.textContent = text;
      o.value = value;
      parent.append(o);
    };
    option(select, t("请选择应用或页面"), "");
    for (const [key, label] of [
      ["windows", t("已打开窗口（含浏览器当前页面）")],
      ["applications", t("已安装应用")],
    ]) {
      if (!value[key]?.length) continue;
      const group = document.createElement("optgroup");
      group.label = label;
      for (const target of value[key]) {
        entries.push(target);
        option(group, target.name, target.id);
      }
      select.append(group);
    }
    option(select, t("网页地址"), "url");
    const target = preferences.target;
    if (target?.kind === "url") {
      select.value = "url";
      $("copyJumpUrl").value = target.url;
    } else if (target) {
      if (!entries.some((t) => t.id === target.id)) {
        entries.push(target);
        option(select, target.name + t("（当前未打开）"), target.id);
      }
      select.value = target.id;
    }
    $("copyJumpUrlRow").hidden = select.value !== "url";
  }
  const ready = request("/api/other?preferences=1")
    .then((r) => r.json())
    .then((value) => {
      preferences = values(value);
    onThemeChange(preferences.theme);
    document.querySelectorAll<HTMLElement>("[data-mobile-theme]").forEach(button => { const selected = String(button.dataset.mobileTheme === preferences.theme); button.setAttribute("aria-selected", selected); button.setAttribute("aria-pressed", selected); });
      $("copyJumpEnabled").checked = preferences.enabled;
      $("recognizeMarkdown").checked = preferences.recognizeMarkdown;
      $("pairDelimiters").checked = preferences.pairDelimiters;
      $("autoSort").checked = preferences.autoSort;
    $("collapseEmptyHeadings").checked = preferences.collapseEmptyHeadings;
      $("targetAgent").value = preferences.targetAgent;
      $("skillFolderPath").textContent =
        preferences.agentSkillFolders[preferences.targetAgent] || "";
    })
    .catch(() => {});
  function save() {
    clearTimeout(urlTimer);
    urlTimer = null;
    const recognizeMarkdown = $("recognizeMarkdown").checked,
      value = $("copyJumpTarget").value;
    let target =
      value === "url"
        ? { kind: "url", url: $("copyJumpUrl").value.trim() }
        : entries.find((t) => t.id === value) || null;
    if (target?.kind === "url") {
      try {
        const u = new URL(target.url);
        if (!["http:", "https:"].includes(u.protocol)) target = null;
      } catch {
        target = null;
      }
    }
    const requested = $("copyJumpEnabled").checked;
    // Keep the switch independent of target selection; copying works before one is chosen.
    const payload = {
      action: "save",
      enabled: requested,
      target,
      recognizeMarkdown,
    };
    preferences.recognizeMarkdown = recognizeMarkdown;
    tail = tail
      .then(() => ready)
      .then(async () => {
        preferences = values(await api(payload));
        $("otherStatus").textContent =
          requested && !target ? t("请选择跳转目标") : isMobile ? "" : t("已保存");
      })
      .catch((error) => {
        $("otherStatus").textContent = error.message;
      });
    return tail;
  }
  async function show() {
    $("otherStatus").textContent = t("正在读取设备上的应用与窗口…");
    try {
      await ready;
      await tail;
      paint(await api());
      $("otherStatus").textContent = "";
    } catch (error) {
      $("otherStatus").textContent = error.message;
    }
  }
  document.querySelectorAll<HTMLButtonElement>("[data-mobile-theme]").forEach(button => {
    button.onclick = () => {
      tail = tail.then(() => ready).then(async () => { paint(await api({action:"theme",theme:button.dataset.mobileTheme})); }).catch(error => { $("otherStatus").textContent = error.message; });
    };
  });
  $("copyJumpEnabled").onchange = save;
  $("copyJumpTarget").onchange = () => {
    $("copyJumpUrlRow").hidden = $("copyJumpTarget").value !== "url";
    return save();
  };
  $("copyJumpUrl").oninput = () => {
    clearTimeout(urlTimer);
    urlTimer = setTimeout(save, 300);
  };
  $("copyJumpUrl").onchange = save;
  for (const [id, action] of [
    ["recognizeMarkdown", "markdown"],
    ["pairDelimiters", "pairs"],
    ["autoSort", "autoSort"],
    ["collapseEmptyHeadings", "collapseEmptyHeadings"],
  ]) {
    $(id).onchange = () => {
      const value = ($(id) as HTMLInputElement).checked;
      preferences[id] = value;
      if (id === "recognizeMarkdown") onMarkdownChange(value);
      tail = tail
        .then(() => ready)
        .then(async () => {
          preferences = values(await api({ action, [id]: value }));
          $("otherStatus").textContent = isMobile ? "" : t("已保存");
        })
        .catch((error) => {
          $("otherStatus").textContent = error.message;
        });
      return tail;
    };
  }
  $("targetAgent").onchange = () => {
    const targetAgent = $("targetAgent").value;
    preferences.targetAgent = targetAgent;
    $("skillFolderPath").textContent =
      preferences.agentSkillFolders[targetAgent] || "";
    onAgentChange();
    tail = tail
      .then(() => ready)
      .then(async () => {
        preferences = values(await api({ action: "agent", targetAgent }));
        $("otherStatus").textContent = isMobile ? "" : t("已保存");
      })
      .catch((error) => {
        $("otherStatus").textContent = error.message;
      });
    return tail;
  };
  $("chooseSkillFolder").onclick = async () => {
    const targetAgent = preferences.targetAgent;
    $("chooseSkillFolder").disabled = true;
    try {
      const response = await request("/api/picker", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          kind: "folder",
          initial: preferences.agentSkillFolders[targetAgent] || "",
        }),
      });
      const result = await response.json();
      if (!response.ok) throw Error(result.error || t("无法选择目录"));
      if (!result.path) return;
      tail = tail
        .then(() =>
          api({ action: "skillFolder", targetAgent, folder: result.path }),
        )
        .then((value) => {
          preferences = values(value);
    onThemeChange(preferences.theme);
    document.querySelectorAll<HTMLElement>("[data-mobile-theme]").forEach(button => { const selected = String(button.dataset.mobileTheme === preferences.theme); button.setAttribute("aria-selected", selected); button.setAttribute("aria-pressed", selected); });
          $("skillFolderPath").textContent =
            preferences.agentSkillFolders[preferences.targetAgent] || "";
          onAgentChange();
        });
      await tail;
      $("otherStatus").textContent = isMobile ? "" : t("已保存");
    } catch (error) {
      $("otherStatus").textContent = error.message;
    } finally {
      $("chooseSkillFolder").disabled = false;
    }
  };
  $("refreshJumpTargets").onclick = show;
  return {
    show,
    ready,
    settled: () => tail,
    roles: () => preferences.roles,
    async setLanguage(language: string) {
      if (urlTimer) await save();
      await tail;
      await api({ action: "language", language });
    },
    async editRole(operation: "add" | "rename" | "delete", name: string, replacement?: string) {
      const change = tail.then(() => ready).then(async () => {
        preferences = values(await api({ action: "role", operation, name, replacement }));
      });
      tail = change.catch(() => {});
      return change;
    },
    recognizeMarkdown: () => preferences.recognizeMarkdown,
    pairDelimiters: () => preferences.pairDelimiters,
    autoSort: () => preferences.autoSort,
    collapseEmptyHeadings: () => preferences.collapseEmptyHeadings,
    targetAgent: () => preferences.targetAgent,
    async afterCopy() {
      await ready;
      if (urlTimer) await save();
      await tail;
      if (preferences.enabled && preferences.target)
        await api({ action: "jump" });
    },
  };
}
