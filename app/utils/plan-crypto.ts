/**
 * Browser- and Node-portable helpers for the encrypted plan blob format.
 * Keep this module free of Nuxt, Vue, and Node-specific imports.
 */
export const PLAN_BLOB_FORMAT_PREFIX = "v1.";

const IV_LENGTH = 12;

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return globalThis.btoa(binary);
}

function base64ToBytes(value: string): Uint8Array {
  const binary = globalThis.atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++)
    bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function importPlanKey(k: string): Promise<CryptoKey> {
  return globalThis.crypto.subtle.importKey(
    "jwk",
    {
      k,
      alg: "A128GCM",
      ext: true,
      key_ops: ["encrypt", "decrypt"],
      kty: "oct",
    },
    { name: "AES-GCM", length: 128 },
    false,
    ["encrypt", "decrypt"],
  );
}

/** Encrypt a UTF-8 string into the versioned base64 blob format. */
export async function encryptPlanBlob(data: string, k: string): Promise<string> {
  const key = await importPlanKey(k);
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(IV_LENGTH));
  const encrypted = await globalThis.crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(data),
  );

  const payload = new Uint8Array(iv.length + encrypted.byteLength);
  payload.set(iv);
  payload.set(new Uint8Array(encrypted), iv.length);

  return `${PLAN_BLOB_FORMAT_PREFIX}${bytesToBase64(payload)}`;
}

/** Decrypt a versioned or legacy (zero-IV) plan blob into a UTF-8 string. */
export async function decryptPlanBlob(blob: string, k: string): Promise<string> {
  const isVersioned = blob.startsWith(PLAN_BLOB_FORMAT_PREFIX);
  const bytes = base64ToBytes(isVersioned ? blob.slice(PLAN_BLOB_FORMAT_PREFIX.length) : blob);
  const key = await importPlanKey(k);
  const iv = isVersioned ? bytes.slice(0, IV_LENGTH) : new Uint8Array(IV_LENGTH);
  const ciphertext = new Uint8Array(isVersioned ? bytes.slice(IV_LENGTH) : bytes).buffer as ArrayBuffer;

  const decrypted = await globalThis.crypto.subtle.decrypt(
    { name: "AES-GCM", iv },
    key,
    ciphertext,
  );

  return new TextDecoder().decode(new Uint8Array(decrypted));
}
