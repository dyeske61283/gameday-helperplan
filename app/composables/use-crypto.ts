import { decryptPlanBlob, encryptPlanBlob } from "../utils/plan-crypto";

/**
 * Composable for client-side encryption using the Web Crypto API.
 * Inspired by Excalidraw's end-to-end encryption.
 * @see https://plus.excalidraw.com/blog/end-to-end-encryption
 */
export function useEncryption() {
  /**
   * Generates a 128-bit AES-GCM key and returns its JWK 'k' parameter.
   * This 'k' value is base64url encoded and safe to use in URL fragments.
   */
  const generateKey = async (): Promise<string> => {
    if (import.meta.server)
      return "";

    const key = await globalThis.crypto.subtle.generateKey(
      { name: "AES-GCM", length: 128 },
      true,
      ["encrypt", "decrypt"],
    );

    const jwk = await globalThis.crypto.subtle.exportKey("jwk", key);
    return jwk.k!;
  };

  /**
   * Encrypts a string using a JWK key string.
   * Returns a versioned base64 payload containing the IV and encrypted data.
   */
  const encryptData = async (data: string, k: string): Promise<string> => {
    if (import.meta.server) {
      throw new Error("Encryption is only available on the client side");
    }

    return encryptPlanBlob(data, k);
  };

  return {
    generateKey,
    encryptData,
  };
}

/**
 * Composable for client-side decryption using the Web Crypto API.
 */
export function useDecryption() {
  /**
   * Decrypts a Blob using a JWK key string.
   * Returns the decrypted data as a string.
   */
  const decryptBlob = async (blob: string, k: string): Promise<string> => {
    if (import.meta.server) {
      throw new Error("Decryption is only available on the client side");
    }

    return decryptPlanBlob(blob, k);
  };

  return {
    decryptBlob,
  };
}
