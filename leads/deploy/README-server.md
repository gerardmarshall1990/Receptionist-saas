# AlphaCall leads engine: server setup (Hetzner, US East)

Target: Hetzner Cloud, **Ashburn (ash)**, 8 vCPU / 16 GB, Ubuntu 24.04. About 30 minutes of your time, then the
pipeline runs 24/7.

Security model:
- Only SSH is reachable from the internet, with key login only: no passwords, no root.
- Postgres has no published port.
- The explorer listens on 127.0.0.1 and is reached only over your private Tailscale network.
- Backups go daily to Hetzner Object Storage, with a restore test.

## 1. Create the server (Hetzner console)

1. **Location:** Ashburn, VA. **Image:** Ubuntu 24.04. **Type:** shared vCPU, 8 vCPU / 16 GB (check the price
   on the order page).
2. **SSH keys:** add your public key. Don't set a root password.
3. **Firewalls:** create one with a single inbound rule, `TCP 22` from `Any`, and attach it. (Tailscale needs no
   inbound port.) This is on top of the server's own `ufw` from step 2.
4. Create it and note its public IP.

## 2. Harden it and install the tools

```bash
ssh root@<server-ip>
curl -fsSL https://raw.githubusercontent.com/gerardmarshall1990/Receptionist-saas/claude/cool-ptolemy-d0rlkh/leads/deploy/bootstrap.sh -o bootstrap.sh
less bootstrap.sh            # read it first
bash bootstrap.sh
```

If the repository is private, raw.githubusercontent.com returns 404. Paste the file from GitHub into
`bootstrap.sh` instead.

The script:
- creates the admin user `alpha`;
- switches SSH to key-only login;
- turns on the firewall (inbound SSH only), with Docker bound to localhost;
- turns on automatic security updates;
- installs Docker, Tailscale and Claude Code;
- prints a **GitHub deploy key**.

Then:
1. Add the printed key in GitHub: repo **Settings → Deploy keys → Add**, read-only.
2. **In a new terminal,** check `ssh alpha@<server-ip>` works before you close the root session.
3. As `alpha`: `sudo tailscale up` and log in. The server joins your tailnet.

## 3. Get the code and the secrets

```bash
git clone git@github.com:gerardmarshall1990/Receptionist-saas.git && cd Receptionist-saas
git checkout claude/cool-ptolemy-d0rlkh && cd leads
cp deploy/.env.example deploy/.env
sed -i "s/^POSTGRES_PASSWORD=.*/POSTGRES_PASSWORD=$(openssl rand -hex 24)/; s/^LEADS_UI_TOKEN=.*/LEADS_UI_TOKEN=$(openssl rand -hex 24)/" deploy/.env
chmod 600 deploy/.env
grep LEADS_UI_TOKEN deploy/.env   # save it in your password manager: the explorer asks for it
```

## 4. Build the database and start the pipeline

```bash
deploy/rebuild.sh     # US + Canada from Overture (~30-60 min), then starts the explorer and the crawl loop
```

The rules in config/ apply from the first run:
- **pain evidence required:** weak-signal leads go to `band2_weak_signals.*` (the 10% test arm) beside each export;
- **tier A needs voicemail text, hiring a receptionist or phone-only booking;**
- **Quebec is never dialled** (`do_not_dial:language`).

To follow the crawl: `docker compose -f deploy/docker-compose.yml logs -f crawler`. The US queue (~650k sites)
takes roughly 12-16 hours. Exports appear under the `lead-data` volume every 20 minutes.

## 5. Explorer over Tailscale (private)

```bash
sudo tailscale serve --bg 8765      # https://<server-name>.<tailnet>.ts.net -> 127.0.0.1:8765, tailnet only
```

Open that address on any device logged in to your Tailscale account, and paste the `LEADS_UI_TOKEN`. Don't use
`tailscale funnel`: that would make it public.

## 6. Daily backups to Hetzner Object Storage + restore test

1. In the Hetzner console, open **Object Storage** and create a bucket (e.g. `alphacall-leads-backups`, private).
   Then **Manage credentials** → create an S3 key.
2. On the server (the keys stay in this file only, mode 600):

   ```bash
   mkdir -p ~/.config/rclone && cat > ~/.config/rclone/rclone.conf <<'EOF'
   [hos]
   type = s3
   provider = Other
   access_key_id = <ACCESS KEY>
   secret_access_key = <SECRET KEY>
   endpoint = <region>.your-objectstorage.com
   acl = private
   EOF
   chmod 600 ~/.config/rclone/rclone.conf
   ```

   Use the endpoint shown with your bucket, for example `fsn1.your-objectstorage.com`. Object Storage may be
   in an EU location only, which is fine for backups.
3. Set `BACKUP_BUCKET` in `deploy/.env` to the bucket name, then run once, plus the restore test:

   ```bash
   deploy/backup.sh          # -> "backup ok: leads-<date>.dump"
   deploy/restore-test.sh    # -> counts per table + "PASS"
   ```

4. Schedule it daily:

   ```bash
   sudo cp deploy/leads-backup.service deploy/leads-backup.timer /etc/systemd/system/
   sudo systemctl daemon-reload && sudo systemctl enable --now leads-backup.timer
   systemctl list-timers leads-backup.timer
   ```

The backups hold the permanent opt-out list. Keep 30 days; `backup.sh` deletes older ones. Re-run
`restore-test.sh` after any Postgres upgrade.

## 7. Let Claude operate it (optional)

As `alpha`, in `~/Receptionist-saas/leads`: run `claude` once to log in, then `claude remote-control`. A cloud
session can then ask to use this folder (you approve it) and run the pipeline, reports and fixes directly.

## Checks after setup

```bash
sudo ufw status verbose                  # only 22/tcp allowed in
sudo ss -tlnp | grep -v 127.0.0.1        # nothing listening publicly except sshd
docker compose -f deploy/docker-compose.yml ps
```
