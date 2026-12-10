# nuLiga import working log

Living notes for pulling a club season out of nuLiga and into a Helperplan
plan. Update this file whenever the API behaves differently or a new quirk is
found; it is the evidence base for issue #99 and the reason the importer
should be checked in rather than re-derived.

Status: snapshot and first import done for **club 90424, season 26/27**
(2026-12-08). The extractor/converter currently live outside the repository in
`~/Desktop/nuliga_extractor/` and must be moved into `scripts/nuliga/`.

## Source

- Base: `https://hbde-app.liga.nu/rs/federation/BHV`
- Public, unauthenticated JSON. Be gentle: the extractor sleeps 250 ms between
  requests; a full club snapshot is ~450 requests / ~2 min.
- IDs are not stable across lineup exports (see below), so do not use them as
  the only import key.
- Path values must be URL-encoded: season `26%2F27`, spaces `%20`.

## Endpoint map

| Purpose              | Path                                                             |
| -------------------- | ---------------------------------------------------------------- |
| Seasons (federation) | `/season?currentSeason=true&includeTopRegions=true`              |
| Club                 | `/clubs/90424`                                                   |
| Club teams           | `/clubs/90424/teams` (all) · `?currentSeason=true` (active only) |
| Club meetings        | `/clubs/90424/meetings?currentMeetings=false`                    |
| Championship groups  | `/season/{season}/championship/{chmp}/allGroups`                 |
| Group meetings       | `/season/{s}/championship/{c}/league/{l}/group/{g}/meetings`     |
| Meeting detail       | `.../group/{g}/meeting/{nr}`                                     |
| Version              | `.../meeting/{nr}/version`                                       |
| Events               | `.../meeting/{nr}/version/{v}/events`                            |
| Lineup               | `.../meeting/{nr}/version/{v}/lineup/true` and `.../false`       |
| Tables               | `.../group/{g}/tables`                                           |
| Club search          | `/clubs?searchString=Niederlindach&firstResult=0&maxResults=50`  |

Season nicknames in use: `26/27` (Punktspiele), `FS 26/27` (friendlies),
`Q 26/27` (Pokal qualifier). Championship names are separate, e.g.
`OS 2026/27`, `BHV 2026/27`, `BHV-Quali 2026`, `OS FS 2026/27`.

## Quirks that cost time

1. **The club meetings endpoint ignores `?season=`.** All variants returned
   the same 85 rows (`26/27` + `FS 26/27`). Fetch once and partition locally
   by `seasonNickname`.
2. **That endpoint also omits older meetings in the same season.** The Q
   26/27 qualifier was played in April/May 2026 and only appears by scanning
   the championship groups.
3. **The Q team's registered league is wrong for discovery.** The team says
   `leagueNickname: BL mC`, but its groups are under `leagueNickname: BOL MC`.
   Match `contestTypeGroups[].contestTypeName` (`männl. C-Jugend`) instead.
   The Q championship has 415 groups; the contest filter cuts that to 51.
4. **`204 No Content` is a normal answer.** Festival/placeholder meetings and
   some unpubished details return an empty body. JSON parsers must treat it as
   "no data", not as an error.
5. **Venue and officials are only on the meeting-detail endpoint.** The group
   meetings list has no location. `meeting/{nr}` adds `federationLocation`,
   `referees`, `timekeeper`, `secretary`. Venue is the assigned hall, so a
   nominal home game can be at a neutral hall.
6. **SR "Spielrunde" entries are placeholders, not fixtures.** `SR GE` (10) and
   `SR Minis` (18) appear as `teamHome == teamGuest`, 0:0, `meetingNr` 1–18,
   and return 204. They have no opponent, venue or officials; exclude them
   from a fixture import.
7. **Friendlies have `meetingNr: 0`.** Three `FS 26/27` entries, no detail
   page, no venue. Excluded from the first season plan.
8. **Future fixtures carry 0:0, not `null`.** "Played" must be derived from a
   non-zero score, not from the schedule date.
9. **Same person, different ids.** Lineups use `PE-…`, `PL-…` and sometimes
   `OF-…` for the same player across games (and even within one lineup). 128
   lineup rows collapsed to 64 people for this club. Member identity needs a
   stable external id or an explicit alias map; name matching is lossy.
10. **A team can change league label between rounds.** männl. D-Jugend played
    `BZL MD` (Vorrunde) and `BZK MD` (Hauptrunde). Map by team name plus age
    class, not by league equality.
11. **Registered teams can have no fixtures.** Männer III is listed in `BZK M`
    but every group meeting involves Männer II. Do not assume a team entry
    implies games.
12. **Season/date semantics.** `scheduled` is UTC. Gameday dates and
    opening/closing times in Helperplan are floating Europe/Berlin
    wall-clock. Opening/closing are not published; the converter used
    earliest match −60 min and latest +90 min as a starting heuristic.

## Snapshot layout

`~/Desktop/nuliga_data/26_27/`

- `dataset.json` — normalized club/teams/meetings/tables/rosters.
- `meetings_all.json`, `meetings/<season>.json`, `teams*.json`, `club.json`.
- `tables/<season>/<league>__<group>.json`.
- `match_details/<season>/<meetingNr>/` — `meeting.json` (venue/officials),
  `version.json`, `events.json`, `home_lineup.json`, `guest_lineup.json`.
- `manifest.json` — counts, request count, sha256 per file.
- `README.md` — same layout, generated per snapshot.

2026-12-08 results: 92 meetings (82 `26/27`, 7 `Q 26/27`, 3 `FS 26/27`),
12 tables, 35 meetings with detail, 64 unique club players, 222 files.

## Conversion rules used for the first plan

- Scope: `26/27` Punktspiele home fixtures with a venue. Excludes friendlies,
  SR festival placeholders, and away fixtures (the plan model only represents
  home fixtures).
- Result: 10 teams, 27 home matches, 19 gamedays, 7 locations, 64 members.
- League aliases: `BZL MD` maps to the `BZK MD` team via age class.
- Members: union of the club's lineup players, deduped by display name, with
  all team memberships kept.
- 2026-12-08 manual follow-up: Männer and Männer II got Zeitnehmer, Sekretär,
  Ordner, Wischer on every match (44 duties) and cross-assigned helper teams
  (Männer ↔ Männer II).

## Known gaps

- No full squad endpoint; only players who appeared in a published lineup.
- No venue or officials for festival placeholders and friendlies.
- No published opening/closing time; the −60/+90 heuristic needs club input.
- Same-day, multi-hall dates split into separate gamedays (see issue #98).

## Follow-up issues

- Issue #90: slot management UI
- Issue #91: plan import/upsert
- Issue #92: seed key reuse
- Issue #93: bulk duties
- Issue #94: plan export
- Issue #95: schema docs
- Issue #96: CLI error hints
- Issue #97: member identity
- Issue #98: multi-location gamedays
- Issue #99: this pipeline
