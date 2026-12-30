import { interfaceLanguage, localizedRoundName, shortLabel, t } from "./i18n";
import { mountRoles } from "./roles";
import { mountOutline } from "./outline";
import { isMobile } from "./platform";
import { installCommonPresets, mergeLegacyCommonDraft } from "./common-presets";
import { editorSession, restoreSession } from "./session";
import { finishClose } from "./close-workspace";
import { byId as $ } from "./dom";
import { renderEntries } from "../components/EditorEntries";
import type { Entry, Workspace } from "../types/workspace";
import { mountSaveStatus } from "./save-status";
import { mountAttachments } from "./attachments";
import { mountDisplayWidth } from "./display";
import { moveByPunctuation } from "./punctuation";
import { mountSkillCompletion } from "./skill-completion";
import { syncEntryMetrics } from "./entry-metrics";
import { nextRoundNodes } from "./rounds";
import { mountEntrySelection, mountSelectionStats } from "./entry-selection";
import { bindPairs } from "./pairs";
import { moveAcrossEntries } from "./entry-navigation";
import { mountDropdowns } from "./dropdowns";
import { defaultListType, applyListType } from "./lists";
import { saveWorkspace, SaveError } from "./persistence";
import {
  prepareFormatting,
  restoreFormattingCaret,
  readFormatting,
} from "./formatting";
import { mountButtonStyles } from "./buttons";
import { mountBars } from "./bars";
import { mountOtherSettings } from "./other";
import { mountFeedback } from "./feedback";
import { mountUpdates } from "./updates";
import { moveSubtree, bindHoldDrag, siblingTargets } from "./reorder";
import {
  mountShortcuts,
  DEFAULT_SHORTCUTS,
  keyCombo,
  displayCombo,
  shortcutTitle,
} from "./shortcuts";
import { mountEdgeNavigation } from "./edge-navigation";
import {
  uid,
  cleanHTML,
  plain,
  toMarkdown,
  makeNode,
  favoriteEntries,
  scopeEnd,
  nextRoundName,
  hierarchyNodes,
  inlineMarkdown,
  markdownPlainText,
  subtreeMarkdown,
  hasBlockMarkdown,
  selectionScope,
  foldedNodes,
  contextLevel,
  integrateMarkdown,
} from "./core";
import { renderMarkdown, renderComparison } from "./review";
import { bindSpeech } from "./speech";
import { configuredRecognizer, mountSpeechSettings } from "./offline-speech";
import { createLibraryUI } from "./library";

const bars = mountBars();
const saveStatus = mountSaveStatus($("status"));
mountButtonStyles();
const dropdowns = mountDropdowns();
const displayWidth = mountDisplayWidth();
mountEntrySelection($("paper"));
const selectionStats = mountSelectionStats($("paper"), $("stats"));
let state: Workspace,
  revision = 0,
  active = null,
  selection = null,
  saveTimer,
  saveRunning: Promise<void> | null = null,
  dirty = false,
  conflict = false,
  menuAnchor = null,
  history = [],
  future = [],
  toastTimer;
let setId = null,
  fingerprint = null,
  noSet = false,
  libraryUI;
let lastSaveError = "";
let pendingSave: string | null = null;
let recoveryRunning = false;
const saveActions = document.getElementById("saveActions");
const nativeDrafts = (window as any).PrombeeAndroid;
let commonRevision = 0;
let multi = false,
  selected = new Set<string>();
let page = "editor",
  previewSource = null;
const sharedSettingsPages = ["other", "roles", "language", "speech", "feedback"];
const settingsPages = isMobile ? sharedSettingsPages : ["shortcuts", "floating", "updates", ...sharedSettingsPages];
let lastSettingsPage = isMobile ? "other" : "shortcuts";
let previousPage = "editor";
const pageGroup = (p) => settingsPages.includes(p) ? "settings" : p;
function activateTab(target) {
  switchPage(pageGroup(page) === pageGroup(target) ? previousPage : target);
}
let keyboardInsert = false,
  keyboardLevel = 0,
  shortcutBindings = isMobile ? {} : { ...DEFAULT_SHORTCUTS };
let sorting = null;
const histories = new Map();
const editorViews = new Map();
const emptyRound = { id: "no-round", name: "", nodes: [] };
const currentDoc = () =>
  state.documents.find((d) => d.id === state.current) ||
  state.documents[0] ||
  emptyRound;
const doc = () =>
  page === "preview"
    ? previewSource || currentDoc()
    : page === "template"
      ? state.template
      : page === "common"
        ? state.common
        : currentDoc();
const editing = () => ["editor", "template", "common"].includes(page);
function toast(text) {
  $("toast").textContent = t(text);
  $("toast").classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $("toast").classList.remove("show"), 2000);
}
const speech = bindSpeech({
  button: $("voiceInput"),
  notify: toast,
  offline: configuredRecognizer,
  systemFallback: !isMobile,
  capture: () => {
    if (!editing() || noSet) return null;
    const field = $("paper").querySelector<HTMLElement>(".row:not([hidden]).item .content") ||
      $("paper").querySelector<HTMLElement>(".row:not([hidden]) .content");
    const node = doc().nodes.find((node) => node.id === (active || field?.dataset.id));
    return node
      ? { collection: doc(), node, focus: () => focus(node.id, true) }
      : null;
  },
  commit: (target, text) => {
    const { collection, node } = target;
    if (
      ![...state.documents, state.template, state.common].includes(
        collection,
      ) ||
      !collection.nodes.includes(node)
    ) {
      toast(t("原条目已删除或词集已切换，听写文字：") + text);
      $("speechResult").hidden = false;
      $("speechResult").value = text;
      return;
    }
    // Preserve edits made while dictating and never insert recognition as HTML.
    if (doc() === collection) remember();
    const span = document.createElement("span");
    const addSpace = /[a-z0-9]$/i.test(plain(node.html)) && /^[a-z0-9]/i.test(text);
    span.textContent = (addSpace ? " " : "") + text;
    node.html = cleanHTML(node.html + span.outerHTML);
    if (doc() === collection) {
      render();
      focus(node.id, true);
    }
    changed();
  },
});
const speechSettingsUI = mountSpeechSettings(dropdowns.sync);
function remember() {
  if (!state) return;
  const copy = JSON.stringify(doc());
  if (history.at(-1) !== copy) history.push(copy);
  if (history.length > 120) history.shift();
  future = [];
  buttons();
}
function buttons() {
  $("undo").disabled = !history.length;
  $("redo").disabled = !future.length;
}
function restore(snapshot) {
  captureEditorView();
  const caretView = editorViews.get(viewKey());
  let inverse;
  if (snapshot?.action === "restoreRound") {
    inverse = { action: "deleteRound", id: snapshot.document.id };
    histories.delete(currentDoc().id);
    state.documents.splice(
      Math.min(snapshot.index, state.documents.length),
      0,
      structuredClone(snapshot.document),
    );
    state.current = snapshot.document.id;
    histories.delete(state.current);
  } else if (snapshot?.action === "deleteRound") {
    const index = state.documents.findIndex((d) => d.id === snapshot.id);
    if (index < 0) return null;
    inverse = {
      action: "restoreRound",
      index,
      document: structuredClone(state.documents[index]),
    };
    state.documents.splice(index, 1);
    histories.delete(snapshot.id);
    state.current =
      state.documents[Math.min(index, state.documents.length - 1)]?.id || null;
    histories.delete(state.current);
  } else {
    const before = doc(),
      restored = JSON.parse(snapshot);
    if (before.copied) {
      restored.copied = true;
      restored.copiedAt = before.copiedAt || Date.now();
    }
    snapshot = JSON.stringify(restored);
    inverse = JSON.stringify(doc());
    if (page === "template") state.template = JSON.parse(snapshot);
    else if (page === "common") state.common = JSON.parse(snapshot);
    else
      state.documents[state.documents.indexOf(currentDoc())] =
        JSON.parse(snapshot);
  }
  active = null;
  selection = null;
  if (snapshot?.action) {
    selected.clear();
    multi = false;
  }
  render();
  if (!snapshot?.action && caretView) {
    restoreEditorView(caretView);
    if (!contentFor(caretView.active)) focus(doc().nodes[0]?.id, true);
  }
  changed();
  return inverse;
}
function undo() {
  if (!history.length) return;
  const inverse = restore(history.pop());
  if (inverse) future.push(inverse);
  buttons();
}
function redo() {
  if (!future.length) return;
  const inverse = restore(future.pop());
  if (inverse) history.push(inverse);
  buttons();
}
function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}
let mobileTheme = "system";
const systemTheme = window.matchMedia?.("(prefers-color-scheme: dark)") || {matches:false,addEventListener:()=>{}};
systemTheme.addEventListener("change", () => { if (isMobile && mobileTheme === "system") applyTheme(); });
function applyTheme() {
  if (isMobile) state.dark = mobileTheme === "system" ? systemTheme.matches : mobileTheme === "dark";
  document.body.classList.toggle("dark", state.dark);
  $("theme").setAttribute("aria-checked", String(!state.dark));
  window.webkit?.messageHandlers?.theme?.postMessage(state.dark);
  document.documentElement.style.setProperty(
    "--doc-font",
    ["sans-serif", "serif", "monospace"].includes(state.font)
      ? state.font
      : `"${state.font}",sans-serif`,
  );
  document.documentElement.style.setProperty("--doc-size", state.size + "pt");
  const mobileSize = Math.max(9, Math.min(96, Number(state.mobileSize) || 12));
  if (isMobile) document.documentElement.style.setProperty("--mobile-doc-size", mobileSize + "pt");
  $("size").value = String(isMobile ? mobileSize : state.size);
  $("font").value = state.font;
}
function revealEntry(nodes: Entry[], index: number) {
  if (!foldedNodes(nodes).has(nodes[index].id)) return false;
  for (let i = 0; i < index; i++) {
    if (nodes[i].kind === "heading" && nodes[i].collapsed && scopeEnd(nodes, i) > index)
      nodes[i].collapsed = false;
  }
  return true;
}
const outline = mountOutline(id => {
  if (!editing()) return;
  const nodes = doc().nodes;
  const index = nodes.findIndex(node => node.id === id);
  if (index < 0) return;
  if (revealEntry(nodes, index)) {
    render();
    changed();
  }
  focus(id);
});
document.getElementById("outlineToggle")!.onclick = () => {
  outline.toggle();
  outline.show(editing(), doc().nodes);
};

function render() {
  applyTheme();
  $("documents").replaceChildren();
  for (const d of state.documents) {
    const o = element("option", "", localizedRoundName(d.name) + (d.copied ? " ✓" : ""));
    o.value = d.id;
    $("documents").append(o);
  }
  $("documents").value = currentDoc().id;
  updatePages();
  outline.show(editing(), doc().nodes);
  renderEntries($("paper"), {
    nodes: doc().nodes,
    folded: foldedNodes(doc().nodes),
    selected,
    multi,
    common: page === "common",
    emptyLabel:
      state.documents.length || page !== "editor"
        ? t("＋ 添加条目")
        : t("＋ 新建一轮"),
    actions: {
      bindContent,
      bindRow,
      title: (label, action) => shortcutTitle(label, action, shortcutBindings),
      select(n, checked, row) {
        if (checked) selected.add(n.id);
        else selected.delete(n.id);
        row.classList.toggle("batch-selected", checked);
        updateBatch();
      },
      fold(n) {
        n.collapsed = !n.collapsed;
        render();
        changed();
      },
      add(n, anchor) {
        openMenu(n.id, anchor);
      },
      remove(n) {
        deleteNode(n.id);
      },
      copy(n) {
        const markdown = subtreeMarkdown(doc().nodes, n.id, {
          ...copyOptions(),
          recognizeMarkdown: true,
        });
        copyText(markdownPlainText(markdown || inlineMarkdown(n.html)), { jump: false });
      },
      start() {
        if (!state.documents.length && page === "editor") $("newDoc").click();
        else {
          active = null;
          addItem();
        }
      },
    },
  });
  for (const field of $("paper").querySelectorAll<HTMLElement>(".content"))
    syncEntryMetrics(field);
  updateBatch();
  defaultListType(doc());
  renumber();
  buttons();
  refreshShortcutHints();
  $("listType").value = "all-" + defaultListType(doc());
  $("listType").disabled = false;
  for (const option of $("listType").options)
    if (!option.value.startsWith("all-"))
      option.disabled = !doc().nodes.some((n) => n.id === active);
  if (active) syncToolbar(contentFor(active));
  dropdowns.sync();
}
function bindContent(n: Entry, content: HTMLDivElement) {
  content.innerHTML = cleanHTML(n.html);
  content.onfocus = () => {
    active = n.id;
    syncToolbar(content);
  };
  content.addEventListener("beforeinput", (event) => {
    if (event.cancelable && !event.isComposing && event.inputType === "insertParagraph" && mergeMarkdown(n.id)) {
      event.preventDefault();
      focus(n.id, true);
    } else remember();
  });
  content.addEventListener("input", () => {
    for (const empty of content.querySelectorAll<HTMLElement>("span,font"))
      if (!empty.textContent && !empty.querySelector("br")) empty.remove();
    n.html = cleanHTML(content.innerHTML);
    syncEntryMetrics(content);
    changed();
    renumber();
  });
  bindPairs(content, () => otherUI.pairDelimiters());
  content.addEventListener("keydown", (e) => editKey(e, n, content));
  content.addEventListener("paste", async (e) => {
    e.preventDefault();
    const pasteText = e.clipboardData.getData("text/plain"),
      savedRange = window.getSelection()?.rangeCount
        ? window.getSelection().getRangeAt(0).cloneRange()
        : null;
    if (attachments.hasPaste(e)) {
      if (await attachments.paste(e, content, n)) return;
      if (!content.isConnected) return;
      content.focus();
      if (savedRange) {
        window.getSelection().removeAllRanges();
        window.getSelection().addRange(savedRange);
      }
    }
    remember();
    document.execCommand("insertText", false, pasteText);
    n.html = cleanHTML(content.innerHTML);
    const nextId = doc().nodes[doc().nodes.indexOf(n) + 1]?.id;
    if (mergeMarkdown(n.id)) {
      const end = nextId
        ? doc().nodes.findIndex((node) => node.id === nextId)
        : doc().nodes.length;
      const last = doc().nodes[Math.max(0, end - 1)];
      if (last) focus(last.id, true);
    }
    changed();
  });
  content.addEventListener("blur", () => {
    setTimeout(() => {
      const target = document.activeElement?.closest(".content");
      if (
        target &&
        (target as HTMLElement).dataset.id !== n.id &&
        doc().nodes.includes(n)
      ) {
        const targetId = (target as HTMLElement).dataset.id;
        if (mergeMarkdown(n.id)) focus(targetId);
      }
    }, 0);
  });
  content.addEventListener("dragover", (event) => {
    if (attachments.acceptsDrop(event)) event.preventDefault();
  });
  content.addEventListener("drop", (event) =>
    attachments.drop(event, content, n),
  );
}
function bindRow(n: Entry, row: HTMLElement, drag: HTMLButtonElement) {
  bindHoldDrag(
    row,
    {
      mobile: isMobile,
      start: (x, y) => {
        if (!beginSort(n.id, false)) return false;
        if (isMobile) {
          const bounds = row.getBoundingClientRect();
          const preview = element("div", "sort-preview");
          preview.setAttribute("aria-hidden", "true");
          preview.textContent = plain(n.html).trim() || row.querySelector(".marker")?.textContent || t("正文条目");
          preview.style.width = bounds.width + "px";
          document.body.append(preview);
          sorting.preview = { element: preview, dx: x - bounds.left, dy: y - bounds.top };
          touchSort(x, y);
        }
        return true;
      },
      move: (x, y) => isMobile ? touchSort(x, y) : pointerSort(y),
      end: (cancel) => finishSort(cancel),
    },
    drag,
  );
  row.addEventListener("click", (event) => {
    if (
      !n.collapsed ||
      (event.target as HTMLElement).closest("button,input,select,a")
    )
      return;
    n.collapsed = false;
    const hidden = foldedNodes(doc().nodes);
    for (const element of $("paper").querySelectorAll<HTMLElement>(".row"))
      element.hidden = hidden.has(element.dataset.id);
    const fold = row.querySelector(".fold");
    if (fold) {
      fold.textContent = "▾";
      fold.setAttribute("aria-expanded", "true");
      (fold as HTMLElement).title = shortcutTitle(
        t("折叠"),
        "fold",
        shortcutBindings,
      );
    }
    changed();
  });
}
function renumber() {
  let number = 0,
    characters = 0;
  const rows = new Map(
    [...$("paper").children].map((row) => [
      (row as HTMLElement).dataset.id,
      row,
    ]),
  );
  for (const n of doc().nodes) {
    const row = rows.get(n.id);
    if (!row) continue;
    const text = plain(n.html);
    characters += Array.from(text.replace(/\r\n?|\n/g, "")).length;
    let marker;
    if (n.kind === "heading") {
      number = 0;
      marker = "H" + n.level;
    } else if (
      otherUI.recognizeMarkdown() &&
      (n.raw || hasBlockMarkdown(text))
    ) {
      marker = "MD";
      number = 0;
    } else if (n.listType === "ordered")
      marker = text.trim() ? `${++number}.` : "·";
    else {
      marker = n.listType === "none" ? "" : "•";
      number = 0;
    }
    const field = row.querySelector(".marker");
    if (field.textContent !== marker) field.textContent = marker;
  }
  selectionStats.setTotal(doc().nodes.length, characters);
}
function contentFor(id) {
  return [...document.querySelectorAll<HTMLElement>(".content")].find(
    (x) => x.dataset.id === id,
  );
}
function focus(id, end = false) {
  const el = contentFor(id);
  if (!el) return;
  active = id;
  el.focus();
  const range = document.createRange();
  range.selectNodeContents(el);
  range.collapse(!end);
  const s = window.getSelection();
  s.removeAllRanges();
  s.addRange(range);
  selection = range.cloneRange();
  el.scrollIntoView({ block: "nearest" });
}
function saveSelection() {
  const s = window.getSelection();
  if (!s?.rangeCount) return;
  const range = s.getRangeAt(0),
    anchor =
      s.anchorNode?.nodeType === 1 ? s.anchorNode : s.anchorNode?.parentElement,
    el = (anchor as HTMLElement)?.closest(".content");
  if (
    el &&
    document.activeElement === el &&
    el.contains(range.commonAncestorContainer)
  ) {
    active = (el as HTMLElement).dataset.id;
    selection = range.cloneRange();
    syncToolbar(el);
  }
}
document.addEventListener("selectionchange", saveSelection);
function syncToolbar(el) {
  if (!el) return;
  syncEntryMetrics(el);
  const info = readFormatting(el),
    node = doc().nodes.find((n) => n.id === el.dataset.id);
  if (info.font) {
    if (![...$("font").options].some((o) => o.value === info.font)) {
      const option = element("option", "", info.font);
      option.value = info.font;
      $("font").append(option);
    }
    $("font").value = info.font;
  }
  if (Number.isFinite(info.size) && info.size > 0)
    $("size").value = String(Math.round(info.size * 10) / 10);
  if (info.color) {
    $("color").value = info.color;
    document.documentElement.style.setProperty("--chosen-color", info.color);
  }
  for (const [id, on] of [
    ["bold", info.bold],
    ["italic", info.italic],
  ] as const) {
    $(id).classList.toggle("active", on);
    $(id).setAttribute("aria-pressed", String(on));
  }
  if (node) {
    $("headingLevel").value =
      node.kind === "heading" ? String(node.level) : "0";
    $("listType").value = "all-" + defaultListType(doc());
    $("listType").disabled = false;
    for (const option of $("listType").options)
      if (!option.value.startsWith("all-")) option.disabled = false;
  }
  dropdowns.sync();
}
function restoreSelection() {
  const el = contentFor(active);
  if (!el) {
    toast(t("请先选择文字或条目"));
    return null;
  }
  const saved = selection?.cloneRange();
  el.focus();
  const s = window.getSelection();
  if (saved && el.contains(saved.commonAncestorContainer)) {
    s.removeAllRanges();
    s.addRange(saved);
  } else {
    const r = document.createRange();
    r.selectNodeContents(el);
    r.collapse(false);
    s.removeAllRanges();
    s.addRange(r);
  }
  return el;
}
function commitActive(el) {
  const n = doc().nodes.find((n) => n.id === active);
  if (n) n.html = cleanHTML(el.innerHTML);
  changed();
  saveSelection();
  renumber();
}
function spanStyle(property, value) {
  const el = restoreSelection();
  if (!el) return false;
  const target = prepareFormatting(el);
  const s = window.getSelection();
  if (s.isCollapsed) {
    if (property) {
      remember();
      const span = element("span");
      span.style[property] = value;
      span.append(document.createElement("br"));
      el.replaceChildren(span);
      const range = document.createRange();
      range.setStart(span, 0);
      range.collapse(true);
      s.removeAllRanges();
      s.addRange(range);
      commitActive(el);
      syncToolbar(el);
    }
    return true;
  }
  remember();
  const range = s.getRangeAt(0);
  const tag = property === "fontWeight" && value === "700" ? "strong"
    : property === "fontStyle" && value === "italic" ? "em" : "span";
  const span = element(tag);
  if (property && tag === "span") span.style[property] = value;
  const allText = target.whole || (
    range.startContainer === el && range.startOffset === 0 &&
    range.endContainer === el && range.endOffset === el.childNodes.length
  );
  let fragment;
  if (allText) {
    fragment = document.createDocumentFragment();
    while (el.firstChild) fragment.append(el.firstChild);
  } else fragment = range.extractContents();
  for (const child of [...fragment.querySelectorAll("*")]) {
    if (property) {
      child.style[property] = "";
      if (property === "fontFamily") child.removeAttribute("face");
      if (property === "fontSize") child.removeAttribute("size");
      if (property === "color") child.removeAttribute("color");
    } else child.removeAttribute("style");
    if (
      (!property && ["B", "STRONG", "I", "EM", "U"].includes(child.tagName)) ||
      (property === "fontWeight" && ["B", "STRONG"].includes(child.tagName)) ||
      (property === "fontStyle" && ["I", "EM"].includes(child.tagName))
    )
      child.replaceWith(...child.childNodes);
  }
  span.append(fragment);
  if (allText) el.append(span);
  else range.insertNode(span);
  range.selectNodeContents(span);
  s.removeAllRanges();
  s.addRange(range);
  selection = range.cloneRange();
  commitActive(el);
  restoreFormattingCaret(el, target);
  saveSelection();
  syncToolbar(el);
  return true;
}
let templateSourceSignature = null;
function latestRound() {
  return state.documents.reduce(
    (a, b) =>
      Number(/^第\s*(\d+)/.exec(b.name)?.[1] || 0) >
      Number(/^第\s*(\d+)/.exec(a?.name)?.[1] || 0)
        ? b
        : a,
    state.documents[0] ?? null,
  );
}
function syncLatestTemplate() {
  if (!state?.template || !state.documents.length) return;
  const latest = latestRound();
  const headings = latest.nodes.filter((n) => n.kind === "heading");
  const signature = JSON.stringify([
    latest.id,
    headings.map((n) => [n.level, n.html]),
  ]);
  if (signature === templateSourceSignature) return;
  templateSourceSignature = signature;
  state.template.nodes = hierarchyNodes(latest.nodes);
}
function refreshSaveIndicator() {
  dropdowns.setRecentSetUnsaved(!noSet && (dirty || pendingSave || saveRunning) ? setId : null);
  if (saveActions) saveActions.hidden = !lastSaveError || noSet;
}
function storeDraft() {
  const draft = JSON.stringify({ state, revision, commonRevision, setId, fingerprint });
  try { localStorage.setItem("prombee-draft", draft); } catch {}
  nativeDrafts?.writeDraft?.(draft);
}
function clearDraft() {
  try { localStorage.removeItem("prombee-draft"); } catch {}
  nativeDrafts?.writeDraft?.("");
}
function changed() {
  outline.show(editing(), doc().nodes);
  if (page !== "template") syncLatestTemplate();
  dirty = true;
  refreshSaveIndicator();
  saveStatus.dismiss();
  storeDraft();
  clearTimeout(saveTimer);
  if (!conflict) saveTimer = setTimeout(save, isMobile ? 500 : 250);
}
function save(retry = false) {
  if (saveRunning) return saveRunning;
  if (!state || noSet || recoveryRunning || (conflict && !retry)) return;
  if (editing()) {
    const before = JSON.stringify(state.editorSession);
    captureEditorView();
    state.editorSession = editorSession(state.editorSession, page, editorViews);
    if (JSON.stringify(state.editorSession) !== before) dirty = true;
  }
  if (!dirty && !pendingSave) return;
  if (!pendingSave) {
    pendingSave = JSON.stringify({
      state, baseRevision: revision, commonRevision, setId,
      baseFingerprint: fingerprint, writeId: uid(),
    });
    dirty = false;
  }
  saveRunning = writeWorkspace(pendingSave);
  refreshSaveIndicator();
  return saveRunning;
}
async function writeWorkspace(payload: string) {
  try {
    const result = await saveWorkspace(payload);
    pendingSave = null;
    conflict = false;
    commonRevision = result.commonRevision ?? commonRevision;
    lastSaveError = "";
    revision = result.revision;
    fingerprint = result.fingerprint || fingerprint;
    if ($("status").textContent.startsWith(t("保存失败")))
      $("status").textContent = "";
    if (dirty) storeDraft();
    else clearDraft();
  } catch (error) {
    lastSaveError = error.message || t("未知错误");
    conflict = error instanceof SaveError && error.status === 409;
    if (error instanceof SaveError && [400, 409, 413].includes(error.status)) {
      // An explicit rejection can be retried using the current, possibly corrected edits.
      pendingSave = null;
      dirty = true;
    }
    $("status").textContent = t("保存失败 · ") + t(lastSaveError);
  } finally {
    saveRunning = null;
    refreshSaveIndicator();
    if (dirty && !lastSaveError) {
      clearTimeout(saveTimer);
      saveTimer = setTimeout(save, 0);
    }
  }
}
function newBody() {
  return { ...makeNode(), listType: defaultListType(doc()) };
}
function insertEntry(level = 0) {
  remember();
  const nodes = doc().nodes,
    index = nodes.findIndex((n) => n.id === (menuAnchor || active)),
    existing = nodes[index];
  let entry;
  if (existing && !plain(existing.html).trim()) {
    entry = existing;
    entry.kind = level ? "heading" : "item";
    entry.level = level || 1;
    if (!level) entry.listType = defaultListType(doc());
    delete entry.raw;
    delete entry.collapsed;
  } else {
    entry = level ? makeNode("heading", level) : newBody();
    nodes.splice(index < 0 ? nodes.length : index + 1, 0, entry);
    if (level && nodes[index + 2]?.kind !== "item")
      nodes.splice(index + 2, 0, newBody());
  }
  closeMenu();
  render();
  focus(entry.id);
  changed();
}
function addItem() {
  insertEntry();
}
function addHeading(level) {
  insertEntry(level);
}
function openMenu(id, anchor) {
  keyboardInsert = true;
  keyboardLevel = 0;
  for (const button of $("headingMenu").querySelectorAll<HTMLElement>(
    "button",
  )) {
    button.classList.remove("keyboard-choice");
    button.setAttribute("aria-current", "false");
  }
  menuAnchor = id;
  const menu = $("headingMenu");
  menu.hidden = false;
  selectKeyboardLevel();
  const level = contextLevel(doc().nodes, id);
  for (const button of menu.querySelectorAll<HTMLElement>("[data-level]")) {
    button.classList.toggle(
      "ancestor-level",
      Number(button.dataset.level) <= level,
    );
    button.classList.toggle(
      "current-level",
      Number(button.dataset.level) === level,
    );
  }
  const r = anchor.getBoundingClientRect();
  menu.style.left =
    Math.max(8, Math.min(r.right - 205, window.innerWidth - 213)) + "px";
  menu.style.top =
    Math.max(
      8,
      Math.min(r.bottom + 5, window.innerHeight - menu.offsetHeight - 10),
    ) + "px";
}
function closeMenu() {
  keyboardInsert = false;
  $("headingMenu").hidden = true;
  menuAnchor = null;
}
document.addEventListener("click", (e) => {
  if (!(e.target as HTMLElement).closest("#headingMenu,.add-heading"))
    closeMenu();
});
$("menuAddItem").onclick = () => {
  active = menuAnchor;
  addItem();
};
for (const b of $("headingMenu").querySelectorAll<HTMLElement>("[data-level]"))
  b.onclick = () => addHeading(Number(b.dataset.level));
function atEntryStart(el: HTMLElement) {
  const selection = window.getSelection();
  if (!selection?.rangeCount || !selection.isCollapsed) return false;
  const caret = selection.getRangeAt(0);
  if (!el.contains(caret.startContainer)) return false;
  const prefix = document.createRange();
  prefix.selectNodeContents(el);
  prefix.setEnd(caret.startContainer, caret.startOffset);
  return !prefix.toString() && !prefix.cloneContents().querySelector("br, img");
}
function editKey(e, n, el) {
  if (e.isComposing || e.defaultPrevented) return;
  if (isMobile && (e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey && /^(b|i)$/i.test(e.key)) {
    e.preventDefault();
    $(e.key.toLowerCase() === "b" ? "bold" : "italic").click();
    return;
  }
  const combo = keyCombo(e);
  const bindings = isMobile ? DEFAULT_SHORTCUTS : shortcutBindings;
  if (combo && combo === bindings.lineBreak) {
    // Keep the browser's editing and caret behavior for its native line-break key.
    if (combo !== "Shift+Enter") {
      e.preventDefault();
      document.execCommand("insertLineBreak");
    }
    return;
  }
  if (
    e.ctrlKey &&
    !e.altKey &&
    !e.shiftKey &&
    ["ArrowLeft", "ArrowRight"].includes(e.key)
  ) {
    e.preventDefault();
    moveByPunctuation(el, e.key === "ArrowRight" ? 1 : -1);
    saveSelection();
    return;
  }
  if (combo && combo === bindings.enterEntry) {
    e.preventDefault();
    if (e.repeat) return;
    const nodes = doc().nodes,
      index = nodes.indexOf(n);
    const before = !isMobile && atEntryStart(el);
    if (!before && mergeMarkdown(n.id)) {
      const nodes = doc().nodes,
        index = nodes.findIndex((node) => node.id === n.id);
      const next = nodes[index + 1] || nodes[index];
      focus(next.id, true);
      return;
    }
    if (
      !before &&
      n.kind === "heading" &&
      nodes[index + 1]?.kind === "item" &&
      !plain(nodes[index + 1].html).trim()
    ) {
      focus(nodes[index + 1].id);
      return;
    }
    remember();
    const next = makeNode();
    if (n.listType) next.listType = n.listType;
    if (!before && n.kind === "item") {
      const s = window.getSelection();
      if (s.rangeCount) {
        const range = s.getRangeAt(0);
        range.deleteContents();
        const tail = document.createRange();
        tail.selectNodeContents(el);
        tail.setStart(range.endContainer, range.endOffset);
        const fragment = tail.extractContents(),
          box = element("div");
        box.append(fragment);
        next.html = cleanHTML(box.innerHTML);
        n.html = cleanHTML(el.innerHTML);
      }
    }
    nodes.splice(before ? index : index + 1, 0, next);
    if (before) revealEntry(nodes, index);
    render();
    focus(next.id);
    changed();
  }
  if (
    ["Backspace", "Delete"].includes(e.key) &&
    !e.ctrlKey &&
    !e.altKey &&
    !e.metaKey &&
    !plain(el.innerHTML).trim()
  ) {
    e.preventDefault();
    const index = doc().nodes.indexOf(n),
      hidden = foldedNodes(doc().nodes),
      next = (
        e.key === "Backspace"
          ? doc().nodes.slice(0, index).reverse()
          : doc().nodes.slice(index + 1)
      ).find((node) => !hidden.has(node.id));
    deleteNode(n.id, false);
    if (next) focus(next.id, e.key === "Backspace");
  }
}
function mergeMarkdown(id) {
  if (!otherUI.recognizeMarkdown()) return false;
  const nodes = integrateMarkdown(doc().nodes, id);
  if (!nodes) return false;
  remember();
  doc().nodes = nodes;
  selection = null;
  render();
  changed();
  return true;
}
function integrateCurrent() {
  if (!editing() || noSet || !otherUI.recognizeMarkdown()) return false;
  let modified = false;
  for (const id of doc().nodes.map((node) => node.id)) {
    const result = integrateMarkdown(doc().nodes, id, { allowRaw: true });
    if (result) {
      remember();
      doc().nodes = result;
      modified = true;
      changed();
    }
  }
  return modified;
}
function updateBatch() {
  const label = !multi
    ? "选择"
    : selected.size && selected.size === doc().nodes.length
      ? "取消"
      : "全选";
  $("multiSelect").textContent = shortLabel(label);
  $("multiSelect").setAttribute("aria-label", t(label));
  $("multiSelect").title = shortcutTitle(t(label), "multi", shortcutBindings);
  $("multiSelect").setAttribute("aria-pressed", String(multi));
  $("batchControls").hidden = !multi;
  $("selectedCount").textContent = t("已选 {0} 项", selected.size);
  $("batchDelete").disabled = $("batchFavorite").disabled = !selected.size;
}
$("multiSelect").onclick = () => {
  captureEditorView();
  const view = editorViews.get(viewKey());
  if (!multi) {
    multi = true;
    selected.clear();
  } else if (selected.size === doc().nodes.length && selected.size) {
    multi = false;
    selected.clear();
  } else selected = new Set(doc().nodes.map((node) => node.id));
  render();
  restoreEditorView(view);
};
function favorite(ids) {
  if (!editing() || noSet) return;
  const common = state.common;
  const originals = JSON.stringify(common);
  if (!favoriteEntries(doc(), common, ids)) return;
  if (page === "common") {
    if (history.at(-1) !== originals) history.push(originals);
    if (history.length > 120) history.shift();
    future = [];
    captureEditorView();
    render();
    restoreEditorView(editorViews.get(viewKey()));
  } else {
    const saved = histories.get(common.id);
    const history = [...(saved?.history ?? []), originals].slice(-120);
    histories.set(common.id, { history, future: [] });
  }
  changed();
  toast(t("已加入收藏"));
}
$("batchFavorite").onclick = () => favorite(selected);
document.addEventListener("prombee-android-favorite", (event: CustomEvent) => {
  const id = event.detail;
  if (isMobile && id === active && contentFor(id))
    favorite([id]);
});
let closeEntryMenu = () => {};
$("paper").addEventListener("contextmenu", (event) => {
  if (!isMobile || (window as any).PrombeeAndroid) return;
  const field = (event.target as HTMLElement).closest<HTMLElement>(".content");
  if (!field) return;
  event.preventDefault();
  closeEntryMenu();
  const listeners = new window.AbortController();
  const menu = element("div", "entry-context-actions");
  const selectAll = element("button", "", t("全选"));
  const saveFavorite = element("button", "", t("加入收藏"));
  menu.append(selectAll, saveFavorite);
  document.body.append(menu);
  menu.style.left = Math.max(8, Math.min(event.clientX, window.innerWidth - menu.offsetWidth - 8)) + "px";
  menu.style.top = Math.max(8, Math.min(event.clientY, window.innerHeight - menu.offsetHeight - 8)) + "px";
  selectAll.onclick = () => {
    field.focus();
    window.getSelection().selectAllChildren(field);
  };
  saveFavorite.onclick = () => favorite([field.dataset.id]);
  closeEntryMenu = () => {
    listeners.abort();
    menu.remove();
  };
  const { signal } = listeners;
  document.addEventListener("click", closeEntryMenu, { signal });
  document.addEventListener("scroll", closeEntryMenu, { capture: true, signal });
  document.addEventListener("keydown", event => {
    if (event.key === "Escape") closeEntryMenu();
  }, { signal });
  window.addEventListener("blur", closeEntryMenu, { signal });
  selectAll.focus({ preventScroll: true });
});
$("batchDelete").onclick = () => {
  const ids = selectionScope(doc().nodes, selected);
  if (!ids.size) return;
  remember();
  doc().nodes = doc().nodes.filter((node) => !ids.has(node.id));
  selected.clear();
  active = null;
  selection = null;
  render();
  changed();
};
function deleteNode(id, subtree = true) {
  const nodes = doc().nodes,
    index = nodes.findIndex((n) => n.id === id);
  if (index < 0) return;
  remember();
  const count = subtree ? scopeEnd(nodes, index) - index : 1;
  nodes.splice(index, count);
  active = null;
  selection = null;
  render();
  if (nodes.length) focus(nodes[Math.min(index, nodes.length - 1)].id);
  changed();
}
function copyOptions() {
  return {
    removeEmpty: state.removeEmptyOnCopy !== false,
    recognizeMarkdown: otherUI.recognizeMarkdown(),
  };
}
function deleteEmpty() {
  state.removeEmptyOnCopy = state.removeEmptyOnCopy === false;
  $("deleteEmpty").setAttribute(
    "aria-pressed",
    String(state.removeEmptyOnCopy),
  );
  changed();
}
let copyFeedbackTimer;
function copiedFeedback() {
  clearTimeout(copyFeedbackTimer);
  $("copy").classList.add("copied");
  copyFeedbackTimer = setTimeout(
    () => $("copy").classList.remove("copied"),
    1400,
  );
}
function nativeClipboard(text, files = []) {
  return new Promise<void>((resolve, reject) => {
    const id = uid();
    const done = (event) => {
      if (event.detail?.id !== id) return;
      cleanup();
      event.detail.ok ? resolve() : reject(Error(t("剪贴板写入失败")));
    };
    const cleanup = () => {
      clearTimeout(timer);
      window.removeEventListener("prombee-clipboard", done);
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(Error(t("剪贴板写入超时")));
    }, 3000);
    window.addEventListener("prombee-clipboard", done);
    try {
      window.webkit.messageHandlers.clipboardWrite.postMessage(
        JSON.stringify({ id, text, files }),
      );
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
}
async function copyText(text, { jump = true, quiet = false, files = [] } = {}) {
  let success = false;
  try {
    if (window.webkit?.messageHandlers?.clipboardWrite)
      await nativeClipboard(text, files);
    else if (window.pywebview?.api?.clipboard)
      await window.pywebview.api.clipboard(text, files);
    else await navigator.clipboard.writeText(text);
    success = true;
  } catch {
    if (
      files.length &&
      (window.webkit?.messageHandlers?.clipboardWrite ||
        window.pywebview?.api?.clipboard)
    ) {
      toast(t("附件复制失败，内容已保留，请重试"));
      return false;
    }
    const previous = document.activeElement,
      ranges = [...Array(window.getSelection().rangeCount)].map((_, i) =>
        window.getSelection().getRangeAt(i).cloneRange(),
      );
    const textarea = element("textarea");
    textarea.value = text;
    document.body.append(textarea);
    textarea.select();
    try {
      success = document.execCommand("copy");
    } catch {
    } finally {
      textarea.remove();
      (previous as HTMLElement)?.focus();
      const selected = window.getSelection();
      selected.removeAllRanges();
      for (const range of ranges) selected.addRange(range);
    }
  }
  if (!success) {
    toast(t("复制失败，条目已保留"));
    return false;
  }
  if (!quiet) {
    copiedFeedback();
    toast(
      files.length &&
        !window.webkit?.messageHandlers?.clipboardWrite &&
        !window.pywebview?.api?.clipboard
        ? t("已复制提示词与附件引用")
        : t("已复制提示词"),
    );
  }
  if (jump) {
    try {
      await otherUI.afterCopy();
    } catch (error) {
      toast(t("已复制，") + error.message);
    }
  }
  return true;
}
let cutRunning = false;
async function cutEntry(id) {
  if (cutRunning) return;
  const current = doc(),
    node = current.nodes.find((n) => n.id === id);
  if (!node) return;
  const snapshot = JSON.stringify(node);
  cutRunning = true;
  try {
    const text = plain(node.html);
    if (!(await copyText(text, { jump: false, quiet: true }))) return;
    // Keep new edits intact if focus/content changed while the clipboard was pending.
    if (
      !editing() ||
      doc() !== current ||
      JSON.stringify(current.nodes.find((n) => n.id === id)) !== snapshot
    )
      return;
    deleteNode(id, false);
  } finally {
    cutRunning = false;
  }
}

async function copy() {
  if (integrateCurrent()) render();
  const collection = doc(),
    bundle = attachments.bundle(toMarkdown(collection.nodes, copyOptions()));
  const shareSeparately = isMobile && bundle.files.length > 0 && !!window.pywebview?.api?.shareAttachments;
  if (await copyText(bundle.text, { jump: false })) {
    collection.copied = true;
    collection.copiedAt = Date.now();
    changed();
    try {
      await flushWorkspace();
    } catch (error) {
      toast(t("已复制，复制记录尚未保存：") + error.message);
    }
    if (!shareSeparately) {
      try {
        await otherUI.afterCopy();
      } catch (error) {
        toast(t("已复制，") + error.message);
      }
    }
    const option = [...$("documents").options].find(
      (o) => o.value === collection.id,
    );
    if (option) option.textContent = localizedRoundName(collection.name) + " ✓";
    dropdowns.sync();
  }
}
function viewKey() {
  return `${page}:${doc().id}`;
}
function captureEditorView() {
  if (!editing()) return;
  const field = contentFor(active),
    range = selection;
  const path = (node) => {
    const result = [];
    while (node && node !== field) {
      const parent = node.parentNode;
      if (!parent) return null;
      result.unshift([...parent.childNodes].indexOf(node));
      node = parent;
    }
    return node === field ? result : null;
  };
  let caret = null;
  if (field && range && field.contains(range.commonAncestorContainer)) {
    caret = {
      start: path(range.startContainer),
      startOffset: range.startOffset,
      end: path(range.endContainer),
      endOffset: range.endOffset,
    };
  }
  editorViews.set(viewKey(), {
    top: document.querySelector("main").scrollTop,
    active,
    caret,
    multi,
    selected: [...selected],
  });
}
function restoreEditorView(view) {
  if (!view) {
    document.querySelector("main").scrollTop = 0;
    return;
  }
  const field = contentFor(view.active);
  if (field) {
    field.focus({ preventScroll: true });
    active = view.active;
    if (view.caret) {
      const resolve = (path) =>
        path?.reduce((node, index) => node?.childNodes[index], field);
      const start = resolve(view.caret.start),
        end = resolve(view.caret.end);
      if (start && end) {
        const range = document.createRange(),
          limit = (node) =>
            node.nodeType === 3 ? node.length : node.childNodes.length;
        range.setStart(start, Math.min(view.caret.startOffset, limit(start)));
        range.setEnd(end, Math.min(view.caret.endOffset, limit(end)));
        const selectedRange = window.getSelection();
        selectedRange.removeAllRanges();
        selectedRange.addRange(range);
        selection = range.cloneRange();
      }
    }
  }
  if (field) syncToolbar(field);
  const key = viewKey(),
    main = document.querySelector("main");
  main.scrollTop = view.top;
  requestAnimationFrame(() => {
    if (viewKey() === key && editing()) main.scrollTop = view.top;
  });
}
function switchPage(next: string, roundId?: string) {
  skillCompletion.close();
  if (next === page && (!roundId || roundId === state.current)) return;
  speech.stop();
  captureEditorView();
  integrateCurrent();
  if (next === "preview") previewSource = doc();
  histories.set(doc().id, { history, future });
  if (roundId) {
    state.current = roundId;
    $("compareLeft").value = "";
    $("compareRight").value = "";
  }
  if (pageGroup(next) !== pageGroup(page)) previousPage = page;
  page = next;
  ({ history, future } = histories.get(doc().id) || {
    history: [],
    future: [],
  });
  const view = editing() ? editorViews.get(viewKey()) : null;
  multi = !!view?.multi;
  selected = new Set(
    (view?.selected || []).filter((id) => doc().nodes.some((n) => n.id === id)),
  );
  active = null;
  selection = null;
  closeMenu();
  integrateCurrent();
  render();
  if (page === "speech") speechSettingsUI.show();
  else speechSettingsUI.hide();
  if (page === "feedback") void feedbackUI.show();
  if (editing()) restoreEditorView(view);
  else document.querySelector("main").scrollTop = 0;
}
function fillRounds(select, fallback) {
  const value = select.value;
  select.replaceChildren();
  for (const d of state.documents) {
    const option = element("option", "", localizedRoundName(d.name) + (d.copied ? " ✓" : ""));
    option.value = d.id;
    select.append(option);
  }
  select.value = state.documents.some((d) => d.id === value) ? value : fallback;
}
function updatePages() {
  $("deleteEmpty").setAttribute(
    "aria-pressed",
    String(state.removeEmptyOnCopy !== false),
  );
  for (const [id, target] of [
    ["template", "template"],
    ["editorTab", "editor"],
    ["preview", "preview"],
    ["compare", "compare"],
    ["commonTab", "common"],
    ["libraryTab", "library"],
    ["shortcutsTab", "shortcuts"],
  ]) {
    $(id).classList.toggle("selected-tab", page === target);
    $(id).setAttribute("aria-selected", String(page === target));
  }
  document.body.dataset.page = page;
  const logoImage = $("editorTab").querySelector("img");
  logoImage.src = isMobile || interfaceLanguage.startsWith("en")
    ? "logo.svg"
    : page === "editor" ? "brand-lockup-active.svg" : "brand-lockup.svg";
  $("libraryPanel").hidden = page !== "library";
  $("shortcutsPanel").hidden = page !== "shortcuts";
  $("floatingPanel").hidden = page !== "floating";
  $("updatesPanel").hidden = page !== "updates";
  $("speechSettings").hidden = page !== "speech";
  $("otherPanel").hidden = page !== "other";
  $("feedbackPanel").hidden = page !== "feedback";
  $("rolesPanel").hidden = page !== "roles";
  $("languagePanel").hidden = page !== "language";
  $("settingsToolbar").hidden = pageGroup(page) !== "settings";
  $("settingsTab").setAttribute(
    "aria-selected",
    String(pageGroup(page) === "settings"),
  );
  for (const [id, target] of [
    ["shortcutsTab", "shortcuts"],
    ["floatingButton", "floating"],
    ["updatesTab", "updates"],
    ["speechSettingsTab", "speech"],
    ["otherTab", "other"],
    ["feedbackTab", "feedback"],
    ["rolesTab", "roles"],
    ["languageTab", "language"],
  ]) {
    $(id).setAttribute("aria-selected", String(page === target));
  }
  for (const id of [
    "template",
    "editorTab",
    "compare",
    "preview",
    "commonTab",
    "newDoc",
    "documents",
    "copy",
  ])
    ($(id) as HTMLButtonElement | HTMLSelectElement).disabled = noSet;
  $("copy").hidden = false;
  $("editorToolbar").hidden = !editing();
  $("editorPanel").hidden = !editing();
  $("previewToolbar").hidden = page !== "preview";
  $("previewPanel").hidden = page !== "preview";
  $("compareToolbar").hidden = page !== "compare";
  $("comparePanel").hidden = page !== "compare";
  $("hierarchyControls").hidden = page !== "template";
  $("copyAll").hidden = page !== "common";
  $("copyHierarchy").disabled = $("hierarchyRound").disabled =
    !state.documents.length;
  $("deleteRound").hidden = false;
  $("deleteRound").disabled = noSet || !state.documents.length;
  (document.querySelector(".keys") as HTMLElement).hidden = !editing();
  $("paper").setAttribute(
    "aria-label",
    page === "template"
      ? t("模板编辑区")
      : page === "common"
        ? t("收藏编辑区")
        : t("提示词编辑区"),
  );
  fillRounds($("hierarchyRound"), currentDoc().id);
  fillRounds(
    $("compareLeft"),
    state.documents[state.documents.indexOf(currentDoc()) + 1]?.id ||
      currentDoc().id,
  );
  fillRounds($("compareRight"), currentDoc().id);
  bars.show(page);
  attachments.paint();
  if (page === "preview") updatePreview();
  if (page === "compare") updateComparison();
}
function updatePreview() {
  const text = toMarkdown(doc().nodes, copyOptions());
  const raw = $("previewMode").value === "raw";
  $("previewRendered").classList.toggle("active", !raw);
  $("previewRaw").classList.toggle("active", raw);
  $("previewRendered").setAttribute("aria-pressed", String(!raw));
  $("previewRaw").setAttribute("aria-pressed", String(raw));
  $("rawMarkdown").hidden = !raw;
  $("previewContent").hidden = raw;
  $("rawMarkdown").textContent = text;
  if (text) renderMarkdown(text, $("previewContent"));
  else $("previewContent").textContent = t("没有参与复制的内容。");
}
function updateComparison() {
  const left = state.documents.find((d) => d.id === $("compareLeft").value);
  const right = state.documents.find((d) => d.id === $("compareRight").value);
  $("leftTitle").textContent = left ? localizedRoundName(left.name) : t("暂无轮次");
  $("rightTitle").textContent = right ? localizedRoundName(right.name) : t("暂无轮次");
  renderComparison(
    toMarkdown(left?.nodes || [], copyOptions()),
    toMarkdown(right?.nodes || [], copyOptions()),
    $("diffRows"),
  );
  if (isMobile) for (const row of $("diffRows").children) {
    const cells = row.querySelectorAll<HTMLElement>(".diff-cell");
    cells[0]?.setAttribute("data-round", t("之前 · ") + (left ? localizedRoundName(left.name) : t("暂无轮次")));
    cells[1]?.setAttribute("data-round", t("之后 · ") + (right ? localizedRoundName(right.name) : t("暂无轮次")));
  }
  requestAnimationFrame(() => {
    const scroll = $("diffScroll");
    document.documentElement.style.setProperty(
      "--compare-scrollbar",
      scroll.offsetWidth - scroll.clientWidth + "px",
    );
  });
}
$("newDoc").onclick = () => {
  integrateCurrent();
  syncLatestTemplate();
  const d = {
    id: uid(),
    name: nextRoundName(state.documents),
    copied: false,
    copiedAt: null,
    defaultListType: defaultListType(state.template),
    nodes: nextRoundNodes(
      state.template.nodes,
      latestRound()?.nodes || [],
      otherUI.autoSort(),
      otherUI.collapseEmptyHeadings(),
    ),
  };
  for (const node of d.nodes)
    if (node.kind === "item") node.listType = d.defaultListType;
  if (!state.documents.length && doc().id === emptyRound.id) {
    histories.set(emptyRound.id, { history, future });
    history = [];
    future = [];
  }
  state.documents.unshift(d);
  switchPage("editor", d.id);
  const hidden = foldedNodes(d.nodes),
    visible = d.nodes.filter((n) => !hidden.has(n.id));
  if (visible.length)
    focus((visible.find((n) => n.kind === "item") || visible[0]).id);
  changed();
};
$("deleteRound").onclick = () => {
  if (noSet || !state.documents.length) return;
  if (page !== "editor") switchPage("editor");
  integrateCurrent();
  const current = currentDoc(),
    index = state.documents.indexOf(current);
  // Round actions affect only the deleted round, never snapshots of other rounds.
  const deletions = history.filter((entry) => entry?.action);
  const snapshot = {
    action: "restoreRound",
    index,
    document: structuredClone(current),
  };
  histories.delete(current.id);
  state.documents.splice(index, 1);
  state.current =
    state.documents[Math.min(index, state.documents.length - 1)]?.id || null;
  histories.delete(state.current);
  history = [...deletions, snapshot];
  future = [];
  active = null;
  selection = null;
  selected.clear();
  multi = false;
  $("compareLeft").value = "";
  $("compareRight").value = "";
  render();
  changed();
};
$("documents").onchange = () => {
  switchPage("editor", $("documents").value);
  changed();
};
$("template").onclick = () => activateTab("template");
$("editorTab").onclick = () => activateTab("editor");
$("preview").onclick = () => activateTab("preview");
$("compare").onclick = () => activateTab("compare");
$("commonTab").onclick = () => activateTab("common");
$("copyAll").onclick = copy;
$("previewMode").onchange = updatePreview;
$("previewRendered").onclick = () => {
  $("previewMode").value = "rendered";
  updatePreview();
};
$("previewRaw").onclick = () => {
  $("previewMode").value = "raw";
  updatePreview();
};
$("compareLeft").onchange = updateComparison;
$("compareRight").onchange = updateComparison;
$("copyHierarchy").onclick = () => {
  const source = state.documents.find(
    (d) => d.id === $("hierarchyRound").value,
  );
  if (!source) return;
  remember();
  state.template.nodes = hierarchyNodes(source.nodes);
  active = null;
  selection = null;
  render();
  changed();
  toast(t("已复制{0}的标题层级，可撤销", localizedRoundName(source.name)));
};
$("copy").onclick = copy;
async function floatingSettings(enabled?) {
  const response = await fetch(
    "/api/floating",
    enabled === undefined
      ? undefined
      : {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ enabled }),
        },
  );
  const value = await response.json();
  if (!response.ok) throw Error(value.error || t("悬浮球设置保存失败"));
  $("floatingEnabled").checked = value.enabled !== false;
  window.dispatchEvent(
    new window.CustomEvent("prombee-floating-enabled", {
      detail: value.enabled !== false,
    }),
  );
}
let floatingReady = floatingSettings().catch(() => {});
$("floatingEnabled").onchange = async () => {
  const enabled = $("floatingEnabled").checked;
  $("floatingEnabled").disabled = true;
  try {
    await floatingReady;
    await floatingSettings(enabled);
    $("floatingStatus").textContent = "";
  } catch (error) {
    $("floatingEnabled").checked = !enabled;
    $("floatingStatus").textContent = error.message;
  } finally {
    $("floatingEnabled").disabled = false;
  }
};
$("theme").onclick = () => {
  state.dark = !state.dark;
  applyTheme();
  if (active) syncToolbar(contentFor(active));
  changed();
};
$("bold").onmousedown = (e) => e.preventDefault();
$("italic").onmousedown = (e) => e.preventDefault();
$("clear").onmousedown = (e) => e.preventDefault();
$("bold").onclick = () =>
  spanStyle(
    "fontWeight",
    readFormatting(contentFor(active))?.bold ? "400" : "700",
  );
$("italic").onclick = () =>
  spanStyle(
    "fontStyle",
    readFormatting(contentFor(active))?.italic ? "normal" : "italic",
  );
$("clear").onclick = () => spanStyle(null, null);
$("font").onchange = () => {
  const value = $("font").value;
  if (!spanStyle("fontFamily", value)) {
    state.font = value;
    applyTheme();
    changed();
  }
};
const applySize = () => {
  clearTimeout(sizeTimer);
  const value = Math.max(9, Math.min(96, Number($("size").value) || 14));
  if (!spanStyle("fontSize", value + "pt")) {
    if (isMobile) state.mobileSize = value; else state.size = value;
    applyTheme();
    changed();
  }
  $("size").value = String(value);
};
$("size").onchange = applySize;
$("size").addEventListener(
  "wheel",
  (event) => {
    event.preventDefault();
    $("size").value = String(
      Math.max(
        9,
        Math.min(96, Number($("size").value) + (event.deltaY < 0 ? 1 : -1)),
      ),
    );
    applySize();
  },
  { passive: false },
);
let sizeTimer;
$("size").addEventListener("input", () => {
  clearTimeout(sizeTimer);
  sizeTimer = setTimeout(() => {
    if (Number($("size").value) >= 9 && Number($("size").value) <= 96)
      applySize();
  }, 250);
});
$("size").addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    clearTimeout(sizeTimer);
    applySize();
  }
});
$("color").oninput = () => {
  document.documentElement.style.setProperty(
    "--chosen-color",
    $("color").value,
  );
  spanStyle("color", $("color").value);
};
$("listType").onchange = () => {
  const value = $("listType").value;
  if (value.startsWith("all-") || doc().nodes.some((n) => n.id === active)) {
    remember();
    if (applyListType(doc(), value, active)) {
      renumber();
      changed();
    }
  }
  $("listType").value = "all-" + defaultListType(doc());
  dropdowns.sync();
};
$("headingLevel").onchange = () => {
  if ($("headingLevel").value === "") return;
  const level = Number($("headingLevel").value),
    n = doc().nodes.find((n) => n.id === active);
  if (!n) {
    $("headingLevel").value = "0";
    return;
  }
  remember();
  n.kind = level ? "heading" : "item";
  n.level = level || 1;
  if (!level) n.listType = defaultListType(doc());
  n.collapsed = false;
  render();
  focus(n.id);
  changed();
};
$("deleteEmpty").onclick = deleteEmpty;
$("undo").onclick = undo;
$("redo").onclick = redo;
$("shortcutsTab").onclick = () => {
  lastSettingsPage = "shortcuts";
  switchPage("shortcuts");
};
$("floatingButton").onclick = () => {
  lastSettingsPage = "floating";
  switchPage("floating");
  void floatingSettings().catch(error => { $("floatingStatus").textContent = error.message; });
};
const updaterUI = mountUpdates({ beforeInstall: flushWorkspace });
const otherUI = mountOtherSettings({
  onThemeChange(value) { if (isMobile) { mobileTheme = value || "system"; if (state) applyTheme(); } },
  onAgentChange() {
    skillCompletion.refresh();
  },
  onMarkdownChange(enabled) {
    if (state && enabled && integrateCurrent()) render();
    else if (state) renumber();
  },
});
const skillCompletion = mountSkillCompletion({
  paper: $("paper"),
  agent: () => otherUI.targetAgent(),
  roles: otherUI.roles,
  setId: () => setId,
  settled: () => otherUI.settled(),
});
const rolesUI = mountRoles(otherUI);
$("rolesTab").onclick = () => {
  lastSettingsPage = "roles";
  switchPage("roles");
  rolesUI.show();
};
$("languageTab").onclick = () => {
  lastSettingsPage = "language";
  switchPage("language");
};
const languageSelect = $("interfaceLanguage");
languageSelect.onchange = async () => {
  const language = languageSelect.value;
  if (languageSelect.disabled || language === interfaceLanguage) return;
  languageSelect.disabled = true;
  $("languageStatus").textContent = "";
  try {
    await flushWorkspace();
    await otherUI.setLanguage(language);
    try { sessionStorage.setItem("prombee-open-language", "1"); } catch {}
    location.reload();
  } catch (error) {
    languageSelect.value = interfaceLanguage;
    languageSelect.disabled = false;
    $("languageStatus").textContent = t(error.message || "设置保存失败");
    if (page === "language" && document.activeElement === document.body) {
      languageSelect.focus();
    }
  }
};
$("otherTab").onclick = () => {
  lastSettingsPage = "other";
  switchPage("other");
  otherUI.show();
};
$("speechSettingsTab").onclick = () => {
  lastSettingsPage = "speech";
  switchPage("speech");
};
const feedbackUI = mountFeedback();
$("feedbackTab").onclick = () => {
  lastSettingsPage = "feedback";
  switchPage("feedback");
};
$("updatesTab").onclick = () => {
  lastSettingsPage = "updates";
  if (isMobile) activateTab("updates"); else switchPage("updates");
  updaterUI.show();
};
$("settingsTab").onclick = () => {
  if (isMobile) {
    activateTab(pageGroup(lastSettingsPage) === "settings" ? lastSettingsPage : "other");
    if (page === "roles") rolesUI.show();
    if (page === "other") otherUI.show();
    updaterUI.show();
    return;
  }
  activateTab(lastSettingsPage);
  if (lastSettingsPage === "updates") updaterUI.show();
  if (lastSettingsPage === "floating") void floatingSettings().catch(error => { $("floatingStatus").textContent = error.message; });
  if (lastSettingsPage === "other") otherUI.show();
  if (lastSettingsPage === "roles") rolesUI.show();
};
const shortcutsUI = isMobile ? { ready: Promise.resolve() } : mountShortcuts($("shortcutsPanel"), {
  onChange: (bindings) => {
    shortcutBindings = bindings;
    $("headingLevel").dataset.shortcutHint = shortcutTitle(t("条目等级"), "level", bindings);
    dropdowns.sync();
    if ($("insertShortcutHint"))
      $("insertShortcutHint").textContent = bindings.insert
        ? t("添加：{0} → 1–6 立即创建；↑↓ 选择，Enter 添加正文，Esc 取消。", displayCombo(bindings.insert))
        : t("添加快捷键未设置");
    refreshShortcutHints();
    window.webkit?.messageHandlers?.shortcutHints?.postMessage(
      JSON.stringify({ collapse: bindings.collapse }),
    );
  },
});
function refreshShortcutHints() {
  for (const [id, action, name] of [
    ["libraryTab", "library", t("文件")],
    ["template", "template", t("模板")],
    ["newDoc", "newRound", t("新建")],
    ["editorTab", "editor", t("编写")],
    ["compare", "compare", t("历史")],
    ["preview", "preview", t("预览")],
    ["commonTab", "common", t("收藏")],
    ["settingsTab", "settings", t("设置")],
    ["theme", "theme", t("主题")],
    ["copy", "copy", t("复制提示词")],
    ["multiSelect", "multi", $("multiSelect").textContent],
    ["batchFavorite", "favorite", t("加入收藏")],
    ["deleteEmpty", "deleteEmpty", t("跳过空项")],
    ["undo", "undo", t("撤销")],
    ["redo", "redo", t("重做")],
    ["bold", "bold", t("粗体")],
    ["italic", "italic", t("斜体")],
    ["voiceInput", "voice", t("语音输入")],
    ["copyAll", "copyAll", t("全部复制")],
    ["deleteRound", "deleteRound", t("删除")],
  ]) {
    $(id).dataset.shortcutAction = action;
    $(id).dataset.shortcutName = name;
    $(id).title = [
      shortcutTitle(name, action, shortcutBindings),
      $(id).dataset.updateHint,
    ]
      .filter(Boolean)
      .join("\n");
  }
  for (const [selector, action, name] of [
    [".add-heading", "insert", t("添加")],
    [".remove", "delete", t("删除")],
    [".fold", "fold", null],
    [".drag-handle", "drag", t("拖动排序")],
  ])
    for (const button of $("paper").querySelectorAll(selector))
      (button as HTMLElement).title = shortcutTitle(
        name ||
          (button.getAttribute("aria-expanded") === "true" ? t("折叠") : t("展开")),
        action,
        shortcutBindings,
      );
  const minimize = document.getElementById("minimizeWindow");
  if (minimize)
    minimize.title = shortcutTitle(t("最小化"), "collapse", shortcutBindings);
}
document.addEventListener("mouseover", (event) => {
  const button = (event.target as HTMLElement).closest?.(
    "[data-shortcut-action]",
  );
  if (button)
    (button as HTMLElement).title = [
      shortcutTitle(
        button.id === "multiSelect"
          ? button.textContent.trim()
          : (button as HTMLElement).dataset.shortcutName,
        (button as HTMLElement).dataset.shortcutAction,
        shortcutBindings,
      ),
      (button as HTMLElement).dataset.updateHint,
    ]
      .filter(Boolean)
      .join("\n");
});
function beginKeyboardInsert() {
  if (!editing() || noSet) return;
  const node =
    doc().nodes.find((node) => node.id === active) || doc().nodes.at(-1);
  active = node?.id || null;
  openMenu(
    active,
    contentFor(active) || $("newDoc"),
  );
  keyboardInsert = true;
  keyboardLevel = 0;
  selectKeyboardLevel();
}
function selectKeyboardLevel() {
  for (const button of $("headingMenu").querySelectorAll<HTMLElement>(
    "button",
  )) {
    const chosen = keyboardLevel
      ? Number(button.dataset.level) === keyboardLevel
      : button.id === "menuAddItem";
    button.classList.toggle("keyboard-choice", chosen);
    button.setAttribute("aria-current", String(chosen));
  }
}
function confirmInsert() {
  const level = keyboardLevel;
  if (page === "editor" && !state.documents.length) {
    $("newDoc").click();
    active = doc().nodes.at(-1)?.id || null;
    menuAnchor = active;
  }
  active = menuAnchor;
  level ? addHeading(level) : addItem();
}
function beginSort(id, keyboard) {
  if (sorting || !id || !editing()) return false;
  closeMenu();
  const nodes = doc().nodes,
    index = nodes.findIndex((n) => n.id === id);
  if (index < 0) return false;
  sorting = {
    id,
    keyboard,
    original: [...nodes],
    originallyCollapsed: nodes[index].collapsed,
    targets: siblingTargets(nodes, id),
    changed: false,
    historyLength: history.length,
    previousFuture: [...future],
  };
  clearTimeout(saveTimer);
  active = id;
  const end = scopeEnd(nodes, index);
  for (const [offset, node] of nodes.slice(index, end).entries()) {
    const row = contentFor(node.id)?.closest<HTMLElement>(".row");
    row?.classList.add("sorting");
    if (row && offset && !isMobile) row.hidden = true;
  }
  document.body.classList.add("sorting-active");
  return true;
}
function reorderBefore(targetId, after) {
  if (!sorting?.targets.has(targetId)) return;
  const nodes = doc().nodes;
  // Capture the original state once; the whole gesture is one undo operation.
  if (!sorting.changed) {
    const copy = [...nodes];
    if (!moveSubtree(copy, sorting.id, targetId, after)) return;
    remember();
  }
  if (!moveSubtree(nodes, sorting.id, targetId, after)) return;
  const moved = nodes.find((node) => node.id === sorting.id);
  if (moved.kind === "heading") moved.collapsed = true;
  sorting.changed = true;
  const rows = new Map(
    [...$("paper").children].map((row) => [
      (row as HTMLElement).dataset.id,
      row,
    ]),
  );
  // Retain the actual editable nodes and pointer capture while changing their order.
  let previous = null;
  for (const node of nodes) {
    const row = rows.get(node.id);
    const expected = previous ? previous.nextSibling : $("paper").firstChild;
    if (row !== expected) $("paper").insertBefore(row, expected);
    previous = row;
  }
  renumber();
}
function keyboardSort(step) {
  const siblings = doc().nodes.filter((node) => node.id === sorting.id || sorting.targets.has(node.id));
  const index = siblings.findIndex((node) => node.id === sorting.id);
  const target = siblings[index + step];
  if (target) {
    reorderBefore(target.id, step > 0);
    contentFor(sorting.id)?.scrollIntoView?.({ block: "nearest" });
  }
}
function pointerSort(y) {
  if (!sorting) return;
  const rows = [
    ...$("paper").querySelectorAll<HTMLElement>(
      ".row:not([hidden]):not(.sorting)",
    ),
  ];
  const target = rows.find((row) => {
    const r = row.getBoundingClientRect();
    return y >= r.top && y <= r.bottom;
  });
  if (target) {
    const r = target.getBoundingClientRect();
    reorderBefore(target.dataset.id, y > r.top + r.height / 2);
  }
  const main = document.querySelector("main"),
    r = main.getBoundingClientRect();
  if (y < r.top + 45) main.scrollTop -= 18;
  else if (y > r.bottom - 45) main.scrollTop += 18;
}
function markTouchTarget() {
  const { point, targets } = sorting;
  const hit = document.elementFromPoint(point.x, point.y);
  let row = hit?.closest<HTMLElement>("#paper .row");
  const hovered = row;
  if (row && !targets.has(row.dataset.id)) {
    const nodes = doc().nodes;
    const index = nodes.findIndex(node => node.id === row.dataset.id);
    const parent = nodes.slice(0, index).findLast((node, position) =>
      targets.has(node.id) && scopeEnd(nodes, position) > index);
    if (parent) row = contentFor(parent.id)?.closest(".row");
  }
  if (!row && hit?.closest("#paper")) {
    // Keep gaps between rows and the paper margin usable while edge scrolling.
    row = [...$("paper").querySelectorAll<HTMLElement>(".row:not([hidden]):not(.sorting)")].find(candidate => {
      if (!targets.has(candidate.dataset.id)) return false;
      const { top, bottom } = candidate.getBoundingClientRect();
      return point.y >= top - 12 && point.y <= bottom + 12;
    });
  }
  const target = row && targets.has(row.dataset.id) ? row : null;
  const rect = target?.getBoundingClientRect();
  const side = rect && ((hovered && hovered !== target) || point.y > (rect.top + rect.bottom) / 2)
    ? "after" : "before";
  if (sorting.target?.row === target && sorting.target?.side === side) return;
  sorting.target?.row.removeAttribute("data-drop-side");
  sorting.target = target ? { row: target, side } : null;
  target?.setAttribute("data-drop-side", side);
}
function touchSort(x, y) {
  if (!sorting) return;
  sorting.point = { x, y };
  const preview = sorting.preview;
  if (preview)
    preview.element.style.transform = `translate(${x - preview.dx}px, ${y - preview.dy}px)`;
  markTouchTarget();
  if (sorting.frame) return;
  const main = $("paper").closest("main");
  const scroll = () => {
    const { y } = sorting.point;
    const bounds = main.getBoundingClientRect();
    const before = main.scrollTop;
    if (y < bounds.top + 36) main.scrollTop -= 10;
    else if (y > bounds.bottom - 36) main.scrollTop += 10;
    if (main.scrollTop !== before) markTouchTarget();
    sorting.frame = requestAnimationFrame(scroll);
  };
  sorting.frame = requestAnimationFrame(scroll);
}
function finishSort(cancel = false) {
  if (!sorting) return;
  if (isMobile) {
    sorting.preview?.element.remove();
    cancelAnimationFrame(sorting.frame);
    const target = sorting.target;
    target?.row.removeAttribute("data-drop-side");
    if (!cancel && target) {
      const nodes = [...doc().nodes];
      if (moveSubtree(nodes, sorting.id, target.row.dataset.id, target.side === "after")) {
        remember();
        doc().nodes = nodes;
        sorting.changed = true;
      }
    }
  }
  const {
    id,
    changed: moved,
    original,
    originallyCollapsed,
    historyLength,
    previousFuture,
  } = sorting;
  sorting = null;
  document.body.classList.remove("sorting-active");
  if (cancel && moved) {
    doc().nodes = original;
    const source = original.find((node) => node.id === id);
    if (source.kind === "heading") source.collapsed = originallyCollapsed;
    history.length = historyLength;
    future = previousFuture;
  }
  if (moved) {
    render();
    if (!isMobile) focus(id);
    if (!cancel || dirty) changed();
  } else {
    const hidden = foldedNodes(doc().nodes);
    for (const row of $("paper").querySelectorAll<HTMLElement>(".sorting")) {
      row.hidden = hidden.has(row.dataset.id);
      row.classList.remove("sorting");
    }
    if (dirty) saveTimer = setTimeout(save, isMobile ? 500 : 250);
  }
}
function moveEntry(step) {
  const moved = moveAcrossEntries($("paper"), step);
  if (moved) saveSelection();
  return moved;
}
function runShortcut(action) {
  if (action === "cutEntry") {
    const field = document.activeElement?.closest?.(".content");
    if (!editing() || !field || window.getSelection()?.toString()) return false;
    cutEntry((field as HTMLElement).dataset.id);
    return true;
  }
  if (action === "collapse") {
    window.dispatchEvent(new window.Event("prombee-minimize"));
    return true;
  }
  if (action === "library") {
    $("libraryTab").click();
    return true;
  }
  if (action === "settings") {
    $("settingsTab").click();
    return true;
  }
  if (action === "theme") {
    $("theme").click();
    return true;
  }
  if (action === "save") {
    manualSave();
    return true;
  }
  if (noSet) return true;
  if (["previous", "next"].includes(action))
    return editing() && moveEntry(action === "previous" ? -1 : 1);
  if (action === "deleteRound") {
    $("deleteRound").click();
    return true;
  }
  if (action === "copyAll") {
    if (page === "common") $("copyAll").click();
    return true;
  }
  if (action === "newRound") {
    $("newDoc").click();
    return true;
  }
  if (["preview", "compare", "editor", "template", "common"].includes(action)) {
    switchPage(action);
    return true;
  }
  if (action === "copy") {
    copy();
    return true;
  }
  if (!editing()) return true;
  if (action === "favorite") {
    const field = document.activeElement?.closest<HTMLElement>(".content");
    if (multi && selected.size) favorite(selected);
    else if (field) favorite([field.dataset.id]);
    else return false;
    return true;
  }
  if (action === "level") {
    if (active && contentFor(active)) dropdowns.open($("headingLevel"));
  } else if (action === "drag") beginSort(active, true);
  else if (action === "insert") beginKeyboardInsert();
  else if (action === "copy") copy();
  else if (action === "undo") undo();
  else if (action === "redo") redo();
  else if (["bold", "italic"].includes(action)) $(action).click();
  else if (action === "multi") $("multiSelect").click();
  else if (action === "deleteEmpty") deleteEmpty();
  else if (action === "voice") $("voiceInput").click();
  else {
    const row = contentFor(active)?.closest(".row");
    if (action === "delete" && active) deleteNode(active);
    if (action === "fold")
      (row?.querySelector(".fold") as HTMLElement)?.click();
  }
  return true;
}
document.addEventListener(
  "keydown",
  (event) => {
    if (
      !window.prombeeReady ||
      event.isComposing ||
      (event.target as HTMLElement).closest?.(".shortcut-key, #feedbackDraft")
    )
      return;
    if (sorting?.keyboard) {
      if (event.key === "ArrowUp" || event.key === "ArrowDown")
        keyboardSort(event.key === "ArrowUp" ? -1 : 1);
      else if (event.key === "Enter" || event.key === "Escape")
        finishSort(event.key === "Escape");
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (keyboardInsert) {
      if (event.key === "Escape") closeMenu();
      else if (/^[0-6]$/.test(event.key)) {
        keyboardLevel = Number(event.key);
        confirmInsert();
      } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
        keyboardLevel = (keyboardLevel + (event.key === "ArrowUp" ? 6 : 1)) % 7;
        selectKeyboardLevel();
      } else if (event.key === "Backspace") {
        keyboardLevel = 0;
        selectKeyboardLevel();
      } else if (event.key === "Enter") confirmInsert();
      else if (event.key === "Tab") {
        closeMenu();
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (event.key === "Escape") closeMenu();
    if (["ArrowUp", "ArrowDown"].includes(event.key) &&
        (event.target as HTMLElement).closest?.(".dropdown-trigger")) return;
    const combo = keyCombo(event);
    if (!combo) return;
    const action = Object.keys(shortcutBindings).find(
      (id) => shortcutBindings[id] === combo,
    );
    if (!action || ["enterEntry", "lineBreak"].includes(action)) return;
    if (
      event.repeat &&
      !["previous", "next", "undo", "redo"].includes(action)
    ) {
      event.preventDefault();
      return;
    }
    if (runShortcut(action)) {
      event.preventDefault();
      event.stopPropagation();
    }
  },
  true,
);
document.addEventListener("compositionstart", closeMenu);
async function manualSave() {
  if (noSet) {
    $("status").textContent = t("请新建或打开词集");
    return;
  }
  try {
    await flushWorkspace(true);
    if (!isMobile) saveStatus.success(t("已保存到本机"));
  } catch (error) {
    $("status").textContent = error.message;
  }
}
async function recoverWorkspace(reason: string, ask = true) {
  if (recoveryRunning) return false;
  if (
    ask && !window.confirm(
      t("保存失败：{0}\n\n是否把当前完整词集另存为恢复副本？请选择一个新文件名。原文件不会被覆盖，保存成功后可继续切换。", reason),
    )
  )
    return false;
  recoveryRunning = true;
  clearTimeout(saveTimer);
  const wasInert = document.body.inert;
  document.body.inert = true;
  try {
    await saveRunning;
    const picker = await fetch("/api/picker", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "save", initial: t("提示词-恢复副本.txt") }),
    });
    const picked = await picker.json();
    if (!picker.ok) throw new Error(picked.error || t("无法选择保存位置"));
    if (!picked.path) return false;
    const response = await fetch("/api/library", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "recoverSet",
        id: setId,
        path: picked.path,
        state,
      }),
    });
    const registry = await response.json();
    if (!response.ok) throw new Error(registry.error || t("恢复副本保存失败"));
    const loaded = await fetch(
      "/api/state?setId=" + encodeURIComponent(registry.active),
    );
    const envelope = await loaded.json();
    if (!loaded.ok)
      throw new Error(
        envelope.error || t("副本已写入，但未能打开，请从文件页打开该副本"),
      );
    clearTimeout(saveTimer);
    acceptWorkspace(envelope);
    if (!dirty) clearDraft();
    await libraryUI?.refresh();
    return true;
  } finally {
    recoveryRunning = false;
    document.body.inert = wasInert;
  }
}
async function flushWorkspace(allowRecovery = false) {
  clearTimeout(saveTimer);
  await save(true);
  while (dirty && !lastSaveError && !recoveryRunning && !noSet) {
    clearTimeout(saveTimer);
    await save();
  }
  if (pendingSave || recoveryRunning || (dirty && !noSet)) {
    const reason = t(lastSaveError || "保存仍在进行，请稍后重试");
    if (allowRecovery && !recoveryRunning && (await recoverWorkspace(reason)))
      return;
    throw new Error(t("当前内容尚未保存：") + reason);
  }
}
document.getElementById("retrySave")?.addEventListener("click", async () => {
  try {
    await flushWorkspace();
    saveStatus.success(t("已保存到本机"));
  } catch (error) { $("status").textContent = error.message; }
});
document.getElementById("recoverSave")?.addEventListener("click", async () => {
  try {
    if (await recoverWorkspace(t(lastSaveError), false)) saveStatus.success(t("已保存到本机"));
  } catch (error) { $("status").textContent = t("保存失败 · ") + t(error.message); }
});
function acceptWorkspace(data) {
  speech.stop();
  state = data.state;
  templateSourceSignature = null;
  revision = data.revision;
  commonRevision = data.commonRevision ?? 0;
  setId = data.set?.id || null;
  fingerprint = data.fingerprint || null;
  noSet = false;
  dirty = false;
  pendingSave = null;
  conflict = false;
  lastSaveError = "";
  active = null;
  selection = null;
  history = [];
  future = [];
  histories.clear();
  editorViews.clear();
  const restoredSession = restoreSession(state.editorSession);
  for (const [key, view] of restoredSession.views) editorViews.set(key, view);
  selected.clear();
  multi = false;
  if (!state.template) {
    state.template = {
      id: "template",
      name: t("模板"),
      nodes: hierarchyNodes(currentDoc().nodes),
    };
  }
  if (!state.common) {
    state.common = {
      id: "common",
      name: t("收藏"),
      nodes: [makeNode("heading", 1, t("收藏")), makeNode()],
    };
  }
  if (installCommonPresets(state.common)) dirty = true;
  for (const collection of state.documents) {
    if (collection.fromText && otherUI.recognizeMarkdown()) {
      const original = collection.nodes;
      for (const node of original) {
        const candidate = collection.nodes.map((n) =>
          n.id === node.id ? { ...n, raw: false } : n,
        );
        const integrated = integrateMarkdown(candidate, node.id);
        if (integrated) collection.nodes = integrated;
      }
      delete collection.fromText;
    }
  }
  syncLatestTemplate();
  page = restoredSession.page;
  previewSource = null;
  closeMenu();
  keyboardLevel = 0;
  $("compareLeft").value = "";
  $("compareRight").value = "";
  const view = editorViews.get(viewKey());
  multi = !!view?.multi;
  selected = new Set(
    (view?.selected || []).filter((id) => doc().nodes.some((n) => n.id === id)),
  );
  render();
  restoreEditorView(view);
  saveStatus.dismiss();
  $("status").textContent = "";
  $("status").title = data.set?.path || "";
  if (dirty) changed();
  else refreshSaveIndicator();
}
const attachments = mountAttachments({
  getDoc: doc,
  editable: () => !!state && editing() && !noSet,
  remember,
  changed,
  notify: toast,
  dropTarget: () => {
    let content =
      [
        ...$("paper").querySelectorAll<HTMLElement>(
          ".row:not([hidden]) .content",
        ),
      ].find((c) => c.dataset.id === active) ||
      [
        ...$("paper").querySelectorAll<HTMLElement>(
          ".row:not([hidden]) .content",
        ),
      ].at(-1);
    if (!content) {
      remember();
      const node = newBody();
      doc().nodes.push(node);
      render();
      changed();
      content = $("paper").querySelector(`.content[data-id="${node.id}"]`);
    }
    return {
      content,
      node: doc().nodes.find((n) => n.id === content.dataset.id),
    };
  },
  copyReference: (text) => copyText(text, { jump: false, quiet: true }),
  copyFiles: (files: string[]) => copyText("", { files, jump: !isMobile, quiet: true }),
});
$("clearUserData").onclick = async () => {
  if (
    !window.confirm(
      t("清除设置、分组和最近使用记录？磁盘上的 TXT 词集及附件会保留。"),
    )
  )
    return;
  try {
    await flushWorkspace();
    const r = await fetch("/api/reset", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ confirm: true }),
    });
    if (!r.ok) throw Error((await r.json()).error);
    clearDraft();
    location.reload();
  } catch (e) {
    toast(e.message);
  }
};
try {
  await otherUI.ready;
  let draft;
  try {
    draft = JSON.parse(nativeDrafts?.readDraft?.() || localStorage.getItem("prombee-draft"));
  } catch {}
  const r = await fetch("/api/state");
  const data = await r.json();
  if (!r.ok) {
    acceptWorkspace({
      revision: 0,
      state: {
        documents: [{ id: "empty", name: "第1轮", nodes: [] }],
        current: "empty",
        dark: false,
        font: "sans-serif",
        size: 14,
      },
    });
    noSet = true;
    setId = null;
    refreshSaveIndicator();
    page = "library";
    render();
    $("status").textContent = t("请选择或新建词集");
  } else acceptWorkspace(data);
  if (draft?.state && draft.setId && (draft.setId === setId || noSet)) {
    const sameVersion = !noSet && draft.revision === revision && (!draft.fingerprint || draft.fingerprint === fingerprint);
    const sharedCommon = state.common;
    state = draft.state;
    // Browser drafts can predate the TXT decoder's migration.
    for (const collection of [...state.documents, state.template, state.common])
      for (const node of collection?.nodes ?? []) Reflect.deleteProperty(node, "excluded");
    if (noSet) {
      noSet = false;
      setId = draft.setId;
      page = "editor";
    }
    if (draft.commonRevision == null) {
      mergeLegacyCommonDraft(sharedCommon, state.common);
      state.common = sharedCommon;
    } else {
      state.common ??= sharedCommon;
      installCommonPresets(state.common);
    }
    for (const collection of [
      ...state.documents,
      state.template,
      state.common,
    ].filter(Boolean)) {
      const saved = [
        ...(data.state?.documents || []),
        data.state?.template,
        data.state?.common,
      ]
        .filter(Boolean)
        .find((c) => c.id === collection.id);
      collection.attachments = [
        ...(collection.attachments || []).filter((a) => !a.temporary),
        ...(saved?.attachments || []).filter((a) => a.temporary),
      ];
    }
    dirty = true;
    if (!sameVersion || (draft.commonRevision != null && draft.commonRevision !== commonRevision)) {
      conflict = true;
      lastSaveError = !r.ok ? data.error
        : sameVersion ? "收藏已被另一窗口修改，可另存当前编辑内容"
        : "磁盘上的词集版本已变化，当前编辑已保留，可另存为新文件";
      revision = draft.revision;
      fingerprint = draft.fingerprint;
      commonRevision = draft.commonRevision;
      $("status").textContent = t("保存失败 · ") + t(lastSaveError);
    }
    render();
    changed();
    toast(t("已恢复上次未完成保存的编辑"));
  }
  libraryUI = createLibraryUI({
    beforeAction: () => flushWorkspace(true),
    onOpen: acceptWorkspace,
    getSetId: () => setId,
    onLocation: (entry) => {
      if (!entry) return;
      $("status").title = entry.path;
    },
    notify: toast,
    showEditor: () => switchPage("editor"),
    onEmpty: () => {
      noSet = true;
      dirty = false;
      setId = null;
      refreshSaveIndicator();
      switchPage("library");
      $("status").textContent = t("请新建或打开词集");
    },
  });
  $("libraryTab").onclick = () => {
    activateTab("library");
    libraryUI.begin();
    libraryUI.refresh();
  };
  await libraryUI.refresh();
  await shortcutsUI.ready;
  let reopenLanguage = false;
  try {
    reopenLanguage = sessionStorage.getItem("prombee-open-language") === "1";
    sessionStorage.removeItem("prombee-open-language");
  } catch {}
  if (reopenLanguage) {
    lastSettingsPage = "language";
    switchPage("language");
    languageSelect.focus({ preventScroll: true });
  }
  updaterUI.start();
  window.prombeeReady = true;
  window.pywebview?.api?.mascot?.({ action: "editorReady" });
} catch (err) {
  $("status").textContent = err.message;
}

if (isMobile) {
  setInterval(() => { if (state && !closingWorkspace) void save(); }, 10000);
  window.addEventListener("prombee-background", () => { if (state && !recoveryRunning) void save(); });
  document.addEventListener("visibilitychange", () => { if (document.hidden && state) void save(); });
  window.addEventListener("prombee-autosave", () => { if (state) void save(); });
}
let devStamp;
const devPoll = setInterval(async () => {
  try {
    const response = await fetch("/api/dev");
    const value = await response.json();
    if (!value.enabled) {
      clearInterval(devPoll);
      return;
    }
    if (devStamp && devStamp !== value.stamp && !dirty && !saveRunning && !pendingSave)
      location.reload();
    else if (!devStamp) devStamp = value.stamp;
  } catch {}
}, 1000);

let closingWorkspace = false;
window.addEventListener("prombee-close", async () => {
  if (closingWorkspace) return;
  closingWorkspace = true;
  document.body.inert = true;
  updaterUI.stop();
  void speech.stop().catch(() => {});
  clearTimeout(saveTimer);
  if (dirty || pendingSave) storeDraft();
  await finishClose({
    save: () => flushWorkspace(),
    preserve: async (reason) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 2000);
      try {
        await fetch("/api/recovery", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ state, setId, reason }),
          signal: controller.signal,
        });
      } finally {
        clearTimeout(timer);
      }
    },
    notify: (result) =>
      window.pywebview?.api?.close_finished ? window.pywebview.api.close_finished(result) : window.webkit?.messageHandlers?.close?.postMessage(result),
  });
});

mountEdgeNavigation(document.getElementById("edgeNavigation"), () =>
  document.body.dataset.page === "compare"
    ? document.getElementById("diffScroll")
    : document.querySelector("main"),
);
