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

  return (
    <section className="grid grid-cols-1 gap-6 lg:grid-cols-2">
      {/* 180-day Study Activity Heatmap */}
      <div className="ps-surface-card space-y-3 p-4">
        <div className="flex items-center justify-between text-xs">
          <span className="font-medium">
            {t("analytics.heatmapTitle")}
          </span>
          <span className="font-mono text-[11px] tabular-nums" style={{ color: "var(--ps-text-muted)" }}>
            {t("analytics.reviewsCount", {
              count: data.heatmap.reduce((acc, d) => acc + d.count, 0),
            })}
          </span>
        </div>
        <div className="grid grid-cols-[repeat(26,minmax(0,1fr))] gap-1">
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
      </div>

      {/* 14-day Upcoming Due Load Forecast */}
      <div className="ps-surface-card space-y-3 p-4">
        <div className="flex items-center justify-between text-xs">
          <span className="font-medium">
            {t("analytics.forecastTitle")}
          </span>
          <span className="font-mono text-[11px] tabular-nums" style={{ color: "var(--ps-text-muted)" }}>
            {t("analytics.upcomingCount", {
              count: data.dueForecast.reduce((acc, d) => acc + d.count, 0),
            })}
          </span>
        </div>
        <div className="flex h-24 items-end gap-1.5 pt-2">
          {data.dueForecast.map((pt, idx) => {
            const hPct = pt.count === 0 ? 4 : Math.max(12, Math.round((pt.count / maxForecast) * 100));
            return (
              <div key={pt.date} className="flex flex-1 flex-col items-center gap-1">
                <div className="flex h-16 w-full items-end">
                  <div
                    title={`${pt.date}: ${pt.count}`}
                    className="w-full rounded-t-sm transition-all"
                    style={{
                      height: `${hPct}%`,
                      backgroundColor:
                        idx === 0
                          ? "var(--ps-accent)"
                          : pt.count > 0
                            ? "color-mix(in srgb, var(--ps-accent) 55%, var(--ps-raised))"
                            : "var(--ps-raised)",
                    }}
                  />
                </div>
                <span className="font-mono text-[9px]" style={{ color: "var(--ps-text-muted)" }}>
                  {idx % 2 === 0 ? pt.date.slice(3) : ""}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
