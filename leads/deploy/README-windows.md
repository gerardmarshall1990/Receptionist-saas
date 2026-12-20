# AlphaCall leads engine on a Windows PC (until the Hetzner server)

The same Docker stack as the server, run with Docker Desktop on WSL 2:
- The same rules: pain evidence required, tier A needs a strong signal, Quebec never dialled, band tags.
- The same security model: nothing reachable from outside your PC.
- The same daily backups, but to a local folder.

Moving to Hetzner later is a backup and restore; see the end of this guide.

## 1. Requirements check

| | Minimum | Recommended |
|---|---|---|
| Windows | 10 22H2 (build 19045) or 11 | 11 |
| RAM | **8 GB** (low-memory mode, below) | 16 GB+ (full mode) |
| CPU | 4 threads | 8+ |
| Free disk (one drive) | 200 GB | 300 GB SSD |
| Virtualization | enabled in BIOS/UEFI | |
| Power | PC stays on and awake (the pipeline pauses during sleep) | |

Run the check script (read-only) in PowerShell as administrator, from the repo's `leads\deploy` folder or after
downloading the file:

```powershell
powershell -ExecutionPolicy Bypass -File .\windows-check.ps1 -Drive C   # or -Drive D for a bigger drive
```

Fix every FAIL. WARN items are fixed by the steps below.

## 2. WSL 2 + Ubuntu

In PowerShell as administrator:

```powershell
wsl --install -d Ubuntu-24.04      # reboot when asked, then create your Linux user name + password
```

Limit how much of the PC WSL may use: create `%UserProfile%\.wslconfig` with

```ini
[wsl2]
memory=5GB         # 8 GB PC: leaves ~3 GB for Windows (12GB on a 16 GB PC)
processors=4       # leave at least 2 threads for Windows on a 6-8 thread CPU
swap=8GB           # put it on the SSD: it absorbs short peaks
```

Then run `wsl --shutdown` once.

## 3. Docker Desktop

1. Install Docker Desktop for Windows.
2. **Settings → General:** "Use the WSL 2 based engine" **on**; "Start Docker Desktop when you sign in" **on**.
3. **Settings → General:** "Expose daemon on tcp://localhost:2375 without TLS" **off** (the default; check it).
4. **Settings → Resources → WSL integration:** enable **Ubuntu-24.04**.
5. **Settings → Resources → Advanced → Disk image location:** the drive with 200 GB+ free.

## 4. Keep the PC awake

```powershell
powercfg /change standby-timeout-ac 0     # never sleep on mains power (screen can still turn off)
```

Windows Update restarts pause the pipeline. After a restart, Docker Desktop starts at sign-in and the services
resume by themselves (`restart: unless-stopped`).

## 5. Get the code (inside Ubuntu)

Open **Ubuntu-24.04** from the Start menu. Keep the code in the Linux file system (`~`), not under `/mnt/c`: it's
much faster.

```bash
sudo apt-get update && sudo apt-get install -y git jq
ssh-keygen -t ed25519 -N "" -C "alphacall-leads-pc" -f ~/.ssh/github_deploy
printf 'Host github.com\n  IdentityFile ~/.ssh/github_deploy\n  IdentitiesOnly yes\n' >> ~/.ssh/config
cat ~/.ssh/github_deploy.pub     # add in GitHub: repo Settings > Deploy keys > Add (read-only)
git clone git@github.com:gerardmarshall1990/Receptionist-saas.git ~/Receptionist-saas
cd ~/Receptionist-saas && git checkout claude/cool-ptolemy-d0rlkh && cd leads
cp deploy/.env.example deploy/.env
sed -i "s/^POSTGRES_PASSWORD=.*/POSTGRES_PASSWORD=$(openssl rand -hex 24)/; s/^LEADS_UI_TOKEN=.*/LEADS_UI_TOKEN=$(openssl rand -hex 24)/" deploy/.env
sed -i 's|^# BACKUP_DIR=.*|BACKUP_DIR=/mnt/c/AlphaCallBackups|' deploy/.env   # or /mnt/d/... on another drive
chmod 600 deploy/.env
grep LEADS_UI_TOKEN deploy/.env    # save it in your password manager
```

## 6. Build and start

On an **8 GB PC** use the low-memory mode. It:
- builds the US one niche at a time;
- runs 2 crawl workers;
- pauses the crawl while extraction runs;
- extracts with 2 workers in batches of 2,000 sites;
- gives Postgres a small memory budget.

```bash
LOWMEM=1 deploy/rebuild.sh         # US + Canada from Overture, then the explorer + 24/7 crawl loop
# (16 GB+ PCs: plain deploy/rebuild.sh)
alias dc='docker compose -f deploy/docker-compose.yml -f deploy/docker-compose.pc-8gb.yml --env-file deploy/.env'
dc logs -f crawler                 # follow it (Ctrl+C stops following only); use `dc` for every compose command
```

Expect about 1-2 hours to build. In low-memory mode the US crawl takes about **1.5-2 days** (2 workers, with
pauses for extraction), versus 12-16 hours on the server. Your home internet carries the crawl: a few hundred GB downloaded over
several days. If you have a data cap, check it first.

## 7. Explorer (this PC only)

Open **http://127.0.0.1:8765** in your Windows browser and paste the `LEADS_UI_TOKEN`.

## 8. Firewall: nothing reachable from outside the PC

- **Postgres:** no published port; only the containers can reach it.
- **The explorer:** published on **127.0.0.1** only. Docker is also set to bind any port to localhost.
- **Windows Defender Firewall:** keep it on for all profiles. **Don't add inbound rules.** If Windows asks to
  allow Docker or WSL "on public networks", choose **Cancel**: nothing here needs inbound access.
- **Docker daemon:** not exposed on TCP (step 3).
- **Check** in PowerShell:

  ```powershell
  Get-NetTCPConnection -State Listen -LocalPort 8765,5432 -ErrorAction SilentlyContinue | Select LocalAddress,LocalPort
  ```

  Expect only `127.0.0.1` / `::1` for 8765 and nothing for 5432. A phone on your Wi-Fi opening
  `http://<pc-ip>:8765` must fail.

## 9. Daily backup to a local folder + restore test

The backup holds the permanent opt-out list, so it matters even before you start calling.

```bash
deploy/backup.sh          # -> "backup ok: leads-<date>.dump" in C:\AlphaCallBackups (30 days kept)
deploy/restore-test.sh    # restores into a throwaway database, compares counts -> "PASS"
```

Schedule it daily (PowerShell, as your normal user):

```powershell
schtasks /Create /TN "AlphaCall leads backup" /SC DAILY /ST 02:20 /F /TR "wsl.exe -d Ubuntu-24.04 -- bash -lc 'cd ~/Receptionist-saas/leads && deploy/backup.sh >> ~/backup.log 2>&1'"
```

A folder on the same PC doesn't protect against disk failure. Copy the newest `.dump` to an external drive or
cloud storage weekly until the server takes over. It contains business contact data, so keep it private.

## 10. Let Claude operate it (optional)

In Ubuntu, in `~/Receptionist-saas/leads`: run `claude` once to log in, then `claude remote-control`. A cloud
session can then ask to use this folder; you approve each connection.

## Moving to the Hetzner server (Monday)

1. On the PC, take a fresh backup: `deploy/backup.sh`.
2. On the server, run `deploy/README-server.md` steps 1-3 (create, harden, code + `.env`). **Skip** step 4
   (`rebuild.sh`).
3. Copy the dump to the server and restore it. The server uses the normal compose file; leave out the 8 GB
   override there:

   ```bash
   scp /mnt/c/AlphaCallBackups/leads-<latest>.dump alpha@<server-ip>:~/
   # on the server, in ~/Receptionist-saas/leads:
   docker compose -f deploy/docker-compose.yml --env-file deploy/.env up -d db
   docker compose -f deploy/docker-compose.yml --env-file deploy/.env exec -T db pg_restore -U leads -d frontdesk_leads --clean --if-exists --no-owner < ~/leads-<latest>.dump
   ```

4. Saved pages (optional, tens of GB): either copy the `lead-data` volume, or let the server re-crawl. The
   database already holds every signal, score and opt-out; the pages are only needed to re-extract after rule
   changes.

   ```bash
   # PC (Ubuntu):
   docker run --rm -v deploy_lead-data:/d alpine tar czf - -C /d . > /mnt/c/AlphaCallBackups/lead-data.tgz
   # copy it to the server, then on the server:
   docker run --rm -i -v deploy_lead-data:/d alpine tar xzf - -C /d < ~/lead-data.tgz
   ```

5. Start the explorer and the crawl loop:

   ```bash
   docker compose -f deploy/docker-compose.yml --env-file deploy/.env up -d explorer crawler
   ```

   The crawl queue resumes where the PC stopped.
6. Finish server steps 5-6 (Tailscale, Object Storage backups + restore test). Then stop the PC stack:
   `docker compose -f deploy/docker-compose.yml down` (the PC keeps its volumes until you remove them).
