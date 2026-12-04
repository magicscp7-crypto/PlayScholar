import { describe, expect, it } from "vitest";
import { escapeHtml } from "./RichText";
import { renderMathHtml } from "./mathRenderer";

describe("RichText HTML and math utilities", () => {
  describe("escapeHtml", () => {
    it("escapes <script> tags, quotes, single quotes, and ampersands", () => {
      expect(escapeHtml('<script>alert("x")</script>')).toBe(
        "&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;",
      );
      expect(escapeHtml("'&")).toBe("&#39;&amp;");
    });

    it("leaves safe plain text unchanged", () => {
      expect(escapeHtml("Hello World 123")).toBe("Hello World 123");
    });
  });

  describe("renderMathHtml", () => {
    it("renders valid inline and display LaTeX without throwing", () => {
      const inlineHtml = renderMathHtml("x^2 + y^2", false);
      const displayHtml = renderMathHtml("\\frac{a}{b} = c", true);

      expect(inlineHtml).toContain("katex");
      expect(inlineHtml).not.toContain("katex-display");
      expect(displayHtml).toContain("katex-display");
    });

    it("does not allow unescaped <script> or onerror= HTML injection via trust: false", () => {
      const payloads = [
        '<script>alert("x")</script>',
        '<img src=x onerror=alert(1)>',
        String.raw`\href{javascript:alert(1)}{click}`,
        String.raw`\htmlClass{foo" onerror="alert(1)}{bar}`,
        String.raw`\htmlData{onerror=alert(1)}{bar}`,
      ];

      for (const payload of payloads) {
        const html = renderMathHtml(payload, false);
        const lower = html.toLowerCase();
        expect(lower).not.toContain("<script");
        expect(lower).not.toContain("<img");
        // No HTML element tag may carry an onerror= attribute
        expect(lower).not.toMatch(/<[^>]+\bonerror\s*=/);
      }

      // trust: false blocks javascript: links and untrusted HTML extension commands
      const hrefHtml = renderMathHtml(String.raw`\href{javascript:alert(1)}{click}`, false);
      expect(hrefHtml.toLowerCase()).not.toContain("<a ");
      expect(hrefHtml.toLowerCase()).not.toContain('href="javascript:');

      const htmlDataOutput = renderMathHtml(String.raw`\htmlData{foo=bar}{baz}`, false);
      expect(htmlDataOutput).not.toContain("data-foo");
    });
  });
});
