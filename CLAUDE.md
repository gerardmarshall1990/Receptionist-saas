# AlphaCall monorepo

The product is **AlphaCall**: an AI receptionist at **$299/mo** (formerly "Front Desk"/"Frontdesk"; older docs and
identifiers still use that name).

- `apps/api/`: TypeScript API for the AI receptionist product (see `README.md` for run/test commands).
- `knowledge/niches/`: per-niche knowledge used by the receptionist and sales calls.
- `leads/`: **Frontdesk leads engine** (Python 3.12). Self-contained, with its own toolchain, database and rules.
  Before working on it, read `leads/CLAUDE.md` and `leads/docs/MASTER-SPEC.md`.

## Where the lead list is (tell the user when they ask)
- USA lead list page (private to the owner; share it from the page's Share menu):
  https://claude.ai/artifact/JvbTF3fXVsjukmnZmMDYZG ("Frontdesk Lead List", pinned in the claude.ai sidebar).
  Now 109,010 leads, one data set (export 2c4e6f26, 2026-12-20, mid-crawl; rebuild as the crawl grows):
  Band 1 61,728 (US 53,577 + CA 8,151; tags 1-strong / 1-hours) + Band 2 test arm 47,282 (tier B, no pain
  signal yet; ~10% of dials). Filter by Country, Dial band and Batch on the page.
  Build with `build_lead_list.py <export> data/lead_list --band2` (put the published index.json in
  data/lead_list first so the old files get removed).
- Add a country/batch without rebuilding the others: `build_lead_list.py <export> <out> --append-to <published
  index.json>`, then publish only the new folder + index.json.
- Rebuild it with `leads/scripts/build_lead_list.py` from a gated export, then publish to the same URL.
