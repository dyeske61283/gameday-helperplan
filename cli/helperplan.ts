#!/usr/bin/env node
import type { DutyScope } from "../app/utils/helper-assignment.ts";
import type { SeasonPlan, Slot } from "../app/utils/plan-types.ts";
import type { PlanDocument, PlanExportResult } from "./plan-source.ts";
import process from "node:process";
import { createInterface } from "node:readline/promises";
import {
  assignDuty,
  autoAssignMatchDuties,
  completeClosedAssignments,
  DutyAssignmentError,
  unassignDuty,
} from "../app/utils/helper-assignment.ts";
import {
  addDuty,
  addGameday,
  addLocation,
  addMatch,
  addMember,
  addRole,
  addSkill,
  addTeam,
  deleteDuty,
  deleteGameday,
  deleteLocation,
  deleteMatch,
  deleteMember,
  deleteRole,
  deleteSkill,
  deleteTeam,
  entityNotFoundMessage,
  PlanDomainError,
  updateClub,
  updateDuty,
  updateGameday,
  updateLocation,
  updateMatch,
  updateMember,
  updatePlanSeason,
  updateRole,
  updateSkill,
  updateTeam,
  validatePlanReferences,
} from "../app/utils/plan-entities.ts";
import { isIsoDateTime, ISO_DATETIME_HINT } from "../app/utils/plan-types.ts";
import { CliError } from "./errors.ts";
import { exportPlan, loadPlanDocument, resolvePlanSource, savePlanDocument, updateRemotePlan } from "./plan-source.ts";

type OptionValue = string | boolean;
type ParsedArgs = {
  positionals: string[];
  options: Map<string, OptionValue>;
};

type DispatchResult = {
  command: string;
  entity: string;
  action: string;
  result: unknown;
  mutated: boolean;
  confirmation?: { entity: string; id: string };
};

const VALUE_OPTIONS = new Set([
  "file",
  "now",
  "season",
  "name",
  "league",
  "contact-email",
  "homepage",
  "date",
  "location",
  "match-ids",
  "opening-time",
  "closing-time",
  "notes",
  "time",
  "home-team",
  "away-team",
  "helper-team",
  "role",
  "scope",
  "required-skill",
  "icon",
  "link",
  "note",
  "member",
  "duty",
  "match",
  "gameday",
  "team-ids",
  "skill-ids",
  "url",
  "out",
]);

const BOOLEAN_OPTIONS = new Set([
  "json",
  "yes",
  "help",
  "balance-duty-counts",
  "no-balance-duty-counts",
  "exclude-conflicts",
  "no-exclude-conflicts",
]);

function parseArgs(argv: string[]): ParsedArgs {
  const positionals: string[] = [];
  const options = new Map<string, OptionValue>();
  let parsingOptions = true;

  for (let index = 0; index < argv.length; index++) {
    const argument = argv[index]!;
    if (!parsingOptions) {
      positionals.push(argument);
      continue;
    }
    if (argument === "--") {
      parsingOptions = false;
      continue;
    }
    if (argument === "-h") {
      options.set("help", true);
      continue;
    }
    if (argument === "-y") {
      options.set("yes", true);
      continue;
    }
    if (!argument.startsWith("--")) {
      positionals.push(argument);
      continue;
    }

    const [rawName, inlineValue] = argument.slice(2).split("=", 2);
    const name = rawName!;
    const isNegativeBoolean = name.startsWith("no-") && BOOLEAN_OPTIONS.has(name);
    if (BOOLEAN_OPTIONS.has(name) || isNegativeBoolean) {
      if (inlineValue !== undefined)
        throw new CliError("INVALID_OPTION", `--${name} does not take a value`);
      options.set(name, true);
      continue;
    }
    if (!VALUE_OPTIONS.has(name))
      throw new CliError("USAGE", `Unknown option: --${name}`);
    const value = inlineValue ?? argv[++index];
    if (value === undefined)
      throw new CliError("USAGE", `Missing value for --${name}`);
    options.set(name, value);
  }

  return { positionals, options };
}

function option(args: ParsedArgs, name: string): string | undefined {
  const value = args.options.get(name);
  return typeof value === "string" ? value : undefined;
}

function flag(args: ParsedArgs, name: string): boolean {
  return args.options.get(name) === true;
}

function hasOption(args: ParsedArgs, name: string): boolean {
  return args.options.has(name);
}

function requireOption(args: ParsedArgs, name: string): string {
  const value = option(args, name);
  if (value === undefined || value === "")
    throw new CliError("USAGE", `Missing required option --${name}`);
  return value;
}

function optionList(args: ParsedArgs, name: string): string[] | undefined {
  if (!hasOption(args, name))
    return undefined;
  return (option(args, name) ?? "").split(",").map(value => value.trim()).filter(Boolean);
}

function parseNow(args: ParsedArgs): Date {
  const value = option(args, "now");
  if (!value)
    return new Date();
  if (!isIsoDateTime(value))
    throw new CliError("INVALID_OPTION", `--now must be a valid ISO date-time: ${value}; ${ISO_DATETIME_HINT}`);
  return new Date(value);
}

function parseScope(value: string): DutyScope {
  if (value !== "gameday" && value !== "match")
    throw new CliError("INVALID_OPTION", "--scope must be gameday or match");
  return value;
}

function parseOptionalBoolean(args: ParsedArgs, positive: string, negative: string): boolean | undefined {
  if (flag(args, positive) && flag(args, negative))
    throw new CliError("USAGE", `Use either --${positive} or --${negative}`);
  if (flag(args, positive))
    return true;
  if (flag(args, negative))
    return false;
  return undefined;
}

function requirePositional(positionals: string[], index: number, label: string): string {
  const value = positionals[index];
  if (!value)
    throw new CliError("USAGE", `Missing ${label}`);
  return value;
}

function assertMaxPositionals(positionals: string[], max: number, usage: string): void {
  if (positionals.length > max)
    throw new CliError("USAGE", `Unexpected argument "${positionals[max]}". Usage: ${usage}`);
}

function entityLabel(entity: string): string {
  if (entity === "matches")
    return "match";
  if (entity === "duties")
    return "duty";
  return entity.endsWith("s") ? entity.slice(0, -1) : entity;
}

function idOf(value: unknown): string {
  return typeof value === "object" && value && "id" in value ? String((value as { id: unknown }).id) : "";
}

function displayName(value: unknown): string {
  return typeof value === "object" && value && "name" in value ? String((value as { name: unknown }).name) : "";
}

function scopeCommand(scope: DutyScope): string {
  return scope === "gameday" ? "gamedays" : "matches";
}

function dutyParent(plan: SeasonPlan, scope: DutyScope, parentId: string): { slots: Slot[] } {
  const collection = scope === "gameday" ? plan.gamedays : plan.matches;
  const parent = collection[parentId];
  if (!parent)
    throw new CliError("NOT_FOUND", entityNotFoundMessage(scope === "gameday" ? "Gameday" : "Match", parentId, Object.keys(collection)));
  return parent;
}

function findDuty(plan: SeasonPlan, scope: DutyScope, parentId: string, dutyId: string): Slot {
  const parent = dutyParent(plan, scope, parentId);
  const slot = parent.slots.find(candidate => candidate.id === dutyId);
  if (!slot)
    throw new CliError("NOT_FOUND", entityNotFoundMessage("Duty", dutyId, parent.slots.map(candidate => candidate.id)));
  return slot;
}

function requireEntity<T>(collection: Record<string, T>, id: string, label: string): T {
  const entity = collection[id];
  if (!entity)
    throw new CliError("NOT_FOUND", entityNotFoundMessage(label, id, Object.keys(collection)));
  return entity;
}

function findInArray<T extends { id: string }>(items: T[], id: string, label: string): T {
  const entity = items.find(candidate => candidate.id === id);
  if (!entity)
    throw new CliError("NOT_FOUND", entityNotFoundMessage(label, id, items.map(candidate => candidate.id)));
  return entity;
}

function listEntities(plan: SeasonPlan, entity: string): unknown[] {
  switch (entity) {
    case "teams": return Object.values(plan.teams);
    case "members": return Object.values(plan.members);
    case "skills": return Object.values(plan.skills);
    case "gamedays": return Object.values(plan.gamedays);
    case "matches": return Object.values(plan.matches);
    default: throw new CliError("UNSUPPORTED_COMMAND", `Cannot list ${entity}`);
  }
}

function showEntity(plan: SeasonPlan, entity: string, id: string): unknown {
  switch (entity) {
    case "teams": return requireEntity(plan.teams, id, "Team");
    case "members": return requireEntity(plan.members, id, "Member");
    case "skills": return requireEntity(plan.skills, id, "Skill");
    case "gamedays": return requireEntity(plan.gamedays, id, "Gameday");
    case "matches": return requireEntity(plan.matches, id, "Match");
    default: throw new CliError("UNSUPPORTED_COMMAND", `Cannot show ${entity}`);
  }
}

function deleteEntity(plan: SeasonPlan, entity: string, id: string, now: Date): void {
  switch (entity) {
    case "teams": {
      deleteTeam(plan, id, now);
      return;
    }
    case "members": {
      deleteMember(plan, id, now);
      return;
    }
    case "skills": {
      deleteSkill(plan, id, now);
      return;
    }
    case "gamedays": {
      deleteGameday(plan, id, now);
      return;
    }
    case "matches": {
      deleteMatch(plan, id, now);
      return;
    }
    default: throw new CliError("UNSUPPORTED_COMMAND", `Cannot delete ${entity}`);
  }
}

function planSummary(plan: SeasonPlan) {
  return {
    id: plan.id,
    season: plan.season,
    rev: plan.rev,
    schemaVersion: plan.schemaVersion,
    club: plan.club,
    lastUpdated: plan.lastUpdated,
  };
}

function dispatchEntity(plan: SeasonPlan, entity: string, positionals: string[], args: ParsedArgs, now: Date): DispatchResult {
  const action = requirePositional(positionals, 0, `${entity} action`);
  const command = `${entity} ${action}`;
  assertMaxPositionals(positionals, action === "show" || action === "edit" || action === "delete" ? 2 : 1, `${command} [id] [options]`);

  if (action === "list") {
    return { command, entity, action, result: listEntities(plan, entity), mutated: false };
  }

  if (action === "show") {
    const id = requirePositional(positionals, 1, `${entity} ID`);
    return { command, entity, action, result: showEntity(plan, entity, id), mutated: false };
  }

  if (action === "delete") {
    const id = requirePositional(positionals, 1, `${entity} ID`);
    deleteEntity(plan, entity, id, now);
    return { command, entity, action, result: { id }, mutated: true, confirmation: { entity: entityLabel(entity), id } };
  }

  if (action === "add") {
    let result: unknown;
    switch (entity) {
      case "teams":
        result = addTeam(plan, { name: requireOption(args, "name"), league: option(args, "league") }, now);
        break;
      case "members":
        result = addMember(plan, {
          name: requireOption(args, "name"),
          teamIds: optionList(args, "team-ids") ?? [],
          skillIds: optionList(args, "skill-ids") ?? [],
        }, now);
        break;
      case "skills":
        result = addSkill(plan, { name: requireOption(args, "name") }, now);
        break;
      case "gamedays":
        result = addGameday(plan, {
          date: requireOption(args, "date"),
          locationId: requireOption(args, "location"),
          matchIds: optionList(args, "match-ids") ?? [],
          openingTime: option(args, "opening-time"),
          closingTime: option(args, "closing-time"),
          notes: option(args, "notes"),
        }, now);
        break;
      case "matches":
        result = addMatch(plan, {
          time: requireOption(args, "time"),
          homeTeamId: requireOption(args, "home-team"),
          awayTeamName: requireOption(args, "away-team"),
          helperTeamId: option(args, "helper-team"),
        }, now);
        break;
      default:
        throw new CliError("UNSUPPORTED_COMMAND", `Cannot add ${entity}`);
    }
    return { command, entity, action, result, mutated: true };
  }

  if (action === "edit") {
    const id = requirePositional(positionals, 1, `${entity} ID`);
    let result: unknown;
    switch (entity) {
      case "teams": {
        const patch: { name?: string; league?: string | null } = {};
        if (hasOption(args, "name"))
          patch.name = option(args, "name");
        if (hasOption(args, "league"))
          patch.league = option(args, "league") ?? "";
        result = updateTeam(plan, id, patch, now);
        break;
      }
      case "members": {
        const patch: { name?: string; teamIds?: string[]; skillIds?: string[] } = {};
        if (hasOption(args, "name"))
          patch.name = option(args, "name");
        const teamIds = optionList(args, "team-ids");
        if (teamIds)
          patch.teamIds = teamIds;
        const skillIds = optionList(args, "skill-ids");
        if (skillIds)
          patch.skillIds = skillIds;
        result = updateMember(plan, id, patch, now);
        break;
      }
      case "skills":
        result = updateSkill(plan, id, { name: option(args, "name") }, now);
        break;
      case "gamedays": {
        const patch: {
          date?: string;
          locationId?: string;
          matchIds?: string[];
          openingTime?: string | null;
          closingTime?: string | null;
          notes?: string | null;
        } = {};
        if (hasOption(args, "date"))
          patch.date = option(args, "date");
        if (hasOption(args, "location"))
          patch.locationId = option(args, "location");
        const matchIds = optionList(args, "match-ids");
        if (matchIds)
          patch.matchIds = matchIds;
        if (hasOption(args, "opening-time"))
          patch.openingTime = option(args, "opening-time") ?? "";
        if (hasOption(args, "closing-time"))
          patch.closingTime = option(args, "closing-time") ?? "";
        if (hasOption(args, "notes"))
          patch.notes = option(args, "notes") ?? "";
        result = updateGameday(plan, id, patch, now);
        break;
      }
      case "matches": {
        const patch: { time?: string; homeTeamId?: string; awayTeamName?: string; helperTeamId?: string | null } = {};
        if (hasOption(args, "time"))
          patch.time = option(args, "time");
        if (hasOption(args, "home-team"))
          patch.homeTeamId = option(args, "home-team");
        if (hasOption(args, "away-team"))
          patch.awayTeamName = option(args, "away-team");
        if (hasOption(args, "helper-team"))
          patch.helperTeamId = option(args, "helper-team") ?? "";
        result = updateMatch(plan, id, patch, now);
        break;
      }
      default:
        throw new CliError("UNSUPPORTED_COMMAND", `Cannot edit ${entity}`);
    }
    return { command, entity, action, result, mutated: true };
  }

  throw new CliError("USAGE", `Unknown ${entity} action: ${action}`);
}

function dispatchDuties(plan: SeasonPlan, scope: DutyScope, positionals: string[], args: ParsedArgs, now: Date): DispatchResult {
  const action = requirePositional(positionals, 0, `${scope} duty action`);
  const parentId = requirePositional(positionals, 1, `${scope} ID`);
  const entity = "duty";
  const command = `${scopeCommand(scope)} duties ${action}`;
  assertMaxPositionals(positionals, action === "show" || action === "edit" || action === "delete" ? 3 : 2, `${command} <${scope}Id> [dutyId] [options]`);

  if (action === "list") {
    return { command, entity, action, result: dutyParent(plan, scope, parentId).slots, mutated: false };
  }
  if (action === "show") {
    const dutyId = requirePositional(positionals, 2, "duty ID");
    return { command, entity, action, result: findDuty(plan, scope, parentId, dutyId), mutated: false };
  }
  if (action === "add") {
    return {
      command,
      entity,
      action,
      result: addDuty(plan, scope, parentId, { roleId: requireOption(args, "role") }, now),
      mutated: true,
    };
  }
  if (action === "edit") {
    const dutyId = requirePositional(positionals, 2, "duty ID");
    const patch: { roleId?: string } = {};
    if (hasOption(args, "role"))
      patch.roleId = option(args, "role");
    return { command, entity, action, result: updateDuty(plan, scope, parentId, dutyId, patch, now), mutated: true };
  }
  if (action === "delete") {
    const dutyId = requirePositional(positionals, 2, "duty ID");
    deleteDuty(plan, scope, parentId, dutyId, now);
    return { command, entity, action, result: { id: dutyId, parentId }, mutated: true, confirmation: { entity, id: dutyId } };
  }
  throw new CliError("USAGE", `Unknown duty action: ${action}`);
}

function dispatchConfig(plan: SeasonPlan, kind: "roles" | "locations", positionals: string[], args: ParsedArgs, now: Date): DispatchResult {
  const action = requirePositional(positionals, 0, `${kind} action`);
  const entity = kind === "roles" ? "role" : "location";
  const command = `config ${kind} ${action}`;
  assertMaxPositionals(positionals, action === "show" || action === "edit" || action === "delete" ? 2 : 1, `${command} [id] [options]`);

  if (action === "list") {
    return { command, entity, action, result: kind === "roles" ? plan.config.roles : plan.config.locations, mutated: false };
  }
  if (action === "show") {
    const id = requirePositional(positionals, 1, `${entity} ID`);
    const items: Array<{ id: string }> = kind === "roles" ? plan.config.roles : plan.config.locations;
    const result = findInArray(items, id, kind === "roles" ? "Role" : "Location");
    return { command, entity, action, result, mutated: false };
  }
  if (action === "add") {
    const result = kind === "roles"
      ? addRole(plan, {
          name: requireOption(args, "name"),
          scope: parseScope(requireOption(args, "scope")),
          requiredSkillId: option(args, "required-skill"),
          icon: option(args, "icon"),
        }, now)
      : addLocation(plan, {
          name: requireOption(args, "name"),
          link: option(args, "link"),
          note: option(args, "note"),
        }, now);
    return { command, entity, action, result, mutated: true };
  }
  if (action === "edit") {
    const id = requirePositional(positionals, 1, `${entity} ID`);
    let result: unknown;
    if (kind === "roles") {
      const patch: { name?: string; scope?: DutyScope; requiredSkillId?: string | null; icon?: string | null } = {};
      if (hasOption(args, "name"))
        patch.name = option(args, "name");
      if (hasOption(args, "scope"))
        patch.scope = parseScope(requireOption(args, "scope"));
      if (hasOption(args, "required-skill"))
        patch.requiredSkillId = option(args, "required-skill") ?? "";
      if (hasOption(args, "icon"))
        patch.icon = option(args, "icon") ?? "";
      result = updateRole(plan, id, patch, now);
    }
    else {
      const patch: { name?: string; link?: string | null; note?: string | null } = {};
      if (hasOption(args, "name"))
        patch.name = option(args, "name");
      if (hasOption(args, "link"))
        patch.link = option(args, "link") ?? "";
      if (hasOption(args, "note"))
        patch.note = option(args, "note") ?? "";
      result = updateLocation(plan, id, patch, now);
    }
    return { command, entity, action, result, mutated: true };
  }
  if (action === "delete") {
    const id = requirePositional(positionals, 1, `${entity} ID`);
    if (kind === "roles")
      deleteRole(plan, id, now);
    else
      deleteLocation(plan, id, now);
    return { command, entity, action, result: { id }, mutated: true, confirmation: { entity, id } };
  }
  throw new CliError("USAGE", `Unknown config ${kind} action: ${action}`);
}

async function dispatchRemote(args: ParsedArgs): Promise<DispatchResult> {
  const action = requirePositional(args.positionals, 1, "remote action");
  assertMaxPositionals(args.positionals, 2, "remote update --url <shared-url> --file <path>");
  if (action !== "update")
    throw new CliError("USAGE", `Unknown remote action: ${action}`);
  // eslint-disable-next-line node/no-process-env
  const url = option(args, "url") ?? process.env.HELPERPLAN_URL;
  if (!url)
    throw new CliError("USAGE", "Missing required option --url (or set HELPERPLAN_URL)");
  const result = await updateRemotePlan(url, requireOption(args, "file"));
  return { command: "remote update", entity: "plan", action: "update", result, mutated: true };
}

async function dispatch(plan: SeasonPlan, positionals: string[], args: ParsedArgs, now: Date): Promise<DispatchResult> {
  const command = requirePositional(positionals, 0, "command");
  const rest = positionals.slice(1);

  if (command === "plan") {
    assertMaxPositionals(rest, 1, "plan show|edit|export [options]");
    const action = requirePositional(rest, 0, "plan action");
    if (action === "show")
      return { command: "plan show", entity: "plan", action, result: planSummary(plan), mutated: false };
    if (action === "export")
      return { command: "plan export", entity: "plan", action, result: await exportPlan(plan, requireOption(args, "out")), mutated: false };
    if (action === "edit") {
      updatePlanSeason(plan, requireOption(args, "season"), now);
      return { command: "plan edit", entity: "plan", action, result: planSummary(plan), mutated: true };
    }
    throw new CliError("USAGE", `Unknown plan action: ${action}`);
  }

  if (command === "club") {
    assertMaxPositionals(rest, 1, "club show|edit [options]");
    const action = requirePositional(rest, 0, "club action");
    if (action === "show" || action === "list")
      return { command: `club ${action}`, entity: "club", action, result: plan.club, mutated: false };
    if (action === "edit") {
      const patch: { name?: string; contactEmail?: string; homepage?: string } = {};
      if (hasOption(args, "name"))
        patch.name = option(args, "name");
      if (hasOption(args, "contact-email"))
        patch.contactEmail = option(args, "contact-email") ?? "";
      if (hasOption(args, "homepage"))
        patch.homepage = option(args, "homepage") ?? "";
      return { command: "club edit", entity: "club", action, result: updateClub(plan, patch, now), mutated: true };
    }
    throw new CliError("UNSUPPORTED_COMMAND", `Club is a singleton; use club show or club edit`);
  }

  if ((command === "gamedays" || command === "matches") && rest[0] === "duties")
    return dispatchDuties(plan, command === "gamedays" ? "gameday" : "match", rest.slice(1), args, now);

  if (command === "teams" || command === "members" || command === "skills" || command === "gamedays" || command === "matches")
    return dispatchEntity(plan, command, rest, args, now);

  if (command === "roles")
    return dispatchConfig(plan, "roles", rest, args, now);
  if (command === "locations")
    return dispatchConfig(plan, "locations", rest, args, now);
  if (command === "config") {
    const kind = requirePositional(rest, 0, "config type");
    if (kind !== "roles" && kind !== "locations")
      throw new CliError("USAGE", "config must be followed by roles or locations");
    return dispatchConfig(plan, kind, rest.slice(1), args, now);
  }

  if (command === "validate") {
    assertMaxPositionals(rest, 0, "validate [options]");
    const issues = validatePlanReferences(plan);
    if (issues.length)
      throw new CliError("VALIDATION", `Plan is invalid: ${issues.join("; ")}`);
    return {
      command: "validate",
      entity: "plan",
      action: "validate",
      result: { valid: true, planId: plan.id, schemaVersion: plan.schemaVersion },
      mutated: false,
    };
  }

  if (command === "assign" || command === "unassign") {
    assertMaxPositionals(rest, 0, `${command} --match|--gameday <id> --duty <id> [--member <id>]`);
    const matchId = option(args, "match");
    const gamedayId = option(args, "gameday");
    if (!!matchId === !!gamedayId)
      throw new CliError("USAGE", "Use exactly one of --match or --gameday");
    const scope: DutyScope = matchId ? "match" : "gameday";
    const ref = { scope, parentId: (matchId ?? gamedayId)!, dutyId: requireOption(args, "duty") };
    if (command === "assign") {
      const memberId = requireOption(args, "member");
      const slot = assignDuty(plan, ref, memberId, now);
      return {
        command,
        entity: "duty",
        action: command,
        result: { ...ref, assignedMemberId: slot.assignedMemberId, assignmentStatus: slot.assignmentStatus },
        mutated: true,
      };
    }
    const slot = unassignDuty(plan, ref, now);
    return {
      command,
      entity: "duty",
      action: command,
      result: { ...ref, assignedMemberId: slot.assignedMemberId, assignmentStatus: slot.assignmentStatus },
      mutated: true,
    };
  }

  if (command === "auto-assign") {
    assertMaxPositionals(rest, 2, "auto-assign match <matchId> [options]");
    if (rest[0] !== "match")
      throw new CliError("USAGE", "Use auto-assign match <matchId>");
    const matchId = requirePositional(rest, 1, "match ID");
    if (!plan.matches[matchId])
      throw new CliError("NOT_FOUND", entityNotFoundMessage("Match", matchId, Object.keys(plan.matches)));
    const result = autoAssignMatchDuties(plan, matchId, {
      now,
      balanceDutyCounts: parseOptionalBoolean(args, "balance-duty-counts", "no-balance-duty-counts"),
      excludeConflicts: parseOptionalBoolean(args, "exclude-conflicts", "no-exclude-conflicts"),
    });
    return { command: "auto-assign match", entity: "match", action: "auto-assign", result, mutated: true };
  }

  if (command === "complete-assignments") {
    assertMaxPositionals(rest, 0, "complete-assignments [options]");
    const completedCount = completeClosedAssignments(plan, now);
    return {
      command,
      entity: "duty",
      action: "complete-assignments",
      result: { completedCount },
      mutated: completedCount > 0,
    };
  }

  throw new CliError("USAGE", `Unknown command: ${command}`);
}

function formatValue(value: unknown): string {
  if (value === null || value === undefined)
    return "-";
  if (value instanceof Date)
    return value.toISOString();
  if (Array.isArray(value))
    return value.length ? value.join(", ") : "-";
  if (typeof value === "object")
    return JSON.stringify(value);
  return String(value);
}

function formatListLine(entity: string, value: unknown): string {
  const item = value as Record<string, unknown>;
  switch (entity) {
    case "team": return [item.id, item.name, item.league ?? "-"].join("\t");
    case "member": return [item.id, item.name, formatValue(item.teamIds), formatValue(item.skillIds)].join("\t");
    case "skill": return [item.id, item.name].join("\t");
    case "gameday": return [item.id, item.date, item.locationId, `matches=${(item.matchIds as unknown[]).length}`, `duties=${(item.slots as unknown[]).length}`].join("\t");
    case "match": return [item.id, new Date(String(item.time)).toISOString(), `${item.homeTeamId} vs ${item.awayTeamName}`, item.helperTeamId ?? "-"].join("\t");
    case "role": return [item.id, item.name, item.scope, item.requiredSkillId ?? "-"].join("\t");
    case "location": return [item.id, item.name, item.link ?? "-"].join("\t");
    case "duty": return [item.id, item.roleId, item.assignmentStatus, item.assignedMemberId ?? item.customHelperName ?? "-"].join("\t");
    default: return JSON.stringify(value);
  }
}

function printEntity(value: unknown): void {
  if (typeof value !== "object" || value === null) {
    process.stdout.write(`${formatValue(value)}\n`);
    return;
  }
  for (const [key, entry] of Object.entries(value))
    process.stdout.write(`${key}: ${formatValue(entry)}\n`);
}

function writeHuman(result: DispatchResult): void {
  const { command, entity, action } = result;
  if (action === "list") {
    if (!Array.isArray(result.result)) {
      printEntity(result.result);
      return;
    }
    if (result.result.length === 0)
      process.stdout.write(`No ${entity} found.\n`);
    for (const item of result.result)
      process.stdout.write(`${formatListLine(entityLabel(entity), item)}\n`);
    return;
  }
  if (action === "show") {
    printEntity(result.result);
    return;
  }
  if (action === "validate") {
    process.stdout.write(`Plan valid: ${(result.result as { planId: string }).planId} (schema v${(result.result as { schemaVersion: number }).schemaVersion}).\n`);
    return;
  }
  if (action === "export") {
    const summary = result.result as PlanExportResult;
    process.stdout.write(`Exported plan to ${summary.path} (rev ${summary.rev}, schema v${summary.schemaVersion}).\n`);
    return;
  }
  if (action === "auto-assign") {
    const summary = result.result as { assignedCount: number; unassignedSlotIds: string[] };
    process.stdout.write(`Assigned ${summary.assignedCount} duty/duties. Unfilled: ${summary.unassignedSlotIds.length ? summary.unassignedSlotIds.join(", ") : "none"}.\n`);
    return;
  }
  if (action === "complete-assignments") {
    process.stdout.write(`Completed ${(result.result as { completedCount: number }).completedCount} assignment(s).\n`);
    return;
  }
  if (action === "assign" || action === "unassign") {
    const summary = result.result as { scope: DutyScope; parentId: string; dutyId: string; assignedMemberId: string | null };
    process.stdout.write(`${action === "assign" ? "Assigned" : "Unassigned"} ${summary.dutyId} (${summary.scope} ${summary.parentId})${action === "assign" ? ` to ${summary.assignedMemberId}` : ""}.\n`);
    return;
  }
  if (action === "update") {
    const summary = result.result as { planId: string; revision: number; url: string };
    process.stdout.write(`Updated plan ${summary.planId} (revision ${summary.revision}).\n${summary.url}\n`);
    return;
  }
  if (action === "add" || action === "edit" || action === "delete") {
    const verb = action === "add" ? "Added" : action === "edit" ? "Updated" : "Deleted";
    const id = action === "delete" ? (result.result as { id: string }).id : idOf(result.result);
    const name = action === "delete" ? "" : displayName(result.result);
    process.stdout.write(`${verb} ${entityLabel(entity)} ${id}${name ? ` (${name})` : ""}.\n`);
    return;
  }
  process.stdout.write(`${command}: ${JSON.stringify(result.result)}\n`);
}

const HELP_TEXT = `helperplan - maintainer CLI for plan operations

Usage:
  helperplan <command> [action] [id] [options]

Plan source (choose exactly one):
  --file <path>           Decrypted SeasonPlan JSON file
  HELPERPLAN_URL=<url>    Shared plan URL with #key=<decryption key>

Global options:
  --json                  Stable machine-readable stdout
  --now <ISO timestamp>   Deterministic time for mutations and completion
  --yes                   Skip the interactive delete confirmation
  --help                  Show this help

Entities:
  plan show
  plan edit --season <season>
  plan export --out <path>  Write the decrypted plan to a file (migrates legacy schemas)
  club show|list
  club edit [--name] [--contact-email] [--homepage]

  teams add --name <name> [--league <league>]
  teams list|show <id>|delete <id>
  teams edit <id> [--name <name>] [--league <league>]

  members add --name <name> [--team-ids <a,b>] [--skill-ids <a,b>]
  members list|show <id>|delete <id>
  members edit <id> [--name] [--team-ids] [--skill-ids]

  skills add --name <name>
  skills list|show <id>|delete <id>
  skills edit <id> [--name <name>]

  config roles add --name <name> --scope <gameday|match> [--required-skill <id>] [--icon <icon>]
  config roles list|show <id>|delete <id>
  config roles edit <id> [--name] [--scope] [--required-skill] [--icon]
  config locations add --name <name> [--link <url>] [--note <text>]
  config locations list|show <id>|delete <id>
  config locations edit <id> [--name] [--link] [--note]
  roles ... / locations ... are aliases for config roles/locations

  gamedays add --date <YYYY-MM-DD> --location <locationId> [--match-ids <a,b>] [--opening-time HH:MM[:SS]] [--closing-time HH:MM[:SS]] [--notes <text>]
  gamedays list|show <id>|delete <id>
  gamedays edit <id> [--date] [--location] [--match-ids] [--opening-time] [--closing-time] [--notes]
  matches add --time <ISO date-time> --home-team <teamId> --away-team <name> [--helper-team <teamId>]
  matches list|show <id>|delete <id>
  matches edit <id> [--time] [--home-team] [--away-team] [--helper-team]

Duties (nested under a gameday or match):
  gamedays duties list|show|add|edit|delete <gamedayId> [dutyId] [--role <roleId>]
  matches duties list|show|add|edit|delete <matchId> [dutyId] [--role <roleId>]

Plan actions:
  validate
  assign --match <matchId> --duty <dutyId> --member <memberId>
  assign --gameday <gamedayId> --duty <dutyId> --member <memberId>
  unassign --match <matchId> --duty <dutyId>
  unassign --gameday <gamedayId> --duty <dutyId>
  auto-assign match <matchId> [--no-balance-duty-counts] [--no-exclude-conflicts]
  complete-assignments

Remote update:
  remote update --url <shared-url> --file <path>
    Push a local decrypted plan file to an existing shared plan, reusing the
    URL's key so the original link keeps decrypting the new revision.
    --url defaults to HELPERPLAN_URL when omitted.

Examples:
  helperplan teams add --name "Men 1" --file plan.json
  HELPERPLAN_URL="https://example.com/plans/<id>#key=<key>" helperplan teams list
  HELPERPLAN_URL="https://example.com/plans/<id>#key=<key>" helperplan plan export --out season.json
  helperplan remote update --url "https://example.com/plans/<id>#key=<key>" --file plan.json
  helperplan auto-assign match match-1 --file plan.json --now 2026-10-25T12:00:00Z
`;

async function confirmDeletion(confirmation: { entity: string; id: string }, args: ParsedArgs): Promise<boolean> {
  if (flag(args, "yes"))
    return true;
  if (!process.stdin.isTTY)
    throw new CliError("CONFIRMATION_REQUIRED", "Deletion requires --yes when input is not a terminal");

  const readline = createInterface({ input: process.stdin, output: process.stderr });
  try {
    const answer = await readline.question(`Delete ${confirmation.entity} ${confirmation.id}? [y/N] `);
    return /^y(?:es)?$/i.test(answer.trim());
  }
  finally {
    readline.close();
  }
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.positionals.length === 0 || flag(args, "help")) {
    process.stdout.write(HELP_TEXT);
    return;
  }

  const json = flag(args, "json");
  const now = parseNow(args);

  if (args.positionals[0] === "remote") {
    const result = await dispatchRemote(args);
    if (json)
      process.stdout.write(`${JSON.stringify({ command: result.command, result: result.result })}\n`);
    else
      writeHuman(result);
    return;
  }

  // eslint-disable-next-line node/no-process-env
  const source = resolvePlanSource(option(args, "file"), process.env.HELPERPLAN_URL);
  const document: PlanDocument = await loadPlanDocument(source);
  const result = await dispatch(document.plan, args.positionals, args, now);

  if (result.confirmation) {
    const confirmed = await confirmDeletion(result.confirmation, args);
    if (!confirmed) {
      if (json)
        process.stdout.write(`${JSON.stringify({ command: result.command, result: { cancelled: true } })}\n`);
      else
        process.stdout.write("Deletion cancelled.\n");
      return;
    }
  }

  if (result.mutated)
    await savePlanDocument(document, now);
  if (result.command === "plan edit")
    result.result = planSummary(document.plan);

  if (json)
    process.stdout.write(`${JSON.stringify({ command: result.command, result: result.result })}\n`);
  else
    writeHuman(result);
}

main().catch((error: unknown) => {
  const wantsJson = process.argv.includes("--json");
  const code = error instanceof CliError
    ? error.code
    : error instanceof PlanDomainError || error instanceof DutyAssignmentError
      ? error.code
      : "ERROR";
  const message = error instanceof Error ? error.message : String(error);
  if (wantsJson)
    process.stderr.write(`${JSON.stringify({ error: { code, message } })}\n`);
  else
    process.stderr.write(`helperplan: ${code}: ${message}\n`);
  process.exitCode = error instanceof CliError ? error.exitCode : 1;
});
