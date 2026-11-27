#!/usr/bin/env bash
# Deploy the built site to the VPS as a new release, then switch `current` to it.
# Also ships the live backend (server/, shared/, content seed) and restarts it.
#
#   npm run deploy                # build + upload + switch
#   npm run deploy -- --no-build  # upload the existing dist/
#   npm run deploy -- --setup     # also install/refresh nginx + the admin API service
#
# Env: DEPLOY_HOST (default sxber), KEEP_RELEASES (default 5).
set -euo pipefail

cd "$(dirname "$0")/.."
source scripts/lib-ssh.sh

KEEP="${KEEP_RELEASES:-5}"
BASE=/var/www/celeste.red
BUILD=1
SETUP=0
for arg in "$@"; do
  case "$arg" in
    --no-build) BUILD=0 ;;
    --setup) SETUP=1 ;;
    *) echo "unknown option: $arg" >&2; exit 2 ;;
  esac
done

if [ "$BUILD" = 1 ]; then
  # Build the static fallback from what /admin last saved, so it never shows
  # hidden projects or stale text. Without live content the defaults are used.
  if remote "test -f /var/lib/celeste-admin/content.json" 2>/dev/null; then
    echo "==> pulling live content for the static fallback"
    remote "cat /var/lib/celeste-admin/content.json" > src/data/content.live.json
  else
    rm -f src/data/content.live.json
  fi
  npm run build
fi
test -f dist/content.seed.json || { echo "dist/content.seed.json missing; rebuild" >&2; exit 1; }
test -f dist/index.html || { echo "dist/index.html missing; build first" >&2; exit 1; }

if [ "$SETUP" = 1 ]; then
  echo "==> installing nginx site"
  remote "cat > /etc/nginx/sites-available/celeste.red" < deploy/nginx-celeste.red.conf
  remote bash -s <<'EOF'
set -euo pipefail
install -d -m 755 /var/www/celeste.red/releases /var/www/letsencrypt/.well-known/acme-challenge
tls=/etc/nginx/tls/celeste.red
if [ ! -f "$tls/fullchain.pem" ]; then
  # Placeholder origin certificate until Let's Encrypt (or a Cloudflare origin cert) replaces it.
  install -d -m 700 "$tls"
  openssl req -x509 -newkey rsa:2048 -nodes -days 3650 -subj "/CN=celeste.red" \
    -addext "subjectAltName=DNS:celeste.red,DNS:www.celeste.red" \
    -keyout "$tls/privkey.pem" -out "$tls/fullchain.pem" 2>/dev/null
  chmod 600 "$tls/privkey.pem"
fi
ln -sfn /etc/nginx/sites-available/celeste.red /etc/nginx/sites-enabled/celeste.red
EOF

  echo "==> installing admin API service"
  remote "cat > /etc/systemd/system/celeste-admin.service" < deploy/celeste-admin.service
  remote bash -s <<'EOF'
set -euo pipefail
id celeste-admin >/dev/null 2>&1 || useradd --system --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin celeste-admin
install -d -m 755 -o root -g root /opt/celeste-admin
install -d -m 750 -o root -g celeste-admin /etc/celeste-admin
env=/etc/celeste-admin/env
if [ ! -f "$env" ]; then
  # Non-secret config plus a fresh session-signing key. The Discord client secret and
  # admin IDs are added by scripts/set-discord-secret.sh.
  umask 027
  cat > "$env" <<CONF
DISCORD_CLIENT_ID=1575762632529420370
DISCORD_REDIRECT_URI=https://celeste.red/admin
PUBLIC_ORIGIN=https://celeste.red
HOST=127.0.0.1
PORT=8790
SESSION_SECRET=$(openssl rand -hex 32)
CONF
  chown root:celeste-admin "$env"
  chmod 640 "$env"
fi
systemctl daemon-reload
systemctl enable celeste-admin >/dev/null 2>&1
EOF
fi

echo "==> uploading live backend"
tar -czf - --exclude='*.test.mjs' server shared -C dist content.seed.json | remote bash -c "'
  set -e
  d=/opt/celeste-admin
  rm -rf \$d/.incoming && mkdir -p \$d/.incoming
  tar -C \$d/.incoming --no-same-owner --no-same-permissions -xzf -
  chown -R root:root \$d/.incoming
  find \$d/.incoming -type d -exec chmod 755 {} +
  find \$d/.incoming -type f -exec chmod 644 {} +
  rm -rf \$d/server \$d/shared \$d/admin-api.mjs
  mv \$d/.incoming/server \$d/.incoming/shared \$d/
  mv -f \$d/.incoming/content.seed.json \$d/content.seed.json
  rmdir \$d/.incoming
'"

release="$(date -u +%Y%m%d-%H%M%S)"
echo "==> uploading release $release to $HOST"
# Files from a Windows checkout look like 777/uid 1000 to tar; extract as root-owned, read-only for others.
tar -C dist -czf - . | remote "set -e; d=$BASE/releases/$release; mkdir -p \"\$d\"; tar -C \"\$d\" --no-same-owner --no-same-permissions -xzf -; chown -R root:root \"\$d\"; find \"\$d\" -type d -exec chmod 755 {} +; find \"\$d\" -type f -exec chmod 644 {} +"

echo "==> switching current -> $release"
remote bash -s -- "$BASE" "$release" "$KEEP" <<'EOF'
set -euo pipefail
base="$1" release="$2" keep="$3"
ln -sfn "releases/$release" "$base/current.tmp"
mv -Tf "$base/current.tmp" "$base/current"
# Prune old releases, never the live one.
ls -1 "$base/releases" | sort | head -n "-$keep" | while read -r old; do
  [ "$old" = "$release" ] || rm -rf -- "$base/releases/$old"
done
if systemctl cat celeste-admin >/dev/null 2>&1; then
  systemctl restart celeste-admin
fi
nginx -t -q
systemctl enable --now nginx >/dev/null 2>&1
systemctl reload nginx
EOF
echo "==> live: https://celeste.red (release $release)"
