import { makeNode, plain } from "./core";

// These are editable prompt content, never startup commands.
export const commonPrompts = [
  "分析并编写AGENTS.md，内容包含目的、约束、边界、文件位置等信息",
  "与开发相关的文件，包括用于项目的脚本、截图、文本等等，存入一级目录新建的file_for_dev文件夹，要达到删除file_for_dev不影响项目的地步，以及删除file_for_dev后没有任何智能体开发的遗留文件的地步，file_for_dev本身要有良好的目录结构",
  "你是这个代码库的所有者和长期维护者，代码库怎么设计，由你决定。",
  "本项目使用grill-me skill，如果没有请下载",
  "帮我梳理这个项目的组件、接口、隐含条件",
];
export const aociPrompts = [
  `AOCI-CODE 项目地址：https://github.com/aoci-spec/aoci-code请从 https://github.com/aoci-spec/aoci-code/releases 下载适合当前操作系统和 CPU 架构的最新发布包（包括预发布版），并按照发布页的安装说明完成校验。如果没有适合当前系统的发布包，或者我明确要求使用最新源码，请从官方仓库构建。
解压后，请把 aoci（Windows 为 aoci.exe）放在f($稳定的绝对路径)中，然后用这个绝对路径为我的项目完成以下任务：

1. 运行 init，完成初始化并接入当前宿主的 MCP；如果这个宿主不写入项目配置（例如 Cursor），请把需要我手工粘贴的配置给我
2. 运行 scan
   scan 按 git 的忽略权威取文件，所以不要把 init 写入的认知资产（aoci.txt、aoci.meta.txt、aoci.code.txt、AGENTS.md）加进 .gitignore 或 .git/info/exclude —— 被忽略的会被静默跳过，索引建不起来。init 自己写的宿主配置忽略项保持原样。
3. 提示我重启 Agent，让新写入的 MCP server 生效
这三步做完就停下，先不要建立索引 —— 重启后我会让你继续。`,
  "先确认 AOCI MCP 已接入，然后请为这个项目建立 AOCI 索引，建立完成后给出 AOCI 面板链接。",
  "请建立这个项目的数据库AOCI索引。",
  "请仅调用AOCI建立对本项目系统的整体框架认知，告诉我你对本项目的各项掌握程度百分比，你可以接手开发了吗？",
];
function body(text: string) {
  const node = document.createElement("div");
  node.textContent = text;
  return { ...makeNode("item", 1, node.innerHTML.replace(/\n/g, "<br>")), raw: true };
}
export function installCommonPresets(collection) {
  if (collection.defaultsVersion >= 3) return false;
  const previousVersion = collection.defaultsVersion || 0;
  const existing = new Set(collection.nodes.map((node) => plain(node.html)));
  const additions = previousVersion >= 2 ? [] : previousVersion >= 1 ? commonPrompts.slice(-2) : commonPrompts;
  const general = additions.filter((text) => !existing.has(text)).map(body);
  // Root body entries cannot accidentally become children of a user's last heading.
  collection.nodes.unshift(...general);
  const missing = (previousVersion >= 1 ? [] : aociPrompts).filter((text) => !existing.has(text)).map(body);
  if (missing.length) {
    const heading = collection.nodes.findIndex((node) => node.kind === "heading" && node.level === 1 && plain(node.html) === "AOCI");
    if (heading < 0) collection.nodes.push(makeNode("heading", 1, "AOCI"), ...missing);
    else collection.nodes.splice(heading + 1, 0, ...missing);
  }
  // Only regroup unchanged root presets. Custom headings, edited prompts and
  // AOCI keep their content, flags, IDs and scope; deleted defaults stay deleted.
  const defaults = new Set(commonPrompts);
  let inHeading = false;
  const grouped = collection.nodes.filter((node) => {
    if (node.kind === "heading") inHeading = true;
    return !inHeading && node.kind === "item" && defaults.has(plain(node.html));
  });
  if (grouped.length) {
    const selected = new Set(grouped);
    collection.nodes = collection.nodes.filter(node => !selected.has(node));
    const heading = collection.nodes.findIndex(node => node.kind === "heading" && node.level === 1 && plain(node.html) === "默认");
    if (heading >= 0) collection.nodes.splice(heading + 1, 0, ...grouped);
    else {
      const section = [makeNode("heading", 1, "默认"), ...grouped];
      // Prepending an H1 before root custom entries or an H2 would reparent them.
      const first = collection.nodes[0];
      if (!first || (first.kind === "heading" && first.level === 1)) collection.nodes.unshift(...section);
      else collection.nodes.push(...section);
    }
  }
  collection.defaultsVersion = 3;
  return true;
}

/** Preserve pre-shared-storage drafts without replacing newer shared content. */
export function mergeLegacyCommonDraft(shared, legacy) {
  if (!legacy?.nodes?.length) return;
  const signature = (node, collection) => JSON.stringify(Object.fromEntries(
    Object.entries({...node, listType: node.listType || collection.defaultListType || "unordered"})
      .filter(([key]) => key !== "id").sort(([a], [b]) => a.localeCompare(b)),
  ));
  const existing = new Set(shared.nodes.map(node => signature(node, shared)));
  if (legacy.nodes.some(node => !existing.has(signature(node, legacy)))) {
    // Keep the complete sequence so parents and children retain their original scope.
    shared.nodes.push(...legacy.nodes.map(node => ({...node, id: crypto.randomUUID(),
      ...(node.kind === "item" ? {listType:node.listType || legacy.defaultListType || "unordered"} : {}),
    })));
  }
  const attachments = shared.attachments || [];
  const ids = new Set(attachments.map(asset => asset.id));
  for (const asset of legacy.attachments || []) if (!ids.has(asset.id)) attachments.push(asset);
  if (attachments.length) shared.attachments = attachments;
}
