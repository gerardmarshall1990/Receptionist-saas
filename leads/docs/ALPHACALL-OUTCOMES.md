# AlphaCall dialer → outcomes: import format

One CSV per day, **one row per call attempt**, UTF-8. Import with:

```bash
uv run leads outcomes import-dialer alphacall-2026-12-21.csv --source alphacall
```

Template: `config/alphacall_outcomes_template.csv`.

| Column | Required | Format / values |
|---|---|---|
| `lead_id` | yes, or `phone` | the lead's `business_id` from the export (best: exact) |
| `phone` | if no `lead_id` | the dialled number, any format (normalized to +1...). It must match exactly one lead. |
| `called_at` | yes | ISO date-time **with time zone**, e.g. `2026-12-21T10:15:00-05:00` or `...Z` |
| `result` | yes | see the next table |
| `caller` | no | rep or AI agent name |
| `notes` | no | free text |

| `result` | Stored as | Counts toward |
|---|---|---|
| `no_answer`, `voicemail` | not reached | attempts |
| `gatekeeper` | reached, not the decision-maker | reached |
| `connected` | decision-maker conversation | **connects** (the band 2 verdict needs ~300 per arm) |
| `callback` | callback requested | reached |
| `demo` | conversation + demo booked | demo |
| `trial` | conversation + demo + trial started | trial |
| `paid` | conversation + demo + trial + paid | paid |
| `not_interested` | conversation, no | connects |
| `has_answering_service` | already solved (feeds the disqualifier rules) | connects |
| `wrong_number`, `closed` | bad data (feeds the phone/universe rules) | data quality |
| `do_not_call` | **permanent suppression** of the lead and its phone | never called again |

Accepted spellings: "not interested", "wrong number", "no answer", "DNC", "answered", "trial started",
"converted".

How rows are handled:
- **Dial band:** each call is stamped automatically with the band its lead was exported under (`1-strong`,
  `1-hiring-fresh`, `1-hours`, `2`). That gives conversion per signal. The dialer doesn't need to send it.
- **Experiments:** leads that belong to a frozen experiment (pilot1) keep their experiment id, so the
  experiment readout still works.
- **Validation:** the whole file is checked first. A bad row (unknown lead, missing time zone, unknown
  result) stops the import and names the line. Re-importing the same file adds nothing.
- **Daily feed:** drop the day's file into `data/inbox/alphacall/`. `scripts/import_outcomes.sh` imports every
  new file and moves it to `data/inbox/alphacall/done/`.
- **Weekly scoring refit report:** `uv run leads outcomes refit-report` writes `docs/reports/refit-<date>.md`.
  - Conversion per dial band and per niche, with 95% intervals.
  - Per signal: demo-per-connect with vs without it, and a raise / lower / keep suggestion. A suggestion
    appears only when both sides have at least 30 connects and the intervals separate.
  - Weights change only by a reviewed config edit.
