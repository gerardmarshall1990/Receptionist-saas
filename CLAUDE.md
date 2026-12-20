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
  Now 98,305 leads in two data sets (2026-12-20): US 90,037 (export a5f7a83c = 83,503 core + 6,534 Tier 1 pilot,
  "compliance pending") and Canada 8,268 (export cfe08328). Filter by Country and Batch on the page.
- Add a country/batch without rebuilding the others: `build_lead_list.py <export> <out> --append-to <published
  index.json>`, then publish only the new folder + index.json.
- Rebuild it with `leads/scripts/build_lead_list.py` from a gated export, then publish to the same URL.
