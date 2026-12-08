import { z } from "zod";
import { readStoredPlan } from "../utils/plan-storage.ts";

export default eventHandler(async (event) => {
  const { id } = await getValidatedRouterParams(event, z.object({
    id: z.uuid(),
  }).parse);

  const plan = await readStoredPlan(id);

  if (!plan) {
    return Response.json({ error: "Plan not found" }, { status: 404 });
  }

  plan.revision ??= 0;

  if (getHeader(event, "accept") === "text/event-stream") {
    let isClosed = false;
    const eventStream = createEventStream(event);
    const denoEvent = event as typeof event & {
      runtime?: { deno?: { info?: { completed?: Promise<unknown> } } };
    };
    denoEvent.runtime?.deno?.info?.completed?.catch(error => console.warn("Deno plan stream request closed", error));

    const unsubscribe = subscribeToPlan(id, (update) => {
      if (isClosed)
        return;
      void eventStream.push(JSON.stringify(update)).catch((error) => {
        console.error("Failed to push update to event stream", error);
        void closeEventStream();
      });
    });

    async function closeEventStream() {
      if (isClosed)
        return;
      isClosed = true;
      unsubscribe();
      try {
        await eventStream.close();
      }
      catch (error) {
        console.warn("Failed to close plan event stream", error);
      }
    }

    eventStream.onClosed(() => {
      isClosed = true;
      unsubscribe();
    });

    let initialPlan = plan;
    try {
      const latestPlan = await readStoredPlan(id);
      if (latestPlan)
        initialPlan = latestPlan;
    }
    catch (error) {
      console.error("Failed to read latest plan for event stream", error);
    }

    eventStream.push(JSON.stringify({ blob: initialPlan.blob, revision: initialPlan.revision ?? 0 }));

    try {
      return await eventStream.send();
    }
    catch (error) {
      await closeEventStream();
      throw error;
    }
  }

  return plan;
});
