#!/usr/bin/env bash
# deploy/setup-vm.sh — CHẠY 1 LẦN trên VM Ubuntu 22.04/24.04 mới tạo.
#   curl -fsSL https://raw.githubusercontent.com/.../deploy/setup-vm.sh | bash
#   hoặc: scp deploy/setup-vm.sh azureuser@<IP>:~ && ssh azureuser@<IP> 'bash setup-vm.sh'
#
# Việc script làm:
#   1. Cài Docker Engine + Docker Compose plugin (repo chính thức của Docker)
#   2. Cho user hiện tại dùng docker không cần sudo (để pipeline SSH vào deploy)
#   3. Tạo swap 2GB (VM nhỏ chạy 2 stack × 6 process Node dễ thiếu RAM)
#   4. Bật firewall UFW: chỉ mở 22 (SSH), 80 (production), 8080 (staging)
#   5. Tạo thư mục ~/lucky-wizard/{staging,production}
set -euo pipefail

if [ "$(id -u)" -eq 0 ]; then
  echo "Hãy chạy bằng user thường (vd azureuser), script sẽ tự dùng sudo."; exit 1
fi

echo "==> 1. Cài Docker"
if ! command -v docker >/dev/null 2>&1; then
  sudo apt-get update -y
  sudo apt-get install -y ca-certificates curl gnupg
  sudo install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg \
    | sudo gpg --dearmor --yes -o /etc/apt/keyrings/docker.gpg
  sudo chmod a+r /etc/apt/keyrings/docker.gpg
  . /etc/os-release
  echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/ubuntu ${VERSION_CODENAME} stable" \
    | sudo tee /etc/apt/sources.list.d/docker.list > /dev/null
  sudo apt-get update -y
  sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
else
  echo "   Docker đã có: $(docker --version)"
fi
sudo systemctl enable --now docker

echo "==> 2. Thêm $USER vào group docker"
sudo usermod -aG docker "$USER"

echo "==> 3. Swap 2GB"
if ! swapon --show | grep -q '/swapfile'; then
  sudo fallocate -l 2G /swapfile
  sudo chmod 600 /swapfile
  sudo mkswap /swapfile
  sudo swapon /swapfile
  grep -q '/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
else
  echo "   Swap đã bật."
fi

echo "==> 4. Firewall (UFW)"
sudo apt-get install -y ufw > /dev/null
sudo ufw allow 22/tcp
sudo ufw allow 80/tcp
sudo ufw allow 8080/tcp
sudo ufw --force enable
# Lưu ý: Docker tự thêm rule iptables cho cổng publish (-p), nên Azure NSG mới
# là lớp chặn chính. Nhớ mở 80 và 8080 trong NSG của VM trên Azure Portal.

echo "==> 5. Thư mục deploy"
mkdir -p ~/lucky-wizard/staging/certs ~/lucky-wizard/production/certs

echo
echo "Hoàn tất. ĐĂNG XUẤT rồi SSH lại để group docker có hiệu lực, sau đó kiểm tra:"
echo "   docker run --rm hello-world"
