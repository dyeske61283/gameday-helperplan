import type { StoredPlan } from "../types/stored-plan.ts";
import env from "../../utils/env.ts";
import { STORAGE_PREFIX } from "../types/stored-plan.ts";

/**
 * Read and hydrate the canonical encrypted plan blob. Preserves the Deno KV
 * in-memory fallback used by the main plan API so feeds tolerate the same
 * transient storage errors.
 */
export async function readStoredPlan(planId: string): Promise<StoredPlan | null> {
  const storage = useStorage<StoredPlan>(STORAGE_PREFIX);
  let plan: StoredPlan | null = null;

  try {
    plan = await storage.getItem(planId);
  }
  catch (error) {
    if (!env.DENO_DEPLOYMENT_ID) {
      console.error("Storage getItem failed on memory", error);
      throw createError({ statusCode: 500, statusMessage: "Internal Server Error" });
    }
    console.error("Deno KV getItem failed, falling back to memory", error);
    plan = await useStorage<StoredPlan>().getItem(planId);
  }

  if (!plan)
    return null;
  if (!plan.chunkCount)
    return plan;

  const chunkStorage = useStorage<string>(STORAGE_PREFIX);
  const chunks = await Promise.all(
    Array.from({ length: plan.chunkCount }, (_, index) => chunkStorage.getItem(`${planId}:chunk:${index}`)),
  );
  if (chunks.includes(null)) {
    console.error("Stored plan is incomplete", { planId });
    throw createError({ statusCode: 500, statusMessage: "Stored plan is incomplete" });
  }
  plan.blob = chunks.join("");
  return plan;
}
