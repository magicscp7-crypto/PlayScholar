import type { ReactNode } from "react";
import { SaoCrossCancelIcon } from "../icons/SaoIcons";
import { playSaoCancel, playSaoConfirm } from "../sound";
import { SaoActionBtn, SaoOrbButton } from "./SaoPrimitives";

interface SaoSystemAlertProps {
  title: string;
  subtitle?: string;
  children: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  onConfirm?: () => void;
  onCancel: () => void;
  confirmDisabled?: boolean;
  hideConfirm?: boolean;
  extraFooter?: ReactNode;
}

export function SaoSystemAlert({
  title,
  subtitle,
  children,
  confirmLabel,
  cancelLabel,
  onConfirm,
  onCancel,
  confirmDisabled = false,
  hideConfirm = false,
  extraFooter,
}: SaoSystemAlertProps) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-md">
      <div className="sao-holo-panel sao-holo-panel--gold sao-animate-enter w-full max-w-lg">
        <span className="sao-corner sao-corner--tl" aria-hidden="true" />
        <span className="sao-corner sao-corner--tr" aria-hidden="true" />
        <span className="sao-corner sao-corner--bl" aria-hidden="true" />
        <span className="sao-corner sao-corner--br" aria-hidden="true" />
        <div className="sao-holo-surface">
          {/* Top Header with Intuitive Close Button on Top-Right */}
        <div
          className="flex items-start justify-between gap-3 border-b px-6 py-4"
          style={{ borderColor: "var(--sao-border)" }}
        >
          <div>
            <h2 className="text-base font-semibold tracking-tight" style={{ color: "var(--sao-text)" }}>
              {title}
            </h2>
            {subtitle && (
              <div className="mt-0.5 text-xs" style={{ color: "var(--sao-text-sub)" }}>
                {subtitle}
              </div>
            )}
          </div>
          <SaoOrbButton
            size={30}
            tone="cancel"
            onClick={() => {
              playSaoCancel();
              onCancel();
            }}
            aria-label="Close"
          >
            <SaoCrossCancelIcon className="h-3.5 w-3.5" />
          </SaoOrbButton>
        </div>

        {/* Body */}
        <div className="px-6 py-5 text-xs leading-relaxed" style={{ color: "var(--sao-text-sub)" }}>
          {children}
        </div>

        {/* Clean Semantic Footer */}
        <div
          className="flex flex-wrap items-center justify-between gap-3 border-t px-6 py-3.5"
          style={{
            borderColor: "var(--sao-border)",
            backgroundColor: "var(--sao-glass-elevated)",
          }}
        >
          <div className="text-xs" style={{ color: "var(--sao-text-muted)" }}>
            {extraFooter}
          </div>

          <div className="flex items-center gap-2">
            {!hideConfirm && onConfirm ? (
              <>
                {cancelLabel && (
                  <SaoActionBtn
                    size="sm"
                    onClick={() => {
                      playSaoCancel();
                      onCancel();
                    }}
                  >
                    {cancelLabel}
                  </SaoActionBtn>
                )}
                <SaoActionBtn
                  size="sm"
                  variant="primary"
                  disabled={confirmDisabled}
                  onClick={() => {
                    playSaoConfirm();
                    onConfirm();
                  }}
                >
                  {confirmLabel || "确认"}
                </SaoActionBtn>
              </>
            ) : (
              <SaoActionBtn
                size="sm"
                variant="primary"
                onClick={() => {
                  playSaoConfirm();
                  onCancel();
                }}
              >
                {cancelLabel || "完成"}
              </SaoActionBtn>
            )}
          </div>
        </div>
        </div>
      </div>
    </div>
  );
}
