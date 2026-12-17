import type { AiSettings, PageUploadInput } from "../../shared/ipc/documents";

export const endpoints = {
  custom: "",
  mineru: "http://127.0.0.1:8000/file_parse",
  docling: "http://127.0.0.1:5001/v1/convert/file",
  marker: "http://127.0.0.1:8000/marker/upload",
  mistral_ocr: "https://api.mistral.ai/v1/ocr",
};

export function extractPages(obj: Record<string, any>, count: number) {
  const data: any = Object.values(obj.results ?? {})[0] ?? obj;
  const out = new Map<number, string>();
  const add = (n: number, text: unknown) => {
    if (!Number.isInteger(n) || n < 1 || n > count)
      throw Error("Page index out of bounds");
    if (typeof text === "string" && text.trim())
      out.set(n, ((out.get(n) ?? "") + "\n" + text).trim());
  };
  const entries = data.pages ?? data.content_list;
  if (entries) {
    for (const p of typeof entries === "string"
      ? JSON.parse(entries)
      : entries) {
      const i =
        p.pageNumber ?? p.page_number ?? Number(p.index ?? p.page_idx) + 1;
      add(i, p.rawText || p.markdown || p.text || p.table_body);
    }
  } else {
    const md = String(
      data.document?.md_content ?? data.markdown ?? data.md_content ?? "",
    );
    const pages = md
      .replace(/^\s*\{0\}-{10,}\s*/, "")
      .split(/\f|<!--\s*(?:page[_ -]?break|page:\s*\d+)\s*-->|\{\d+\}-{10,}/i);
    if (pages.length === count) pages.forEach((v, i) => add(i + 1, v));
  }
  return out;
}

export type ParserOptions = Pick<
  AiSettings,
  "externalParserUrl" | "externalParserApiKey" | "externalParserKind"
>;
export async function tryExternalParserEnrichment(
  file: File,
  pages: PageUploadInput[],
  settings?: ParserOptions,
) {
  const url = settings?.externalParserUrl.trim();
  if (!url || !settings) return pages;
  const en = document.documentElement.lang.startsWith("en");
  if (
    !confirm(
      (en
        ? "Send this entire file for parsing? Cancel to use local pages."
        : "是否上传完整文件进行解析？取消将使用本地解析。") +
        "\n" +
        file.name +
        " · " +
        pages.length +
        " p.\n" +
        url,
    )
  )
    return pages;
  const kind = settings.externalParserKind || "custom";
  const headers: Record<string, string> = {};
  if (settings.externalParserApiKey.trim())
    headers.Authorization = "Bearer " + settings.externalParserApiKey.trim();
  const form = new FormData();
  if (kind !== "marker") form.append("files", file);
  if (kind === "marker" || kind === "custom") form.append("file", file);
  if (kind === "mineru") form.append("return_content_list", "true");
  if (kind === "docling")
    form.append("md_page_break_placeholder", "<!--page_break-->");
  if (kind === "marker") form.append("paginate_output", "true");
  try {
    let body: BodyInit = form;
    if (kind === "mistral_ocr") {
      const document_url = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = reject;
        reader.readAsDataURL(file);
      });
      headers["Content-Type"] = "application/json";
      body = JSON.stringify({
        model: "mistral-ocr-latest",
        document: { type: "document_url", document_url },
      });
    }
    const signal = AbortSignal.timeout(90000);
    let res = await fetch(url, {
      method: "POST",
      body,
      headers,
      signal,
      redirect: "error",
    });
    if (!res.ok) throw Error(String(res.status));
    let data = await res.json();
    while (data.status_url || data.request_check_url) {
      const next = new URL(data.status_url ?? data.request_check_url, url);
      if (next.origin !== new URL(url).origin) throw Error("Unexpected origin");
      await new Promise((resolve) => setTimeout(resolve, 1200));
      res = await fetch(next, { headers, signal, redirect: "error" });
      if (!res.ok) throw Error(String(res.status));
      const update = await res.json();
      if (["failed", "error"].includes(update.status))
        throw Error("Task failed");
      data = ["pending", "running", "processing", "queued"].includes(
        update.status,
      )
        ? data
        : update;
    }
    const texts = extractPages(data, pages.length);
    if (!texts.size) throw Error("Page mapping unavailable");
    if (texts.size !== pages.length)
      alert(
        en
          ? "Missing pages kept locally"
          : "部分页面无结果，已保留对应本地页。",
      );
    return pages.map((p) =>
      texts.has(p.pageNumber) ? { ...p, rawText: texts.get(p.pageNumber)! } : p,
    );
  } catch (e) {
    alert(
      (en
        ? "Parser unavailable. Local pages retained. "
        : "外部解析失败，已保留本地页面，可重新导入重试。") + String(e),
    );
    return pages;
  }
}
