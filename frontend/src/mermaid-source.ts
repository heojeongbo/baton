const header =
  /^(?:(?:graph|flowchart)\s+(?:LR|RL|TB|TD|BT)\b|(?:sequenceDiagram|stateDiagram(?:-v2)?|classDiagram|erDiagram|gantt|journey|mindmap|pie|gitGraph|timeline|quadrantChart|requirementDiagram|xychart-beta)\b)/i;
const fence = /^(?:```|~~~)mermaid\s*$/i;
const end = /^(?:```|~~~)\s*$/;
const warning =
  /this mermaid diagram (?:doesn't|doesn’t|does not) fit the current terminal width\.?/i;
const diagramLine =
  /^(?:%%|subgraph\b|end\b|direction\b|style\s|linkStyle\s|class(?:Def)?\s|click\s|[^\s]+\s*[[({>])|(?:--|==|-\.-|~~~|->|<-)/i;
const prefix = /^\s*(?:[│┃]\s?|[•●]\s+)/;

function block(lines: string[], start: number) {
  const source: string[] = [];
  const first = lines[start].replace(prefix, "").trim();
  const fenced = fence.test(first);
  const flow = /^(?:graph|flowchart)\s/i.test(first);
  let size = 0;
  let i = start + Number(fenced);
  for (; i < lines.length; i++) {
    const line = lines[i].replace(prefix, "").trimEnd();
    const trimmed = line.trim();
    if (end.test(trimmed)) break;
    if (!fenced && i > start && trimmed) {
      if (
        header.test(trimmed) ||
        warning.test(trimmed) ||
        /^(?:›|❯|[$%] |─{3}|╭|╰|```)/.test(trimmed)
      )
        break;
      if (flow && !diagramLine.test(trimmed)) break;
      if (
        !flow &&
        !/^\s/.test(line) &&
        !trimmed.includes(":") &&
        !diagramLine.test(trimmed)
      )
        break;
    }
    size += line.length + 1;
    if (size > 20000) return { source: "", next: i + 1 };
    source.push(line);
  }
  const value = source.join("\n").trim();
  return { source: value.includes("\n") ? value : "", next: i };
}

// Work on xterm's parsed text, never on control sequences or captured keystrokes.
export function terminalDiagram(text: string): string {
  const lines = text.split(/\r?\n/);
  let latest = "";
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].replace(prefix, "").trim();
    if (!header.test(line) && !fence.test(line)) continue;
    const { source, next } = block(lines, i);
    if (source) latest = source;
    i = next - 1;
  }
  return latest;
}

// Preserve prose and existing Markdown fences around a CLI width warning.
export function diagramMarkdown(text: string): string {
  if (
    text.length > 120000 ||
    (!warning.test(text) && !header.test(text.trimStart()))
  )
    return text;
  const lines = text.split(/\r?\n/);
  const out: string[] = [];
  let inside = "";
  for (let i = 0; i < lines.length;) {
    const line = lines[i];
    const marker = line.trim().match(/^(```|~~~)/)?.[1];
    if (marker) inside = inside === marker ? "" : inside || marker;
    if (
      !inside &&
      header.test(line.trim()) &&
      (i === 0 ||
        warning.test(out.at(-1) || "") ||
        warning.test(out.at(-2) || ""))
    ) {
      const parsed = block(lines, i);
      if (parsed.source && !parsed.source.includes("```")) {
        if (!out.at(-1)?.trim() && warning.test(out.at(-2) || "")) out.pop();
        if (warning.test(out.at(-1) || "")) out.pop();
        out.push("```mermaid", parsed.source, "```");
        i = parsed.next;
        continue;
      }
    }
    out.push(line);
    i++;
  }
  return out.join("\n");
}
