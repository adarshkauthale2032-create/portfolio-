#!/usr/bin/env bash
# One-time setup of the AI backend on a fresh Ubuntu 22.04/24.04 VPS (run as root).
#   DOMAIN=api.example.com bash setup.sh        # or leave DOMAIN empty to use <ip>.sslip.io
# Expects the repository at /opt/portfolio (git clone or rsync) and ai-backend/.env already in place.
# No Ollama here: set LLM_PROVIDER=gemini and EMBEDDING_PROVIDER=gemini in ai-backend/.env.
set -euo pipefail
APP_DIR=/opt/portfolio
APP_USER=portfolio
IP=$(curl -fsS https://api.ipify.org || hostname -I | awk '{print $1}')
DOMAIN=${DOMAIN:-$(echo "$IP" | tr . -).sslip.io}

echo "==> Packages"
apt-get update -qq
apt-get install -y -qq python3-venv python3-pip git curl debian-keyring debian-archive-keyring apt-transport-https ufw >/dev/null
if ! command -v caddy >/dev/null; then
  curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/gpg.key | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -qq && apt-get install -y -qq caddy >/dev/null
fi

echo "==> App user and Python environment"
id -u "$APP_USER" >/dev/null 2>&1 || useradd --system --home "$APP_DIR" --shell /usr/sbin/nologin "$APP_USER"
test -f "$APP_DIR/ai-backend/.env" || { echo "Missing $APP_DIR/ai-backend/.env"; exit 1; }
python3 -m venv "$APP_DIR/ai-backend/.venv"
"$APP_DIR/ai-backend/.venv/bin/pip" install -q --upgrade pip
"$APP_DIR/ai-backend/.venv/bin/pip" install -q -r "$APP_DIR/ai-backend/requirements.txt"
mkdir -p "$APP_DIR/ai-backend/knowledge/uploads"
chown -R "$APP_USER:$APP_USER" "$APP_DIR"
chmod 600 "$APP_DIR/ai-backend/.env"

echo "==> Service"
install -m 644 "$APP_DIR/deploy/vps/portfolio-api.service" /etc/systemd/system/portfolio-api.service
systemctl daemon-reload
systemctl enable --now portfolio-api
systemctl restart portfolio-api

echo "==> HTTPS reverse proxy ($DOMAIN)"
sed "s/__DOMAIN__/$DOMAIN/" "$APP_DIR/deploy/vps/Caddyfile" > /etc/caddy/Caddyfile
systemctl enable --now caddy
systemctl reload caddy

echo "==> Firewall"
ufw allow OpenSSH >/dev/null; ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null
ufw --force enable >/dev/null

sleep 3
curl -fsS "http://127.0.0.1:8010/api/health" && echo
echo "Backend URL: https://$DOMAIN  (use it in vercel.json rewrites)"
