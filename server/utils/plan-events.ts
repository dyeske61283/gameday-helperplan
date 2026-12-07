type PlanUpdate = { blob: string; revision: number };
type PlanUpdateListener = (update: PlanUpdate) => void;

const listeners = new Map<string, Set<PlanUpdateListener>>();

export function subscribeToPlan(planId: string, listener: PlanUpdateListener) {
  const planListeners = listeners.get(planId) ?? new Set<PlanUpdateListener>();
  planListeners.add(listener);
  listeners.set(planId, planListeners);

  return () => {
    planListeners.delete(listener);
    if (!planListeners.size)
      listeners.delete(planId);
  };
}

// ponytail: process-local fan-out. Use Deno KV watch if SSE must cross server instances.
export function publishPlanUpdate(planId: string, update: PlanUpdate) {
  for (const listener of listeners.get(planId) ?? []) {
    try {
      listener(update);
    }
    catch (error) {
      console.error("Failed to publish plan update", error);
    }
  }
}
