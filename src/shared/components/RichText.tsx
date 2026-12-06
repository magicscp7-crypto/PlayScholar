import { Fragment, useEffect, useState } from "react";
import type { ReactNode } from "react";

interface RichTextProps {
  text: string;
  revealCloze?: boolean;
  className?: string;
}

type MathRenderFn = (expr: string, displayMode: boolean) => string;

export type RichBlock =
  | { type: "paragraph"; text: string }
  | { type: "heading"; level: number; text: string }
  | { type: "blockquote"; text: string }
  | { type: "ul"; items: string[] }
  | { type: "ol"; items: Array<{ num: string; text: string }> }
  | { type: "table"; headers: string[]; rows: string[][] }
  | { type: "code"; lang: string; code: string };

interface MermaidEdge {
  from: string;
  to: string;
  label?: string;
}

interface MermaidGraph {
  labels: Map<string, string>;
  edges: MermaidEdge[];
}

const PRIMARY_INLINE_REGEX =
  /(\{\{c\d+::[\s\S]*?\}\}|`[^`\n]+`|\$\$[\s\S]+?\$\$|\$[^$\n]+?\$)/g;
const BOLD_REGEX = /\*\*([^\s*](?:[\s\S]*?[^\s*])?)\*\*/g;
const ITALIC_REGEX = /(?<!\*)\*([^\s*](?:[^*\n]*?[^\s*])?)\*(?!\*)/g;

const BLOCK_HEADING_RE = /^\s*(#{1,4})\s+(.+)$/;
const BLOCK_QUOTE_START_RE = /^\s*>\s+(.+)$/;
const BLOCK_QUOTE_CONT_RE = /^\s*>\s?(.*)$/;
const BLOCK_UL_RE = /^\s*[-*]\s+(.+)$/;
const BLOCK_OL_RE = /^\s*(\d+)\.\s+(.+)$/;
const BLOCK_FENCE_OPEN_RE = /^\s*```([^\n`]*)$/;
const BLOCK_FENCE_CLOSE_RE = /^\s*```\s*$/;

let cachedMathRenderer: MathRenderFn | null = null;
let mathRendererPromise: Promise<MathRenderFn | null> | null = null;

function loadMathRenderer(): Promise<MathRenderFn | null> {
  if (cachedMathRenderer) {
    return Promise.resolve(cachedMathRenderer);
  }
  if (!mathRendererPromise) {
    mathRendererPromise = import("./mathRenderer")
      .then((mod) => {
        cachedMathRenderer = mod.renderMathHtml;
        return cachedMathRenderer;
      })
      .catch(() => null);
  }
  return mathRendererPromise;
}

export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function makeUniqueSentinel(text: string): { open: string; close: string } {
  let open = "\uFFF0";
  let close = "\uFFF1";
  while (text.includes(open) || text.includes(close)) {
    open += "\uFFF0";
    close += "\uFFF1";
  }
  return { open, close };
}

function renderMathNode(
  expr: string,
  displayMode: boolean,
  renderer: MathRenderFn | null,
  key: string,
): ReactNode {
  if (!renderer) {
    return (
      <span
        key={key}
        className={
          displayMode
            ? "my-1 block overflow-x-auto font-mono text-[0.95em]"
            : "font-mono text-[0.95em]"
        }
      >
        {expr.trim()}
      </span>
    );
  }
  return (
    <span
      key={key}
      className={displayMode ? "my-1 block overflow-x-auto" : undefined}
      dangerouslySetInnerHTML={{
        __html: renderer(expr, displayMode),
      }}
    />
  );
}

function renderLeafText(
  raw: string,
  placeholders: ReactNode[],
  openSentinel: string,
  closeSentinel: string,
  keyPrefix: string,
): ReactNode[] {
  const escapedOpen = openSentinel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const escapedClose = closeSentinel.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const tokenRe = new RegExp(`(${escapedOpen}\\d+${escapedClose}|\\n)`, "g");
  const parts = raw.split(tokenRe);
  const out: ReactNode[] = [];

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (!part) continue;
    if (part === "\n") {
      out.push(<br key={`${keyPrefix}-br-${i}`} />);
      continue;
    }
    if (part.startsWith(openSentinel) && part.endsWith(closeSentinel)) {
      const idxStr = part.slice(openSentinel.length, part.length - closeSentinel.length);
      const idx = Number.parseInt(idxStr, 10);
      if (!Number.isNaN(idx) && placeholders[idx] !== undefined) {
        out.push(<Fragment key={`${keyPrefix}-ph-${i}`}>{placeholders[idx]}</Fragment>);
        continue;
      }
    }
    out.push(<Fragment key={`${keyPrefix}-t-${i}`}>{part}</Fragment>);
  }

  return out;
}

function renderItalicAndLeaf(
  raw: string,
  placeholders: ReactNode[],
  openSentinel: string,
  closeSentinel: string,
  keyPrefix: string,
): ReactNode[] {
  const out: ReactNode[] = [];
  let lastIndex = 0;
  ITALIC_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;
  let matchIdx = 0;

  while ((match = ITALIC_REGEX.exec(raw)) !== null) {
    if (match.index > lastIndex) {
      out.push(
        ...renderLeafText(
          raw.slice(lastIndex, match.index),
          placeholders,
          openSentinel,
          closeSentinel,
          `${keyPrefix}-pre-${matchIdx}`,
        ),
      );
    }
    out.push(
      <em key={`${keyPrefix}-em-${matchIdx}`} className="italic">
        {renderLeafText(
          match[1],
          placeholders,
          openSentinel,
          closeSentinel,
          `${keyPrefix}-em-in-${matchIdx}`,
        )}
      </em>,
    );
    lastIndex = match.index + match[0].length;
    matchIdx += 1;
  }

  if (lastIndex < raw.length) {
    out.push(
      ...renderLeafText(
        raw.slice(lastIndex),
        placeholders,
        openSentinel,
        closeSentinel,
        `${keyPrefix}-tail`,
      ),
    );
  }

  return out;
}

function renderInlineNodes(
  rawText: string,
  revealCloze: boolean,
  renderer: MathRenderFn | null,
  keyPrefix = "in",
): ReactNode[] {
  const normalized = rawText.replace(/\r\n?/g, "\n");
  const { open, close } = makeUniqueSentinel(normalized);
  const placeholders: ReactNode[] = [];

  // Pass 1: Protect cloze, inline code, and math spans in strict priority order
  // so characters like `*`, `_`, or `$` inside backticks/cloze never corrupt emphasis or KaTeX.
  const masked = normalized.replace(PRIMARY_INLINE_REGEX, (token) => {
    const idx = placeholders.length;
    const nodeKey = `${keyPrefix}-p-${idx}`;

    if (token.startsWith("{{c") && token.endsWith("}}")) {
      const inner = token.replace(/^\{\{c\d+::/, "").replace(/\}\}$/, "");
      const [answer, hint] = inner.split("::");
      if (!revealCloze) {
        placeholders.push(
          <span
            key={nodeKey}
            className="mx-0.5 inline-flex items-center rounded border border-[var(--ps-accent)]/40 bg-[var(--ps-accent-soft)] px-1.5 py-0.5 font-mono text-[0.9em] text-[var(--ps-accent)]"
          >
            {hint ? `[ ${hint} ]` : "[ ... ]"}
          </span>,
        );
      } else {
        placeholders.push(
          <span
            key={nodeKey}
            className="mx-0.5 inline rounded border border-[var(--ps-positive)]/40 bg-[var(--ps-positive-soft)] px-1.5 py-0.5 font-medium text-[var(--ps-positive)]"
          >
            {renderInlineNodes(answer, true, renderer, `${nodeKey}-clz`)}
          </span>,
        );
      }
      return `${open}${idx}${close}`;
    }

    if (token.startsWith("`") && token.endsWith("`") && token.length >= 2) {
      const code = token.slice(1, -1);
      placeholders.push(
        <code
          key={nodeKey}
          className="mx-[1px] rounded px-1 py-[0.5px] font-mono text-[0.88em]"
          style={{
            backgroundColor: "color-mix(in srgb, currentColor 12%, transparent)",
            border: "1px solid color-mix(in srgb, currentColor 20%, transparent)",
          }}
        >
          {code}
        </code>,
      );
      return `${open}${idx}${close}`;
    }

    if (token.startsWith("$$") && token.endsWith("$$") && token.length > 4) {
      placeholders.push(renderMathNode(token.slice(2, -2), true, renderer, nodeKey));
      return `${open}${idx}${close}`;
    }

    if (token.startsWith("$") && token.endsWith("$") && token.length > 2) {
      placeholders.push(renderMathNode(token.slice(1, -1), false, renderer, nodeKey));
      return `${open}${idx}${close}`;
    }

    placeholders.push(<Fragment key={nodeKey}>{token}</Fragment>);
    return `${open}${idx}${close}`;
  });

  // Pass 2: Bold (**...**) then Italic (*...*) and leaf line breaks / placeholder restoration.
  const out: ReactNode[] = [];
  let lastIndex = 0;
  BOLD_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;
  let matchIdx = 0;

  while ((match = BOLD_REGEX.exec(masked)) !== null) {
    if (match.index > lastIndex) {
      out.push(
        ...renderItalicAndLeaf(
          masked.slice(lastIndex, match.index),
          placeholders,
          open,
          close,
          `${keyPrefix}-preb-${matchIdx}`,
        ),
      );
    }
    out.push(
      <strong key={`${keyPrefix}-b-${matchIdx}`} className="font-semibold">
        {renderItalicAndLeaf(
          match[1],
          placeholders,
          open,
          close,
          `${keyPrefix}-b-in-${matchIdx}`,
        )}
      </strong>,
    );
    lastIndex = match.index + match[0].length;
    matchIdx += 1;
  }

  if (lastIndex < masked.length) {
    out.push(
      ...renderItalicAndLeaf(
        masked.slice(lastIndex),
        placeholders,
        open,
        close,
        `${keyPrefix}-tail`,
      ),
    );
  }

  return out;
}

function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith("|")) {
    trimmed = trimmed.slice(1);
  }
  if (trimmed.endsWith("|") && !trimmed.endsWith("\\|")) {
    trimmed = trimmed.slice(0, -1);
  }

  const cells: string[] = [];
  let current = "";
  let inBackticks = false;

  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (ch === "\\" && i + 1 < trimmed.length && trimmed[i + 1] === "|") {
      current += "|";
      i += 1;
      continue;
    }
    if (ch === "`") {
      inBackticks = !inBackticks;
      current += ch;
      continue;
    }
    if (ch === "|" && !inBackticks) {
      cells.push(current.trim());
      current = "";
      continue;
    }
    current += ch;
  }
  cells.push(current.trim());
  return cells;
}

function isTableSeparatorLine(line: string): string[] | null {
  if (!line.includes("|") && !/^\s*:?-{2,}:?\s*$/.test(line)) {
    return null;
  }
  const cells = splitTableRow(line);
  if (cells.length === 0) return null;
  if (cells.every((c) => /^:?-{2,}:?$/.test(c))) {
    return cells;
  }
  return null;
}

function isBlockStartAt(lines: string[], idx: number): boolean {
  const line = lines[idx];
  if (!line || line.trim() === "") return false;
  if (BLOCK_FENCE_OPEN_RE.test(line)) return true;
  if (BLOCK_HEADING_RE.test(line)) return true;
  if (BLOCK_QUOTE_START_RE.test(line)) return true;
  if (BLOCK_UL_RE.test(line)) return true;
  if (BLOCK_OL_RE.test(line)) return true;
  if (idx + 1 < lines.length && line.includes("|")) {
    const sep = isTableSeparatorLine(lines[idx + 1]);
    if (sep && sep.length === splitTableRow(line).length) {
      return true;
    }
  }
  return false;
}

export function parseRichBlocks(text: string): RichBlock[] {
  const normalized = text.replace(/\r\n?/g, "\n");
  const lines = normalized.split("\n");
  const blocks: RichBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    if (line.trim() === "") {
      i += 1;
      continue;
    }

    const fenceOpen = BLOCK_FENCE_OPEN_RE.exec(line);
    if (fenceOpen) {
      const lang = fenceOpen[1].trim();
      const codeLines: string[] = [];
      let j = i + 1;
      let closed = false;
      while (j < lines.length) {
        if (BLOCK_FENCE_CLOSE_RE.test(lines[j])) {
          closed = true;
          j += 1;
          break;
        }
        codeLines.push(lines[j]);
        j += 1;
      }
      blocks.push({ type: "code", lang, code: codeLines.join("\n") });
      i = closed ? j : lines.length;
      continue;
    }

    if (i + 1 < lines.length && line.includes("|")) {
      const sep = isTableSeparatorLine(lines[i + 1]);
      const headers = splitTableRow(line);
      if (sep && sep.length === headers.length) {
        const rows: string[][] = [];
        let j = i + 2;
        while (j < lines.length) {
          const rowLine = lines[j];
          if (rowLine.trim() === "" || !rowLine.includes("|") || BLOCK_FENCE_OPEN_RE.test(rowLine)) {
            break;
          }
          rows.push(splitTableRow(rowLine));
          j += 1;
        }
        blocks.push({ type: "table", headers, rows });
        i = j;
        continue;
      }
    }

    const heading = BLOCK_HEADING_RE.exec(line);
    if (heading) {
      blocks.push({
        type: "heading",
        level: heading[1].length,
        text: heading[2].trim(),
      });
      i += 1;
      continue;
    }

    if (BLOCK_QUOTE_START_RE.test(line)) {
      const quoteLines: string[] = [];
      let j = i;
      while (j < lines.length) {
        const qm = BLOCK_QUOTE_CONT_RE.exec(lines[j]);
        if (!qm) break;
        quoteLines.push(qm[1]);
        j += 1;
      }
      blocks.push({ type: "blockquote", text: quoteLines.join("\n") });
      i = j;
      continue;
    }

    if (BLOCK_UL_RE.test(line)) {
      const items: string[] = [];
      let j = i;
      while (j < lines.length) {
        const um = BLOCK_UL_RE.exec(lines[j]);
        if (!um) break;
        items.push(um[1]);
        j += 1;
      }
      blocks.push({ type: "ul", items });
      i = j;
      continue;
    }

    if (BLOCK_OL_RE.test(line)) {
      const items: Array<{ num: string; text: string }> = [];
      let j = i;
      while (j < lines.length) {
        const om = BLOCK_OL_RE.exec(lines[j]);
        if (!om) break;
        items.push({ num: om[1], text: om[2] });
        j += 1;
      }
      blocks.push({ type: "ol", items });
      i = j;
      continue;
    }

    const paraLines: string[] = [line];
    let j = i + 1;
    while (j < lines.length && lines[j].trim() !== "" && !isBlockStartAt(lines, j)) {
      paraLines.push(lines[j]);
      j += 1;
    }
    blocks.push({ type: "paragraph", text: paraLines.join("\n") });
    i = j;
  }

  return blocks;
}

export function hasMarkdownBlocks(text: string): boolean {
  return parseRichBlocks(text).some((block) => block.type !== "paragraph");
}

const MERMAID_NODE_RE =
  /^([A-Za-z0-9_.-]+)(?:\s*(?:\[\s*"([^"]*)"\s*\]|\[([^\]]*)\]|\(\s*"([^"]*)"\s*\)|\(([^)]*)\)|\{\s*"([^"]*)"\s*\}|\{([^}]*)\}))?/;
const MERMAID_ARROW_RE =
  /^\s*(?:(?:-->|-.->|==>)(?:\s*\|([^|]*)\|)?|--\s*([^->\n]+?)\s*-->)\s*/;

function parseMermaidFlowchart(code: string): MermaidGraph | null {
  const lines = code
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  if (lines.length === 0 || !/^(flowchart|graph)\b/i.test(lines[0])) {
    return null;
  }

  const labels = new Map<string, string>();
  const edges: MermaidEdge[] = [];

  for (let li = 1; li < lines.length; li++) {
    const rawLine = lines[li];
    if (
      rawLine.startsWith("%%") ||
      /^(?:subgraph|end|style|classDef|class|click|linkStyle|direction)\b/i.test(rawLine)
    ) {
      continue;
    }

    const statements = rawLine
      .split(";")
      .map((s) => s.trim())
      .filter(Boolean);

    for (const stmt of statements) {
      let rest = stmt;
      const firstNode = MERMAID_NODE_RE.exec(rest);
      if (!firstNode) continue;

      let prevId = firstNode[1];
      const firstLabel =
        firstNode[2] ??
        firstNode[3] ??
        firstNode[4] ??
        firstNode[5] ??
        firstNode[6] ??
        firstNode[7];
      if (firstLabel !== undefined && firstLabel.trim() !== "") {
        labels.set(prevId, firstLabel.trim());
      }
      rest = rest.slice(firstNode[0].length);

      while (rest.length > 0) {
        const arrowMatch = MERMAID_ARROW_RE.exec(rest);
        if (!arrowMatch) break;
        const edgeLabel = (arrowMatch[1] ?? arrowMatch[2])?.trim();
        rest = rest.slice(arrowMatch[0].length);

        const nextNode = MERMAID_NODE_RE.exec(rest);
        if (!nextNode) break;
        const nextId = nextNode[1];
        const nextLabel =
          nextNode[2] ??
          nextNode[3] ??
          nextNode[4] ??
          nextNode[5] ??
          nextNode[6] ??
          nextNode[7];
        if (nextLabel !== undefined && nextLabel.trim() !== "") {
          labels.set(nextId, nextLabel.trim());
        }

        edges.push({
          from: prevId,
          to: nextId,
          ...(edgeLabel ? { label: edgeLabel } : {}),
        });

        prevId = nextId;
        rest = rest.slice(nextNode[0].length);
      }
    }
  }

  if (edges.length === 0) {
    return null;
  }

  return { labels, edges };
}

function renderMermaidNodePill(label: string, key: string): ReactNode {
  return (
    <span
      key={key}
      className="inline-flex items-center rounded-full border px-2 py-0.5 text-[0.86em] font-medium"
      style={{
        backgroundColor: "color-mix(in srgb, currentColor 12%, transparent)",
        borderColor: "color-mix(in srgb, currentColor 24%, transparent)",
      }}
    >
      {label}
    </span>
  );
}

function renderMermaidDiagram(graph: MermaidGraph, key: string): ReactNode {
  // Collapse sequential edges (A -> B, B -> C) into compact chains for readable display.
  const chains: MermaidEdge[][] = [];
  for (const edge of graph.edges) {
    const lastChain = chains[chains.length - 1];
    if (lastChain && lastChain[lastChain.length - 1].to === edge.from) {
      lastChain.push(edge);
    } else {
      chains.push([edge]);
    }
  }

  const labelOf = (id: string) => graph.labels.get(id) ?? id;

  return (
    <div
      key={key}
      className="my-1 flex flex-wrap items-center gap-1.5 rounded border p-2"
      style={{
        backgroundColor: "color-mix(in srgb, currentColor 8%, transparent)",
        borderColor: "color-mix(in srgb, currentColor 18%, transparent)",
      }}
    >
      {chains.map((chain, ci) => (
        <div
          key={`${key}-ch-${ci}`}
          className={
            chains.length > 1
              ? "flex w-full flex-wrap items-center gap-1.5"
              : "contents"
          }
        >
          {renderMermaidNodePill(labelOf(chain[0].from), `${key}-n-${ci}-start`)}
          {chain.map((edge, ei) => (
            <Fragment key={`${key}-e-${ci}-${ei}`}>
              {edge.label ? (
                <span className="inline-flex items-center gap-1 text-[0.82em] opacity-85">
                  <span aria-hidden="true">→</span>
                  <span
                    className="rounded px-1.5 py-[1px] font-medium"
                    style={{
                      backgroundColor: "color-mix(in srgb, currentColor 10%, transparent)",
                    }}
                  >
                    {edge.label}
                  </span>
                  <span aria-hidden="true">→</span>
                </span>
              ) : (
                <span className="opacity-70" aria-hidden="true">
                  →
                </span>
              )}
              {renderMermaidNodePill(labelOf(edge.to), `${key}-n-${ci}-${ei}`)}
            </Fragment>
          ))}
        </div>
      ))}
    </div>
  );
}

export function RichText({ text, revealCloze = true, className }: RichTextProps) {
  const hasMath = text.includes("$");
  const [, setMathLoaded] = useState<boolean>(() => cachedMathRenderer !== null);

  useEffect(() => {
    if (!hasMath || cachedMathRenderer) return;
    let cancelled = false;
    void loadMathRenderer().then((fn) => {
      if (!cancelled && fn) {
        setMathLoaded(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [hasMath]);

  const renderer = hasMath ? cachedMathRenderer : null;
  const blocks = parseRichBlocks(text);
  const hasBlocks = blocks.some((block) => block.type !== "paragraph");

  if (!hasBlocks) {
    return (
      <span className={className}>
        {renderInlineNodes(text, revealCloze, renderer, "inline")}
      </span>
    );
  }

  return (
    <div className={className ? `space-y-1.5 ${className}` : "space-y-1.5"}>
      {blocks.map((block, bi) => {
        const bKey = `blk-${bi}`;

        switch (block.type) {
          case "heading":
            return (
              <div key={bKey} className="font-semibold leading-snug">
                {renderInlineNodes(block.text, revealCloze, renderer, bKey)}
              </div>
            );

          case "blockquote":
            return (
              <div
                key={bKey}
                className="border-l-2 pl-2 opacity-90"
                style={{
                  borderColor: "color-mix(in srgb, currentColor 35%, transparent)",
                }}
              >
                {renderInlineNodes(block.text, revealCloze, renderer, bKey)}
              </div>
            );

          case "ul":
            return (
              <ul key={bKey} className="space-y-1">
                {block.items.map((item, li) => (
                  <li key={`${bKey}-li-${li}`} className="flex items-start gap-1.5 leading-snug">
                    <span
                      className="mt-[0.42em] h-1.5 w-1.5 shrink-0 rounded-full bg-current opacity-65"
                      aria-hidden="true"
                    />
                    <span className="min-w-0 flex-1">
                      {renderInlineNodes(item, revealCloze, renderer, `${bKey}-li-${li}`)}
                    </span>
                  </li>
                ))}
              </ul>
            );

          case "ol":
            return (
              <ol key={bKey} className="space-y-1">
                {block.items.map((item, li) => (
                  <li key={`${bKey}-li-${li}`} className="flex items-start gap-1.5 leading-snug">
                    <span className="shrink-0 font-mono text-[0.9em] opacity-75">
                      {item.num}.
                    </span>
                    <span className="min-w-0 flex-1">
                      {renderInlineNodes(item.text, revealCloze, renderer, `${bKey}-li-${li}`)}
                    </span>
                  </li>
                ))}
              </ol>
            );

          case "table":
            return (
              <div
                key={bKey}
                className="my-1 overflow-x-auto rounded border"
                style={{
                  borderColor: "color-mix(in srgb, currentColor 18%, transparent)",
                }}
              >
                <table className="w-full border-collapse text-left text-[0.9em]">
                  <thead>
                    <tr
                      style={{
                        backgroundColor: "color-mix(in srgb, currentColor 10%, transparent)",
                        borderBottom:
                          "1px solid color-mix(in srgb, currentColor 18%, transparent)",
                      }}
                    >
                      {block.headers.map((header, hi) => (
                        <th key={`${bKey}-th-${hi}`} className="px-2 py-1 font-semibold">
                          {renderInlineNodes(header, revealCloze, renderer, `${bKey}-th-${hi}`)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {block.rows.map((row, ri) => (
                      <tr
                        key={`${bKey}-tr-${ri}`}
                        style={
                          ri > 0
                            ? {
                                borderTop:
                                  "1px solid color-mix(in srgb, currentColor 12%, transparent)",
                              }
                            : undefined
                        }
                      >
                        {block.headers.map((_, ci) => (
                          <td key={`${bKey}-td-${ri}-${ci}`} className="px-2 py-1 align-top">
                            {renderInlineNodes(
                              row[ci] ?? "",
                              revealCloze,
                              renderer,
                              `${bKey}-td-${ri}-${ci}`,
                            )}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );

          case "code": {
            if (block.lang.toLowerCase() === "mermaid") {
              const graph = parseMermaidFlowchart(block.code);
              if (graph) {
                return renderMermaidDiagram(graph, bKey);
              }
            }
            return (
              <pre
                key={bKey}
                className="my-1 overflow-x-auto rounded px-2.5 py-1.5 font-mono text-[0.86em] leading-relaxed"
                style={{
                  backgroundColor: "color-mix(in srgb, currentColor 10%, transparent)",
                  border: "1px solid color-mix(in srgb, currentColor 16%, transparent)",
                }}
              >
                <code>{block.code}</code>
              </pre>
            );
          }

          case "paragraph":
          default:
            return (
              <div key={bKey} className="leading-snug">
                {renderInlineNodes(block.text, revealCloze, renderer, bKey)}
              </div>
            );
        }
      })}
    </div>
  );
}
