import { t } from "./i18n";
import { isMobile } from "./platform";
import { byId as $ } from "./dom";
import { bindHoldDrag } from "./reorder";

const el = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  text?: string,
  cls?: string,
): HTMLElementTagNameMap[K] => {
  const n = document.createElement(tag);
  if (text !== undefined) n.textContent = text;
  if (cls) n.className = cls;
  return n;
};
function setLabel({ name, temporary }) {
  const index = temporary && /^临时词集(\d+)$/.exec(name)?.[1];
  return index ? t("临时词集{0}", index) : name;
}

export function createLibraryUI({
  beforeAction,
  onOpen,
  onEmpty,
  getSetId,
  notify,
  showEditor,
  onLocation = (_entry?: any) => {},
}) {
  let registry: {
      sets: any[];
      groups: any[];
      active?: string;
      temporaryDirectory?: string;
    } = {
      sets: [],
      groups: [],
    },
    groupFilter = "ungrouped",
    location = "",
    busy = false,
    picking = false;
  async function request(url: string, payload?: unknown) {
    const response = await fetch(
      url,
      payload
        ? {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          }
        : undefined,
    );
    const value = await response.json();
    if (!response.ok) throw new Error(value.error || t("操作失败"));
    return value;
  }
  const run = (fn) => async (_event?: unknown) => {
    try {
      await fn();
    } catch (error) {
      $("libraryStatus").textContent = error.message;
      notify(error.message);
    }
  };
  async function act(payload, open = false) {
    if (busy) return;
    busy = true;
    document.body.inert = true;
    try {
      await beforeAction();
      const oldId = getSetId();
      registry = await request("/api/library", payload);
      if (open || (oldId && !registry.sets.some((s) => s.id === oldId))) {
        if (registry.active) {
          await onOpen(
            await request(
              "/api/state?setId=" + encodeURIComponent(registry.active),
            ),
          );
          if (open) showEditor();
        } else onEmpty();
      }
      paint();
      $("libraryStatus").textContent = "";
    } catch (error) {
      // Restore the editable card after a failed rename without removing the set.
      paint();
      throw error;
    } finally {
      busy = false;
      document.body.inert = false;
    }
  }
  function editName(parent, value, commit, cancel = () => paint()) {
    const input = el("input");
    input.value = value;
    input.setAttribute("aria-label", t("名称"));
    parent.replaceChildren(input);
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      if (input.value.trim()) run(() => commit(input.value.trim()))();
      else cancel();
    };
    input.onkeydown = (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        finish();
      }
      if (e.key === "Escape") {
        done = true;
        cancel();
      }
    };
    input.onblur = finish;
    input.focus();
    input.select();
  }
  function popup(anchor, items) {
    document.querySelector(".library-popover")?.remove();
    const box = el("div", undefined, "library-popover");
    for (const [label, callback, style] of items) {
      const b = el("button", label, style);
      b.onclick = () => {
        box.remove();
        run(callback)();
      };
      box.append(b);
    }
    document.body.append(box);
    const r = anchor.getBoundingClientRect();
    const { width, height, offsetLeft, offsetTop } = window.visualViewport ?? {
      width: innerWidth, height: innerHeight, offsetLeft: 0, offsetTop: 0,
    };
    box.style.maxWidth = Math.max(0, width - 16) + "px";
    box.style.maxHeight = Math.min(height * .6, Math.max(0, height - 16)) + "px";
    const menu = box.getBoundingClientRect();
    box.style.left = Math.max(offsetLeft + 8, Math.min(r.left, offsetLeft + width - menu.width - 8)) + "px";
    box.style.top = Math.max(offsetTop + 8, Math.min(r.bottom + 4, offsetTop + height - menu.height - 8)) + "px";
  }
  document.addEventListener("pointerdown", (e) => {
    if (
      !(e.target as HTMLElement).closest(
        ".library-popover,.group-menu,.assign-group",
      )
    )
      document.querySelector(".library-popover")?.remove();
  });
  function paint() {
    if (isMobile && registry.temporaryDirectory) {
      location = registry.temporaryDirectory;
      $("libraryCreate").disabled = false;
    }
    if (registry.temporaryDirectory)
      $("createTemporarySet").title =
        t("新建临时词集，无需选择位置。保存到：") + registry.temporaryDirectory;
    const selected = getSetId(),
      recent = [...registry.sets].sort((a, b) => b.lastOpened - a.lastOpened);
    if (!registry.groups?.some((g) => g.id === groupFilter))
      groupFilter = "ungrouped";
    $("recentSets").replaceChildren();
    for (const s of recent.filter((s, i) => i < 12 || s.id === selected)) {
      const o = el("option", setLabel(s));
      o.value = s.id;
      o.title = s.path;
      $("recentSets").append(o);
    }
    if (!selected) {
      const placeholder = el("option", t("选择词集"));
      placeholder.value = "";
      placeholder.disabled = true;
      $("recentSets").prepend(placeholder);
    }
    const temporary = el("option", t("临时词集"));
    temporary.value = "__temporary__";
    temporary.dataset.action = "createTemporarySet";
    $("recentSets").prepend(temporary);
    $("recentSets").value = selected || "";
    $("recentSets").disabled = false;
    onLocation(recent.find((s) => s.id === selected));
    $("groupsList").replaceChildren();
    const groups = [...(registry.groups || [])].sort(
      (a, b) => Number(!!b.pinned) - Number(!!a.pinned),
    );
    for (const g of groups) {
      const row = el("div", undefined, "group-row");
      row.dataset.id = g.id;
      const name = el("button", (g.pinned ? "⌖ " : "") + (g.id === "ungrouped" ? t("未分组") : g.name), "group-name");
      name.classList.toggle("active", groupFilter === g.id);
      name.onclick = () => {
        groupFilter = g.id;
        paint();
      };
      const menu = el("button", "⋯", "group-menu");
      menu.setAttribute("aria-label", t("编辑分组：") + g.name);
      menu.onclick = () =>
        popup(menu, [
          [
            g.pinned ? t("取消置顶") : t("置顶"),
            () => act({ action: "pinGroup", id: g.id }),
          ],
          ...(g.id === "ungrouped"
            ? []
            : [
                [
                  t("重命名"),
                  () =>
                    editName(row, g.name, (name) =>
                      act({ action: "renameGroup", id: g.id, name }),
                    ),
                ],
                [t("删除"), () => act({ action: "deleteGroup", id: g.id }), "library-delete"],
              ]),
        ]);
      row.append(name, menu);
      $("groupsList").append(row);
      let moved = false;
      bindHoldDrag(row, {
        holdSelector: ".group-name",
        start: () => {
          row.classList.add("dragging");
          moved = false;
        },
        move: (_, y) => {
          const other = [...$("groupsList").children].find(
            (n) =>
              n !== row &&
              y >= n.getBoundingClientRect().top &&
              y <= n.getBoundingClientRect().bottom,
          );
          if (!other) return;
          const target = groups.find(
            (g) => g.id === (other as HTMLElement).dataset.id,
          );
          if (!!target?.pinned !== !!g.pinned) return;
          const below =
            y >
            other.getBoundingClientRect().top +
              other.getBoundingClientRect().height / 2;
          $("groupsList").insertBefore(row, below ? other.nextSibling : other);
          moved = true;
        },
        end: (cancel) => {
          row.classList.remove("dragging");
          if (cancel) {
            paint();
            return;
          }
          if (moved)
            run(() =>
              act({
                action: "reorderGroups",
                ids: [...$("groupsList").children].map(
                  (n) => (n as HTMLElement).dataset.id,
                ),
              }),
            )();
        },
      });
    }
    $("setsList").replaceChildren();
    for (const s of recent.filter(
      (s) => (s.groupId || "ungrouped") === groupFilter,
    )) {
      const row = el("div", undefined, "set-row"),
        info = el("div", undefined, "set-info"),
        name = el("button", setLabel(s), "set-name");
      name.title = t("点击重命名词集");
      name.onclick = () =>
        editName(line, s.name, (name) =>
          act({ action: "renameSet", id: s.id, name }),
        );
      info.append(name, el("small", s.path));
      const actions = el("div", undefined, "set-actions"),
        group = el("button", t("分组"), "assign-group");
      group.onclick = () =>
        popup(
          group,
          groups.map((g) => [
            g.name,
            () => act({ action: "assignGroup", id: s.id, groupId: g.id }),
          ]),
        );
      const jump = el("button", t("跳转"));
      jump.title = t("打开这个词集并返回编写");
      jump.onclick = run(() => act({ action: "activateSet", id: s.id }, true));
      const saveAs = el("button", t("另存为"));
      saveAs.title = t("在所选位置保存一份独立的 TXT 副本");
      saveAs.onclick = run(async () => {
        await beforeAction();
        const value = await request("/api/picker", {
          kind: "save",
          initial: s.path.replace(/[^/\\]+$/, ""),
        });
        if (value.path)
          await act({ action: "saveAsSet", id: s.id, path: value.path });
      });
      const remove = el("button", t("删除"), "library-delete");
      remove.title = t("从词集管理移除，保留 TXT 文件");
      remove.onclick = run(() => act({ action: "deleteSet", id: s.id }));
      actions.append(group, jump, saveAs);
      if (!isMobile) {
        const move = el("button", t("移动到"));
        move.title = t("将原 TXT 文件移动到另一个文件夹");
        move.onclick = run(async () => {
          move.disabled = true;
          try {
            const { path } = await request("/api/picker", {
              kind: "folder",
              initial: s.path.replace(/[^/\\]+$/, ""),
            });
            if (path) await act({ action: "moveSet", id: s.id, folder: path });
          } finally {
            move.disabled = false;
          }
        });
        actions.append(move);
      }
      actions.append(remove);
      const line = el("div", undefined, "set-name-line");
      line.append(name, actions);
      info.prepend(line);
      row.append(info);
      $("setsList").append(row);
    }
    if (!$("setsList").children.length)
      $("setsList").append(el("p", t("此分组暂无词集"), "muted"));
  }
  $("newGroup").onclick = () => {
    const row = el("div", undefined, "group-row");
    $("groupsList").append(row);
    editName(row, t("新分组"), (name) => act({ action: "createGroup", name }));
  };
  async function pick(kind) {
    if (picking) return;
    picking = true;
    $("chooseLocation").disabled = $("openFile").disabled = true;
    try {
      const result = await request("/api/picker", { kind, initial: location });
      if (!result.path) return;
      if (kind === "folder") {
        location = result.path;
        $("chosenLocation").textContent = location;
        $("libraryCreate").disabled = false;
      } else
        await act(
          { action: "openSet", path: result.path, groupId: groupFilter },
          true,
        );
    } finally {
      picking = false;
      $("chooseLocation").disabled = $("openFile").disabled = false;
    }
  }
  $("chooseLocation").onclick = run(() => pick("folder"));
  $("openFile").onclick = run(() => pick("file"));
  $("libraryCreate").onclick = run(async () => {
    await act(
      {
        action: "createSet",
        name: $("libraryName").value,
        folder: location,
        groupId: groupFilter,
      },
      true,
    );
    if (!isMobile) {
      location = "";
      $("libraryCreate").disabled = true;
      $("chosenLocation").textContent = t("尚未选择保存位置");
    }
  });
  const createTemporary = () =>
    act({ action: "createTemporarySet", groupId: groupFilter }, true);
  $("createTemporarySet").onclick = run(createTemporary);
  $("recentSets").onchange = run(() => {
    const id = $("recentSets").value;
    return id === "__temporary__"
      ? createTemporary()
      : id
        ? act({ action: "activateSet", id }, true)
        : undefined;
  });
  return {
    refresh: run(async () => {
      const value = await request("/api/library");
      if (!Array.isArray(value.sets)) return;
      registry = value;
      paint();
    }),
    begin() {},
    repaint: paint,
  };
}
