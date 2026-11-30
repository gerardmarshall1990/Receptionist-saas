# Front Desk monorepo

- `apps/api/`: TypeScript API for the AI receptionist product (see `README.md` for run/test commands).
- `knowledge/niches/`: per-niche knowledge used by the receptionist and sales calls.
- `leads/`: **Frontdesk leads engine** (Python 3.12). Self-contained, with its own toolchain, database and rules.
  Before working on it, read `leads/CLAUDE.md` and `leads/docs/MASTER-SPEC.md`.

## Where the lead list is (tell the user when they ask)
- USA lead list page (private to the owner; share it from the page's Share menu):
  https://claude.ai/artifact/JvbTF3fXVsjukmnZmMDYZG ("Frontdesk Lead List", pinned in the claude.ai sidebar).
  Now 90,037 leads (export a5f7a83c, 2026-11-30): the 83,503 USA core leads (export abee15fb, unchanged) plus
  6,534 Tier 1 pilot leads (new niches, "compliance pending"); filter by Batch on the page.
- Rebuild it with `leads/scripts/build_lead_list.py` from a gated export, then publish to the same URL.
