import { describe, expect, it } from "vitest";
import {
  clearLearnJobError,
  formatLearnJobError,
  getLearnJobState,
  isLearnJobAborted,
  requestLearnJobAbort,
  resetLearnJobAbort,
  subscribeLearnJob,
  updateLearnJob,
} from "./learnJobStore";

describe("learnJobStore", () => {
  it("persists running progress and error messages across subscriber unmount/remount", () => {
    const snapshots: Array<string | null> = [];
    const unsub1 = subscribeLearnJob((s) => snapshots.push(s.errorMsg));

    updateLearnJob({
      running: true,
      busyMsg: "第 1/3 批 · 正在打包生成 4 节微课...",
      batchProgress: { done: 4, total: 12 },
      errorMsg: null,
    });

    // Simulate switching away from SaoLearnPage (component unmounts)
    unsub1();

    // Background async task fails while page is unmounted
    updateLearnJob({
      running: false,
      busyMsg: null,
      batchProgress: null,
      errorMsg: "已保存 4/12 节，第 2/3 批失败：HTTP 502 Bad Gateway",
    });

    // Simulate returning to SaoLearnPage (new component mounts & subscribes)
    let remountedError: string | null = null;
    const unsub2 = subscribeLearnJob((s) => {
      remountedError = s.errorMsg;
    });
    expect(remountedError).toBe("已保存 4/12 节，第 2/3 批失败：HTTP 502 Bad Gateway");
    expect(getLearnJobState().running).toBe(false);

    clearLearnJobError();
    expect(remountedError).toBeNull();
    unsub2();
  });

  it("tracks abort flag and formats unknown error values safely", () => {
    resetLearnJobAbort();
    expect(isLearnJobAborted()).toBe(false);
    requestLearnJobAbort();
    expect(isLearnJobAborted()).toBe(true);
    resetLearnJobAbort();
    expect(isLearnJobAborted()).toBe(false);

    expect(formatLearnJobError(new Error("timeout"))).toBe("timeout");
    expect(formatLearnJobError("raw string error")).toBe("raw string error");
    expect(formatLearnJobError("")).toBe("Unknown error");
  });
});
