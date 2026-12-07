import { describe, expect, it, vi } from "vitest";
import { publishPlanUpdate, subscribeToPlan } from "../../server/utils/plan-events";

describe("plan update events", () => {
  it("delivers updates only to the matching plan until unsubscribed", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeToPlan("plan-a", listener);

    publishPlanUpdate("plan-b", { blob: "other", revision: 1 });
    expect(listener).not.toHaveBeenCalled();

    publishPlanUpdate("plan-a", { blob: "blob", revision: 7 });
    expect(listener).toHaveBeenCalledWith({ blob: "blob", revision: 7 });

    unsubscribe();
    publishPlanUpdate("plan-a", { blob: "again", revision: 8 });
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("keeps publishing when a listener throws", () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    const badListener = vi.fn(() => {
      throw new Error("listener failed");
    });
    const goodListener = vi.fn();
    const unsubscribeBad = subscribeToPlan("plan-c", badListener);
    const unsubscribeGood = subscribeToPlan("plan-c", goodListener);

    try {
      publishPlanUpdate("plan-c", { blob: "blob", revision: 1 });

      expect(goodListener).toHaveBeenCalledWith({ blob: "blob", revision: 1 });
      expect(consoleError).toHaveBeenCalled();
    }
    finally {
      unsubscribeBad();
      unsubscribeGood();
      consoleError.mockRestore();
    }
  });
});
