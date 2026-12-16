#!/usr/bin/env python3
"""Build a Helperplan SeasonPlan JSON from the nuLiga offline snapshot.

Only real home fixtures are imported: played/pending meetings of the club in
the regular season that carry a venue. Friendlies (meetingNr 0) and the SR
"Spielrunde" placeholders (home == guest, no venue/detail) are skipped.

Usage:
  python3 scripts/nuliga/nuliga_to_plan.py --dataset ./nuliga_data/26_27/dataset.json \
      --out ./nuliga_data/26_27/helperplan-2026-2027.json
"""

import argparse
import json
import os
import re
import time
import uuid
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

LOCAL_TZ = ZoneInfo("Europe/Berlin")
FESTIVAL_LEAGUES = {"SR GE", "SR Minis"}
DEFAULT_ROLES = [
    {"id": "timekeeper", "name": "Timekeeper", "requiredSkillId": "", "scope": "gameday"},
    {"id": "scorekeeper", "name": "Scorekeeper", "requiredSkillId": "", "scope": "match"},
    {"id": "floor_manager", "name": "Floor Manager", "requiredSkillId": "", "scope": "match"},
    {"id": "media_liaison", "name": "Media Liaison", "requiredSkillId": "", "scope": "match"},
]


def slug(value):
    value = str(value).lower()
    for src, dst in (("ä", "ae"), ("ö", "oe"), ("ü", "ue"), ("ß", "ss")):
        value = value.replace(src, dst)
    return re.sub(r"[^a-z0-9]+", "-", value).strip("-")


def season_label(nickname):
    left, right = nickname.split("/")
    return f"{left[:4]}/{right[:4]}" if len(left) == 4 else f"20{left}/20{right}"


def league_class(league):
    return str(league).split()[-1]


def utc_iso(value):
    dt = datetime.fromisoformat(value.replace("Z", "+00:00")).astimezone(timezone.utc)
    return dt.strftime("%Y-%m-%dT%H:%M:%S.000Z")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dataset", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--season", default="26/27")
    ap.add_argument("--plan-id", default=None, help="reuse an existing plan id (re-seed)")
    ap.add_argument("--rev", type=int, default=1)
    args = ap.parse_args()

    with open(args.dataset, encoding="utf-8") as f:
        dataset = json.load(f)
    rosters_path = os.path.join(os.path.dirname(os.path.abspath(args.dataset)), "rosters.json")
    with open(rosters_path, encoding="utf-8") as f:
        rosters = json.load(f).get(args.season, [])

    now = int(time.time() * 1000)
    teams = {
        (t["teamName"], t["leagueNickname"]): t
        for t in dataset["teams"] if t["seasonNickname"] == args.season
    }

    plan_teams = {}
    team_id_by_key = {}
    for (name, league), team in teams.items():
        team_id = f"team-{slug(team['teamContestName'])}"
        team_id_by_key[(name, league)] = team_id
        plan_teams[team_id] = {
            "id": team_id,
            "name": team["teamContestName"],
            "league": league,
            "isManual": False,
            "updatedAt": now,
        }

    # Roster players of the club's own teams become members, keyed by the
    # nuLiga external id so multi-team players merge into one member.
    members = {}
    roster_teams = 0
    for entry in rosters:
        team_id = team_id_by_key.get((entry["teamName"], entry["leagueNickname"]))
        if not team_id:
            candidates = [tid for (name, league), tid in team_id_by_key.items()
                          if name == entry["teamName"]
                          and league_class(league).lower() == league_class(entry["leagueNickname"]).lower()]
            team_id = candidates[0] if len(candidates) == 1 else None
        if not team_id:
            continue
        roster_teams += 1
        for player in entry["players"]:
            name = f"{player.get('firstname', '')} {player.get('lastname', '')}".strip()
            # nuLiga gives the same person different ids per lineup (PE/PL/OF),
            # so the display name is the only stable key across games.
            member_id = f"member-{slug(name)}"
            member = members.setdefault(member_id, {
                "id": member_id,
                "name": name,
                "teamIds": [],
                "skillIds": [],
                "isManual": False,
                "updatedAt": now,
            })
            if team_id not in member["teamIds"]:
                member["teamIds"].append(team_id)

    home = [
        m for m in dataset["meetings"]
        if m["seasonNickname"] == args.season
        and m["homeIsClub"]
        and m["venue"]
        and m["meetingNr"]
        and m["leagueNickname"] not in FESTIVAL_LEAGUES
    ]
    home.sort(key=lambda m: m["scheduled"])

    locations = {}
    matches = {}
    gamedays = {}
    by_day = defaultdict(list)
    skipped = []
    for m in home:
        key = (m["home"]["teamName"], m["leagueNickname"])
        team_id = team_id_by_key.get(key)
        if not team_id:
            # A team can appear under a second league code in a later round
            # (e.g. Bezirksliga VR -> Bezirksklasse HR); match by age class.
            candidates = [tid for (name, league), tid in team_id_by_key.items()
                          if name == key[0] and league_class(league) == league_class(key[1])]
            if len(candidates) == 1:
                team_id = candidates[0]
        if not team_id:
            skipped.append(f"{m['meetingNr']}: no team for {key}")
            continue
        aid = f"loc-{slug(m['venue'])}"
        locations[aid] = {"id": aid, "name": m["venue"]}
        mid = f"match-{m['meetingNr']}"
        matches[mid] = {
            "id": mid,
            "time": utc_iso(m["scheduled"]),
            "homeTeamId": team_id,
            "awayTeamName": m["guest"]["teamName"],
            "helperTeamId": team_id,
            "slots": [],
            "updatedAt": now,
        }
        local = datetime.fromisoformat(m["scheduled"].replace("Z", "+00:00")).astimezone(LOCAL_TZ)
        by_day[(local.date().isoformat(), aid)].append((mid, local))

    for (date, aid), entries in sorted(by_day.items()):
        times = [t for _, t in entries]
        opening = (min(times) - timedelta(minutes=60)).strftime("%H:%M")
        closing = (max(times) + timedelta(minutes=90)).strftime("%H:%M")
        gid = f"gameday-{date}-{aid.removeprefix('loc-')}"
        gamedays[gid] = {
            "id": gid,
            "date": date,
            "locationId": aid,
            "matchIds": [mid for mid, _ in sorted(entries, key=lambda e: e[1])],
            "slots": [],
            "openingTime": opening,
            "closingTime": closing,
            "notes": "",
            "updatedAt": now,
        }

    plan = {
        "id": args.plan_id or str(uuid.uuid4()),
        "schemaVersion": 2,
        "rev": args.rev,
        "lastUpdated": now,
        "club": {
            "id": str(dataset["club"]["clubNr"]),
            "name": dataset["club"]["clubName"],
            "contactEmail": "",
            "homepage": "",
            "lastUpdated": now,
        },
        "season": season_label(args.season),
        "members": dict(sorted(members.items(), key=lambda kv: kv[1]["name"])),
        "teams": plan_teams,
        "skills": {},
        "gamedays": gamedays,
        "matches": matches,
        "config": {
            "roles": DEFAULT_ROLES,
            "locations": sorted(locations.values(), key=lambda loc: loc["name"]),
        },
    }

    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(plan, f, indent=2, ensure_ascii=False)

    print(f"{plan['club']['name']} {plan['season']}: "
          f"{len(plan['teams'])} teams, {len(members)} members from {roster_teams} rosters, "
          f"{len(matches)} home matches, {len(gamedays)} gamedays, "
          f"{len(locations)} locations -> {args.out}")
    if skipped:
        print("SKIPPED:")
        for line in skipped:
            print("  -", line)


if __name__ == "__main__":
    main()
