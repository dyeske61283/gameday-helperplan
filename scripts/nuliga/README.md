# nuLiga extractor

Working scripts behind the 2026/27 import. See
[`dev-docs/nuliga-import-log.md`](../../dev-docs/nuliga-import-log.md) for the
API quirks and issue #99 for turning this into a tested pipeline.

```bash
# 1. snapshot the club's active seasons
python3 scripts/nuliga/extract_club_season.py --club 90424 --out ./nuliga_data/26_27

# 2. convert the regular-season home fixtures into a Helperplan plan
python3 scripts/nuliga/nuliga_to_plan.py \
  --dataset ./nuliga_data/26_27/dataset.json \
  --out ./nuliga_data/26_27/helperplan-2026-2027.json
```

The second step expects `rosters.json` next to `dataset.json` (the extractor
writes it). Use `helperplan validate --file <plan>` afterwards.

## Privacy

The scripts contain no personal data, but their output does: player and
official names, external ids, lineups, club contact addresses and the
generated plan members. Keep snapshots and plans out of the repository;
`nuliga_data/` is gitignored. Use synthetic fixtures for tests.
