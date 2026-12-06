import type { TourId } from "./tourTypes";

const TOUR_STORAGE_KEY = "playscholar_tours_done_v1";

const VALID_TOUR_IDS: ReadonlySet<string> = new Set<TourId>([
  "main",
  "learn",
  "decks",
  "audit",
  "settings",
]);

function readDoneList(): TourId[] {
  try {
    const raw = localStorage.getItem(TOUR_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is TourId => typeof item === "string" && VALID_TOUR_IDS.has(item),
    );
  } catch {
    return [];
  }
}

function writeDoneList(ids: TourId[]): void {
  try {
    localStorage.setItem(TOUR_STORAGE_KEY, JSON.stringify(ids));
  } catch {
    // Ignore storage errors
  }
}

export function isTourDone(id: TourId): boolean {
  return readDoneList().includes(id);
}

export function markTourDone(id: TourId): void {
  const current = readDoneList();
  if (!current.includes(id)) {
    writeDoneList([...current, id]);
  }
}

export function resetTours(): void {
  try {
    localStorage.removeItem(TOUR_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}
