import type { DutyRef, DutyScope } from "./helper-assignment.ts";
import type {
  Club,
  Gameday,
  Location,
  Match,
  Member,
  Role,
  SeasonPlan,
  Skill,
  Slot,
  Team,
} from "./plan-types.ts";
import { isIsoDate, isIsoDateTime, ISO_DATETIME_HINT } from "./plan-types.ts";

export type PlanDomainErrorCode = "NOT_FOUND" | "REFERENCE_CONFLICT" | "VALIDATION" | "INVALID_STATE";
export type IdFactory = (prefix: string) => string;

type ReferenceBlocker = { type: string; id: string; field: string };

export class PlanDomainError extends Error {
  readonly code: PlanDomainErrorCode;
  readonly details?: string;

  constructor(code: PlanDomainErrorCode, message: string, details?: string) {
    super(message);
    this.code = code;
    this.details = details;
  }
}

function fail(code: PlanDomainErrorCode, message: string, details?: string): never {
  throw new PlanDomainError(code, message, details);
}

function requireName(value: string, label: string): string {
  const name = value.trim();
  if (!name)
    fail("VALIDATION", `${label} name is required`);
  return name;
}

const defaultIdFactory: IdFactory = prefix => `${prefix}-${globalThis.crypto.randomUUID().slice(0, 8)}`;

function editDistance(a: string, b: string): number {
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    const current = [i];
    for (let j = 1; j <= b.length; j++) {
      current[j] = Math.min(
        previous[j]! + 1,
        current[j - 1]! + 1,
        previous[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
    }
    previous = current;
  }
  return previous[b.length]!;
}

function suggestEntityId(id: string, candidates: Iterable<string>): string | undefined {
  const query = id.trim().toLowerCase();
  if (!query)
    return undefined;
  let best: { id: string; score: number } | undefined;
  const consider = (candidate: string, score: number) => {
    if (!best || score < best.score)
      best = { id: candidate, score };
  };
  for (const candidate of new Set(candidates)) {
    if (!candidate)
      continue;
    const normalized = candidate.toLowerCase();
    if (normalized === query)
      return candidate;
    if (normalized.endsWith(`-${query}`) || normalized.startsWith(`${query}-`)) {
      consider(candidate, Math.abs(candidate.length - id.length));
      continue;
    }
    if (normalized.includes(query) || query.includes(normalized)) {
      consider(candidate, Math.abs(candidate.length - id.length) + 1);
      continue;
    }
    const distance = editDistance(query, normalized);
    const threshold = Math.max(2, Math.floor(Math.max(query.length, normalized.length) * 0.35));
    if (distance <= threshold)
      consider(candidate, distance);
  }
  return best?.id;
}

export function entityNotFoundMessage(label: string, id: string, candidates: Iterable<string>): string {
  const suggestion = suggestEntityId(id, candidates);
  return suggestion ? `${label} "${id}" not found; did you mean "${suggestion}"?` : `${label} not found: "${id}"`;
}

function requireEntity<T>(collection: Record<string, T>, id: string, label: string): T {
  const entity = collection[id];
  if (!entity)
    fail("NOT_FOUND", entityNotFoundMessage(label, id, Object.keys(collection)));
  return entity;
}

function existingIds<T>(collection: Record<string, T>, ids: string[], label: string): string[] {
  for (const id of ids) {
    if (!collection[id])
      fail("VALIDATION", entityNotFoundMessage(label, id, Object.keys(collection)));
  }
  return [...ids];
}

function requireTeam(plan: SeasonPlan, teamId: string): Team {
  return requireEntity(plan.teams, teamId, "Team");
}

function requireSkill(plan: SeasonPlan, skillId: string): Skill {
  return requireEntity(plan.skills, skillId, "Skill");
}

function requireLocation(plan: SeasonPlan, locationId: string): Location {
  const location = plan.config.locations.find(candidate => candidate.id === locationId);
  if (!location)
    fail("NOT_FOUND", entityNotFoundMessage("Location", locationId, plan.config.locations.map(candidate => candidate.id)));
  return location;
}

function hasLocation(plan: SeasonPlan, locationId: string): boolean {
  return plan.config.locations.some(location => location.id === locationId);
}

function hasRole(plan: SeasonPlan, roleId: string): boolean {
  return plan.config.roles.some(role => role.id === roleId);
}

function normalizeOptionalText(value: string | null | undefined): string | undefined {
  if (value == null)
    return undefined;
  const text = value.trim();
  return text || undefined;
}

function normalizeTime(value: string | null | undefined, label: string): string | undefined {
  const text = normalizeOptionalText(value);
  if (!text)
    return undefined;
  const match = /^(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(text);
  if (!match || Number(match[1]) > 23 || Number(match[2]) > 59 || Number(match[3] ?? 0) > 59)
    fail("VALIDATION", `${label} must use HH:MM or HH:MM:SS`);
  return `${match[1]}:${match[2]}:${match[3] ?? "00"}`;
}

function validateOpeningHours(openingTime?: string, closingTime?: string): void {
  if (openingTime && closingTime && closingTime <= openingTime)
    fail("VALIDATION", "closing time must be after opening time");
}

function validateDate(value: string): string {
  const date = value.trim();
  if (!isIsoDate(date))
    fail("VALIDATION", `date must be a valid ISO date (YYYY-MM-DD): ${value}`);
  return date;
}

function validateDateTime(value: string | Date): Date {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime()))
      fail("VALIDATION", "time must be a valid date-time");
    return value;
  }
  if (!isIsoDateTime(value))
    fail("VALIDATION", `time: invalid ISO date-time; ${ISO_DATETIME_HINT}`);
  return new Date(value);
}

function touch(plan: SeasonPlan, now: Date): void {
  plan.lastUpdated = now;
}

/** True unless a duty is open and unassigned, which is the only state it may be edited or deleted in. */
export function isDutyOccupied(slot: Slot): boolean {
  return slot.assignmentStatus !== "OPEN" || !!slot.assignedMemberId || !!slot.customHelperName;
}

function blockers(entries: ReferenceBlocker[]): string {
  return entries.map(entry => `${entry.type} ${entry.id} (${entry.field})`).join(", ");
}

// --- Plan and club ---

export function updatePlanSeason(plan: SeasonPlan, season: string, now = new Date()): SeasonPlan {
  const value = season.trim();
  if (!value)
    fail("VALIDATION", "Plan season is required");
  plan.season = value;
  touch(plan, now);
  return plan;
}

export function updateClub(plan: SeasonPlan, patch: { name?: string; contactEmail?: string; homepage?: string }, now = new Date()): Club {
  if (patch.name !== undefined)
    plan.club.name = requireName(patch.name, "Club");
  if (patch.contactEmail !== undefined)
    plan.club.contactEmail = patch.contactEmail.trim();
  if (patch.homepage !== undefined)
    plan.club.homepage = patch.homepage.trim();
  plan.club.lastUpdated = now;
  touch(plan, now);
  return plan.club;
}

export function replaceRoles(plan: SeasonPlan, roles: Role[], now = new Date()): Role[] {
  const ids = new Set<string>();
  const next = roles.map((role) => {
    if (!role.id || ids.has(role.id))
      fail("VALIDATION", `Role IDs must be unique: ${role.id || "(empty)"}`);
    ids.add(role.id);
    const requiredSkillId = normalizeOptionalText(role.requiredSkillId);
    if (requiredSkillId)
      requireSkill(plan, requiredSkillId);
    return {
      id: role.id,
      name: requireName(role.name, "Role"),
      scope: role.scope,
      ...(role.icon ? { icon: role.icon } : {}),
      ...(requiredSkillId ? { requiredSkillId } : {}),
    };
  });
  plan.config.roles = next;
  touch(plan, now);
  return next;
}

export function replaceLocations(plan: SeasonPlan, locations: Location[], now = new Date()): Location[] {
  const ids = new Set<string>();
  const next = locations.map((location) => {
    if (!location.id || ids.has(location.id))
      fail("VALIDATION", `Location IDs must be unique: ${location.id || "(empty)"}`);
    ids.add(location.id);
    const link = normalizeOptionalText(location.link);
    const note = normalizeOptionalText(location.note);
    return {
      id: location.id,
      name: requireName(location.name, "Location"),
      ...(link ? { link } : {}),
      ...(note ? { note } : {}),
    };
  });
  plan.config.locations = next;
  touch(plan, now);
  return next;
}

// --- Teams ---

export function addTeam(plan: SeasonPlan, input: { name: string; league?: string | null }, now = new Date(), idFactory: IdFactory = defaultIdFactory): Team {
  const id = idFactory("team");
  const team: Team = {
    id,
    name: requireName(input.name, "Team"),
    isManual: true,
    updatedAt: now,
  };
  const league = normalizeOptionalText(input.league);
  if (league)
    team.league = league;
  plan.teams[id] = team;
  touch(plan, now);
  return team;
}

export function updateTeam(plan: SeasonPlan, teamId: string, patch: { name?: string; league?: string | null }, now = new Date()): Team {
  const team = requireTeam(plan, teamId);
  if (patch.name !== undefined)
    team.name = requireName(patch.name, "Team");
  if (patch.league !== undefined) {
    const league = normalizeOptionalText(patch.league);
    if (league)
      team.league = league;
    else
      delete team.league;
  }
  team.updatedAt = now;
  touch(plan, now);
  return team;
}

export function deleteTeam(plan: SeasonPlan, teamId: string, now = new Date()): void {
  requireTeam(plan, teamId);
  const references: ReferenceBlocker[] = [];
  for (const member of Object.values(plan.members)) {
    if (member.teamIds.includes(teamId))
      references.push({ type: "member", id: member.id, field: "teamIds" });
  }
  for (const match of Object.values(plan.matches)) {
    if (match.homeTeamId === teamId)
      references.push({ type: "match", id: match.id, field: "homeTeamId" });
    if (match.helperTeamId === teamId)
      references.push({ type: "match", id: match.id, field: "helperTeamId" });
  }
  if (references.length) {
    const details = blockers(references);
    fail("REFERENCE_CONFLICT", `Cannot delete team ${teamId}: referenced by ${details}`, details);
  }
  delete plan.teams[teamId];
  touch(plan, now);
}

// --- Skills ---

export function addSkill(plan: SeasonPlan, input: { name: string }, now = new Date(), idFactory: IdFactory = defaultIdFactory): Skill {
  const id = idFactory("skill");
  const skill: Skill = { id, name: requireName(input.name, "Skill"), updatedAt: now };
  plan.skills[id] = skill;
  touch(plan, now);
  return skill;
}

export function updateSkill(plan: SeasonPlan, skillId: string, patch: { name?: string }, now = new Date()): Skill {
  const skill = requireSkill(plan, skillId);
  if (patch.name !== undefined)
    skill.name = requireName(patch.name, "Skill");
  skill.updatedAt = now;
  touch(plan, now);
  return skill;
}

export function deleteSkill(plan: SeasonPlan, skillId: string, now = new Date()): void {
  requireSkill(plan, skillId);
  const references: ReferenceBlocker[] = [];
  for (const member of Object.values(plan.members)) {
    if (member.skillIds.includes(skillId))
      references.push({ type: "member", id: member.id, field: "skillIds" });
  }
  for (const role of plan.config.roles) {
    if (role.requiredSkillId === skillId)
      references.push({ type: "role", id: role.id, field: "requiredSkillId" });
  }
  if (references.length)
    fail("REFERENCE_CONFLICT", `Cannot delete skill ${skillId}: referenced by ${blockers(references)}`);
  delete plan.skills[skillId];
  touch(plan, now);
}

// --- Members ---

export function addMember(plan: SeasonPlan, input: { name: string; teamIds?: string[]; skillIds?: string[]; isManual?: boolean }, now = new Date(), idFactory: IdFactory = defaultIdFactory): Member {
  const teamIds = existingIds(plan.teams, input.teamIds ?? [], "Team");
  const skillIds = existingIds(plan.skills, input.skillIds ?? [], "Skill");
  const id = idFactory("member");
  const member: Member = {
    id,
    name: requireName(input.name, "Member"),
    teamIds,
    skillIds,
    isManual: input.isManual ?? true,
    updatedAt: now,
  };
  plan.members[id] = member;
  touch(plan, now);
  return member;
}

export function updateMember(plan: SeasonPlan, memberId: string, patch: { name?: string; teamIds?: string[]; skillIds?: string[]; isManual?: boolean }, now = new Date()): Member {
  const member = requireEntity(plan.members, memberId, "Member");
  if (patch.name !== undefined)
    member.name = requireName(patch.name, "Member");
  if (patch.teamIds !== undefined)
    member.teamIds = existingIds(plan.teams, patch.teamIds, "Team");
  if (patch.skillIds !== undefined)
    member.skillIds = existingIds(plan.skills, patch.skillIds, "Skill");
  if (patch.isManual !== undefined)
    member.isManual = patch.isManual;
  member.updatedAt = now;
  touch(plan, now);
  return member;
}

export function deleteMember(plan: SeasonPlan, memberId: string, now = new Date()): void {
  requireEntity(plan.members, memberId, "Member");
  const references: ReferenceBlocker[] = [];
  for (const [matchId, match] of Object.entries(plan.matches)) {
    for (const slot of match.slots) {
      if (slot.assignedMemberId === memberId)
        references.push({ type: "duty", id: `${matchId}/${slot.id}`, field: "assignedMemberId" });
    }
  }
  for (const [gamedayId, gameday] of Object.entries(plan.gamedays)) {
    for (const slot of gameday.slots) {
      if (slot.assignedMemberId === memberId)
        references.push({ type: "duty", id: `${gamedayId}/${slot.id}`, field: "assignedMemberId" });
    }
  }
  if (references.length) {
    const details = blockers(references);
    fail("REFERENCE_CONFLICT", `Cannot delete member ${memberId}: assigned to ${details}`, details);
  }
  delete plan.members[memberId];
  touch(plan, now);
}

// --- Roles ---

export function addRole(plan: SeasonPlan, input: { name: string; scope: DutyScope; requiredSkillId?: string | null; icon?: string | null }, now = new Date(), idFactory: IdFactory = defaultIdFactory): Role {
  const requiredSkillId = normalizeOptionalText(input.requiredSkillId);
  if (requiredSkillId)
    requireSkill(plan, requiredSkillId);
  const id = idFactory("role");
  const role: Role = {
    id,
    name: requireName(input.name, "Role"),
    scope: input.scope,
  };
  if (requiredSkillId)
    role.requiredSkillId = requiredSkillId;
  const icon = normalizeOptionalText(input.icon);
  if (icon)
    role.icon = icon;
  plan.config.roles.push(role);
  touch(plan, now);
  return role;
}

export function updateRole(plan: SeasonPlan, roleId: string, patch: { name?: string; scope?: DutyScope; requiredSkillId?: string | null; icon?: string | null }, now = new Date()): Role {
  const role = plan.config.roles.find(candidate => candidate.id === roleId);
  if (!role)
    fail("NOT_FOUND", entityNotFoundMessage("Role", roleId, plan.config.roles.map(candidate => candidate.id)));
  if (patch.scope !== undefined && patch.scope !== role.scope) {
    const conflicting = findDutiesByRole(plan, roleId)
      .filter(reference => reference.scope !== patch.scope);
    if (conflicting.length) {
      fail("REFERENCE_CONFLICT", `Cannot change role ${roleId} scope: used by ${conflicting.map(reference => `${reference.scope} duty ${reference.parentId}/${reference.dutyId}`).join(", ")}`);
    }
    role.scope = patch.scope;
  }
  if (patch.name !== undefined)
    role.name = requireName(patch.name, "Role");
  if (patch.requiredSkillId !== undefined) {
    const requiredSkillId = normalizeOptionalText(patch.requiredSkillId);
    if (requiredSkillId) {
      requireSkill(plan, requiredSkillId);
      role.requiredSkillId = requiredSkillId;
    }
    else {
      delete role.requiredSkillId;
    }
  }
  if (patch.icon !== undefined) {
    const icon = normalizeOptionalText(patch.icon);
    if (icon)
      role.icon = icon;
    else
      delete role.icon;
  }
  touch(plan, now);
  return role;
}

export function deleteRole(plan: SeasonPlan, roleId: string, now = new Date()): void {
  const index = plan.config.roles.findIndex(role => role.id === roleId);
  if (index === -1)
    fail("NOT_FOUND", entityNotFoundMessage("Role", roleId, plan.config.roles.map(role => role.id)));
  const references = findDutiesByRole(plan, roleId);
  if (references.length)
    fail("REFERENCE_CONFLICT", `Cannot delete role ${roleId}: used by ${references.map(reference => `${reference.scope} duty ${reference.parentId}/${reference.dutyId}`).join(", ")}`);
  plan.config.roles.splice(index, 1);
  touch(plan, now);
}

function findDutiesByRole(plan: SeasonPlan, roleId: string): DutyRef[] {
  const references: DutyRef[] = [];
  for (const [gamedayId, gameday] of Object.entries(plan.gamedays)) {
    for (const slot of gameday.slots) {
      if (slot.roleId === roleId)
        references.push({ scope: "gameday", parentId: gamedayId, dutyId: slot.id });
    }
  }
  for (const [matchId, match] of Object.entries(plan.matches)) {
    for (const slot of match.slots) {
      if (slot.roleId === roleId)
        references.push({ scope: "match", parentId: matchId, dutyId: slot.id });
    }
  }
  return references;
}

// --- Locations ---

export function addLocation(plan: SeasonPlan, input: { name: string; link?: string | null; note?: string | null }, now = new Date(), idFactory: IdFactory = defaultIdFactory): Location {
  const id = idFactory("location");
  const location: Location = { id, name: requireName(input.name, "Location") };
  const link = normalizeOptionalText(input.link);
  if (link)
    location.link = link;
  const note = normalizeOptionalText(input.note);
  if (note)
    location.note = note;
  plan.config.locations.push(location);
  touch(plan, now);
  return location;
}

export function updateLocation(plan: SeasonPlan, locationId: string, patch: { name?: string; link?: string | null; note?: string | null }, now = new Date()): Location {
  const location = plan.config.locations.find(candidate => candidate.id === locationId);
  if (!location)
    fail("NOT_FOUND", `Location not found: ${locationId}`);
  if (patch.name !== undefined)
    location.name = requireName(patch.name, "Location");
  if (patch.link !== undefined) {
    const link = normalizeOptionalText(patch.link);
    if (link)
      location.link = link;
    else
      delete location.link;
  }
  if (patch.note !== undefined) {
    const note = normalizeOptionalText(patch.note);
    if (note)
      location.note = note;
    else
      delete location.note;
  }
  touch(plan, now);
  return location;
}

export function deleteLocation(plan: SeasonPlan, locationId: string, now = new Date()): void {
  const index = plan.config.locations.findIndex(location => location.id === locationId);
  if (index === -1)
    fail("NOT_FOUND", `Location not found: ${locationId}`);
  const references: ReferenceBlocker[] = [];
  for (const gameday of Object.values(plan.gamedays)) {
    if (gameday.locationId === locationId)
      references.push({ type: "gameday", id: gameday.id, field: "locationId" });
  }
  if (references.length)
    fail("REFERENCE_CONFLICT", `Cannot delete location ${locationId}: referenced by ${blockers(references)}`);
  plan.config.locations.splice(index, 1);
  touch(plan, now);
}

// --- Gamedays ---

export function addGameday(plan: SeasonPlan, input: {
  date: string;
  locationId: string;
  matchIds?: string[];
  openingTime?: string | null;
  closingTime?: string | null;
  notes?: string | null;
}, now = new Date(), idFactory: IdFactory = defaultIdFactory): Gameday {
  const locationId = requireLocation(plan, input.locationId).id;
  const matchIds = existingIds(plan.matches, input.matchIds ?? [], "Match");
  const id = idFactory("gameday");
  const gameday: Gameday = {
    id,
    date: validateDate(input.date),
    locationId,
    matchIds,
    slots: [],
    updatedAt: now,
  };
  const openingTime = normalizeTime(input.openingTime, "opening time");
  if (openingTime)
    gameday.openingTime = openingTime;
  const closingTime = normalizeTime(input.closingTime, "closing time");
  if (closingTime)
    gameday.closingTime = closingTime;
  validateOpeningHours(gameday.openingTime, gameday.closingTime);
  const notes = normalizeOptionalText(input.notes);
  if (notes)
    gameday.notes = notes;
  plan.gamedays[id] = gameday;
  touch(plan, now);
  return gameday;
}

export function updateGameday(plan: SeasonPlan, gamedayId: string, patch: {
  date?: string;
  locationId?: string;
  matchIds?: string[];
  openingTime?: string | null;
  closingTime?: string | null;
  notes?: string | null;
}, now = new Date()): Gameday {
  const gameday = requireEntity(plan.gamedays, gamedayId, "Gameday");
  if (patch.date !== undefined)
    gameday.date = validateDate(patch.date);
  if (patch.locationId !== undefined)
    gameday.locationId = requireLocation(plan, patch.locationId).id;
  if (patch.matchIds !== undefined)
    gameday.matchIds = existingIds(plan.matches, patch.matchIds, "Match");
  if (patch.openingTime !== undefined) {
    const openingTime = normalizeTime(patch.openingTime, "opening time");
    if (openingTime)
      gameday.openingTime = openingTime;
    else
      delete gameday.openingTime;
  }
  if (patch.closingTime !== undefined) {
    const closingTime = normalizeTime(patch.closingTime, "closing time");
    if (closingTime)
      gameday.closingTime = closingTime;
    else
      delete gameday.closingTime;
  }
  if (patch.openingTime !== undefined || patch.closingTime !== undefined)
    validateOpeningHours(gameday.openingTime, gameday.closingTime);
  if (patch.notes !== undefined) {
    const notes = normalizeOptionalText(patch.notes);
    if (notes)
      gameday.notes = notes;
    else
      delete gameday.notes;
  }
  gameday.updatedAt = now;
  touch(plan, now);
  return gameday;
}

export function deleteGameday(plan: SeasonPlan, gamedayId: string, now = new Date()): void {
  const gameday = requireEntity(plan.gamedays, gamedayId, "Gameday");
  const references: ReferenceBlocker[] = [];
  if (gameday.matchIds.length)
    references.push({ type: "match", id: gameday.matchIds.join(", "), field: "matchIds" });
  for (const slot of gameday.slots) {
    if (isDutyOccupied(slot))
      references.push({ type: "duty", id: `${gamedayId}/${slot.id}`, field: slot.assignmentStatus });
  }
  if (references.length)
    fail("REFERENCE_CONFLICT", `Cannot delete gameday ${gamedayId}: contains ${blockers(references)}; unlink matches with: gamedays edit ${gamedayId} --match-ids ""`);
  delete plan.gamedays[gamedayId];
  touch(plan, now);
}

// --- Matches ---

export function addMatch(plan: SeasonPlan, input: { time: string | Date; homeTeamId: string; awayTeamName: string; helperTeamId?: string | null }, now = new Date(), idFactory: IdFactory = defaultIdFactory): Match {
  const homeTeamId = requireTeam(plan, input.homeTeamId).id;
  const helperTeamId = normalizeOptionalText(input.helperTeamId);
  if (helperTeamId)
    requireTeam(plan, helperTeamId);
  const id = idFactory("match");
  const match: Match = {
    id,
    time: validateDateTime(input.time),
    homeTeamId,
    awayTeamName: requireName(input.awayTeamName, "Away team"),
    slots: [],
    updatedAt: now,
  };
  if (helperTeamId)
    match.helperTeamId = helperTeamId;
  plan.matches[id] = match;
  touch(plan, now);
  return match;
}

export function updateMatch(plan: SeasonPlan, matchId: string, patch: { time?: string | Date; homeTeamId?: string; awayTeamName?: string; helperTeamId?: string | null }, now = new Date()): Match {
  const match = requireEntity(plan.matches, matchId, "Match");
  if (patch.time !== undefined)
    match.time = validateDateTime(patch.time);
  if (patch.homeTeamId !== undefined)
    match.homeTeamId = requireTeam(plan, patch.homeTeamId).id;
  if (patch.awayTeamName !== undefined)
    match.awayTeamName = requireName(patch.awayTeamName, "Away team");
  if (patch.helperTeamId !== undefined) {
    const helperTeamId = normalizeOptionalText(patch.helperTeamId);
    if (helperTeamId) {
      requireTeam(plan, helperTeamId);
      match.helperTeamId = helperTeamId;
    }
    else {
      delete match.helperTeamId;
    }
  }
  match.updatedAt = now;
  touch(plan, now);
  return match;
}

export function setMatchHelperTeam(plan: SeasonPlan, matchId: string, teamId: string | null, now = new Date()): Match {
  const match = requireEntity(plan.matches, matchId, "Match");
  if (teamId) {
    requireTeam(plan, teamId);
    match.helperTeamId = teamId;
  }
  else {
    delete match.helperTeamId;
  }
  match.updatedAt = now;
  touch(plan, now);
  return match;
}

export function deleteMatch(plan: SeasonPlan, matchId: string, now = new Date()): void {
  const match = requireEntity(plan.matches, matchId, "Match");
  const references: ReferenceBlocker[] = [];
  for (const gameday of Object.values(plan.gamedays)) {
    if (gameday.matchIds.includes(matchId))
      references.push({ type: "gameday", id: gameday.id, field: "matchIds" });
  }
  for (const slot of match.slots) {
    if (isDutyOccupied(slot))
      references.push({ type: "duty", id: `${matchId}/${slot.id}`, field: slot.assignmentStatus });
  }
  if (references.length)
    fail("REFERENCE_CONFLICT", `Cannot delete match ${matchId}: referenced by ${blockers(references)}; unlink the match from its gameday first`);
  delete plan.matches[matchId];
  touch(plan, now);
}

// --- Duties ---

function getDutyParent(plan: SeasonPlan, scope: DutyScope, parentId: string): { slots: Slot[]; updatedAt: Date } {
  return scope === "gameday"
    ? requireEntity(plan.gamedays, parentId, "Gameday")
    : requireEntity(plan.matches, parentId, "Match");
}

function requireRoleForScope(plan: SeasonPlan, roleId: string, scope: DutyScope, parentId?: string): Role {
  const role = plan.config.roles.find(candidate => candidate.id === roleId);
  if (!role)
    fail("NOT_FOUND", entityNotFoundMessage("Role", roleId, plan.config.roles.map(candidate => candidate.id)));
  if (role.scope !== scope) {
    const target = parentId ? `${scope} "${parentId}"` : `${scope} duties`;
    fail("VALIDATION", `role "${roleId}" has scope ${role.scope} and cannot be attached to ${target}`);
  }
  return role;
}

function openDuty(parent: { slots: Slot[]; updatedAt: Date }, roleId: string, now: Date, idFactory: IdFactory): Slot {
  const slot: Slot = {
    id: idFactory("duty"),
    roleId,
    assignedMemberId: null,
    assignmentStatus: "OPEN",
    updatedAt: now,
  };
  parent.slots.push(slot);
  parent.updatedAt = now;
  return slot;
}

export function addDuty(plan: SeasonPlan, scope: DutyScope, parentId: string, input: { roleId: string }, now = new Date(), idFactory: IdFactory = defaultIdFactory): Slot {
  const parent = getDutyParent(plan, scope, parentId);
  requireRoleForScope(plan, input.roleId, scope, parentId);
  const slot = openDuty(parent, input.roleId, now, idFactory);
  touch(plan, now);
  return slot;
}

/**
 * Add every role to every parent in one step. A parent that already has the
 * role is skipped, so repeating a bulk add never duplicates duties. Every
 * parent and role is validated before the first duty is created.
 */
export function addDuties(plan: SeasonPlan, scope: DutyScope, parentIds: string[], roleIds: string[], now = new Date(), idFactory: IdFactory = defaultIdFactory): Slot[] {
  const uniqueParentIds = [...new Set(parentIds)];
  const parents = uniqueParentIds.map(parentId => getDutyParent(plan, scope, parentId));
  const roles = [...new Set(roleIds)].map(roleId => requireRoleForScope(plan, roleId, scope, uniqueParentIds[0]).id);
  const added: Slot[] = [];
  for (const parent of parents) {
    for (const roleId of roles) {
      if (!parent.slots.some(slot => slot.roleId === roleId))
        added.push(openDuty(parent, roleId, now, idFactory));
    }
  }
  if (added.length)
    touch(plan, now);
  return added;
}

export function updateDuty(plan: SeasonPlan, scope: DutyScope, parentId: string, dutyId: string, patch: { roleId?: string }, now = new Date()): Slot {
  const parent = getDutyParent(plan, scope, parentId);
  const slot = parent.slots.find(candidate => candidate.id === dutyId);
  if (!slot)
    fail("NOT_FOUND", entityNotFoundMessage("Duty", dutyId, parent.slots.map(candidate => candidate.id)));
  if (isDutyOccupied(slot))
    fail("INVALID_STATE", `Cannot edit duty ${dutyId}: unassign it first`);
  if (patch.roleId !== undefined)
    slot.roleId = requireRoleForScope(plan, patch.roleId, scope, parentId).id;
  slot.updatedAt = now;
  parent.updatedAt = now;
  touch(plan, now);
  return slot;
}

export function deleteDuty(plan: SeasonPlan, scope: DutyScope, parentId: string, dutyId: string, now = new Date()): void {
  const parent = getDutyParent(plan, scope, parentId);
  const index = parent.slots.findIndex(candidate => candidate.id === dutyId);
  if (index === -1)
    fail("NOT_FOUND", entityNotFoundMessage("Duty", dutyId, parent.slots.map(candidate => candidate.id)));
  const slot = parent.slots[index]!;
  if (isDutyOccupied(slot)) {
    const state = slot.assignmentStatus === "OPEN" ? "occupied" : slot.assignmentStatus.toLowerCase();
    fail("REFERENCE_CONFLICT", `Cannot delete duty ${dutyId}: ${state}; unassign it first`);
  }
  parent.slots.splice(index, 1);
  parent.updatedAt = now;
  touch(plan, now);
}

// --- Reference validation ---

/** Return human-readable referential-integrity problems without mutating the plan. */
export function validatePlanReferences(plan: SeasonPlan): string[] {
  const issues: string[] = [];
  const missing = (collection: Record<string, unknown>, id: string) => !collection[id];

  for (const member of Object.values(plan.members)) {
    for (const teamId of member.teamIds) {
      if (missing(plan.teams, teamId))
        issues.push(`Member ${member.id} references missing team ${teamId}`);
    }
    for (const skillId of member.skillIds) {
      if (missing(plan.skills, skillId))
        issues.push(`Member ${member.id} references missing skill ${skillId}`);
    }
  }

  for (const role of plan.config.roles) {
    if (role.requiredSkillId && missing(plan.skills, role.requiredSkillId))
      issues.push(`Role ${role.id} requires missing skill ${role.requiredSkillId}`);
  }

  for (const match of Object.values(plan.matches)) {
    if (missing(plan.teams, match.homeTeamId))
      issues.push(`Match ${match.id} references missing home team ${match.homeTeamId}`);
    if (match.helperTeamId && missing(plan.teams, match.helperTeamId))
      issues.push(`Match ${match.id} references missing helper team ${match.helperTeamId}`);
    for (const slot of match.slots) {
      if (!hasRole(plan, slot.roleId))
        issues.push(`Match duty ${match.id}/${slot.id} references missing role ${slot.roleId}`);
      if (slot.assignedMemberId && missing(plan.members, slot.assignedMemberId))
        issues.push(`Match duty ${match.id}/${slot.id} references missing member ${slot.assignedMemberId}`);
    }
  }

  for (const gameday of Object.values(plan.gamedays)) {
    if (!hasLocation(plan, gameday.locationId))
      issues.push(`Gameday ${gameday.id} references missing location ${gameday.locationId}`);
    for (const matchId of gameday.matchIds) {
      if (missing(plan.matches, matchId))
        issues.push(`Gameday ${gameday.id} references missing match ${matchId}`);
    }
    for (const slot of gameday.slots) {
      if (!hasRole(plan, slot.roleId))
        issues.push(`Gameday duty ${gameday.id}/${slot.id} references missing role ${slot.roleId}`);
      if (slot.assignedMemberId && missing(plan.members, slot.assignedMemberId))
        issues.push(`Gameday duty ${gameday.id}/${slot.id} references missing member ${slot.assignedMemberId}`);
    }
  }

  return issues;
}
