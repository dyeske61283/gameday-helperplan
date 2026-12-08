import z from "zod";
import { generateMatchICal, generateMemberICal } from "../../../app/utils/ical-export.ts";
import { decryptPlan, isInsecureRequest, logFeedError, openFeedToken } from "../../utils/calendar-feeds.ts";
import { readStoredPlan } from "../../utils/plan-storage.ts";

export default defineEventHandler(async (event) => {
  setResponseHeaders(event, {
    "Cache-Control": "private, no-store",
    "Content-Type": "text/calendar; charset=utf-8",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
  });
  if (isInsecureRequest(getRequestProtocol(event, { xForwardedProto: true }), import.meta.dev)) {
    throw createError({ statusCode: 400, statusMessage: "HTTPS is required" });
  }
  const { token } = await getValidatedRouterParams(event, z.object({ token: z.string().min(1) }).parse);
  const secret = useRuntimeConfig(event).calendarFeedSecret;
  const payload = await openFeedToken(token, secret);
  if (!payload)
    throw createError({ statusCode: 404, statusMessage: "Calendar feed not found" });

  const storedPlan = await readStoredPlan(payload.planId);
  if (!storedPlan)
    throw createError({ statusCode: 404, statusMessage: "Calendar feed not found" });

  const plan = await decryptPlan(storedPlan.blob, payload.planKey).catch((error) => {
    logFeedError("Calendar feed plan decryption failed", error);
    return null;
  });
  if (!plan || plan.id !== payload.planId) {
    logFeedError("Calendar feed plan mismatch", new Error("Stored plan does not match the feed token"));
    throw createError({ statusCode: 404, statusMessage: "Calendar feed not found" });
  }

  return payload.scope === "matches"
    ? generateMatchICal(plan)
    : generateMemberICal(plan, payload.memberId);
});
