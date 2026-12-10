#!/usr/bin/env python3
"""Snapshot a whole club's nuLiga data for the active season(s) into a
self-contained, offline-usable directory.

Scope: every team the club fields in the currently active seasons, all of the
club's meetings (incl. friendlies), the full standings table of every group
they play in, and per-meeting details (version, events, lineups) where nuLiga
has published them. Output is raw JSON plus a normalised dataset.json, a
checksummed manifest.json and a README.

Usage:
  python3 scripts/nuliga/extract_club_season.py --club 90424 --out ./nuliga_data/26_27
  python3 extract_club_season.py --club 90424 --out OUT --seasons "26/27,FS 26/27"
"""

import argparse
import hashlib
import json
import os
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from collections import defaultdict
from datetime import datetime, timezone

BASE = "https://hbde-app.liga.nu/rs/federation/BHV"
UA = "Mozilla/5.0"
SLEEP = 0.25
RETRIES = 3

requests_made = 0


def fetch_json(url, missing_ok=False):
    """GET a JSON doc. Returns None on 404 when missing_ok, raises otherwise."""
    global requests_made
    last = None
    for attempt in range(RETRIES):
        time.sleep(SLEEP)
        req = urllib.request.Request(url, headers={"Accept": "application/json", "User-Agent": UA})
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                raw = r.read().decode("utf-8")
            if not raw.strip():
                if missing_ok:
                    return None
                raise RuntimeError(f"GET returned an empty body: {url}")
            data = json.loads(raw)
            requests_made += 1
            return data
        except urllib.error.HTTPError as e:
            if e.code == 404 and missing_ok:
                return None
            last = e
            if e.code < 500:
                break
        except Exception as e:  # network hiccup, retry
            last = e
        time.sleep(1 + attempt)
    raise RuntimeError(f"GET failed: {url}: {last}")


def q(s):
    return urllib.parse.quote(str(s), safe="")


def safe(s):
    return re.sub(r"[^A-Za-z0-9._-]+", "_", str(s)).strip("_")


def write_json(path, data):
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, indent=2, ensure_ascii=False)


def season_key(season):
    return safe(season)


def meetings_url(season, chmp, league, group):
    return (
        f"{BASE}/season/{q(season)}/championship/{q(chmp)}/league/{q(league)}"
        f"/group/{q(group)}/meetings"
    )


def tables_url(season, chmp, league, group):
    return (
        f"{BASE}/season/{q(season)}/championship/{q(chmp)}/league/{q(league)}"
        f"/group/{q(group)}/tables"
    )


def meeting_base(season, chmp, league, group, nr):
    return (
        f"{BASE}/season/{q(season)}/championship/{q(chmp)}/league/{q(league)}"
        f"/group/{q(group)}/meeting/{nr}"
    )


def active_team_seasons(teams_raw):
    out = []
    for ts in teams_raw.get("teamSeasons", []):
        season = ts.get("season") or {}
        if season.get("seasonState") == "active":
            out.append({"season": season, "teams": ts.get("teams", {}).get("teams", [])})
    return out


def played(m):
    return (m.get("matchesHome") or 0) + (m.get("matchesGuest") or 0) > 0


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--club", default="90424")
    ap.add_argument("--out", required=True)
    ap.add_argument("--seasons", default=None,
                    help='comma separated season nicknames, e.g. "26/27,FS 26/27"; default = all active seasons')
    ap.add_argument("--no-details", action="store_true", help="skip per-meeting events/lineups")
    args = ap.parse_args()

    root = os.path.abspath(os.path.expanduser(args.out))
    os.makedirs(root, exist_ok=True)
    started = datetime.now(timezone.utc).isoformat()
    print(f"Club {args.club} -> {root}")

    club = fetch_json(f"{BASE}/clubs/{q(args.club)}")
    write_json(os.path.join(root, "club.json"), club)

    teams_raw = fetch_json(f"{BASE}/clubs/{q(args.club)}/teams")
    write_json(os.path.join(root, "teams_raw.json"), teams_raw)

    seasons = active_team_seasons(teams_raw)
    if args.seasons:
        wanted = {s.strip() for s in args.seasons.split(",") if s.strip()}
        seasons = [s for s in seasons if (s["season"] or {}).get("seasonNickname") in wanted]
    if not seasons:
        sys.exit("No active seasons found for this club.")
    season_names = [(s["season"] or {}).get("seasonNickname") for s in seasons]
    print(f"Seasons: {season_names}")

    write_json(os.path.join(root, "teams.json"), {
        "clubNr": str(args.club),
        "clubName": club.get("clubName"),
        "seasons": [{"season": s["season"], "teams": s["teams"]} for s in seasons],
    })

    # One club-level call whose season param is ignored by the API - partition locally.
    all_meetings = fetch_json(f"{BASE}/clubs/{q(args.club)}/meetings?currentMeetings=false")
    write_json(os.path.join(root, "meetings_all.json"), all_meetings)
    raw = all_meetings.get("meetingList", [])
    raw = [m for m in raw if m.get("seasonNickname") in season_names]

    # The club endpoint only covers the current window, so active seasons it
    # returns nothing for (e.g. the Q quali played before the season start) are
    # filled by scanning the relevant championship groups for this club.
    covered = {m["seasonNickname"] for m in raw}
    for s in seasons:
        season = (s["season"] or {}).get("seasonNickname")
        if season in covered:
            continue
        contest_types = {(t.get("teamContestName") or "").strip() for t in s["teams"]}
        found = 0
        for chmp in {t.get("chmpNickname") for t in s["teams"] if t.get("chmpNickname")}:
            data = fetch_json(
                f"{BASE}/season/{q(season)}/championship/{q(chmp)}/allGroups")
            for contest in data.get("contestTypeGroups", []):
                if (contest.get("contestTypeName") or "").strip() not in contest_types:
                    continue
                for g in contest.get("groups", []):
                    league, group = g["leagueNickname"], g["groupNickname"]
                    mdata = fetch_json(meetings_url(season, chmp, league, group), missing_ok=True)
                    for m in (mdata or {}).get("meetings", []):
                        home = str(((m.get("teamHome") or {}).get("club") or {}).get("clubNr"))
                        guest = str(((m.get("teamGuest") or {}).get("club") or {}).get("clubNr"))
                        if str(args.club) in (home, guest):
                            raw.append(m)
                            found += 1
        if found:
            print(f"  group scan {season}: {found} club meetings")
        else:
            print(f"  group scan {season}: no club meetings published")

    # Dedupe (club-endpoint rows and group scans can overlap) and partition.
    unique = {}
    for m in raw:
        key = m.get("meetingUuid") or (m["seasonNickname"], m.get("meetingNr"))
        unique[key] = m
    raw = list(unique.values())

    by_season = defaultdict(list)
    for m in raw:
        by_season[m["seasonNickname"]].append(m)
    for season, ms in by_season.items():
        write_json(os.path.join(root, "meetings", f"{season_key(season)}.json"),
                   {"clubNr": str(args.club), "seasonNickname": season, "meetingList": ms})

    # Tables for every group the club actually plays in.
    groups = sorted({(m["seasonNickname"], m["championshipNickname"], m["leagueNickname"],
                      m["groupNickname"]) for m in raw})
    tables = []
    for season, chmp, league, group in groups:
        data = fetch_json(tables_url(season, chmp, league, group), missing_ok=True)
        if not data:
            print(f"  no table: {season} {league} / {group}")
            continue
        rel = os.path.join("tables", season_key(season), f"{safe(league)}__{safe(group)}.json")
        write_json(os.path.join(root, rel), data)
        rows = [row for table in data.get("groupTable", []) for row in table.get("groupTableTeam", [])]
        tables.append({
            "seasonNickname": season,
            "championshipNickname": chmp,
            "leagueNickname": league,
            "groupNickname": group,
            "file": rel,
            "rows": rows,
        })
        print(f"  table: {season} {league} / {group} ({len(rows)} teams)")

    # Per-meeting info (venue, officials) + details + rosters.
    rosters = defaultdict(lambda: defaultdict(dict))  # season -> teamkey -> player
    team_meta = {}
    details = []
    info_count = 0
    for m in raw:
        nr = m.get("meetingNr")
        season, chmp = m["seasonNickname"], m["championshipNickname"]
        league, group = m["leagueNickname"], m["groupNickname"]
        if not nr:
            continue
        base = meeting_base(season, chmp, league, group, nr)
        mdir = os.path.join(root, "match_details", season_key(season), str(nr))

        info = fetch_json(base, missing_ok=True)
        if info:
            info_count += 1
            write_json(os.path.join(mdir, "meeting.json"), info)
            venue = (info.get("federationLocation") or {}).get("locationName")
            m["_info"] = os.path.relpath(mdir, root)
            m["_venue"] = venue
            m["_officials"] = {
                "referees": info.get("referees"),
                "timekeeper": info.get("timekeeper"),
                "secretary": info.get("secretary"),
            }

        if args.no_details:
            continue
        v = fetch_json(base + "/version", missing_ok=True)
        if not v or not v.get("version"):
            continue
        version = v["version"]
        got = {"version": True, "events": False, "home_lineup": False, "guest_lineup": False}
        pending = {}

        ev = fetch_json(f"{base}/version/{version}/events", missing_ok=True)
        if ev and ev.get("events"):
            got["events"] = True
            pending["events.json"] = ev

        for side, fname in ((True, "home_lineup"), (False, "guest_lineup")):
            lineup = fetch_json(f"{base}/version/{version}/lineup/{str(side).lower()}", missing_ok=True)
            if not lineup or not lineup.get("players"):
                continue
            got[fname] = True
            pending[f"{fname}.json"] = lineup
            team_key = (season, chmp, league, group, lineup.get("teamName") or "Unknown")
            team_meta[team_key] = {
                "seasonNickname": season,
                "championshipNickname": chmp,
                "leagueNickname": league,
                "groupNickname": group,
                "teamName": team_key[4],
            }
            for p in lineup.get("players", []):
                pid = p.get("externalId") or f"{p.get('firstname')} {p.get('lastname')}"
                entry = rosters[season][team_key].setdefault(pid, {
                    "externalId": p.get("externalId"),
                    "firstname": p.get("firstname"),
                    "lastname": p.get("lastname"),
                    "numbers": [],
                    "matches_played": 0,
                })
                if p.get("number") is not None and p["number"] not in entry["numbers"]:
                    entry["numbers"].append(p["number"])
                entry["matches_played"] += 1

        if not pending:
            continue  # fixture exists but nothing published yet
        write_json(os.path.join(mdir, "version.json"), v)
        for name, data in pending.items():
            write_json(os.path.join(mdir, name), data)

        details.append({"meetingNr": nr, "seasonNickname": season, **got})
        m["_details"] = os.path.relpath(mdir, root)
        m["_details_got"] = got

    rosters_out = {}
    for season, teams in rosters.items():
        rosters_out[season] = []
        for key, players in teams.items():
            rosters_out[season].append({**team_meta[key], "players": list(players.values())})
    write_json(os.path.join(root, "rosters.json"), rosters_out)

    # Normalised dataset (raw files remain the source of truth).
    dataset = {
        "generatedAt": started,
        "source": {"baseUrl": BASE, "clubNr": str(args.club)},
        "club": {
            "clubNr": club.get("clubNr"),
            "clubName": club.get("clubName"),
            "clubNickname": club.get("clubNickname"),
            "addresses": club.get("clubAddresses"),
            "locations": [loc.get("federationLocation") for loc in club.get("clubFederationLocations", [])],
        },
        "seasons": [s["season"] for s in seasons],
        "teams": [
            {
                "seasonNickname": t.get("seasonNickname"),
                "chmpNickname": t.get("chmpNickname"),
                "leagueNickname": t.get("leagueNickname"),
                "teamName": t.get("teamName"),
                "teamContestName": (t.get("teamContestName") or "").strip(),
            }
            for s in seasons for t in s["teams"]
        ],
        "meetings": [{
            "meetingNr": m.get("meetingNr"),
            "meetingUuid": m.get("meetingUuid"),
            "scheduled": m.get("scheduled"),
            "seasonNickname": m["seasonNickname"],
            "championshipNickname": m["championshipNickname"],
            "leagueNickname": m["leagueNickname"],
            "groupNickname": m["groupNickname"],
            "isLive": m.get("isLive"),
            "home": {
                "teamName": (m.get("teamHome") or {}).get("teamName"),
                "clubNr": ((m.get("teamHome") or {}).get("club") or {}).get("clubNr"),
                "clubName": ((m.get("teamHome") or {}).get("club") or {}).get("clubName"),
            },
            "guest": {
                "teamName": (m.get("teamGuest") or {}).get("teamName"),
                "clubNr": ((m.get("teamGuest") or {}).get("club") or {}).get("clubNr"),
                "clubName": ((m.get("teamGuest") or {}).get("club") or {}).get("clubName"),
            },
            "scoreHome": m.get("matchesHome"),
            "scoreGuest": m.get("matchesGuest"),
            "halftimeHome": m.get("homeHalftimeMatches"),
            "halftimeGuest": m.get("guestHalftimeMatches"),
            "played": played(m),
            "homeIsClub": str(((m.get("teamHome") or {}).get("club") or {}).get("clubNr")) == str(args.club),
            "venue": m.get("_venue"),
            "officials": m.get("_officials"),
            "meetingInfo": m.get("_info"),
            "details": m.get("_details"),
            "detailFiles": m.get("_details_got"),
        } for m in raw],
        "tables": tables,
        "rosters": rosters_out,
    }
    write_json(os.path.join(root, "dataset.json"), dataset)

    # Manifest with per-file checksums.
    files = []
    for dirpath, _, names in os.walk(root):
        for name in sorted(names):
            if name in ("manifest.json", "README.md"):
                continue
            p = os.path.join(dirpath, name)
            h = hashlib.sha256()
            with open(p, "rb") as f:
                for chunk in iter(lambda: f.read(1 << 20), b""):
                    h.update(chunk)
            files.append({"file": os.path.relpath(p, root), "bytes": os.path.getsize(p), "sha256": h.hexdigest()})

    played_count = sum(1 for m in dataset["meetings"] if m["played"])
    manifest = {
        "generatedAt": started,
        "finishedAt": datetime.now(timezone.utc).isoformat(),
        "source": {"baseUrl": BASE, "clubNr": str(args.club)},
        "seasons": season_names,
        "requests": requests_made,
        "counts": {
            "teams": len(dataset["teams"]),
            "meetings": len(dataset["meetings"]),
            "playedMeetings": played_count,
            "tables": len(tables),
            "meetingInfo": info_count,
            "detailedMeetings": len(details),
            "files": len(files),
        },
        "details": details,
        "files": files,
    }
    write_json(os.path.join(root, "manifest.json"), manifest)

    with open(os.path.join(root, "README.md"), "w", encoding="utf-8") as f:
        f.write(README.format(
            club=club.get("clubName"), club_nr=args.club, generated=started,
            seasons=", ".join(str(s) for s in season_names),
        ))

    # --- self-check: everything dataset.json references must be on disk ---
    errors = []
    for m in dataset["meetings"]:
        if not m["meetingNr"] and not m["meetingUuid"]:
            errors.append("meeting without id")
        if m["details"]:
            for name in ("version.json",):
                if not os.path.isfile(os.path.join(root, m["details"], name)):
                    errors.append(f"missing {m['details']}/{name}")
    for table in tables:
        if not os.path.isfile(os.path.join(root, table["file"])):
            errors.append(f"missing table {table['file']}")
    for entry in files:
        if entry["bytes"] == 0:
            errors.append(f"empty file {entry['file']}")
    print(
        f"Done: {len(dataset['teams'])} teams, {len(dataset['meetings'])} meetings "
        f"({played_count} with a result), {len(tables)} tables, "
        f"{len(details)} with details, {len(files)} files, {requests_made} requests"
    )
    if errors:
        print("SELF-CHECK FAILED:")
        for e in errors[:20]:
            print("  -", e)
        sys.exit(1)
    print("Self-check OK")


README = """# nuLiga offline snapshot - {club} (club {club_nr})

Generated {generated} from the public BHV nuLiga API. Seasons: {seasons}.

Everything in this directory is static JSON; no nuLiga access is needed to
work with it.

## Layout

- `dataset.json` - normalised bundle: club, teams, meetings (with scores and
  home/away/club flags), full group tables, and rosters. Start here.
- `club.json` - raw club record (addresses, halls).
- `teams.json` - active-season teams incl. season metadata.
- `teams_raw.json`, `meetings_all.json`, `meetings/<season>.json` - raw API
  responses, unfiltered and filtered per season.
- `tables/<season>/<league>__<group>.json` - raw standings tables, all teams
  in the group.
- `match_details/<season>/<meetingNr>/` - meeting.json (venue and officials) plus
  version.json + events.json + home_lineup.json + guest_lineup.json where published.
- `rosters.json` - players seen in lineups per club team, with games played.
- `manifest.json` - counts, request count, and sha256 for every file.

## Notes

- The nuLiga club meetings endpoint ignores its season parameter, so meetings
  are fetched once and partitioned locally by `seasonNickname`.
- That endpoint also omits older meetings (e.g. the Pokal quali played before
  the season start); for such active seasons the relevant championship groups
  are scanned for this club.
- Unplayed fixtures appear as 0:0; `played` in dataset.json is derived from a
  non-zero score, not the schedule date.
- Friendlies can have `meetingNr` 0 and no detail pages.
- Re-run the extractor to refresh; the directory is overwritten in place.
"""


if __name__ == "__main__":
    main()
