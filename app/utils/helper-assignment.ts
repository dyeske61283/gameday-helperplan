import type { Member, SeasonPlan, Slot } from "./plan-types.ts";
import { checkMemberConflict } from "./conflict-detector.ts";
import { entityNotFoundMessage } from "./plan-entities.ts";

export type AutoAssignOptions = {
  /**
   * Balance total duty counts across all season matches so members rotate evenly.
   * Default: true
   */
  balanceDutyCounts?: boolean;

  /**
   * Exclude members who have a playing overlap or another duty overlap at that time.
   * Default: true
   */
  excludeConflicts?: boolean;

  /** Timestamp for deterministic runs. Defaults to the current time. */
  now?: Date;
};

export type AutoAssignResult = {
  assignedCount: number;
  unassignedSlotIds: string[];
};

export function isMemberEligibleForSlot(plan: SeasonPlan, slot: Slot, memberId: string): boolean {
  const requiredSkillId = plan.config.roles.find(role => role.id === slot.roleId)?.requiredSkillId;
  if (!requiredSkillId)
    return true;
  const member = plan.members[memberId];
  if (!member)
    return false;
  return !requiredSkillId || member.skillIds.includes(requiredSkillId);
}

export type DutyScope = "gameday" | "match";

export type DutyAssignmentErrorCode = "NOT_FOUND" | "INVALID_STATE" | "VALIDATION";

export class DutyAssignmentError extends Error {
  readonly code: DutyAssignmentErrorCode;

  constructor(code: DutyAssignmentErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

export type DutyRef = {
  scope: DutyScope;
  parentId: string;
  dutyId: string;
};

export type DutyAssignment = {
  memberId: string | null;
  customHelperName?: string | null;
};

type DutyContainer = {
  slots: Slot[];
  updatedAt: Date;
};

function getDutyContainer(plan: SeasonPlan, scope: DutyScope, parentId: string): DutyContainer {
  const collection = scope === "gameday" ? plan.gamedays : plan.matches;
  const container = collection[parentId];
  if (!container)
    throw new DutyAssignmentError("NOT_FOUND", entityNotFoundMessage(scope === "gameday" ? "Gameday" : "Match", parentId, Object.keys(collection)));
  return container;
}

function findDuty(container: DutyContainer, dutyId: string): Slot {
  const slot = container.slots.find(candidate => candidate.id === dutyId);
  if (!slot)
    throw new DutyAssignmentError("NOT_FOUND", entityNotFoundMessage("Duty", dutyId, container.slots.map(candidate => candidate.id)));
  return slot;
}

/**
 * Assign or clear a duty. Automatic and member-facing claims require an open
 * duty; the assignment editor may replace an existing assignment explicitly.
 */
export function setDutyAssignment(
  plan: SeasonPlan,
  ref: DutyRef,
  assignment: DutyAssignment,
  now = new Date(),
  options: { requireOpen?: boolean } = {},
): Slot {
  const container = getDutyContainer(plan, ref.scope, ref.parentId);
  const slot = findDuty(container, ref.dutyId);
  const memberId = assignment.memberId ?? null;
  const customHelperName = assignment.customHelperName?.trim() || null;

  if (memberId && !plan.members[memberId])
    throw new DutyAssignmentError("NOT_FOUND", entityNotFoundMessage("Member", memberId, Object.keys(plan.members)));
  if (options.requireOpen && (slot.assignmentStatus !== "OPEN" || slot.assignedMemberId || slot.customHelperName))
    throw new DutyAssignmentError("INVALID_STATE", "This duty has already been claimed");
  if (memberId && !isMemberEligibleForSlot(plan, slot, memberId))
    throw new DutyAssignmentError("VALIDATION", "This member does not have the required capability");

  slot.assignedMemberId = memberId;
  slot.customHelperName = memberId ? null : customHelperName;
  slot.assignmentStatus = memberId || customHelperName ? "ASSIGNED" : "OPEN";
  slot.updatedAt = now;
  container.updatedAt = now;
  plan.lastUpdated = now;
  return slot;
}

export function assignDuty(plan: SeasonPlan, ref: DutyRef, memberId: string, now = new Date()): Slot {
  return setDutyAssignment(plan, ref, { memberId }, now, { requireOpen: true });
}

export function unassignDuty(plan: SeasonPlan, ref: DutyRef, now = new Date()): Slot {
  const container = getDutyContainer(plan, ref.scope, ref.parentId);
  const slot = findDuty(container, ref.dutyId);
  if (slot.assignmentStatus !== "ASSIGNED" && slot.assignmentStatus !== "COMPLETED")
    throw new DutyAssignmentError("INVALID_STATE", "Duty is not assigned");
  if (!slot.assignedMemberId && !slot.customHelperName)
    throw new DutyAssignmentError("INVALID_STATE", "Duty is not assigned");

  slot.assignedMemberId = null;
  slot.customHelperName = null;
  slot.assignmentStatus = "OPEN";
  slot.checkedIn = false;
  slot.updatedAt = now;
  container.updatedAt = now;
  plan.lastUpdated = now;
  return slot;
}

export function claimDuty(plan: SeasonPlan, matchId: string, slotId: string, memberId: string, now = new Date()): void {
  const match = plan.matches[matchId];
  const slot = match?.slots.find(candidate => candidate.id === slotId);
  if (!match || !slot)
    throw new DutyAssignmentError("NOT_FOUND", "Match or duty slot not found");
  if (!plan.members[memberId])
    throw new DutyAssignmentError("VALIDATION", "Select a member before claiming a duty");
  assignDuty(plan, { scope: "match", parentId: matchId, dutyId: slotId }, memberId, now);
}

export function completeClosedAssignments(plan: SeasonPlan, now = new Date()): number {
  let completedCount = 0;
  const close = (slots: Slot[], date: string, closingTime?: string) => {
    if (!closingTime)
      return;
    const closingAt = new Date(`${date}T${closingTime}`);
    if (Number.isNaN(closingAt.getTime()) || closingAt > now)
      return;
    for (const slot of slots) {
      if (slot.assignmentStatus === "ASSIGNED") {
        slot.assignmentStatus = "COMPLETED";
        slot.updatedAt = now;
        completedCount++;
      }
    }
  };

  for (const gameday of Object.values(plan.gamedays)) {
    close(gameday.slots, gameday.date, gameday.closingTime);
    for (const matchId of gameday.matchIds) {
      const match = plan.matches[matchId];
      if (match)
        close(match.slots, gameday.date, gameday.closingTime);
    }
  }
  if (completedCount)
    plan.lastUpdated = now;
  return completedCount;
}

/**
 * Calculates current duty count for every member across all matches in the plan.
 */
export function getMemberDutyCounts(plan: SeasonPlan): Map<string, number> {
  const counts = new Map<string, number>();

  for (const member of Object.values(plan.members)) {
    counts.set(member.id, 0);
  }

  for (const match of Object.values(plan.matches)) {
    for (const slot of match.slots || []) {
      if (slot.assignedMemberId && slot.assignmentStatus !== "CANCELLED") {
        const current = counts.get(slot.assignedMemberId) || 0;
        counts.set(slot.assignedMemberId, current + 1);
      }
    }
  }

  // Also include gameday-level slots
  for (const gameday of Object.values(plan.gamedays)) {
    for (const slot of gameday.slots || []) {
      if (slot.assignedMemberId && slot.assignmentStatus !== "CANCELLED") {
        const current = counts.get(slot.assignedMemberId) || 0;
        counts.set(slot.assignedMemberId, current + 1);
      }
    }
  }

  return counts;
}

/**
 * Automatically assigns eligible members to unassigned duty slots for a match.
 *
 * Honors:
 * 1. Assigned helper team roster preference
 * 2. Required skills/licenses (e.g. referee, esb)
 * 3. Schedule conflict avoidance (active match play + warmup, double bookings)
 * 4. Fair rotation / duty count balancing across the roster
 */
export function autoAssignMatchDuties(
  plan: SeasonPlan,
  matchId: string,
  options: AutoAssignOptions = {},
): AutoAssignResult {
  const match = plan.matches[matchId];
  if (!match) {
    return { assignedCount: 0, unassignedSlotIds: [] };
  }

  const {
    balanceDutyCounts = true,
    excludeConflicts = true,
    now = new Date(),
  } = options;

  const dutyCounts = getMemberDutyCounts(plan);

  const assignedInMatch = new Set(
    (match.slots || [])
      .map(s => s.assignedMemberId)
      .filter((id): id is string => !!id),
  );

  const helperTeamId = match.helperTeamId;
  const allMembers = Object.values(plan.members);
  const teamMembers = helperTeamId
    ? allMembers.filter(m => m.teamIds.includes(helperTeamId))
    : allMembers;

  let assignedCount = 0;
  const unassignedSlotIds: string[] = [];

  // Sort slots so that roles with required skills are filled first
  // (prevents unqualified filling of flexible slots leaving qualified members unavailable)
  const sortedSlots = [...(match.slots || [])].sort((a, b) => {
    const aRole = plan.config.roles.find(r => r.id === a.roleId);
    const bRole = plan.config.roles.find(r => r.id === b.roleId);
    const aReq = aRole?.requiredSkillId ? 1 : 0;
    const bReq = bRole?.requiredSkillId ? 1 : 0;
    return bReq - aReq;
  });

  for (const slot of sortedSlots) {
    if ((slot.assignmentStatus && slot.assignmentStatus !== "OPEN") || slot.assignedMemberId || slot.customHelperName) {
      continue; // Already assigned
    }

    const role = plan.config.roles.find(r => r.id === slot.roleId);
    const reqSkill = role?.requiredSkillId;

    const isEligible = (member: Member): boolean => {
      // Cannot assign same member twice in the same match
      if (assignedInMatch.has(member.id))
        return false;

      // License requirement check
      if (!isMemberEligibleForSlot(plan, slot, member.id)) {
        return false;
      }

      // Conflict check (active player during match or another duty at same time)
      if (excludeConflicts) {
        const conflict = checkMemberConflict(plan, member.id, match, slot.id);
        if (conflict)
          return false;
      }

      return true;
    };

    // 1. Try helper team roster first
    let candidates = teamMembers.filter(m => isEligible(m));

    // 2. If no candidate in helper team and a skill is required, look club-wide
    if (candidates.length === 0 && reqSkill) {
      candidates = allMembers.filter(m => isEligible(m));
    }

    // 3. Fallback: if helper team has no one left and slot has no skill requirement, look club-wide
    if (candidates.length === 0 && !reqSkill && helperTeamId) {
      candidates = allMembers.filter(m => isEligible(m));
    }

    if (candidates.length === 0) {
      unassignedSlotIds.push(slot.id);
      continue;
    }

    // Sort candidates:
    // - lowest duty count first (balanced rotation)
    // - helper team member preferred over club-wide fallback
    // - alphabetical for deterministic ordering
    candidates.sort((a, b) => {
      if (balanceDutyCounts) {
        const countA = dutyCounts.get(a.id) || 0;
        const countB = dutyCounts.get(b.id) || 0;
        if (countA !== countB)
          return countA - countB;
      }

      if (helperTeamId) {
        const aIsTeam = a.teamIds.includes(helperTeamId) ? 1 : 0;
        const bIsTeam = b.teamIds.includes(helperTeamId) ? 1 : 0;
        if (aIsTeam !== bIsTeam)
          return bIsTeam - aIsTeam;
      }

      return a.name.localeCompare(b.name);
    });

    const chosen = candidates[0];
    if (chosen) {
      slot.assignedMemberId = chosen.id;
      slot.customHelperName = null;
      slot.assignmentStatus = "ASSIGNED";
      slot.updatedAt = now;
      assignedInMatch.add(chosen.id);
      dutyCounts.set(chosen.id, (dutyCounts.get(chosen.id) || 0) + 1);
      assignedCount++;
    }
    else {
      unassignedSlotIds.push(slot.id);
    }
  }

  match.updatedAt = now;
  plan.lastUpdated = now;

  return { assignedCount, unassignedSlotIds };
}
