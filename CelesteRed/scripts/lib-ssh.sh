# Shared by deploy.sh and set-discord-secret.sh: run commands on the VPS.
# Usage: source this file, then `remote <command…>` (stdin is forwarded).
# Env: DEPLOY_HOST (default sxber).

HOST="${DEPLOY_HOST:-sxber}"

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
