#!/usr/bin/env bash
# deploy/deploy.sh — CHẠY TRÊN VM.
# Kéo image mới, khởi động lại stack, chờ healthy; nếu lỗi thì tự ROLLBACK
# về image trước đó.
#
#   bash deploy.sh <staging|production> <image> <app_port>
#   vd: bash deploy.sh staging ghcr.io/phamkimtung/lucky-wizard:sha-1a2b3c4 8080
set -euo pipefail

ENV_NAME="${1:?Thiếu tên môi trường (staging|production)}"
NEW_IMAGE="${2:?Thiếu image}"
APP_PORT="${3:?Thiếu cổng public}"
HEALTH_TIMEOUT_SEC="${HEALTH_TIMEOUT_SEC:-240}"

case "$ENV_NAME" in
  staging|production) ;;
  *) echo "Môi trường không hợp lệ: $ENV_NAME"; exit 2 ;;
esac

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$DIR"
[ -f .env ] || { echo "Thiếu $DIR/.env"; exit 1; }

export APP_PORT DEPLOY_ENV="$ENV_NAME"
PROJECT="lw-${ENV_NAME}"
compose() { IMAGE="$IMAGE" docker compose -p "$PROJECT" -f docker-compose.deploy.yml "$@"; }

log() { printf '\n\033[1;36m==> [%s] %s\033[0m\n' "$ENV_NAME" "$*"; }

# Chờ tất cả container của project ở trạng thái healthy
wait_healthy() {
  local deadline=$(( $(date +%s) + HEALTH_TIMEOUT_SEC ))
  while :; do
    local total=0 healthy=0 bad=""
    for id in $(compose ps -q); do
      total=$((total + 1))
      local name status
      name=$(docker inspect -f '{{.Name}}' "$id")
      status=$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$id")
      if [ "$status" = "healthy" ]; then
        healthy=$((healthy + 1))
      else
        bad="$bad ${name#/}=$status"
      fi
    done
    echo "  healthy $healthy/$total${bad:+ | chờ:$bad}"
    if [ "$total" -gt 0 ] && [ "$healthy" -eq "$total" ]; then return 0; fi
    if [ "$(date +%s)" -ge "$deadline" ]; then return 1; fi
    sleep 5
  done
}

deploy_image() {
  IMAGE="$1"
  # Hàm được gọi trong `if` nên `set -e` không có hiệu lực -> kiểm tra lỗi tường minh
  log "Pull $IMAGE"
  compose pull --quiet || return 1
  log "Khởi động stack (project $PROJECT, cổng $APP_PORT)"
  compose up -d --remove-orphans || return 1
  log "Chờ healthy (tối đa ${HEALTH_TIMEOUT_SEC}s)"
  wait_healthy
}

PREV_IMAGE="$(cat .current_image 2>/dev/null || true)"

if deploy_image "$NEW_IMAGE"; then
  [ -n "$PREV_IMAGE" ] && [ "$PREV_IMAGE" != "$NEW_IMAGE" ] && echo "$PREV_IMAGE" > .previous_image
  echo "$NEW_IMAGE" > .current_image
  echo "$(date -Is) $NEW_IMAGE OK" >> deploy-history.log
  log "Deploy thành công: $NEW_IMAGE"
  compose ps
  # Dọn image cũ không dùng (giữ VM gọn)
  docker image prune -f > /dev/null || true
  exit 0
fi

log "Deploy THẤT BẠI — log 80 dòng cuối:"
compose logs --tail=80 || true
echo "$(date -Is) $NEW_IMAGE FAILED" >> deploy-history.log

if [ -n "$PREV_IMAGE" ] && [ "$PREV_IMAGE" != "$NEW_IMAGE" ]; then
  log "ROLLBACK về $PREV_IMAGE"
  if deploy_image "$PREV_IMAGE"; then
    echo "$(date -Is) $PREV_IMAGE ROLLBACK" >> deploy-history.log
    log "Đã rollback về $PREV_IMAGE"
  else
    log "Rollback cũng thất bại — cần xử lý tay!"
  fi
fi
exit 1
