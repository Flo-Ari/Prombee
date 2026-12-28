import type { Collection, Entry } from "../types/workspace";
import { marked } from "./vendor/marked.esm";
export const uid = () =>
  globalThis.crypto?.randomUUID?.() ||
  `${Date.now()}-${Math.random().toString(16).slice(2)}`;
export function cleanHTML(html) {
  const t = document.createElement("template");
  t.innerHTML = html;
  const endsBreak = (parent) => {
    let last = parent.lastChild;
    while (last?.lastChild) last = last.lastChild;
    return last?.nodeName === "BR" || last?.textContent?.endsWith("\n");
  };
  const appendClean = (parent, child) => {
    const cleaned = clean(child);
    if (cleaned.nodeType === 3 && !cleaned.textContent) return;
    if (
      ["DIV", "P"].includes(child.nodeName) &&
      parent.childNodes.length &&
      !endsBreak(parent)
    )
      parent.append(document.createElement("br"));
    parent.append(cleaned);
  };
  const clean = (node) => {
    if (node.nodeType === 3) return document.createTextNode(node.textContent);
    if (node.nodeType !== 1) return document.createTextNode("");
    const tag = node.tagName.toLowerCase();
    if (["script", "style", "iframe", "object"].includes(tag))
      return document.createTextNode("");
    if (tag === "br") return document.createElement("br");
    const out = document.createElement(
      ["b", "strong", "i", "em", "u"].includes(tag) ? tag : "span",
    );
    for (const attr of [
      "fontFamily",
      "fontSize",
      "color",
      "fontWeight",
      "fontStyle",
    ]) {
      let val = node.style[attr];
      if (tag === "font") {
        if (attr === "fontFamily") val = node.getAttribute("face") || val;
        if (attr === "color") val = node.getAttribute("color") || val;
      }
      if (val && !/url\s*\(|expression|javascript:/i.test(val))
        out.style[attr] = val;
    }
    for (const child of node.childNodes) appendClean(out, child);
    if (["div", "p"].includes(tag) && !endsBreak(out))
      out.append(document.createElement("br"));
    if (!out.textContent && !out.querySelector("br"))
      return document.createTextNode("");
    return out;
  };
  const box = document.createElement("div");
  for (const child of t.content.childNodes) appendClean(box, child);
  return box.innerHTML;
}
export function plain(html, { preserveTrailingBreak = false } = {}) {
  const t = document.createElement("div");
  t.innerHTML = cleanHTML(html);
  for (const b of t.querySelectorAll<HTMLElement>("br")) b.replaceWith("\n");
  return preserveTrailingBreak
    ? t.textContent
    : t.textContent.replace(/\n$/, "");
}
export function inlineMarkdown(html, { literal = false } = {}) {
  const t = document.createElement("div");
  t.innerHTML = cleanHTML(html);
  const convert = (n) => {
    if (n.nodeType === 3)
      return literal
        ? n.textContent
            .replace(/([\\`*_[\]<>#~|])/g, "\\$1")
            .replace(/(^|\n)(\s*)([-+]|\d+[.)])(?=\s)/g, "$1$2\\$3")
        : n.textContent;
    if (n.tagName === "BR") return "\n";
    const wrap = (text, marker) => text.split("\n").map((line) =>
      line.replace(/^(\s*)(\S(?:.*\S)?)(\s*)$/, (_, before, body, after) =>
        before + marker + body + marker + after),
    ).join("\n");
    let text = [...n.childNodes].map(convert).join("");
    if (["I", "EM"].includes(n.tagName) || n.style?.fontStyle === "italic")
      text = wrap(text, "*");
    if (
      ["B", "STRONG"].includes(n.tagName) ||
      Number(n.style?.fontWeight) >= 600 ||
      n.style?.fontWeight === "bold"
    )
      text = wrap(text, "**");
    return text;
  };
  return [...t.childNodes].map(convert).join("");
}
export function markdownPlainText(markdown: string): string {
  const template = document.createElement("template");
  template.innerHTML = marked.parse(markdown, { breaks: true }) as string;
  const blocks = new Set(["BLOCKQUOTE", "P", "DIV", "LI", "PRE", "TR", "H1", "H2", "H3", "H4", "H5", "H6"]);
  const read = (node: Node): string => {
    if (node.nodeType === 3) {
      return node.textContent === "\n" && node.parentElement?.tagName !== "CODE" ? "" : node.textContent;
    }
    if (node.nodeType !== 1) return "";
    const element = node as Element;
    if (["SCRIPT", "STYLE", "IFRAME", "OBJECT"].includes(element.tagName)) return "";
    if (element.tagName === "BR") return "\n";
    if (element.tagName === "IMG") return element.getAttribute("alt") || "";
    const text = [...node.childNodes].map(read).join("");
    return text + (blocks.has(element.tagName) && !text.endsWith("\n") ? "\n" : /^(TD|TH)$/.test(element.tagName) ? "\t" : "");
  };
  return [...template.content.childNodes].map(read).join("").replace(/\t\n/g, "\n").trim();
}
export function scopeEnd(nodes, index) {
  const node = nodes[index];
  if (!node || node.kind !== "heading") return index + 1;
  let end = index + 1;
  while (
    end < nodes.length &&
    !(nodes[end].kind === "heading" && nodes[end].level <= node.level)
  )
    end++;
  return end;
}
export function nextRoundName(documents) {
  const numbers = documents.map((doc) =>
    Number(/^第\s*(\d+)\s*轮$/.exec(doc.name)?.[1] || 0),
  );
  return `第${Math.max(0, ...numbers) + 1}轮`;
}
// Inspect authored Markdown, ignoring headings inside fenced code blocks.
export function markdownHeadings(text) {
  const result = [];
  let fence = null,
    previous = "";
  for (const line of text.split("\n")) {
    const match = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      previous = "";
      if (
        match &&
        match[1][0] === fence[0] &&
        match[1].length >= fence.length &&
        !match[2].trim()
      )
        fence = null;
      continue;
    }
    if (match) {
      previous = "";
      fence = match[1];
      continue;
    }
    const heading = /^ {0,3}(#{1,6})(?:[ \t]+|$)/.exec(line);
    if (heading) {
      result.push(heading[1].length);
      previous = "";
      continue;
    }
    const underline = /^ {0,3}(=+|-+)[ \t]*$/.exec(line);
    if (
      underline &&
      previous.trim() &&
      !/^ {0,3}(?:[-+*]|\d+[.)])[ \t]/.test(previous)
    ) {
      result.push(underline[1][0] === "=" ? 1 : 2);
      previous = "";
    } else previous = line;
  }
  return result;
}
export function containsMarkdown(text) {
  return (
    /^ {0,3}(?:#{1,6}(?:[ \t]+|$)|(?:[-+*]|\d+[.)])[ \t]+|>|`{3,}|~{3,}|(?:[-*_][ \t]*){3,}$)/m.test(
      text,
    ) ||
    /(?:\*\*[^\n]+?\*\*|__[^\n]+?__|\*[^*\n]+?\*|_[^_\n]+?_|`[^`\n]+`|!?\[[^\]\n]+\]\([^)\n]+\))/.test(
      text,
    ) ||
    /\n {0,3}(?:=+|-+)[ \t]*(?:\n|$)/.test(text) ||
    /^.*\|.*\n[ \t]*\|?[ \t]*:?-{3,}/m.test(text)
  );
}
const hasVisibleText = (text: string) => /[^\s\u200B\uFEFF]/u.test(text);
const emptyInlineMarkdown = /^(?:\s*(?:\*{2,}|_{2,}|~{2,}|`{2,}|\[\s*\])\s*)+$/u;
// Empty headings are omitted from copy, while stored hierarchy remains untouched.
export function populatedHeadings(nodes, recognizeMarkdown = true) {
  const populated = new Set(),
    stack = [];
  const mark = () => {
    for (const heading of stack) populated.add(heading.id);
  };
  for (const n of nodes) {
    if (n.kind === "heading") {
      while (stack.length && stack.at(-1).level >= n.level) stack.pop();
      stack.push(n);
    }
    const source = plain(n.html);
    const text = recognizeMarkdown && (n.raw || hasBlockMarkdown(source) || emptyInlineMarkdown.test(source))
      ? withoutBlankMarkdownEntries(source) : source;
    if (!hasVisibleText(text)) continue;
    if (n.kind !== "heading") {
      mark();
      continue;
    }
    if (recognizeMarkdown && markdownHeadings(text).length) {
      const lines = text.split("\n");
      if (
        lines.some(
          (line, i) =>
            line.trim() &&
            !/^ {0,3}#{1,6}(?:[ \t]+|$)/.test(line) &&
            !/^ {0,3}(?:=+|-+)[ \t]*$/.test(line) &&
            !/^ {0,3}(?:=+|-+)[ \t]*$/.test(lines[i + 1] || ""),
        )
      )
        mark();
    } else if (recognizeMarkdown && n.raw) mark();
  }
  return populated;
}
export function toMarkdown(
  nodes,
  {
    start = 0,
    end = nodes.length,
    removeEmpty = true,
    recognizeMarkdown = true,
  } = {},
) {
  let count = 0;
  const lines = [],
    stack = [];
  const populated = removeEmpty ? populatedHeadings(nodes, recognizeMarkdown) : null;
  const blank = () => {
    if (lines.length && lines.at(-1) !== "") lines.push("");
  };
  // Walk ancestors even for a subtree copy so local heading overrides remain intact.
  for (let index = 0; index < end; index++) {
    const n = nodes[index];
    if (n.kind === "heading") {
      while (stack.length && stack.at(-1).level >= n.level) stack.pop();
    }
    const source = plain(n.html);
    const authored = recognizeMarkdown && containsMarkdown(source);
    let text = inlineMarkdown(n.html, { literal: !recognizeMarkdown }).replace(/\n$/, "");
    if (authored && markdownHeadings(source).length) {
      text = text.replace(/^(\*{1,3})(#{1,6} )/gm, "$2$1");
    }
    const headings = recognizeMarkdown ? markdownHeadings(source) : [];
    const inheritedDelta = stack.at(-1)?.delta || 0;
    const level = Math.max(1, Math.min(6, n.level + inheritedDelta));
    if (n.kind === "heading") {
      stack.push({
        level: n.level,
        delta: headings.length ? headings.at(-1) - n.level : inheritedDelta,
      });
      count = 0;
    }
    if (
      index < start ||
      (removeEmpty && !hasVisibleText(source)) ||
      (populated && n.kind === "heading" && !populated.has(n.id))
    )
      continue;
    if (removeEmpty && recognizeMarkdown && (n.raw || hasBlockMarkdown(source) || emptyInlineMarkdown.test(source))) {
      text = withoutBlankMarkdownEntries(text);
      if (!hasVisibleText(text)) continue;
    }
    if (
      (recognizeMarkdown && n.raw && source.trim()) ||
      (authored &&
        (headings.length || (n.kind !== "heading" && hasBlockMarkdown(source))))
    ) {
      blank();
      lines.push(text);
      // A Markdown block owns its own list numbering and hierarchy.
      lines.push("");
      count = 0;
    } else if (n.kind === "heading") {
      blank();
      lines.push("#".repeat(level) + " " + text);
    } else {
      const ordered = n.listType === "ordered";
      count = ordered ? count + 1 : 0;
      const marker = ordered ? `${count}. ` : n.listType === "none" ? "" : "- ",
        parts = text.split("\n");
      lines.push(
        marker + parts[0],
        ...parts.slice(1).map((x) => " ".repeat(marker.length) + x),
      );
    }
  }
  while (lines.at(-1) === "") lines.pop();
  return lines.length ? lines.join("\n") + "\n" : "";
}
export function subtreeMarkdown(nodes, id, options = {}) {
  const start = nodes.findIndex((n) => n.id === id);
  return start < 0
    ? ""
    : toMarkdown(nodes, { ...options, start, end: scopeEnd(nodes, start) });
}
export function makeNode(
  kind: Entry["kind"] = "item",
  level = 1,
  html = "",
): Entry {
  return { id: uid(), kind, level, html };
}

// A template copies hierarchy and starts with empty body entries.
export function hierarchyNodes(nodes) {
  return nodes
    .filter((n) => n.kind === "heading")
    .flatMap((n) => [
      makeNode("heading", n.level, cleanHTML(n.html)),
      makeNode(),
    ]);
}

export function selectionScope(nodes, ids) {
  const selected = new Set(ids),
    result = new Set();
  for (let i = 0; i < nodes.length; i++) {
    if (!selected.has(nodes[i].id)) continue;
    const end = scopeEnd(nodes, i);
    for (; i < end; i++) result.add(nodes[i].id);
    i--;
  }
  return result;
}

export function favoriteEntries(source: Collection, target: Collection, ids: Iterable<string>) {
  const selected = new Set(ids);
  const branches: Entry[][] = [];
  const items: Entry[] = [];
  const clone = (node: Entry): Entry => node.kind === "heading"
    ? { ...node, id: uid() }
    : { ...node, id: uid(), listType: node.listType ?? source.defaultListType ?? "unordered" };
  for (let i = 0; i < source.nodes.length; i++) {
    const root = source.nodes[i];
    if (!selected.has(root.id)) continue;
    const end = scopeEnd(source.nodes, i);
    if (root.kind === "item") {
      items.push(clone(root));
      continue;
    }
    branches.push(source.nodes.slice(i, end).map(clone));
    i = end - 1;
  }
  if (!items.length && !branches.length) return 0;
  const existing = target.nodes;
  let cursor = existing.findIndex(node => node.kind === "heading");
  if (cursor === -1) cursor = existing.length;
  // Body entries before the first heading have no parent in the TXT format.
  const chunks = [existing.slice(0, cursor), items];
  // Root headings in the flat format appear in descending level order. Insert
  // each branch among those roots so every heading keeps its original level.
  branches.sort((a, b) => b[0].level - a[0].level);
  for (const branch of branches) {
    const start = cursor;
    while (cursor < existing.length && existing[cursor].level >= branch[0].level)
      cursor = scopeEnd(existing, cursor);
    chunks.push(existing.slice(start, cursor), branch);
  }
  chunks.push(existing.slice(cursor));
  target.nodes = chunks.flat();
  return target.nodes.length - existing.length;
}
export function foldedNodes(nodes) {
  const hidden = new Set<string>(),
    stack = [];
  for (const node of nodes) {
    if (node.kind === "heading")
      while (stack.length && stack.at(-1).level >= node.level) stack.pop();
    if (stack.some((n) => n.collapsed)) hidden.add(node.id);
    if (node.kind === "heading") stack.push(node);
  }
  return hidden;
}
export function contextLevel(nodes, id) {
  let level = 0;
  for (const node of nodes) {
    if (node.kind === "heading") level = node.level;
    if (node.id === id) return level;
  }
  return level;
}

export function hasBlockMarkdown(text) {
  return marked
    .lexer(text)
    .some((token) => !["paragraph", "space", "text"].includes(token.type));
}

function withoutBlankMarkdownEntries(text: string): string {
  if (emptyInlineMarkdown.test(text.trim())) return "";
  return marked.lexer(text).map((token) => {
    if (token.type === "heading" || token.type === "code") {
      return hasVisibleText(token.text) ? token.raw : "";
    }
    if (token.type === "paragraph" || token.type === "text") {
      return emptyInlineMarkdown.test(token.text.trim()) ? "" : token.raw;
    }
    if (token.type === "blockquote") {
      const kept = withoutBlankMarkdownEntries(token.text);
      if (!hasVisibleText(kept)) return "";
      if (kept === token.text) return token.raw;
      return kept.split("\n").map(line => `> ${line}`).join("\n") + "\n";
    }
    if (token.type !== "list") return token.raw;
    const original = token.items.map((item) => item.raw).join("");
    const filtered = token.items.map((item) => {
      const first = /^( {0,3})(?:[-+*]|\d+[.)])([ \t]*)(.*)(\n|$)/.exec(item.raw);
      if (!first) return item.raw;
      const indent = first[0].length - first[3].length - first[4].length;
      const tail = item.raw.slice(first[0].length);
      const firstLine = first[3].replace(/^\[[ xX]\](?:\s+|$)/, "");
      const hasBody = hasVisibleText(withoutBlankMarkdownEntries(firstLine));
      if (!tail) return hasBody ? item.raw : "";
      const nested = tail.split("\n").map((line) =>
        line.startsWith(" ".repeat(indent)) ? line.slice(indent) : line,
      ).join("\n");
      const kept = withoutBlankMarkdownEntries(nested);
      if (hasBody && kept === nested) return item.raw;
      if (!hasBody) return kept;
      return first[0] + kept.split("\n").map((line) =>
        line ? " ".repeat(indent) + line : line,
      ).join("\n");
    }).join("");
    return filtered ? filtered + token.raw.slice(original.length) : "";
  }).join("");
}
const htmlText = (text) =>
  text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\n/g, "<br>");
// Convert authored blocks to actual editor rows. Never deduplicate conflicting titles.
export function integrateMarkdown(nodes, id, { allowRaw = false } = {}) {
  const index = nodes.findIndex((n) => n.id === id),
    source = nodes[index];
  if (!source) return null;
  const text = plain(source.html);
  if (source.raw && (!allowRaw || !markdownHeadings(text).length)) return null;
  if (!hasBlockMarkdown(text)) return null;
  const tokens = marked.lexer(text),
    replacements = [];
  for (const token of tokens) {
    if (token.type === "space") continue;
    const heading = token.type === "heading";
    const node = makeNode(
      heading ? "heading" : "item",
      heading ? token.depth : 1,
      htmlText(heading ? token.text : token.raw.replace(/\n+$/, "")),
    );
    if (!heading) node.raw = true;
    replacements.push(node);
  }
  if (!replacements.length) return null;
  replacements[0].id = source.id;
  if (source.collapsed && replacements[0].kind === "heading")
    replacements[0].collapsed = true;
  const result = nodes.map((node) => ({ ...node }));
  const finalHeading = replacements.findLast((node) => node.kind === "heading");
  if (source.kind === "heading" && finalHeading) {
    const delta = finalHeading.level - source.level;
    for (let i = index + 1; i < scopeEnd(nodes, index); i++)
      if (
        result[i].kind === "heading" &&
        !markdownHeadings(plain(result[i].html)).length
      )
        result[i].level = Math.max(1, Math.min(6, result[i].level + delta));
  }
  result.splice(index, 1, ...replacements);
  return result;
}
