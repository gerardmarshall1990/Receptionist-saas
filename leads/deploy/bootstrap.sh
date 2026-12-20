#!/usr/bin/env bash
# One-time setup of a fresh Ubuntu 24.04 server for the AlphaCall leads engine.
# Run as root on the new Hetzner server (created with your SSH key):
#
#   curl -fsSL https://raw.githubusercontent.com/<owner>/<repo>/<branch>/leads/deploy/bootstrap.sh -o bootstrap.sh
#   (or paste the file), then:  bash bootstrap.sh
#
# What it does (idempotent: safe to re-run):
#   1. admin user `alpha` with sudo, using the SSH key(s) root was created with
#   2. SSH: key login only (no passwords, no root login)
#   3. firewall: inbound SSH only; Docker can never publish a port to the internet
#   4. automatic security updates
#   5. Docker Engine + compose plugin, git, rclone, Tailscale, Claude Code
#   6. a read-only deploy key for GitHub, printed for you to add to the repo
# It does NOT start the engine: see deploy/README-server.md (step 4 onwards).
set -euo pipefail

ADMIN=alpha
[[ $EUID -eq 0 ]] || { echo "run as root"; exit 1; }
[[ -s /root/.ssh/authorized_keys ]] || { echo "root has no SSH key: create the server with your key first"; exit 1; }

echo "== 1. admin user"
id "$ADMIN" &>/dev/null || adduser --disabled-password --gecos "" "$ADMIN"
usermod -aG sudo "$ADMIN"
install -d -m 700 -o "$ADMIN" -g "$ADMIN" "/home/$ADMIN/.ssh"
install -m 600 -o "$ADMIN" -g "$ADMIN" /root/.ssh/authorized_keys "/home/$ADMIN/.ssh/authorized_keys"
echo "$ADMIN ALL=(ALL) NOPASSWD:ALL" > "/etc/sudoers.d/90-$ADMIN" && chmod 440 "/etc/sudoers.d/90-$ADMIN"

echo "== 2. SSH: keys only"
cat > /etc/ssh/sshd_config.d/10-alphacall.conf <<'EOF'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin no
PubkeyAuthentication yes
EOF
sshd -t && systemctl reload ssh

echo "== 3. firewall: inbound SSH only"
apt-get update -q
DEBIAN_FRONTEND=noninteractive apt-get install -yq ufw unattended-upgrades ca-certificates curl git rclone jq
ufw default deny incoming
ufw default allow outgoing
ufw allow OpenSSH
ufw --force enable
# Docker writes its own iptables rules and can bypass ufw for published ports. Bind every published
# port to localhost by default, so Postgres or the explorer can never be exposed by mistake.
install -d /etc/docker
echo '{"ip": "127.0.0.1", "log-driver": "json-file", "log-opts": {"max-size": "50m", "max-file": "3"}}' > /etc/docker/daemon.json

echo "== 4. automatic security updates"
dpkg-reconfigure -f noninteractive unattended-upgrades

echo "== 5. Docker, Tailscale, Claude Code"
if ! command -v docker >/dev/null; then
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "$VERSION_CODENAME") stable" \
    > /etc/apt/sources.list.d/docker.list
  apt-get update -q
  DEBIAN_FRONTEND=noninteractive apt-get install -yq docker-ce docker-ce-cli containerd.io docker-compose-plugin
fi
usermod -aG docker "$ADMIN"
systemctl restart docker
command -v tailscale >/dev/null || curl -fsSL https://tailscale.com/install.sh | sh
sudo -u "$ADMIN" -H bash -c 'command -v claude >/dev/null || curl -fsSL https://claude.ai/install.sh | bash'

echo "== 6. GitHub deploy key (read-only)"
KEY="/home/$ADMIN/.ssh/github_deploy"
[[ -f $KEY ]] || sudo -u "$ADMIN" ssh-keygen -q -t ed25519 -N "" -C "alphacall-leads-server" -f "$KEY"
sudo -u "$ADMIN" bash -c "cat > ~/.ssh/config <<'EOF'
Host github.com
  IdentityFile ~/.ssh/github_deploy
  IdentitiesOnly yes
EOF
chmod 600 ~/.ssh/config"

cat <<EOF

Done. Next (see leads/deploy/README-server.md):
  a) Add this public key as a READ-ONLY deploy key in GitHub (repo Settings -> Deploy keys):
$(cat "$KEY.pub")
  b) In a NEW terminal, check you can log in as $ADMIN before closing this one:
       ssh $ADMIN@<server-ip>
  c) Then, as $ADMIN:  sudo tailscale up     (log in with your Tailscale account)
EOF
