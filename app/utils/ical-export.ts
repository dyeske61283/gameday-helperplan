import type { Match, SeasonPlan } from "./plan-types";

export type ICalEvent = {
  uid?: string;
  status?: "CANCELLED";
  title: string;
  description?: string;
  location?: string;
  startDate: Date;
  endDate: Date;
  floating?: boolean;
};

const MATCH_DURATION_MS = 90 * 60 * 1000;
const LINE_FOLD_OCTETS = 75;
const CONTINUATION_PREFIX = " ";

function formatDateToICS(date: Date, floating = false): string {
  const value = date.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  return floating ? value.replace(/Z$/, "") : value;
}

/**
 * Escapes characters per RFC 5545 section 3.3.11.
 * Newlines must be encoded as literal \n; other C0 controls are dropped so
 * plan text cannot start a new content line.
 */
function escapeICSText(text: string): string {
  return text
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|[\r\n]/g, "\\n")
    .replace(/\p{Cc}/gu, "");
}

/** Fold a content line to at most 75 octets per RFC 5545 section 3.1. */
function foldICSLine(line: string): string {
  const encoder = new TextEncoder();
  if (encoder.encode(line).length <= LINE_FOLD_OCTETS)
    return line;

  const parts: string[] = [];
  let current = "";
  let currentOctets = 0;
  let limit = LINE_FOLD_OCTETS;

  for (const character of line) {
    const characterOctets = encoder.encode(character).length;
    if (currentOctets + characterOctets > limit) {
      parts.push(current);
      current = "";
      currentOctets = 0;
      limit = LINE_FOLD_OCTETS - CONTINUATION_PREFIX.length;
    }
    current += character;
    currentOctets += characterOctets;
  }
  parts.push(current);
  return parts.join(`\r\n${CONTINUATION_PREFIX}`);
}

export function generateICS(events: ICalEvent[]): string {
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Gameday Helperplan//EN",
    "CALSCALE:GREGORIAN",
  ];
  const dtstamp = formatDateToICS(new Date());

  for (const event of events) {
    if (!Number.isFinite(event.startDate.getTime()) || !Number.isFinite(event.endDate.getTime()))
      continue;
    const start = formatDateToICS(new Date(event.startDate), event.floating);
    const end = formatDateToICS(new Date(event.endDate), event.floating);
    const uid = event.uid || `duty-${start}-${Math.random().toString(36).substring(2, 9)}@gameday-helperplan`;

    lines.push(
      "BEGIN:VEVENT",
      `UID:${escapeICSText(uid)}`,
      `DTSTAMP:${dtstamp}`,
      `DTSTART:${start}`,
      `DTEND:${end}`,
      `SUMMARY:${escapeICSText(event.title)}`,
    );

    if (event.status)
      lines.push(`STATUS:${event.status}`);

    if (event.location) {
      lines.push(`LOCATION:${escapeICSText(event.location)}`);
    }

    if (event.description) {
      lines.push(`DESCRIPTION:${escapeICSText(event.description)}`);
    }

    lines.push("END:VEVENT");
  }

  lines.push("END:VCALENDAR");
  return lines.map(foldICSLine).join("\r\n");
}

function matchContext(plan: SeasonPlan, match: Match) {
  const homeTeam = plan.teams[match.homeTeamId]?.name || match.homeTeamId;
  const gameday = Object.values(plan.gamedays).find(day => day.matchIds.includes(match.id));
  const location = plan.config.locations.find(loc => loc.id === gameday?.locationId);
  return { homeTeam, location };
}

export function generateMatchICal(plan: SeasonPlan): string {
  return generateICS(Object.values(plan.matches).map((match) => {
    const { homeTeam, location } = matchContext(plan, match);

    return {
      uid: `match-${match.id}@gameday-helperplan`,
      title: `${homeTeam} vs ${match.awayTeamName}`,
      location: location?.name,
      startDate: match.time,
      endDate: new Date(match.time.getTime() + MATCH_DURATION_MS),
    };
  }));
}

export function generateMemberICal(plan: SeasonPlan, memberId: string, shareUrl?: string): string {
  const member = plan.members[memberId];
  if (!member)
    return generateICS([]);

  const events: ICalEvent[] = [];

  // 1. Look through match-specific slots
  for (const match of Object.values(plan.matches)) {
    const assignedSlots = (match.slots || []).filter(s => s.assignedMemberId === memberId);
    if (assignedSlots.length === 0)
      continue;

    const matchTime = new Date(match.time);
    const endTime = new Date(matchTime.getTime() + MATCH_DURATION_MS);
    const { homeTeam, location } = matchContext(plan, match);

    for (const slot of assignedSlots) {
      const role = plan.config.roles.find(r => r.id === slot.roleId);
      const roleName = role?.name || slot.roleId;

      events.push({
        uid: `duty-${memberId}-${match.id}-${slot.id}@gameday-helperplan`,
        title: `Duty: ${roleName} (${homeTeam} vs ${match.awayTeamName})`,
        location: location?.name || "Home Turf",
        description: `Helper Duty for ${roleName}\nMatch: ${homeTeam} vs ${match.awayTeamName}${shareUrl ? `\nPlan Link: ${shareUrl}` : ""}`,
        startDate: matchTime,
        endDate: endTime,
        ...(slot.assignmentStatus === "CANCELLED" ? { status: "CANCELLED" as const } : {}),
      });
    }
  }

  // 2. Look through gameday-level slots (e.g. Hall Opening, Catering)
  for (const gameday of Object.values(plan.gamedays)) {
    if (!gameday.slots)
      continue;
    const assignedSlots = gameday.slots.filter(s => s.assignedMemberId === memberId);
    if (assignedSlots.length === 0)
      continue;

    const location = plan.config.locations.find(loc => loc.id === gameday.locationId);
    const dateStr = gameday.date;
    const openingTime = gameday.openingTime || "09:00";
    const closingTime = gameday.closingTime || "18:00";

    // Stored times are HH:MM or HH:MM:SS; both are valid after the date.
    const startTime = new Date(`${dateStr}T${openingTime}Z`);
    const endTime = new Date(`${dateStr}T${closingTime}Z`);

    for (const slot of assignedSlots) {
      const role = plan.config.roles.find(r => r.id === slot.roleId);
      const roleName = role?.name || slot.roleId;

      if (!Number.isFinite(startTime.getTime()) || !Number.isFinite(endTime.getTime()))
        continue;

      events.push({
        uid: `duty-${memberId}-gd-${gameday.id}-${slot.id}@gameday-helperplan`,
        title: `Duty: ${roleName} (Gameday ${dateStr})`,
        location: location?.name || "Home Turf",
        description: `Gameday Duty for ${roleName}\nDate: ${dateStr}${shareUrl ? `\nPlan Link: ${shareUrl}` : ""}`,
        startDate: startTime,
        endDate: endTime,
        floating: true,
        ...(slot.assignmentStatus === "CANCELLED" ? { status: "CANCELLED" as const } : {}),
      });
    }
  }

  return generateICS(events);
}
