import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { RichText, escapeHtml } from "./RichText";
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

  describe("<RichText> Markdown, Cloze, Mermaid, and XSS rendering", () => {
    const renderRich = (text: string, revealCloze = true) =>
      renderToStaticMarkup(createElement(RichText, { text, revealCloze }));

    it("renders inline code and bold without leaving raw backticks or asterisks", () => {
      const html = renderRich("Object `:Customer` uses **UML Fork Node**.");
      expect(html).toContain("<code");
      expect(html).toContain(">:Customer</code>");
      expect(html).toContain('<strong class="font-semibold">UML Fork Node</strong>');
      expect(html).not.toContain("`");
      expect(html).not.toContain("**");
    });

    it("keeps asterisks and dollar signs literal inside inline code spans", () => {
      const html = renderRich("Multiply `a * b` and time `$t` literally.");
      expect(html).toContain(">a * b</code>");
      expect(html).toContain(">$t</code>");
      expect(html).not.toContain("<em");
    });

    it("renders unordered bullet lists with inline formatting and strips raw dash markers", () => {
      const html = renderRich("- **A**: x\n- **B**: y");
      expect(html).toContain("<ul");
      expect(html).toContain("<li");
      expect(html).toContain('<strong class="font-semibold">A</strong>: x');
      expect(html).toContain('<strong class="font-semibold">B</strong>: y');
      expect(html).not.toContain("- <strong");
    });

    it("renders GFM tables with inline code and bold inside cells", () => {
      const html = renderRich("| Key | Value |\n| --- | --- |\n| `A` | **B** |");
      expect(html).toContain("<table");
      expect(html).toContain("<thead");
      expect(html).toContain("<tbody");
      expect(html).toContain("<th");
      expect(html).toContain("<td");
      expect(html).toContain(">A</code>");
      expect(html).toContain('<strong class="font-semibold">B</strong>');
    });

    it("renders Mermaid flowchart blocks as node labels and arrows without raw directive text", () => {
      const html = renderRich("```mermaid\nflowchart TD\nA[Start] -->|ok| B[End]\n```");
      expect(html).toContain("Start");
      expect(html).toContain("End");
      expect(html).toContain("ok");
      expect(html).toContain("→");
      expect(html).not.toContain("flowchart TD");
    });

    it("masks cloze when revealCloze is false and parses inner markdown when true", () => {
      const input = "State: {{c1::**active** `:Customer`}}";
      const masked = renderRich(input, false);
      expect(masked).toContain("[ ... ]");
      expect(masked).not.toContain("active");
      expect(masked).not.toContain(":Customer");

      const revealed = renderRich(input, true);
      expect(revealed).toContain('<strong class="font-semibold">active</strong>');
      expect(revealed).toContain(">:Customer</code>");
    });

    it("escapes XSS payloads safely with zero executable HTML tags", () => {
      const html = renderRich(
        '<img src=x onerror=alert(1)> and <script>alert(1)</script>',
      );
      const lower = html.toLowerCase();
      expect(lower).not.toContain("<img");
      expect(lower).not.toContain("<script");
      expect(lower).toContain("&lt;img");
      expect(lower).toContain("&lt;script&gt;");
    });
  });
});
