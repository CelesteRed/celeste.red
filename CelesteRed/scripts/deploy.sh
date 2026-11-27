#!/usr/bin/env bash
# Deploy the built site to the VPS as a new release, then switch `current` to it.
#
#   npm run deploy                # build + upload + switch
#   npm run deploy -- --no-build  # upload the existing dist/
#   npm run deploy -- --setup     # also install/refresh the nginx site (first run)
#
# Env: DEPLOY_HOST (default sxber), KEEP_RELEASES (default 5).
set -euo pipefail

cd "$(dirname "$0")/.."

HOST="${DEPLOY_HOST:-sxber}"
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

# WSL: fall back to the Windows SSH config when the host isn't in ~/.ssh/config.
SSH=(ssh -o BatchMode=yes)
if [ "$(ssh -G "$HOST" 2>/dev/null | awk '/^hostname /{print $2}')" = "$HOST" ]; then
  for config in /mnt/c/Users/*/.ssh/config; do
    if [ -f "$config" ] && grep -qiE "^\s*Host\s+(.*\s)?$HOST(\s|$)" "$config"; then
      SSH+=(-F "$config")
      break
    fi
  done
fi
remote() { "${SSH[@]}" "$HOST" "$@"; }

if [ "$BUILD" = 1 ]; then
  npm run build
fi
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
fi

release="$(date -u +%Y%m%d-%H%M%S)"
echo "==> uploading release $release to $HOST"
tar -C dist -czf - . | remote "set -e; d=$BASE/releases/$release; mkdir -p \"\$d\"; tar -C \"\$d\" -xzf -; chmod -R a+rX \"\$d\""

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
nginx -t -q
systemctl enable --now nginx >/dev/null 2>&1
systemctl reload nginx
EOF
echo "==> live: https://celeste.red (release $release)"
