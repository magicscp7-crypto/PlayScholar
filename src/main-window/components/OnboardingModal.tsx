import { useState } from "react";
import { useTranslation } from "react-i18next";
import { BookOpen, Eye, Gamepad2, Headphones, ShieldCheck, X } from "lucide-react";

const ONBOARDING_KEY = "playscholar_onboarding_done_v1";

export function shouldShowOnboarding(): boolean {
  try {
    return localStorage.getItem(ONBOARDING_KEY) !== "1";
  } catch {
    return false;
  }
}

export function markOnboardingDone(): void {
  try {
    localStorage.setItem(ONBOARDING_KEY, "1");
  } catch {
    // Ignore storage errors
  }
}

interface OnboardingModalProps {
  onClose: () => void;
  onLaunchOverlay: () => void;
}

export function OnboardingModal({ onClose, onLaunchOverlay }: OnboardingModalProps) {
  const { t } = useTranslation();
  const [step, setStep] = useState(0);

  const steps = [
    {
      icon: ShieldCheck,
      title: t("onboarding.step1Title"),
      body: t("onboarding.step1Body"),
    },
    {
      icon: Gamepad2,
      title: t("onboarding.step2Title"),
      body: t("onboarding.step2Body"),
    },
    {
      icon: Headphones,
      title: t("onboarding.step3Title"),
      body: t("onboarding.step3Body"),
    },
  ];

  const current = steps[step];
  const Icon = current.icon;

  const finish = (launch: boolean) => {
    markOnboardingDone();
    onClose();
    if (launch) onLaunchOverlay();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm">
      <div
        className="w-full max-w-lg rounded-2xl border p-6 shadow-2xl"
        style={{
          backgroundColor: "var(--ps-card)",
          borderColor: "var(--ps-hairline-strong)",
          color: "var(--ps-text)",
        }}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div
              className="flex h-9 w-9 items-center justify-center rounded-xl"
              style={{
                backgroundColor: "var(--ps-accent-soft)",
                color: "var(--ps-accent)",
              }}
            >
              <Icon className="h-5 w-5" />
            </div>
            <div>
              <div
                className="text-[11px] font-medium uppercase tracking-wider"
                style={{ color: "var(--ps-accent)" }}
              >
                PlayScholar V1.0 · {step + 1} / {steps.length}
              </div>
              <h2
                className="text-base font-semibold"
                style={{ color: "var(--ps-text)" }}
              >
                {current.title}
              </h2>
            </div>
          </div>
          <button
            onClick={() => finish(false)}
            aria-label={t("onboarding.close")}
            className="rounded-lg p-1 text-[var(--ps-text-muted)] transition hover:bg-[var(--ps-raised)] hover:text-[var(--ps-text)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p
          className="mt-4 text-sm leading-relaxed"
          style={{ color: "var(--ps-text-secondary)" }}
        >
          {current.body}
        </p>

        <div className="mt-6 flex items-center justify-between">
          <div className="flex items-center gap-1.5">
            {steps.map((_, i) => (
              <span
                key={i}
                className={`h-1.5 rounded-full transition-all ${
                  i === step ? "w-6" : "w-1.5"
                }`}
                style={{
                  backgroundColor:
                    i === step ? "var(--ps-accent)" : "var(--ps-hairline-strong)",
                }}
              />
            ))}
          </div>
          <div className="flex items-center gap-2">
            {step > 0 && (
              <button
                onClick={() => setStep((s) => s - 1)}
                className="ps-btn-secondary rounded-lg px-3 py-1.5 text-xs"
              >
                {t("onboarding.back")}
              </button>
            )}
            {step < steps.length - 1 ? (
              <button
                onClick={() => setStep((s) => s + 1)}
                className="ps-btn-primary flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium"
              >
                <BookOpen className="h-3.5 w-3.5" />
                <span>{t("onboarding.next")}</span>
              </button>
            ) : (
              <>
                <button
                  onClick={() => finish(false)}
                  className="ps-btn-secondary rounded-lg px-3 py-1.5 text-xs"
                >
                  {t("onboarding.openWorkspace")}
                </button>
                <button
                  onClick={() => finish(true)}
                  className="ps-btn-primary flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-medium"
                >
                  <Eye className="h-3.5 w-3.5" />
                  <span>{t("onboarding.launchOverlay")}</span>
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
