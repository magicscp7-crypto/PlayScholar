import { invoke } from "@tauri-apps/api/core";
import JSZip from "jszip";
import * as pdfjsLib from "pdfjs-dist";
import type { AiSettings, PageUploadInput } from "../../shared/ipc/documents";
import { isTauriRuntime } from "../../shared/ipc/overlay";

// Configure pdf.js worker via Vite asset URL (zero CDN / offline-ready)
pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  "pdfjs-dist/build/pdf.worker.min.mjs",
  import.meta.url,
).toString();

function detectNeedsVision(rawText: string): boolean {
  const trimmed = rawText.trim();
  // Very little text => likely scanned page, diagram, chart, or formula image
  if (trimmed.length < 45) return true;
  // Dense math / special symbols heuristic
  const mathSymbols = trimmed.match(/[∑∫√≤≥≠≈∞∂∇∈∉⊂⊆∪∩∀∃⇒⇔α-ωΑ-Ω]/g);
  if (mathSymbols && mathSymbols.length >= 4) return true;
  return false;
}

function renderTextSlideFallbackImage(pageNumber: number, title: string, text: string): string {
  const canvas = document.createElement("canvas");
  canvas.width = 960;
  canvas.height = 540;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";

  ctx.fillStyle = "#11131a";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.fillStyle = "#6366f1";
  ctx.fillRect(0, 0, canvas.width, 6);

  ctx.fillStyle = "#a5b4fc";
  ctx.font = "600 20px sans-serif";
  ctx.fillText(`${title} · Slide ${pageNumber}`, 36, 48);

  ctx.fillStyle = "#e4e4e7";
  ctx.font = "18px sans-serif";
  const lines = text.split(/\r?\n/).filter(Boolean);
  let y = 92;
  for (const rawLine of lines) {
    // Simple word/char wrap at ~46 chars
    for (let i = 0; i < rawLine.length; i += 46) {
      if (y > 500) break;
      ctx.fillText(rawLine.slice(i, i + 46), 36, y);
      y += 28;
    }
    if (y > 500) break;
  }

  return canvas.toDataURL("image/jpeg", 0.8);
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToUint8Array(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function parsePdfBytes(
  data: Uint8Array,
  onProgress?: (current: number, total: number) => void,
): Promise<PageUploadInput[]> {
  const loadingTask = pdfjsLib.getDocument({ data });
  const pdf = await loadingTask.promise;
  const pages: PageUploadInput[] = [];

  try {
    for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
      onProgress?.(pageNum, pdf.numPages);
      const page = await pdf.getPage(pageNum);
      try {
        const textContent = await page.getTextContent();
        const rawText = textContent.items
          .map((item) => ("str" in item ? item.str : ""))
          .join(" ")
          .replace(/\s+/g, " ")
          .trim();

        // Render crisp slide image (~1080px wide) for multimodal vision & source-page peek
        const baseViewport = page.getViewport({ scale: 1.0 });
        const scale = Math.min(2.0, Math.max(1.0, 1080 / Math.max(baseViewport.width, 1)));
        const viewport = page.getViewport({ scale });
        const canvas = document.createElement("canvas");
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        const ctx = canvas.getContext("2d");

        let imageBase64: string | null = null;
        if (ctx) {
          await page.render({ canvasContext: ctx, viewport, canvas }).promise;
          imageBase64 = canvas.toDataURL("image/jpeg", 0.82);
        }

        pages.push({
          pageNumber: pageNum,
          rawText,
          imageBase64,
          needsVision: detectNeedsVision(rawText),
        });
      } finally {
        page.cleanup();
      }
    }
  } finally {
    await loadingTask.destroy();
  }

  return pages;
}

export async function parsePdfFile(
  file: File,
  onProgress?: (current: number, total: number) => void,
): Promise<PageUploadInput[]> {
  const buffer = await file.arrayBuffer();
  return parsePdfBytes(new Uint8Array(buffer), onProgress);
}

export async function parsePptxFile(
  file: File,
  onProgress?: (current: number, total: number) => void,
): Promise<PageUploadInput[]> {
  const buffer = await file.arrayBuffer();

  // 1. Prefer silent native PPTX -> PDF conversion (LibreOffice / PowerPoint COM) for pixel-perfect slides
  if (isTauriRuntime()) {
    try {
      const pdfB64 = await invoke<string | null>("convert_pptx_to_pdf_native", {
        pptxBase64: arrayBufferToBase64(buffer),
        filename: file.name,
      });
      if (pdfB64) {
        return await parsePdfBytes(base64ToUint8Array(pdfB64), onProgress);
      }
    } catch {
      // Fall back gracefully to pure JSZip XML extraction below
    }
  }

  // 2. Enhanced pure JSZip fallback (extracts a:t text + OMML m:t math + speaker notes + detects embedded images/formulas)
  const zip = await JSZip.loadAsync(buffer);
  const slideEntries = Object.keys(zip.files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name))
    .sort((a, b) => {
      const na = Number.parseInt(a.match(/slide(\d+)\.xml/i)?.[1] ?? "0", 10);
      const nb = Number.parseInt(b.match(/slide(\d+)\.xml/i)?.[1] ?? "0", 10);
      return na - nb;
    });

  const parser = new DOMParser();
  const pages: PageUploadInput[] = [];

  for (let i = 0; i < slideEntries.length; i++) {
    const pageNum = i + 1;
    onProgress?.(pageNum, slideEntries.length);

    const slidePath = slideEntries[i];
    const xmlStr = await zip.files[slidePath].async("string");
    const doc = parser.parseFromString(xmlStr, "application/xml");

    const textNodes = Array.from(doc.getElementsByTagName("a:t"));
    const mathNodes = Array.from(doc.getElementsByTagName("m:t"));
    const hasOmmlFormula =
      mathNodes.length > 0 ||
      doc.getElementsByTagName("m:oMath").length > 0 ||
      doc.getElementsByTagName("a14:m").length > 0;

    let rawText = textNodes
      .map((n) => n.textContent ?? "")
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();

    if (mathNodes.length > 0) {
      const mathText = mathNodes
        .map((n) => n.textContent ?? "")
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
      if (mathText) {
        rawText = `${rawText}\n[公式] ${mathText}`.trim();
      }
    }

    // Check slide relationships for embedded images
    const slideNumMatch = slidePath.match(/slide(\d+)\.xml/i)?.[1];
    let hasEmbeddedImages = false;
    if (slideNumMatch) {
      const relsKey = `ppt/slides/_rels/slide${slideNumMatch}.xml.rels`;
      if (zip.files[relsKey]) {
        const relsXml = await zip.files[relsKey].async("string");
        hasEmbeddedImages = /relationships\/image/i.test(relsXml);
      }
    }

    // Also include speaker notes if present
    const noteKey = `ppt/notesSlides/notesSlide${pageNum}.xml`;
    if (zip.files[noteKey]) {
      const noteXml = await zip.files[noteKey].async("string");
      const noteDoc = parser.parseFromString(noteXml, "application/xml");
      const noteText = Array.from(noteDoc.getElementsByTagName("a:t"))
        .map((n) => n.textContent ?? "")
        .join(" ")
        .replace(/\s+/g, " ")
        .trim();
      if (noteText) {
        rawText = `${rawText}\n[备注] ${noteText}`.trim();
      }
    }

    const fallbackImg = renderTextSlideFallbackImage(pageNum, file.name, rawText);
    pages.push({
      pageNumber: pageNum,
      rawText,
      imageBase64: fallbackImg || null,
      needsVision: hasOmmlFormula || hasEmbeddedImages || detectNeedsVision(rawText),
    });
  }

  return pages;
}

/**
 * Optional External High-Precision Parser hook (Docling Serve / MinerU / Custom HTTP).
 * Merges high-accuracy Markdown/formula text per page while keeping local slide screenshots.
 */
async function tryExternalParserEnrichment(
  file: File,
  pages: PageUploadInput[],
  settings?: Pick<AiSettings, "externalParserUrl" | "externalParserApiKey">,
): Promise<PageUploadInput[]> {
  const endpoint = settings?.externalParserUrl?.trim();
  if (!endpoint) return pages;

  try {
    const form = new FormData();
    form.append("files", file, file.name);
    form.append("file", file, file.name);

    const headers: Record<string, string> = {};
    if (settings?.externalParserApiKey?.trim()) {
      headers.Authorization = `Bearer ${settings.externalParserApiKey.trim()}`;
    }

    const resp = await fetch(endpoint, { method: "POST", headers, body: form });
    if (!resp.ok) return pages;
    const data = (await resp.json()) as Record<string, unknown>;

    // Format A: { pages: [{ pageNumber | page_number | page_idx, rawText | text | markdown }] }
    if (Array.isArray(data.pages)) {
      const byPage = new Map<number, string>();
      for (const item of data.pages as Record<string, unknown>[]) {
        const pn = Number(item.pageNumber ?? item.page_number ?? (typeof item.page_idx === "number" ? item.page_idx + 1 : 0));
        const txt = String(item.rawText ?? item.text ?? item.markdown ?? "").trim();
        if (pn > 0 && txt) byPage.set(pn, txt);
      }
      if (byPage.size > 0) {
        return pages.map((p) => {
          const better = byPage.get(p.pageNumber);
          return better ? { ...p, rawText: better, needsVision: false } : p;
        });
      }
    }

    // Format B: Docling Serve { document: { md_content: "..." } }
    const docObj = data.document as Record<string, unknown> | undefined;
    const mdContent = typeof docObj?.md_content === "string" ? docObj.md_content : null;
    if (mdContent && pages.length === 1) {
      return [{ ...pages[0], rawText: mdContent.trim(), needsVision: false }];
    }
  } catch {
    // External parser is optional; keep local parsed pages on any network error
  }

  return pages;
}

export async function parseCoursewareFile(
  file: File,
  onProgress?: (current: number, total: number) => void,
  aiSettings?: Pick<AiSettings, "externalParserUrl" | "externalParserApiKey">,
): Promise<{ fileType: "pdf" | "pptx"; pages: PageUploadInput[] }> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith(".pdf")) {
    const pages = await parsePdfFile(file, onProgress);
    const enriched = await tryExternalParserEnrichment(file, pages, aiSettings);
    return { fileType: "pdf", pages: enriched };
  }
  if (lower.endsWith(".pptx")) {
    const pages = await parsePptxFile(file, onProgress);
    const enriched = await tryExternalParserEnrichment(file, pages, aiSettings);
    return { fileType: "pptx", pages: enriched };
  }
  throw new Error("Unsupported file format. Please upload .pdf or .pptx.");
}
