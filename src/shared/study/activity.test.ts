import { describe, it, expect, vi, afterEach } from "vitest";
import { Stopwatch, elapsed, activeReadingEnd } from "./activity";

describe("study activity timing", () => {
  afterEach(() => vi.restoreAllMocks());
  it("ignores hidden time and interrupted ticks and reuses the submission id", () => {
    let now = 100_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    vi.spyOn(performance, "now").mockImplementation(() => now);
    const clock = new Stopwatch();
    clock.start();
    now += 700;
    clock.stop();
    now += 30_000;
    clock.start();
    now += 500;
    clock.tick();
    now += 60_000;
    clock.tick();
    now += 250;
    const trace = clock.sample("q", "review", false);
    expect(trace.spans).toEqual([
      [100000, 100700],
      [130700, 131200],
      [191200, 191450],
    ]);
    expect(trace.id).toBe(clock.sample("q", "review").id);
    expect(elapsed(trace)).toBe(1450);
    expect(elapsed({ ...trace, spans: [[0, 160000]] })).toBe(120000);
    expect(new Stopwatch().id).not.toBe(trace.id);
  });
  it("ends reading at two minutes of inactivity even with delayed events", () => {
    expect(activeReadingEnd(155000, 30000)).toBe(150000);
    expect(activeReadingEnd(140000, 30000)).toBe(140000);
  });
});
