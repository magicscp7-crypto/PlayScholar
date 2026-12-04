import { Fragment, useEffect, useState } from "react";

interface RichTextProps {
  text: string;
  revealCloze?: boolean;
  className?: string;
}

type MathRenderFn = (expr: string, displayMode: boolean) => string;

const TOKEN_REGEX = /(\{\{c\d+::[\s\S]*?\}\}|\$\$[\s\S]+?\$\$|\$[^$\n]+?\$)/g;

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

function renderInnerMath(raw: string, renderer: MathRenderFn | null): React.ReactNode {
  const parts = raw.split(/(\$\$[\s\S]+?\$\$|\$[^$\n]+?\$)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("$$") && part.endsWith("$$")) {
      const expr = part.slice(2, -2);
      if (!renderer) {
        return (
          <span key={idx} className="my-1 block overflow-x-auto font-mono text-[0.95em]">
            {expr.trim()}
          </span>
        );
      }
      return (
        <span
          key={idx}
          className="my-1 block overflow-x-auto"
          dangerouslySetInnerHTML={{
            __html: renderer(expr, true),
          }}
        />
      );
    }
    if (part.startsWith("$") && part.endsWith("$") && part.length > 2) {
      const expr = part.slice(1, -1);
      if (!renderer) {
        return (
          <span key={idx} className="font-mono text-[0.95em]">
            {expr.trim()}
          </span>
        );
      }
      return (
        <span
          key={idx}
          dangerouslySetInnerHTML={{
            __html: renderer(expr, false),
          }}
        />
      );
    }
    return <Fragment key={idx}>{part}</Fragment>;
  });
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
  const tokens = text.split(TOKEN_REGEX);

  return (
    <span className={className}>
      {tokens.map((token, idx) => {
        if (!token) return null;

        if (token.startsWith("{{c") && token.endsWith("}}")) {
          const inner = token.replace(/^\{\{c\d+::/, "").replace(/\}\}$/, "");
          const [answer, hint] = inner.split("::");
          if (!revealCloze) {
            return (
              <span
                key={idx}
                className="mx-0.5 inline-flex items-center rounded border border-[var(--ps-accent)]/40 bg-[var(--ps-accent-soft)] px-1.5 py-0.5 font-mono text-[0.9em] text-[var(--ps-accent)]"
              >
                {hint ? `[ ${hint} ]` : "[ ... ]"}
              </span>
            );
          }
          return (
            <span
              key={idx}
              className="mx-0.5 inline-flex items-center rounded border border-[var(--ps-positive)]/40 bg-[var(--ps-positive-soft)] px-1.5 py-0.5 font-medium text-[var(--ps-positive)]"
            >
              {renderInnerMath(answer, renderer)}
            </span>
          );
        }

        if (token.startsWith("$$") && token.endsWith("$$")) {
          const expr = token.slice(2, -2);
          if (!renderer) {
            return (
              <span key={idx} className="my-1 block overflow-x-auto font-mono text-[0.95em]">
                {expr.trim()}
              </span>
            );
          }
          return (
            <span
              key={idx}
              className="my-1 block overflow-x-auto"
              dangerouslySetInnerHTML={{
                __html: renderer(expr, true),
              }}
            />
          );
        }

        if (token.startsWith("$") && token.endsWith("$") && token.length > 2) {
          const expr = token.slice(1, -1);
          if (!renderer) {
            return (
              <span key={idx} className="font-mono text-[0.95em]">
                {expr.trim()}
              </span>
            );
          }
          return (
            <span
              key={idx}
              dangerouslySetInnerHTML={{
                __html: renderer(expr, false),
              }}
            />
          );
        }

        return <Fragment key={idx}>{token}</Fragment>;
      })}
    </span>
  );
}
