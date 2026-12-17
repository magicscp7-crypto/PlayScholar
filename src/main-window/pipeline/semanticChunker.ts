import type { PageUploadInput } from "../../shared/ipc/documents";

export function readColumns(
  items: { str: string; transform: number[]; width: number; height: number }[],
) {
  const parts = items
    .filter((i) => i.str.trim())
    .map((i) => ({
      x: i.transform[4],
      end: i.transform[4] + i.width,
      y: i.transform[5],
      h: Math.max(3, i.height),
      s: i.str.trim(),
    }));
  if (!parts.length) return "";
  const min = Math.min(...parts.map((p) => p.x)),
    max = Math.max(...parts.map((p) => p.end));
  const width = max - min;
  const lines: (typeof parts)[] = [];
  for (const p of parts.sort((a, b) => b.y - a.y)) {
    const last = lines.at(-1);
    if (last && Math.abs(last[0].y - p.y) < Math.min(p.h, last[0].h) * 0.45)
      last.push(p);
    else lines.push([p]);
  }
  let cut = Infinity,
    best = 1;
  for (let i = 25; i < 76; i += 2) {
    const x = min + (width * i) / 100;
    const left = lines.filter((row) => row.some((p) => p.end < x)).length;
    const right = lines.filter((row) => row.some((p) => p.x > x)).length;
    const crossed = lines.filter((row) =>
      row.some((p) => p.x < x && p.end > x),
    ).length;
    const score = Math.min(left, right) - crossed;
    const gutter = lines.filter(row=>row.some(p=>p.end<=x-width*.02)&&row.some(p=>p.x>=x+width*.02)&&row.every(p=>p.end<=x-width*.02||p.x>=x+width*.02)).length;
    if (gutter < 2) continue;
    if (score > best) {
      best = score;
      cut = x;
    }
  }
  const out: string[] = [],
    l: string[] = [],
    r: string[] = [];
  const flush = () => out.push(...l.splice(0), ...r.splice(0));
  const join = (row: typeof parts) => row.map((p) => p.s).join(" ");
  for (const row of lines) {
    row.sort((a, b) => a.x - b.x);
    if (row.some((p) => p.x < cut && p.end > cut)) {
      flush();
      out.push(join(row));
      continue;
    }
    l.push(join(row.filter((p) => p.x < cut)));
    r.push(join(row.filter((p) => p.x >= cut)));
  }
  flush();
  return out.filter(Boolean).join("\n");
}

export function semanticChunks<
  T extends { rawText: string; pageNumber: number },
>(pages: T[], limit: number, budget = 32000) {
  const batches: T[][] = [];
  const title = (p: T) =>
    p.rawText
      .trim()
      .split("\n")[0]
      .replace(/\s*[(（]?(?:\d+\/\d+|续|cont\.?)[)）]?\s*$/i, "")
      .trim();
  for (let i = 0; i < pages.length; ) {
    let j = i,
      used = 0,
      boundary = i;
    while (j < pages.length && j - i < Math.max(1, limit)) {
      const size = pages[j].rawText.length + 200;
      if (
        j > i &&
        (size + used > budget ||
          pages[j].pageNumber !== pages[j - 1].pageNumber + 1)
      )
        break;
      if (j > i && title(pages[j]) !== title(pages[j - 1])) boundary = j;
      used += size;
      j++;
    }
    if (
      j < pages.length &&
      title(pages[j - 1]) === title(pages[j]) &&
      boundary > i
    )
      j = boundary;
    batches.push(pages.slice(i, j));
    i = j;
  }
  return batches;
}

export function textPages(text: string): PageUploadInput[] {
  const parts: string[] = [];
  for (const section of text.replace(/\r/g, "").split(/\f|(?=^#{1,2}\s)/m)) {
    let s = section.trim();
    while (s.length > 4800) {
      const line = s.lastIndexOf("\n", 4800),
        end = line > 2400 ? line : 4800;
      parts.push(s.slice(0, end));
      s = s.slice(end).trim();
    }
    if (s) parts.push(s);
  }
  return parts.map((rawText, i) => ({
    pageNumber: i + 1,
    rawText,
    imageBase64: null,
    needsVision: false,
  }));
}

export function wordText(xml: string) {
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  const body = doc.getElementsByTagNameNS("*", "body")[0];
  if (!body) throw new Error("Invalid DOCX");
  const render = (n: Element): string => {
    const children = Array.from(n.children);
    const child = (name: string) =>
      children
        .filter((c) => c.localName === name)
        .map(render)
        .join("");
    const value = () => children.map(render).join("");
    switch (n.localName) {
      case "t":
        return n.textContent || "";
      case "br":
        return n.getAttribute("w:type") === "page" ? "\f" : "\n";
      case "tab":
        return "\t";
      case "p": {
        const heading = n
          .getElementsByTagNameNS("*", "pStyle")[0]
          ?.getAttribute("w:val")
          ?.match(/(?:Heading|标题)\s*([1-6])/i);
        return (
          (heading ? "#".repeat(Number(heading[1])) + " " : "") + value() + "\n"
        );
      }
      case "tr":
        return (
          "| " +
          children
            .filter((c) => c.localName === "tc")
            .map((c) => render(c).trim())
            .join(" | ") +
          " |\n"
        );
      case "oMath":
        return "$" + value() + "$";
      case "f":
        return "\\frac{" + child("num") + "}{" + child("den") + "}";
      case "rad":
        return "\\sqrt{" + child("e") + "}";
      case "sSup":
      case "sSub":
      case "sSubSup":
        return (
          child("e") +
          (child("sub") ? "_{" + child("sub") + "}" : "") +
          (child("sup") ? "^{" + child("sup") + "}" : "")
        );
      default:
        return value();
    }
  };
  return render(body);
}

export function anchoredText(text: string) {
  return text
    .split("\n")
    .map(
      (s, i) =>
        "[L" + (i + 1) + (/[=∫∑$]/.test(s) ? " formula" : "") + "] " + s,
    )
    .join("\n");
}
