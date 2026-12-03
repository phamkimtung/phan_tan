#!/usr/bin/env bash
# deploy/remote-deploy.sh — CHẠY TRÊN CI RUNNER (GitHub Actions / GitLab CI / Jenkins).
# Kết nối SSH tới VM, chép file cấu hình + secret lên VM rồi gọi deploy.sh.
#
# Biến môi trường cần có:
#   DEPLOY_ENV    staging | production
#   IMAGE         image đầy đủ, vd ghcr.io/phamkimtung/lucky-wizard:sha-1a2b3c4
#   APP_PORT      cổng public trên VM (8080 / 80)
#   VM_HOST, VM_USER, VM_SSH_KEY (private key), VM_SSH_PORT (mặc định 22)
#   APP_ENV_FILE  nội dung file .env
#   KAFKA_CA_PEM  (tùy chọn) nội dung certs/ca.pem
#   REGISTRY_HOST (mặc định ghcr.io), REGISTRY_USER, REGISTRY_TOKEN
#                 (tùy chọn) để VM đăng nhập registry private trước khi pull
#   VM_KNOWN_HOSTS (tùy chọn) dòng known_hosts của VM; nếu trống dùng ssh-keyscan
set -euo pipefail

REGISTRY_HOST="${REGISTRY_HOST:-ghcr.io}"
: "${DEPLOY_ENV:?Thiếu DEPLOY_ENV}"
: "${IMAGE:?Thiếu IMAGE}"
: "${APP_PORT:?Thiếu APP_PORT}"
: "${VM_HOST:?Thiếu VM_HOST (Settings > Variables)}"
: "${VM_USER:?Thiếu VM_USER (Settings > Variables)}"
: "${VM_SSH_KEY:?Thiếu VM_SSH_KEY (Settings > Secrets)}"
: "${APP_ENV_FILE:?Thiếu APP_ENV_FILE (Settings > Secrets)}"
VM_SSH_PORT="${VM_SSH_PORT:-22}"
REMOTE_DIR="lucky-wizard/${DEPLOY_ENV}"     # tương đối với $HOME của VM_USER
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# --- SSH key tạm thời -------------------------------------------------------
SSH_DIR="$(mktemp -d)"
KEY="$SSH_DIR/id_deploy"
KNOWN="$SSH_DIR/known_hosts"
printf '%s\n' "$VM_SSH_KEY" | tr -d '\r' > "$KEY"
chmod 600 "$KEY"
if [ -n "${VM_KNOWN_HOSTS:-}" ]; then
  printf '%s\n' "$VM_KNOWN_HOSTS" > "$KNOWN"
else
  ssh-keyscan -T 15 -p "$VM_SSH_PORT" "$VM_HOST" > "$KNOWN" 2>/dev/null
fi

SSH_OPTS=(-i "$KEY" -o BatchMode=yes -o UserKnownHostsFile="$KNOWN"
          -o StrictHostKeyChecking=yes -o ServerAliveInterval=30 -o ConnectTimeout=20)
TARGET="$VM_USER@$VM_HOST"
rssh() { ssh "${SSH_OPTS[@]}" -p "$VM_SSH_PORT" "$TARGET" "$@"; }

cleanup() {
  [ -n "${REGISTRY_TOKEN:-}" ] && rssh "docker logout '$REGISTRY_HOST' >/dev/null 2>&1" || true
  rm -rf "$SSH_DIR"
}
trap cleanup EXIT

echo "==> Kết nối $TARGET:$VM_SSH_PORT"
rssh "command -v docker >/dev/null && docker compose version" \
  || { echo "VM chưa có Docker/Compose. Chạy deploy/setup-vm.sh trên VM trước."; exit 1; }

echo "==> Chép cấu hình lên ~/$REMOTE_DIR"
rssh "mkdir -p ~/$REMOTE_DIR/certs"
scp "${SSH_OPTS[@]}" -P "$VM_SSH_PORT" \
  "$SCRIPT_DIR/docker-compose.deploy.yml" "$SCRIPT_DIR/deploy.sh" \
  "$TARGET:$REMOTE_DIR/"

echo "==> Ghi .env (chmod 600) và CA Kafka"
printf '%s\n' "$APP_ENV_FILE" | tr -d '\r' | rssh "umask 077 && cat > ~/$REMOTE_DIR/.env"
if [ -n "${KAFKA_CA_PEM:-}" ]; then
  printf '%s\n' "$KAFKA_CA_PEM" | tr -d '\r' \
    | rssh "umask 022 && cat > ~/$REMOTE_DIR/certs/ca.pem"
fi

if [ -n "${REGISTRY_TOKEN:-}" ]; then
  echo "==> Đăng nhập $REGISTRY_HOST trên VM (token chỉ có hiệu lực trong job này)"
  printf '%s' "$REGISTRY_TOKEN" | rssh "docker login '$REGISTRY_HOST' -u '${REGISTRY_USER:-ci}' --password-stdin" >/dev/null
fi

echo "==> Chạy deploy.sh trên VM"
rssh "bash ~/$REMOTE_DIR/deploy.sh '$DEPLOY_ENV' '$IMAGE' '$APP_PORT'"
