import { describe, expect, it } from "vitest";
import { installLocalStorageFixture } from "../fixtures/local-storage";

describe("localStorage test fixture", () => {
  it("installs clean Web Storage when the DOM environment has no localStorage", () => {
    Object.defineProperty(window, "localStorage", { configurable: true, value: undefined });

    const storage = installLocalStorageFixture();

    expect(window.localStorage).toBe(storage);
    expect(storage.length).toBe(0);
    storage.setItem("plan-a", "member-a");
    expect(window.localStorage.getItem("plan-a")).toBe("member-a");
    expect(storage.key(0)).toBe("plan-a");
    storage.removeItem("plan-a");
    expect(storage.getItem("plan-a")).toBeNull();
    storage.setItem("plan-b", "member-b");
    storage.clear();
    expect(storage.length).toBe(0);
  });
});
