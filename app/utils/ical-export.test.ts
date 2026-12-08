import type { SeasonPlan } from "./plan-types";
import { describe, expect, it } from "vitest";
import examplePlan from "../../test/fixtures/plan-2025-2026.json";
import { generateICS, generateMatchICal, generateMemberICal } from "./ical-export";
import { CURRENT_SCHEMA_VERSION, parseSeasonPlan } from "./plan-types";

const unfold = (ics: string) => ics.replace(/\r\n /g, "");

function gamedayPlan(openingTime: string, closingTime: string): SeasonPlan {
  return {
    id: "test-plan",
    schemaVersion: CURRENT_SCHEMA_VERSION,
    rev: 1,
    season: "2025/2026",
    club: { id: "c1", name: "TSV Muster", contactEmail: "", homepage: "", lastUpdated: new Date() },
    lastUpdated: new Date(),
    skills: {},
    teams: {},
    config: {
      roles: [{ id: "hall_open", name: "Hall Opening & Setup", scope: "gameday" }],
      locations: [{ id: "loc1", name: "Sportarena Süd" }],
    },
    members: {
      m1: { id: "m1", name: "Erika Muster", teamIds: [], skillIds: [], isManual: true, updatedAt: new Date() },
    },
    matches: {},
    gamedays: {
      gd1: {
        id: "gd1",
        date: "2026-11-15",
        locationId: "loc1",
        matchIds: [],
        openingTime,
        closingTime,
        slots: [
          { id: "slot_gd1", roleId: "hall_open", assignedMemberId: "m1", assignmentStatus: "ASSIGNED", updatedAt: new Date() },
        ],
        updatedAt: new Date(),
      },
    },
  };
}

describe("iCal Calendar Export", () => {
  it("exports every plan match with stable IDs and no assignments", () => {
    const plan = structuredClone(parseSeasonPlan(examplePlan));
    const firstMatch = Object.values(plan.matches)[0]!;
    firstMatch.slots[0]!.assignedMemberId = Object.keys(plan.members)[0]!;
    const ics = generateMatchICal(plan);

    expect((ics.match(/BEGIN:VEVENT/g) ?? []).length).toBe(Object.keys(plan.matches).length);
    expect(unfold(ics)).toContain(`UID:match-${firstMatch.id}@gameday-helperplan`);
    expect(ics).toContain("DTSTART:20250921T180000Z");
    expect(ics).not.toContain("Duty:");
    expect(ics).not.toContain("member-");
  });

  it("marks only the cancelled duty slot as cancelled", () => {
    const plan = parseSeasonPlan(structuredClone(examplePlan));
    const memberId = "member-manual-fynn-hohn";
    const match = Object.values(plan.matches).find(match => match.slots.filter(slot => slot.assignedMemberId === memberId).length > 1)!;
    const [cancelledSlot, keptSlot] = match.slots.filter(slot => slot.assignedMemberId === memberId);
    cancelledSlot!.assignmentStatus = "CANCELLED";
    const events = unfold(generateMemberICal(plan, memberId)).split("BEGIN:VEVENT\r\n").slice(1);
    const cancelledEvent = events.find(event => event.includes(`UID:duty-${memberId}-${match.id}-${cancelledSlot!.id}@gameday-helperplan`));
    const keptEvent = events.find(event => event.includes(`UID:duty-${memberId}-${match.id}-${keptSlot!.id}@gameday-helperplan`));

    expect(cancelledEvent).toContain("STATUS:CANCELLED");
    expect(keptEvent).toBeDefined();
    expect(keptEvent).not.toContain("STATUS:CANCELLED");
  });

  it("should generate a valid empty VCALENDAR", () => {
    const ics = generateICS([]);
    expect(ics).toContain("BEGIN:VCALENDAR");
    expect(ics).toContain("VERSION:2.0");
    expect(ics).toContain("PRODID:-//Gameday Helperplan//EN");
    expect(ics).toContain("END:VCALENDAR");
  });

  it("should generate member duty calendar events from fixture", () => {
    const plan = examplePlan as unknown as SeasonPlan;
    const memberWithDuty = Object.values(plan.members).find((m) => {
      return Object.values(plan.matches).some(match =>
        match.slots?.some(slot => slot.assignedMemberId === m.id),
      );
    });

    expect(memberWithDuty).toBeDefined();

    if (memberWithDuty) {
      const shareUrl = "https://example.com/setup#key=abcdefghijklmnopqrstuv";
      const ics = generateMemberICal(plan, memberWithDuty.id, shareUrl);

      expect(ics).toContain("BEGIN:VCALENDAR");
      expect(ics).toContain("BEGIN:VEVENT");
      expect(ics).toContain("SUMMARY:Duty:");
      expect(unfold(ics)).toContain(`UID:duty-${memberWithDuty.id}-`);
      expect(ics).toContain("LOCATION:");
      expect(unfold(ics)).toContain(shareUrl);
      expect(ics).toContain("END:VEVENT");
      expect(ics).toContain("END:VCALENDAR");
    }
  });

  it.each(["12:00:00", "12:00"])("exports gameday-level slots stored as %s", (openingTime) => {
    const ics = generateMemberICal(gamedayPlan(openingTime, "19:00:00"), "m1");

    expect(ics).toContain("SUMMARY:Duty: Hall Opening & Setup (Gameday 2026-11-15)");
    expect(ics).toContain("LOCATION:Sportarena Süd");
    expect(unfold(ics)).toContain("UID:duty-m1-gd-gd1-slot_gd1@gameday-helperplan");
    expect(ics).toContain("DTSTART:20261115T120000\r\n");
    expect(ics).toContain("DTEND:20261115T190000\r\n");
    expect(ics).not.toContain("TZID");
  });

  it("should properly escape special characters and newlines in description", () => {
    const ics = generateICS([
      {
        uid: "test-uid@test",
        title: "Duty, with comma; and semicolon",
        description: "Line 1\nLine 2 with \\backslash",
        location: "Hall, Room 1; Gym",
        startDate: new Date("2026-10-15T14:00:00Z"),
        endDate: new Date("2026-10-15T15:30:00Z"),
      },
    ]);

    expect(ics).toContain("SUMMARY:Duty\\, with comma\\; and semicolon");
    expect(ics).toContain("LOCATION:Hall\\, Room 1\\; Gym");
    expect(ics).toContain("DESCRIPTION:Line 1\\nLine 2 with \\\\backslash");
  });

  it("escapes CRLF as a literal newline without a stray carriage return", () => {
    const ics = generateICS([
      {
        uid: "crlf@test",
        title: "Line 1\r\nLine 2",
        startDate: new Date("2026-10-15T14:00:00Z"),
        endDate: new Date("2026-10-15T15:30:00Z"),
      },
    ]);

    expect(ics).toContain("SUMMARY:Line 1\\nLine 2");
  });

  it("ends match duty events 90 minutes after kickoff", () => {
    const plan: SeasonPlan = {
      id: "test-plan",
      schemaVersion: CURRENT_SCHEMA_VERSION,
      rev: 1,
      season: "2025/2026",
      club: { id: "c1", name: "TSV Muster", contactEmail: "", homepage: "", lastUpdated: new Date() },
      lastUpdated: new Date(),
      skills: {},
      teams: { home: { id: "home", name: "Home", isManual: true, updatedAt: new Date() } },
      config: { roles: [{ id: "timekeeper", name: "Timekeeper", scope: "match" }], locations: [] },
      members: {
        m1: { id: "m1", name: "Erika Muster", teamIds: [], skillIds: [], isManual: true, updatedAt: new Date() },
      },
      gamedays: {},
      matches: {
        m1: {
          id: "m1",
          time: new Date("2026-10-15T14:00:00.000Z"),
          homeTeamId: "home",
          awayTeamName: "Away",
          slots: [{ id: "slot-1", roleId: "timekeeper", assignedMemberId: "m1", assignmentStatus: "ASSIGNED", updatedAt: new Date() }],
          updatedAt: new Date(),
        },
      },
    };

    const ics = generateMemberICal(plan, "m1");

    expect(ics).toContain("DTSTART:20261015T140000Z");
    expect(ics).toContain("DTEND:20261015T153000Z");
  });

  it("omits invalid event dates rather than returning malformed ICS", () => {
    const ics = generateICS([{
      uid: "bad-date@gameday-helperplan",
      title: "Invalid date",
      startDate: new Date(Number.NaN),
      endDate: new Date("2026-10-15T15:30:00Z"),
    }]);

    expect(ics).toContain("BEGIN:VCALENDAR");
    expect(ics).not.toContain("BEGIN:VEVENT");
    expect(ics).toContain("END:VCALENDAR");
  });

  it("does not allow event IDs or plan text to inject calendar lines", () => {
    const ics = generateICS([{
      uid: "safe\rBEGIN:VEVENT\rUID:injected@example",
      title: "Test",
      description: "Text\r\u0000injected",
      startDate: new Date("2026-10-15T14:00:00Z"),
      endDate: new Date("2026-10-15T15:00:00Z"),
    }]);

    expect(ics).toContain("UID:safe\\nBEGIN:VEVENT\\nUID:injected@example");
    expect(ics).toContain("DESCRIPTION:Text\\ninjected");
    expect((ics.match(/^BEGIN:VEVENT$/gm) ?? []).length).toBe(1);
    expect(ics).not.toContain("\rBEGIN");
  });

  it("folds property lines to 75 octets without splitting multi-byte characters", () => {
    const ics = generateICS([{
      uid: "fold@gameday-helperplan",
      title: "Ü".repeat(120),
      description: "Duty ".repeat(60),
      startDate: new Date("2026-10-15T14:00:00Z"),
      endDate: new Date("2026-10-15T15:00:00Z"),
    }]);
    const encoder = new TextEncoder();

    for (const line of ics.split("\r\n"))
      expect(encoder.encode(line).length).toBeLessThanOrEqual(75);
    const unfolded = ics.replace(/\r\n /g, "");
    expect(unfolded).toContain(`SUMMARY:${"Ü".repeat(120)}`);
    expect(ics).toContain("\r\n ");
  });

  it("returns empty calendar when member is not found", () => {
    const plan = examplePlan as unknown as SeasonPlan;
    const ics = generateMemberICal(plan, "non-existent-member-id");
    expect(ics).not.toContain("BEGIN:VEVENT");
    expect(ics).toContain("BEGIN:VCALENDAR");
    expect(ics).toContain("END:VCALENDAR");
  });
});
