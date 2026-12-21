# AlphaCall leads engine on the Google Cloud VM (e2-standard-4, Spot, us-east1)

Not Hetzner: `deploy/bootstrap.sh` is not used here, and SSH and ufw are untouched (Google's firewall handles
inbound traffic). Postgres and the explorer listen on 127.0.0.1 only.

| Unit | What it does |
|---|---|
| `alphacall-db.service` | Postgres 16 in Docker (`deploy/gcp/docker-compose.yml`), `127.0.0.1:5432` |
| `alphacall-pipeline.service` | `deploy/gcp/run-pipeline.sh` → `scripts/run_all.sh` → `scripts/run_max.sh`. Restarts on crash (60 s); exit 3 (disk stop) is not restarted |
| `alphacall-explorer.service` | `leads ui serve` on `127.0.0.1:8765` (token: `LEADS_UI_TOKEN` in `deploy/.env`) |
| `alphacall-backup.timer` | daily 07:20 UTC `pg_dump -Fc` to `~/alphacall-backups/`, 7 days kept |
| `alphacall-drive.timer` | daily 11:00 UTC: newest export → `AlphaCall Leads (VM)/<date>/<country>/Band N/` (upload only) |
| `alphacall-status.timer` | hourly: `deploy/gcp/status.sh` writes `docs/status.md` (phase, queue, totals by country and band, disk, last error; counts only) and pushes it |
| `alphacall-bootcheck.service` | 5 min after each boot, appends service state to `data/boot-check.log` |

Install (once): `sudo cp deploy/gcp/alphacall-* /etc/systemd/system/ && sudo systemctl daemon-reload &&
sudo systemctl enable --now alphacall-db alphacall-pipeline alphacall-explorer alphacall-backup.timer
alphacall-drive.timer alphacall-bootcheck.service`. Secrets: `deploy/.env` (mode 600, gitignored;
POSTGRES_PASSWORD, LEADS_DATABASE_URL, PG* vars, LEADS_UI_TOKEN).

Follow: `tail -f data/run.log` · `systemctl status alphacall-pipeline` · finished phases `ls data/.phase-* data/.max-*`.
Explorer from your PC: `gcloud compute ssh <vm> -- -L 8765:127.0.0.1:8765`, then http://127.0.0.1:8765/.

Drive (once): `rclone config create gdrive drive scope=drive.file` (owner logs in; drive.file = rclone sees only
the files it created, so its own folder "AlphaCall Leads (VM)"). Token: `~/.config/rclone/rclone.conf` only.

Contact data, exports, backups and suppression lists stay on the VM (`data/` and `~/alphacall-backups/` are
outside git). Never commit them: the repository is public.

Drive status (2026-12-21): rclone's shared Google app is blocked (403 rate_limit_exceeded), so no `gdrive`
remote exists yet and the timer logs "skipped". Uploads are made by a Claude session through the owner's
claude.ai Drive connector (zips from `data/drive_zip/`, same folder layout). For unattended uploads, create
a project OAuth client (Desktop app, drive.file) and pass `client_id=... client_secret=...` to `rclone config create`.
