import { RichText } from "../shared/components/RichText";
import { highlightTrapWords, splitGlanceSegments } from "./glanceHighlighter";

interface GlanceQuestionTextProps {
  text: string;
  enabled: boolean;
  anchorIdx: number;
  onSelectAnchor?: (idx: number) => void;
  variant?: "sao" | "editorial";
}

function renderWithTrapHighlights(text: string, isSao: boolean) {
  if (text.includes("$") || text.includes("{{c") || text.includes("`")) {
    return <RichText text={text} />;
  }
  const tokens = highlightTrapWords(text);
  return (
    <>
      {tokens.map((tok, i) =>
        tok.isTrap ? (
          <mark
            key={i}
            className="mx-0.5 rounded px-1 py-0.5 font-mono text-[0.92em] font-bold"
            style={{
              backgroundColor: isSao ? "rgba(245, 158, 11, 0.28)" : "rgba(245, 158, 11, 0.25)",
              color: isSao ? "#FDE68A" : "#FCD34D",
              border: "1px solid rgba(251, 191, 36, 0.55)",
            }}
          >
            {tok.text}
          </mark>
        ) : (
          <span key={i}>{tok.text}</span>
        ),
      )}
    </>
  );
}

export function GlanceQuestionText({
  text,
  enabled,
  anchorIdx,
  onSelectAnchor,
  variant = "sao",
}: GlanceQuestionTextProps) {
  if (!enabled) {
    return <RichText text={text} />;
  }

  const segments = splitGlanceSegments(text);
  if (segments.length === 0) {
    return <RichText text={text} />;
  }

  const isSao = variant === "sao";
  const readableCount = segments.filter((s) => s.role !== "translation").length;
  const showAnchors = readableCount >= 2;

  let readCursor = -1;
  return (
    <div className="space-y-1.5">
      {segments.map((seg, idx) => {
        if (seg.role === "translation") {
          return (
            <div
              key={idx}
              className="text-[0.9em] leading-snug opacity-80"
              style={{ color: isSao ? "var(--sao-text-sub)" : undefined }}
            >
              <RichText text={seg.text} />
            </div>
          );
        }

        readCursor += 1;
        const myReadIdx = readCursor;
        const isPast = showAnchors && anchorIdx > myReadIdx;
        const isCurrent = showAnchors && anchorIdx === myReadIdx;

        return (
          <div
            key={idx}
            onClick={
              showAnchors && onSelectAnchor
                ? (e) => {
                    e.stopPropagation();
                    onSelectAnchor(myReadIdx);
                  }
                : undefined
            }
            className={`rounded-sm transition-all ${
              showAnchors && onSelectAnchor ? "cursor-pointer" : ""
            } ${
              isCurrent
                ? "border-l-2 pl-2"
                : showAnchors
                  ? "border-l-2 border-transparent pl-2"
                  : ""
            } ${
              isPast
                ? "opacity-50"
                : seg.role === "question"
                  ? "font-semibold opacity-100"
                  : seg.role === "roman"
                    ? "opacity-95"
                    : "opacity-80"
            }`}
            style={
              isCurrent
                ? {
                    borderLeftColor: isSao ? "var(--sao-cyan)" : "var(--ps-hud-accent, #38BDF8)",
                    backgroundColor: isSao
                      ? "rgba(56, 189, 248, 0.08)"
                      : "rgba(56, 189, 248, 0.08)",
                  }
                : undefined
            }
            title={showAnchors ? "点击标记当前阅读位置（切回游戏不迷路）" : undefined}
          >
            {seg.role === "roman" && seg.romanLabel && (
              <span
                className="mr-1.5 inline-block rounded px-1 py-0.5 font-mono text-[0.85em] font-bold"
                style={{
                  backgroundColor: isSao
                    ? "rgba(56, 189, 248, 0.18)"
                    : "rgba(56, 189, 248, 0.2)",
                  color: isSao ? "var(--sao-cyan)" : "#7DD3FC",
                }}
              >
                {seg.romanLabel}
              </span>
            )}
            {renderWithTrapHighlights(seg.text, isSao)}
          </div>
        );
      })}
    </div>
  );
}
