import { Script } from "node:vm";
import { parse } from "parse5";

export class HtmlActivityError extends Error {
  name = "HtmlActivityError";
}

export function readHtmlActivity(text, fallbackTitle) {
  const response = text?.trim();
  if (!response) throw new HtmlActivityError("The model returned no activity.");
  const fenced = /(?:^|\n)[ \t]*```(?:html)?[ \t]*\r?\n([\s\S]+?)\r?\n[ \t]*```[ \t]*(?:\r?\n|$)/i.exec(response);
  const html = (response.startsWith("<") ? response : fenced?.[1] ?? response).trim();
  const parsed = parse(html, { sourceCodeLocationInfo: true });
  const root = parsed.childNodes.find(node => node.tagName === "html");
  if (!root?.sourceCodeLocation?.endTag) throw new HtmlActivityError("The model returned an incomplete HTML activity.");

  const nodes = [root];
  let title, hasScript = false;
  for (const node of nodes) {
    for (const child of node.childNodes ?? []) if (child.tagName) nodes.push(child);
    const attribute = name => node.attrs.find(attr => attr.name === name)?.value;
    if (node.tagName === "title" && node.parentNode?.tagName === "head") {
      title = node.childNodes.map(part => part.value ?? "").join("").trim();
    }
    if (node.tagName === "link" && attribute("rel")?.toLowerCase().split(/\s+/).includes("stylesheet")) {
      throw new HtmlActivityError("The generated activity depends on a separate stylesheet.");
    }
    if (node.tagName !== "script") continue;
    if (attribute("src") !== undefined) throw new HtmlActivityError("The generated activity depends on a separate script.");
    const type = (attribute("type") ?? "").trim().toLowerCase();
    if (!["", "text/javascript", "application/javascript"].includes(type)) continue;
    const source = node.childNodes.map(part => part.value ?? "").join("").trim();
    if (!source) continue;
    // Compile the standalone script for syntax errors. Execution belongs only in the student's frame.
    try { new Script(source); }
    catch { throw new HtmlActivityError("The generated activity contains a JavaScript syntax error."); }
    hasScript = true;
  }
  if (!hasScript) throw new HtmlActivityError("The model returned a page without interactive JavaScript.");
  return { format: "html", title: title || fallbackTitle?.trim().slice(0, 72) || "Study activity", html };
}
