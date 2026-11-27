#!/usr/bin/env bash
# Store the Discord OAuth2 client secret (and the admin allowlist) on the VPS.
#
#   npm run discord-secret
#
# You'll be asked for:
#   1. The client secret (Discord Developer Portal > your app > OAuth2 > Client Secret).
#      Typing is hidden; paste it and press Enter. Leave empty to keep the current one.
#   2. Admin Discord user IDs, comma-separated (Discord: Settings > Advanced >
#      Developer Mode, then right-click your name > Copy User ID). Enter keeps the current list.
#
# The secret never appears on screen, in shell history or in process arguments:
# it travels over SSH stdin into /etc/celeste-admin/env (root:celeste-admin, 0640).
set -euo pipefail

cd "$(dirname "$0")/.."
source scripts/lib-ssh.sh

if ! remote "test -f /etc/celeste-admin/env"; then
  echo "The admin API isn't installed on $HOST yet. Run: npm run deploy -- --setup" >&2
  exit 1
fi

current_ids="$(remote "sed -n 's/^ADMIN_DISCORD_IDS=//p' /etc/celeste-admin/env" || true)"
has_secret="$(remote "grep -q '^DISCORD_CLIENT_SECRET=.' /etc/celeste-admin/env && echo yes || echo no")"

prompt="Discord client secret (hidden)"
[ "$has_secret" = yes ] && prompt="$prompt, Enter to keep the current one"
read -rsp "$prompt: " secret
echo
if [ -z "$secret" ] && [ "$has_secret" != yes ]; then
  echo "A client secret is required." >&2
  exit 1
fi
if [ -n "$secret" ] && ! [[ "$secret" =~ ^[A-Za-z0-9_.-]{16,128}$ ]]; then
  echo "That doesn't look like a Discord client secret (expected 16-128 letters, digits, - or _)." >&2
  exit 1
fi

prompt="Admin Discord user ID(s), comma-separated"
[ -n "$current_ids" ] && prompt="$prompt [Enter keeps $current_ids]"
read -rp "$prompt: " ids
ids="${ids// /}"
if [ -z "$ids" ] && [ -z "$current_ids" ]; then
  echo "At least one admin Discord user ID is required." >&2
  exit 1
fi
if [ -n "$ids" ] && ! [[ "$ids" =~ ^[0-9]{17,20}(,[0-9]{17,20})*$ ]]; then
  echo "Discord user IDs are 17-20 digit numbers, e.g. 123456789012345678." >&2
  exit 1
fi

# Runs on the VPS. The secret arrives on stdin, never as an argument.
read -r -d '' apply <<'EOF' || true
set -euo pipefail
IFS= read -r secret || true
IFS= read -r ids || true
env=/etc/celeste-admin/env
tmp="$(mktemp /etc/celeste-admin/.env.XXXXXX)"
grep -vE '^(DISCORD_CLIENT_SECRET|ADMIN_DISCORD_IDS)=' "$env" > "$tmp" || true
if [ -n "$secret" ]; then
  printf 'DISCORD_CLIENT_SECRET=%s\n' "$secret" >> "$tmp"
else
  grep -E '^DISCORD_CLIENT_SECRET=' "$env" >> "$tmp" || true
fi
if [ -n "$ids" ]; then
  printf 'ADMIN_DISCORD_IDS=%s\n' "$ids" >> "$tmp"
else
  grep -E '^ADMIN_DISCORD_IDS=' "$env" >> "$tmp" || true
fi
chown root:celeste-admin "$tmp"
chmod 640 "$tmp"
mv -f "$tmp" "$env"
systemctl restart celeste-admin
for _ in 1 2 3 4 5; do
  sleep 1
  if health="$(curl -fsS http://127.0.0.1:8790/api/health 2>/dev/null)"; then break; fi
done
case "${health:-}" in
  *'"configured":true'*) echo "Saved. Discord login is ready at https://celeste.red/admin" ;;
  *) echo "Saved, but the admin API isn't fully configured yet: ${health:-not responding}" >&2; exit 1 ;;
esac
EOF

encoded="$(printf '%s' "$apply" | base64 | tr -d '\n')"
printf '%s\n%s\n' "$secret" "$ids" | remote "bash -c \"\$(echo $encoded | base64 -d)\""
unset secret
