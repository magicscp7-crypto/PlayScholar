export interface LearnJobState {
  running: boolean;
  busyMsg: string | null;
  batchProgress: { done: number; total: number } | null;
  errorMsg: string | null;
  notice: string | null;
  updatedAt: number;
}

type Listener = (state: LearnJobState) => void;

const listeners = new Set<Listener>();
let noticeTimer: ReturnType<typeof setTimeout> | null = null;
let abortRequested = false;

let state: LearnJobState = {
  running: false,
  busyMsg: null,
  batchProgress: null,
  errorMsg: null,
  notice: null,
  updatedAt: 0,
};

function emit(): void {
  const snapshot = state;
  for (const listener of listeners) {
    try {
      listener(snapshot);
    } catch {
      // ignore listener errors
    }
  }
}

export function getLearnJobState(): LearnJobState {
  return state;
}

export function subscribeLearnJob(listener: Listener): () => void {
  listeners.add(listener);
  listener(state);
  return () => {
    listeners.delete(listener);
  };
}

export function updateLearnJob(patch: Partial<Omit<LearnJobState, "updatedAt">>): void {
  state = {
    ...state,
    ...patch,
    updatedAt: Date.now(),
  };
  emit();
}

export function flashLearnJobNotice(msg: string, durationMs = 4000): void {
  if (noticeTimer !== null) {
    clearTimeout(noticeTimer);
    noticeTimer = null;
  }
  updateLearnJob({ notice: msg });
  noticeTimer = setTimeout(() => {
    noticeTimer = null;
    if (state.notice === msg) {
      updateLearnJob({ notice: null });
    }
  }, durationMs);
}

export function clearLearnJobError(): void {
  if (state.errorMsg !== null) {
    updateLearnJob({ errorMsg: null });
  }
}

export function requestLearnJobAbort(): void {
  abortRequested = true;
}

export function resetLearnJobAbort(): void {
  abortRequested = false;
}

export function isLearnJobAborted(): boolean {
  return abortRequested;
}

export function formatLearnJobError(err: unknown): string {
  if (err instanceof Error) {
    return err.message?.trim() || err.name || "Unknown error";
  }
  const str = String(err ?? "").trim();
  return str || "Unknown error";
}
