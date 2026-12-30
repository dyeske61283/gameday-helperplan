import { Storage } from "happy-dom";

/**
 * Install a fresh in-memory Web Storage as `localStorage` on both `window` and
 * `globalThis` so Nuxt workflow tests never depend on the DOM environment.
 */
export function installLocalStorageFixture() {
  const storage = new Storage();

  Object.defineProperty(window, "localStorage", {
    configurable: true,
    value: storage,
    writable: true,
  });
  if (globalThis !== window) {
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: storage,
      writable: true,
    });
  }

  return storage;
}
