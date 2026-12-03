import katex from "katex";
import { Fragment } from "react";

interface RichTextProps {
  text: string;
  revealCloze?: boolean;
  className?: string;
}

const TOKEN_REGEX = /(\{\{c\d+::[\s\S]*?\}\}|\$\$[\s\S]+?\$\$|\$[^$\n]+?\$)/g;

export function escapeHtml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function renderMathHtml(expr: string, displayMode: boolean): string {
  try {
    return katex.renderToString(expr.trim(), {
      displayMode,
      throwOnError: false,
      strict: false,
      trust: false,
      maxExpand: 1000,
    });
  } catch {
    return escapeHtml(expr);
  }
}

function renderInnerMath(raw: string): React.ReactNode {
  const parts = raw.split(/(\$\$[\s\S]+?\$\$|\$[^$\n]+?\$)/g);
  return parts.map((part, idx) => {
    if (part.startsWith("$$") && part.endsWith("$$")) {
      return (
        <span
          key={idx}
          className="my-1 block overflow-x-auto"
          dangerouslySetInnerHTML={{
            __html: renderMathHtml(part.slice(2, -2), true),
          }}
        />
      );
    }
    if (part.startsWith("$") && part.endsWith("$") && part.length > 2) {
      return (
        <span
          key={idx}
          dangerouslySetInnerHTML={{
            __html: renderMathHtml(part.slice(1, -1), false),
          }}
        />
      );
    }
    return <Fragment key={idx}>{part}</Fragment>;
  });
}

export function RichText({ text, revealCloze = true, className }: RichTextProps) {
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
                className="mx-0.5 inline-flex items-center rounded border border-indigo-400/40 bg-indigo-500/20 px-1.5 py-0.5 font-mono text-[0.9em] text-indigo-200"
              >
                {hint ? `[ ${hint} ]` : "[ ... ]"}
              </span>
            );
          }
          return (
            <span
              key={idx}
              className="mx-0.5 inline-flex items-center rounded border border-emerald-400/40 bg-emerald-500/20 px-1.5 py-0.5 font-medium text-emerald-200"
            >
              {renderInnerMath(answer)}
            </span>
          );
        }

        if (token.startsWith("$$") && token.endsWith("$$")) {
          return (
            <span
              key={idx}
              className="my-1 block overflow-x-auto"
              dangerouslySetInnerHTML={{
                __html: renderMathHtml(token.slice(2, -2), true),
              }}
            />
          );
        }

        if (token.startsWith("$") && token.endsWith("$") && token.length > 2) {
          return (
            <span
              key={idx}
              dangerouslySetInnerHTML={{
                __html: renderMathHtml(token.slice(1, -1), false),
              }}
            />
          );
        }

        return <Fragment key={idx}>{token}</Fragment>;
      })}
    </span>
  );
}
