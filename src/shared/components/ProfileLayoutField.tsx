import { useTranslation } from "react-i18next";
import { OVERLAY_THEME_PRESETS, type OverlayThemeId } from "../ipc/overlay";
import type { GameProfileRecord } from "../types";

export function ProfileLayoutField({
  profile,
  globalLayout,
  onChange,
  sao = false,
}: {
  profile: GameProfileRecord;
  globalLayout: OverlayThemeId;
  onChange: (profile: GameProfileRecord) => void;
  sao?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div
      className="min-w-0 space-y-1.5 text-[11px]"
      style={{
        color: sao ? "var(--sao-text-sub)" : "var(--ps-text-secondary)",
      }}
    >
      <label className="block">
        {t("profilesPage.layoutLabel")}
        <select
          className="mt-1 block w-full rounded-lg border px-2 py-1.5 text-xs"
          style={{
            color: sao ? "var(--sao-text)" : "var(--ps-text)",
            borderColor: sao
              ? "var(--sao-border)"
              : "var(--ps-hairline-strong)",
            backgroundColor: "var(--ps-raised)",
          }}
          value={profile.overlayLayout ?? ""}
          onChange={(e) =>
            onChange({
              ...profile,
              overlayLayout: (e.target.value as OverlayThemeId) || null,
            })
          }
        >
          <option value="">
            {t("profilesPage.followLayout")} ·{" "}
            {t(`overlayConfig.presets.${globalLayout}.name`)}
          </option>
          {OVERLAY_THEME_PRESETS.map(({ id, widthPx }) => (
            <option key={id} value={id}>
              {t(`overlayConfig.presets.${id}.name`)} · {widthPx}px
            </option>
          ))}
        </select>
      </label>
      <label className="flex items-center gap-1.5">
        <input
          type="checkbox"
          checked={profile.allowCollapse ?? profile.archetype === "turn_based"}
          onChange={(e) =>
            onChange({ ...profile, allowCollapse: e.target.checked })
          }
        />
        {t("profilesPage.allowCollapse")}
      </label>
    </div>
  );
}

export function LayoutScope({
  override,
}: {
  override?: OverlayThemeId | null;
}) {
  const { t } = useTranslation();
  return override ? (
    <p className="text-xs leading-relaxed">
      {t("profilesPage.overrideNote", {
        layout: t(`overlayConfig.presets.${override}.name`),
      })}
    </p>
  ) : null;
}
