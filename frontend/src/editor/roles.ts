import { t } from "./i18n";
import { byId as $ } from "./dom";

export function mountRoles({ roles, editRole }) {
  const form = $("roleForm"), input = $("roleName"), list = $("rolesList");
  const submit = $("submitRole"), cancel = $("cancelRole"), status = $("roleStatus");
  let renaming: string | null = null;
  let saving = false;

  function reset() {
    renaming = null;
    input.value = "";
    submit.textContent = t("新增");
    cancel.hidden = true;
    status.textContent = "";
  }

  function show() {
    list.replaceChildren(...roles().map((name: string) => {
      const row = document.createElement("li");
      const label = document.createElement("span");
      label.textContent = name;
      const rename = document.createElement("button");
      rename.type = "button";
      rename.textContent = t("重命名");
      rename.setAttribute("aria-label", t("重命名 ") + name);
      rename.onclick = () => {
        if (saving) return;
        renaming = name;
        input.value = name;
        submit.textContent = t("保存");
        cancel.hidden = false;
        status.textContent = "";
        input.select();
        input.focus();
      };
      const remove = document.createElement("button");
      remove.type = "button";
      remove.textContent = t("删除");
      remove.setAttribute("aria-label", t("删除 ") + name);
      remove.onclick = () => { void submitChange("delete", name); };
      row.append(label, rename, remove);
      return row;
    }));
  }

  async function submitChange(operation, name: string, replacement?: string) {
    if (saving) return;
    saving = true;
    submit.disabled = true;
    try {
      await editRole(operation, name, replacement);
      reset();
      show();
    } catch (error) {
      status.textContent = t(error.message);
    } finally {
      saving = false;
      submit.disabled = false;
    }
  }

  form.onsubmit = (event) => {
    event.preventDefault();
    const name = input.value.trim();
    if (renaming) void submitChange("rename", renaming, name);
    else void submitChange("add", name);
  };
  cancel.onclick = reset;
  return { show };
}
