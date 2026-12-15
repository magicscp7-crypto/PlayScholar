import {
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
  type SelectHTMLAttributes,
} from "react";
import { playSaoClick } from "../sound";

const OUTER_LAYOUT_CLASS_RE =
  /^(?:(?:sm|md|lg|xl|2xl):)?(?:col-span-|row-span-|col-start-|col-end-|w-|min-w-|max-w-|h-|min-h-|flex-1|flex-auto|flex-none|shrink|grow|self-|justify-self-|order-)/;

function splitPanelClasses(className: string): { outer: string; inner: string } {
  const outerTokens: string[] = [];
  const innerTokens: string[] = [];
  for (const token of className.split(/\s+/).filter(Boolean)) {
    if (OUTER_LAYOUT_CLASS_RE.test(token)) {
      outerTokens.push(token);
    } else {
      innerTokens.push(token);
    }
  }
  return { outer: outerTokens.join(" "), inner: innerTokens.join(" ") };
}

export function SaoHoloPanel({
  children,
  className = "",
  accent = "cyan",
  tilt = true,
}: {
  children: ReactNode;
  className?: string;
  accent?: "cyan" | "gold";
  tilt?: boolean;
}) {
  const outerRef = useRef<HTMLDivElement | null>(null);
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const { outer, inner } = splitPanelClasses(className);

  const handleMouseMove = (e: ReactMouseEvent<HTMLDivElement>) => {
    const outerEl = outerRef.current;
    const surfaceEl = surfaceRef.current;
    if (!outerEl || !surfaceEl) return;
    // Measure the stationary outer hit-box so transform NEVER shifts coordinates or causes hover jitter
    const rect = outerEl.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    surfaceEl.style.setProperty("--glint-x", `${x}px`);
    surfaceEl.style.setProperty("--glint-y", `${y}px`);

    // Only apply subtle 3D tilt on compact panels (<= 420px tall) and ONLY to inner visual surface
    if (tilt && rect.height <= 420) {
      const px = Math.max(0, Math.min(1, x / rect.width));
      const py = Math.max(0, Math.min(1, y / rect.height));
      const rotY = (px - 0.5) * 2.6;
      const rotX = (0.5 - py) * 2.2;
      surfaceEl.style.transform = `perspective(1400px) rotateX(${rotX.toFixed(2)}deg) rotateY(${rotY.toFixed(2)}deg)`;
    }
  };

  const handleMouseLeave = () => {
    if (surfaceRef.current) {
      surfaceRef.current.style.transform = "";
    }
  };

  return (
    <div
      ref={outerRef}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      className={`sao-holo-panel ${accent === "gold" ? "sao-holo-panel--gold" : ""} ${outer}`}
    >
      {/* 4-Corner Precision L-Shaped Laser Reticles */}
      <span className="sao-corner sao-corner--tl" aria-hidden="true" />
      <span className="sao-corner sao-corner--tr" aria-hidden="true" />
      <span className="sao-corner sao-corner--bl" aria-hidden="true" />
      <span className="sao-corner sao-corner--br" aria-hidden="true" />

      {/* Inner Chamfered Optical Glass Surface */}
      <div ref={surfaceRef} className={`sao-holo-surface h-full w-full ${inner}`}>
        <div className="sao-holo-glint" aria-hidden="true" />
        <div className="relative z-[1]">{children}</div>
      </div>
    </div>
  );
}

export function SaoActionBtn({
  children,
  variant = "default",
  size = "md",
  className = "",
  onClick,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "default" | "primary" | "gold" | "danger";
  size?: "sm" | "md";
}) {
  const variantCls =
    variant === "primary"
      ? "sao-action-btn--primary"
      : variant === "gold"
        ? "sao-action-btn--gold"
        : variant === "danger"
          ? "sao-action-btn--danger"
          : "";
  const sizeCls = size === "sm" ? "h-7 px-3 text-[11px]" : "h-9 px-4 text-xs";
  return (
    <button
      type="button"
      onClick={(e) => {
        playSaoClick();
        onClick?.(e);
      }}
      className={`sao-action-btn ${variantCls} ${sizeCls} disabled:opacity-45 ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}

export function SaoOrbButton({
  children,
  active = false,
  tone = "default",
  size = 40,
  className = "",
  onClick,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  active?: boolean;
  tone?: "default" | "confirm" | "cancel";
  size?: number;
}) {
  const toneCls =
    tone === "confirm"
      ? "sao-orb-btn--confirm"
      : tone === "cancel"
        ? "sao-orb-btn--cancel"
        : "";
  return (
    <button
      type="button"
      data-active={active ? "true" : "false"}
      onClick={(e) => {
        playSaoClick();
        onClick?.(e);
      }}
      style={{ width: size, height: size }}
      className={`sao-orb-btn shrink-0 disabled:opacity-40 ${toneCls} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}

export function SaoHealthBar({
  percent,
  tone = "cyan",
  className = "",
}: {
  percent: number;
  tone?: "cyan" | "gold" | "green" | "red";
  className?: string;
}) {
  const clamped = Math.max(0, Math.min(100, percent));
  const bg =
    tone === "gold"
      ? "linear-gradient(90deg, var(--sao-gold), var(--sao-gold-bright), var(--sao-gold))"
      : tone === "green"
        ? "linear-gradient(90deg, #10b981, var(--sao-green), #10b981)"
        : tone === "red"
          ? "linear-gradient(90deg, #e11d48, var(--sao-red), #e11d48)"
          : "linear-gradient(90deg, var(--sao-cyan-deep), var(--sao-cyan), var(--sao-cyan-deep))";
  return (
    <div className={`sao-hp-track ${className}`}>
      <div className="sao-hp-fill" style={{ width: `${clamped}%`, background: bg }} />
    </div>
  );
}

export function SaoBadge({
  children,
  tone = "cyan",
  className = "",
}: {
  children: ReactNode;
  tone?: "cyan" | "gold" | "green" | "red" | "muted";
  className?: string;
}) {
  const styles: Record<string, { bg: string; border: string; color: string }> = {
    cyan: { bg: "var(--sao-cyan-soft)", border: "var(--sao-border-strong)", color: "var(--sao-cyan)" },
    gold: { bg: "var(--sao-gold-soft)", border: "rgba(255, 176, 32, 0.48)", color: "var(--sao-gold-bright)" },
    green: { bg: "var(--sao-green-soft)", border: "rgba(46, 230, 166, 0.42)", color: "var(--sao-green)" },
    red: { bg: "var(--sao-red-soft)", border: "rgba(255, 92, 124, 0.42)", color: "var(--sao-red)" },
    muted: { bg: "var(--sao-glass-elevated)", border: "var(--sao-border)", color: "var(--sao-text-sub)" },
  };
  const st = styles[tone];
  return (
    <span
      className={`inline-flex items-center gap-1 border px-2 py-0.5 font-mono text-[10px] font-medium ${className}`}
      style={{
        backgroundColor: st.bg,
        borderColor: st.border,
        color: st.color,
        clipPath: "polygon(5px 0, 100% 0, 100% calc(100% - 5px), calc(100% - 5px) 100%, 0 100%, 0 5px)",
      }}
    >
      {children}
    </span>
  );
}

export function SaoInput({ className = "", ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={`sao-field h-8 px-3 text-xs ${className}`} {...props} />;
}

export function SaoSelect({ className = "", ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select className={`sao-field h-8 px-3 text-xs ${className}`} {...props} />;
}

export function SaoSectionTitle({
  title,
  subtitle,
  right,
}: {
  title: string;
  subtitle?: string;
  right?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="flex items-start gap-2.5">
        <span
          aria-hidden="true"
          className="mt-1 h-3.5 w-[2.5px] shrink-0"
          style={{
            background: "linear-gradient(180deg, var(--sao-cyan), var(--sao-gold))",
            boxShadow: "var(--sao-glow-cyan)",
          }}
        />
        <div>
          <h2 className="text-sm font-semibold tracking-wide" style={{ color: "var(--sao-text)" }}>
            {title}
          </h2>
          {subtitle && (
            <p className="mt-0.5 text-xs" style={{ color: "var(--sao-text-sub)" }}>
              {subtitle}
            </p>
          )}
        </div>
      </div>
      {right}
    </div>
  );
}

export function SaoTabs<T extends string>({
  items,
  activeId,
  onSelect,
}: {
  items: ReadonlyArray<{ id: T; label: string; count?: number }>;
  activeId: T;
  onSelect: (id: T) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {items.map((item) => {
        const active = item.id === activeId;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => {
              playSaoClick();
              onSelect(item.id);
            }}
            className="sao-action-btn h-8 px-3.5 text-xs"
            style={
              active
                ? {
                    background: "var(--sao-gold-soft)",
                    borderColor: "var(--sao-gold)",
                    color: "var(--sao-gold-bright)",
                    boxShadow: "var(--sao-glow-gold)",
                  }
                : undefined
            }
          >
            <span>{item.label}</span>
            {item.count !== undefined && item.count > 0 && (
              <span className="font-mono text-[10px] opacity-85">{item.count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function SaoPaginationBar({
  page,
  totalPages,
  totalItems,
  onPageChange,
  pageSize,
  pageSizeOptions,
  onPageSizeChange,
  isEn = false,
  compact = false,
}: {
  page: number;
  totalPages: number;
  totalItems?: number;
  onPageChange: (nextPage: number) => void;
  pageSize?: number;
  pageSizeOptions?: number[];
  onPageSizeChange?: (nextSize: number) => void;
  isEn?: boolean;
  compact?: boolean;
}) {
  const [jumpInput, setJumpInput] = useState("");
  if (totalPages <= 1 && !onPageSizeChange) return null;
  if (totalPages <= 1 && pageSizeOptions && totalItems !== undefined && totalItems <= Math.min(...pageSizeOptions)) {
    return null;
  }
  const safePage = Math.max(1, Math.min(page, Math.max(1, totalPages)));

  const handleJump = () => {
    const parsed = Number.parseInt(jumpInput.trim(), 10);
    if (!Number.isFinite(parsed)) {
      setJumpInput("");
      return;
    }
    const clamped = Math.max(1, Math.min(totalPages, parsed));
    onPageChange(clamped);
    setJumpInput("");
  };

  return (
    <div
      className={`flex flex-wrap items-center justify-between gap-2 border-t ${compact ? "pt-2" : "pt-3"}`}
      style={{ borderColor: "var(--sao-border)" }}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-[11px]" style={{ color: "var(--sao-text-sub)" }}>
          {isEn
            ? `Page ${safePage} / ${totalPages}${totalItems !== undefined ? ` · ${totalItems} total` : ""}`
            : `第 ${safePage} / ${totalPages} 页${totalItems !== undefined ? ` · 共 ${totalItems} 条` : ""}`}
        </span>
        {onPageSizeChange && pageSize !== undefined && pageSizeOptions && pageSizeOptions.length > 1 && (
          <SaoSelect
            value={pageSize}
            onChange={(e) => onPageSizeChange(Number(e.target.value))}
            className="!h-7 !px-2 !text-[11px]"
          >
            {pageSizeOptions.map((opt) => (
              <option key={opt} value={opt}>
                {isEn ? `${opt} / page` : `${opt} 条/页`}
              </option>
            ))}
          </SaoSelect>
        )}
      </div>
      {totalPages > 1 && (
        <div className="flex flex-wrap items-center gap-1.5">
          {totalPages > 3 && (
            <SaoActionBtn
              size="sm"
              disabled={safePage <= 1}
              onClick={() => onPageChange(1)}
              title={isEn ? "First page" : "首页"}
            >
              «
            </SaoActionBtn>
          )}
          <SaoActionBtn
            size="sm"
            disabled={safePage <= 1}
            onClick={() => onPageChange(Math.max(1, safePage - 1))}
          >
            {isEn ? "Prev" : "上一页"}
          </SaoActionBtn>
          <SaoActionBtn
            size="sm"
            disabled={safePage >= totalPages}
            onClick={() => onPageChange(Math.min(totalPages, safePage + 1))}
          >
            {isEn ? "Next" : "下一页"}
          </SaoActionBtn>
          {totalPages > 3 && (
            <SaoActionBtn
              size="sm"
              disabled={safePage >= totalPages}
              onClick={() => onPageChange(totalPages)}
              title={isEn ? "Last page" : "末页"}
            >
              »
            </SaoActionBtn>
          )}
          {totalPages > 2 && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleJump();
              }}
              className="ml-1 flex items-center gap-1"
            >
              <span className="text-[11px]" style={{ color: "var(--sao-text-sub)" }}>
                {isEn ? "Go" : "跳至"}
              </span>
              <input
                type="number"
                min={1}
                max={totalPages}
                value={jumpInput}
                onChange={(e) => setJumpInput(e.target.value)}
                placeholder={String(safePage)}
                className="sao-field h-7 w-14 px-1.5 text-center font-mono text-[11px] tabular-nums"
              />
              <SaoActionBtn size="sm" type="submit">
                {isEn ? "OK" : "跳转"}
              </SaoActionBtn>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
