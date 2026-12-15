import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ChevronLeft, ChevronRight } from "lucide-react";

export function usePagination<T>(items: readonly T[], defaultPageSize = 12) {
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(defaultPageSize);

  const totalItems = items.length;
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.min(Math.max(1, page), totalPages);

  useEffect(() => {
    if (page !== safePage) {
      setPage(safePage);
    }
  }, [page, safePage]);

  const pageItems = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return items.slice(start, start + pageSize);
  }, [items, safePage, pageSize]);

  return {
    page: safePage,
    setPage,
    pageSize,
    setPageSize: (next: number) => {
      setPageSize(next);
      setPage(1);
    },
    totalItems,
    totalPages,
    pageItems,
  };
}

interface PaginationBarProps {
  totalItems: number;
  page: number;
  pageSize: number;
  pageSizeOptions?: number[];
  onPageChange: (page: number) => void;
  onPageSizeChange?: (size: number) => void;
}

export function PaginationBar({
  totalItems,
  page,
  pageSize,
  pageSizeOptions,
  onPageChange,
  onPageSizeChange,
}: PaginationBarProps) {
  const { t } = useTranslation();
  const [jumpValue, setJumpValue] = useState("");
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));

  if (totalItems === 0 || (totalPages <= 1 && !onPageSizeChange)) {
    return null;
  }
  if (totalPages <= 1 && pageSizeOptions && totalItems <= Math.min(...pageSizeOptions)) {
    return null;
  }

  const submitJump = () => {
    const parsed = Number.parseInt(jumpValue.trim(), 10);
    if (!Number.isFinite(parsed)) {
      setJumpValue("");
      return;
    }
    const clamped = Math.max(1, Math.min(totalPages, parsed));
    onPageChange(clamped);
    setJumpValue("");
  };

  const pageButtons: (number | "ellipsis")[] = [];
  if (totalPages <= 7) {
    for (let i = 1; i <= totalPages; i += 1) pageButtons.push(i);
  } else {
    pageButtons.push(1);
    if (page > 3) pageButtons.push("ellipsis");
    const start = Math.max(2, page - 1);
    const end = Math.min(totalPages - 1, page + 1);
    for (let i = start; i <= end; i += 1) pageButtons.push(i);
    if (page < totalPages - 2) pageButtons.push("ellipsis");
    pageButtons.push(totalPages);
  }

  return (
    <div
      className="flex flex-wrap items-center justify-between gap-2 pt-2 text-xs"
      style={{ color: "var(--ps-text-secondary)" }}
    >
      <div className="flex items-center gap-2">
        <span className="font-mono tabular-nums">
          {t("pagination.summary", { total: totalItems, page, totalPages })}
        </span>
        {onPageSizeChange && pageSizeOptions && pageSizeOptions.length > 1 && (
          <select
            value={pageSize}
            onChange={(e) => onPageSizeChange(Number(e.target.value))}
            aria-label={t("pagination.perPageLabel")}
            className="h-7 rounded-md border border-[var(--ps-hairline)] bg-[var(--ps-raised)] px-2 text-xs text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus-visible:outline-none"
          >
            {pageSizeOptions.map((opt) => (
              <option key={opt} value={opt}>
                {t("pagination.perPageOption", { count: opt })}
              </option>
            ))}
          </select>
        )}
      </div>

      {totalPages > 1 && (
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => onPageChange(page - 1)}
            aria-label={t("pagination.prev")}
            className="ps-btn-secondary flex h-7 w-7 items-center justify-center rounded-md disabled:opacity-40"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>

          {pageButtons.map((item, idx) =>
            item === "ellipsis" ? (
              <span key={`e-${idx}`} className="px-1 text-[var(--ps-text-muted)]">
                …
              </span>
            ) : (
              <button
                key={item}
                type="button"
                onClick={() => onPageChange(item)}
                className={`h-7 min-w-7 rounded-md px-2 font-mono text-xs tabular-nums transition ${
                  item === page
                    ? "bg-[var(--ps-accent)] font-medium text-[var(--ps-accent-ink)]"
                    : "ps-btn-secondary"
                }`}
              >
                {item}
              </button>
            ),
          )}

          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => onPageChange(page + 1)}
            aria-label={t("pagination.next")}
            className="ps-btn-secondary flex h-7 w-7 items-center justify-center rounded-md disabled:opacity-40"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>

          {totalPages > 3 && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                submitJump();
              }}
              className="ml-1.5 flex items-center gap-1"
            >
              <input
                type="number"
                min={1}
                max={totalPages}
                value={jumpValue}
                onChange={(e) => setJumpValue(e.target.value)}
                placeholder={String(page)}
                aria-label="Jump to page"
                className="h-7 w-14 rounded-md border border-[var(--ps-hairline)] bg-[var(--ps-raised)] px-2 text-center font-mono text-xs tabular-nums text-[var(--ps-text)] focus:border-[var(--ps-accent)] focus-visible:outline-none"
              />
              <button
                type="submit"
                className="ps-btn-secondary h-7 rounded-md px-2 text-xs"
              >
                Go
              </button>
            </form>
          )}
        </div>
      )}
    </div>
  );
}
