import { describe, expect, it } from "vitest";
import { decryptPlanBlob, encryptPlanBlob, PLAN_BLOB_FORMAT_PREFIX } from "./plan-crypto";

async function newKey(): Promise<string> {
  const key = await globalThis.crypto.subtle.generateKey({ name: "AES-GCM", length: 128 }, true, ["encrypt", "decrypt"]);
  return (await globalThis.crypto.subtle.exportKey("jwk", key)).k!;
}

describe("plan crypto", () => {
  it("round-trips a versioned blob", async () => {
    const key = await newKey();
    const blob = await encryptPlanBlob("{\"plan\":true}", key);

    expect(blob.startsWith(PLAN_BLOB_FORMAT_PREFIX)).toBe(true);
    await expect(decryptPlanBlob(blob, key)).resolves.toBe("{\"plan\":true}");
  });

  it("decrypts legacy zero-IV blobs", async () => {
    const key = "AAAAAAAAAAAAAAAAAAAAAA";

    await expect(decryptPlanBlob("eKq2qwfXwOvRErbLBNeD/xZCi7ExAoTOPyHWjlxxkA==", key)).resolves.toBe("{\"legacy\":true}");
  });
});
