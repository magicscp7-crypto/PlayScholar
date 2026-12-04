import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { getStudyAnalytics, type StudyAnalyticsPayload } from "../../shared/ipc/db";

interface StudyAnalyticsPanelProps {
  deckId?: string;
  refreshNonce: number;
}

export function StudyAnalyticsPanel({ deckId, refreshNonce }: StudyAnalyticsPanelProps) {
  const { t } = useTranslation();
  const [data, setData] = useState<StudyAnalyticsPayload>({ heatmap: [], dueForecast: [] });

  useEffect(() => {
    let cancelled = false;
    void getStudyAnalytics(deckId).then((res) => {
      if (!cancelled) setData(res);
    });
    return () => {
      cancelled = true;
    };
  }, [deckId, refreshNonce]);

  const [view, setView] = useState<"heatmap" | "forecast">("heatmap");

  const maxHeat = useMemo(
    () => Math.max(1, ...data.heatmap.map((d) => d.count)),
    [data.heatmap],
  );
  const maxForecast = useMemo(
    () => Math.max(1, ...data.dueForecast.map((d) => d.count)),
    [data.dueForecast],
  );

  if (data.heatmap.length === 0 && data.dueForecast.length === 0) {
    return null;
  }

  const totalHeatReviews = data.heatmap.reduce((acc, d) => acc + d.count, 0);
  const totalUpcomingDue = data.dueForecast.reduce((acc, d) => acc + d.count, 0);

  return (
    <section className="ps-surface-card p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setView("heatmap")}
            className="rounded-md px-2.5 py-1 text-xs transition-colors"
            style={{
              backgroundColor: view === "heatmap" ? "var(--ps-raised)" : "transparent",
              color: view === "heatmap" ? "var(--ps-text)" : "var(--ps-text-muted)",
              fontWeight: view === "heatmap" ? 500 : 400,
            }}
          >
            {t("analytics.heatmapTitle")}
          </button>
          {data.dueForecast.length > 0 && (
            <button
              type="button"
              onClick={() => setView("forecast")}
              className="rounded-md px-2.5 py-1 text-xs transition-colors"
              style={{
                backgroundColor: view === "forecast" ? "var(--ps-raised)" : "transparent",
                color: view === "forecast" ? "var(--ps-text)" : "var(--ps-text-muted)",
                fontWeight: view === "forecast" ? 500 : 400,
              }}
            >
              {t("analytics.forecastTitle")}
            </button>
          )}
        </div>

        <div className="flex items-center gap-3">
          <span
            className="font-mono text-[11px] tabular-nums"
            style={{ color: "var(--ps-text-muted)" }}
          >
            {view === "heatmap"
              ? t("analytics.reviewsCount", { count: totalHeatReviews })
              : t("analytics.upcomingCount", { count: totalUpcomingDue })}
          </span>
          {view === "heatmap" && (
            <div
              className="hidden items-center gap-1 text-[10px] sm:flex"
              style={{ color: "var(--ps-text-muted)" }}
            >
              <span>{t("analytics.less")}</span>
              {[
                "var(--ps-raised)",
                "color-mix(in srgb, var(--ps-accent) 25%, var(--ps-raised))",
                "color-mix(in srgb, var(--ps-accent) 50%, var(--ps-raised))",
                "color-mix(in srgb, var(--ps-accent) 75%, var(--ps-raised))",
                "var(--ps-accent)",
              ].map((bg, idx) => (
                <span
                  key={idx}
                  className="inline-block h-2.5 w-2.5 rounded-[2px]"
                  style={{ backgroundColor: bg }}
                />
              ))}
              <span>{t("analytics.more")}</span>
            </div>
          )}
        </div>
      </div>

      {view === "heatmap" ? (
        <div className="mt-3.5 grid grid-cols-[repeat(26,minmax(0,1fr))] gap-1">
          {data.heatmap.slice(-182).map((pt) => {
            const ratio = pt.count / maxHeat;
            const bg =
              pt.count === 0
                ? "var(--ps-raised)"
                : ratio < 0.25
                  ? "color-mix(in srgb, var(--ps-accent) 25%, var(--ps-raised))"
                  : ratio < 0.5
                    ? "color-mix(in srgb, var(--ps-accent) 50%, var(--ps-raised))"
                    : ratio < 0.75
                      ? "color-mix(in srgb, var(--ps-accent) 75%, var(--ps-raised))"
                      : "var(--ps-accent)";
            return (
              <div
                key={pt.date}
                title={`${pt.date}: ${pt.count}`}
                className="aspect-square rounded-[2px]"
                style={{ backgroundColor: bg }}
              />
            );
          })}
        </div>
      ) : (
        <div className="mt-3.5 flex h-24 items-end gap-1.5 pt-2">
          {data.dueForecast.map((pt, idx) => {
            const hPct =
              pt.count === 0 ? 4 : Math.max(12, Math.round((pt.count / maxForecast) * 100));
            return (
              <div key={pt.date} className="flex flex-1 flex-col items-center gap-1">
                <div className="flex h-16 w-full items-end">
                  <div
                    title={`${pt.date}: ${pt.count}`}
                    className="w-full rounded-t-[3px] transition-all"
                    style={{
                      height: `${hPct}%`,
                      backgroundColor:
                        idx === 0
                          ? "var(--ps-accent)"
                          : pt.count > 0
                            ? "color-mix(in srgb, var(--ps-accent) 42%, var(--ps-raised))"
                            : "var(--ps-raised)",
                    }}
                  />
                </div>
                <span className="font-mono text-[10px] tabular-nums" style={{ color: "var(--ps-text-muted)" }}>
                  {idx % 2 === 0 ? pt.date.slice(3) : ""}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
