# Phần 2 — Hướng dẫn triển khai từ đầu (Azure VM + GitHub Actions)

Hướng dẫn này đi từ trạng thái **chưa có VM** cho đến khi push code lên `main` là
pipeline tự build, test, scan, push image lên `ghcr.io` và deploy lên Azure VM.

---

## Bước 1 — Tạo VM Ubuntu trên Azure

1. Đăng nhập [Azure Portal](https://portal.azure.com) (tài khoản **Azure for Students** có
   sẵn 100 USD miễn phí, không cần thẻ tín dụng).
2. Chọn **Virtual machines ▸ Create ▸ Azure virtual machine**:
   - **Region**: `Southeast Asia` (Singapore — gần Việt Nam và gần Neon Singapore).
   - **Image**: `Ubuntu Server 24.04 LTS` (hoặc `22.04 LTS`) — x64.
   - **Size**: khuyến nghị **`Standard_B2s`** (2 vCPU, 4 GB RAM) vì VM chạy 2 stack
     (staging + production = 12 container Node). Nếu muốn tiết kiệm hơn, chọn `Standard_B1ms`
     (1 vCPU, 2 GB RAM) và giữ swap 2 GB do `setup-vm.sh` tạo.
   - **Authentication type**: `SSH public key`
     - Username: `azureuser` (ghi nhớ để điền vào `VM_USER`).
     - Key pair name: `lw-vm-key` (Azure cho tải file `lw-vm-key.pem` lúc tạo — **nhớ lưu lại**).
   - **Public inbound ports**: chọn **Allow selected ports** ⇒ tick `SSH (22)` và `HTTP (80)`.
3. Bấm **Review + create ▸ Create**, tải file `.pem` về máy (ví dụ lưu ở `C:\Users\<Ten>\.ssh\lw-vm-key.pem`).
4. Sau khi tạo xong, vào trang VM ⇒ ghi lại **Public IP address** (ví dụ `20.212.xx.xx`).

### Mở thêm cổng 8080 (Staging) trong Azure NSG

Mặc định Azure chỉ mở cổng 22 và 80. Cần mở thêm **8080** cho staging:

1. Trong trang VM ⇒ mục bên trái chọn **Networking ▸ Network settings**.
2. Bấm **Create port rule ▸ Inbound port rule**:
   - Destination port ranges: `8080`
   - Protocol: `TCP`
   - Action: `Allow`
   - Priority: `320`
   - Name: `Allow-Staging-8080`
3. Bấm **Add**.

> **Mẹo:** nên gắn IP tĩnh (Static) hoặc đặt **DNS name** (vd `lw-devops.southeastasia.cloudapp.azure.com`)
> trong mục *Public IP address* để IP không đổi khi bạn stop/start VM giữa các buổi học.

---

## Bước 2 — Cài Docker và chuẩn bị VM (chạy 1 lần)

Mở PowerShell tại thư mục dự án, thay `<VM_IP>` và đường dẫn file key cho đúng:

```powershell
# Sửa quyền file key trên Windows (nếu ssh báo "Permissions are too open")
icacls "$env:USERPROFILE\.ssh\lw-vm-key.pem" /inheritance:r /grant:r "$($env:USERNAME):(R)"

# Copy script cài đặt lên VM
scp -i "$env:USERPROFILE\.ssh\lw-vm-key.pem" deploy/setup-vm.sh azureuser@<VM_IP>:~

# Chạy script trên VM
ssh -i "$env:USERPROFILE\.ssh\lw-vm-key.pem" azureuser@<VM_IP> "bash ~/setup-vm.sh"
```

Sau khi `setup-vm.sh` chạy xong, kiểm tra lại bằng một phiên SSH **mới** (để group `docker` có hiệu lực):

```powershell
ssh -i "$env:USERPROFILE\.ssh\lw-vm-key.pem" azureuser@<VM_IP> "docker --version && docker compose version"
```

---

## Bước 3 — Tạo cặp SSH key riêng cho CI/CD (khuyên dùng)

Bạn có thể dùng luôn `lw-vm-key.pem` cho GitHub Actions, hoặc tạo cặp key riêng cho
pipeline để dễ thu hồi sau này:

```powershell
# Tạo cặp key không passphrase trên máy bạn
ssh-keygen -t ed25519 -C "github-actions-deploy" -f "$env:USERPROFILE\.ssh\lw_ci_ed25519" -N '""'

# Thêm public key vào authorized_keys trên VM
Get-Content "$env:USERPROFILE\.ssh\lw_ci_ed25519.pub" | ssh -i "$env:USERPROFILE\.ssh\lw-vm-key.pem" azureuser@<VM_IP> "cat >> ~/.ssh/authorized_keys"

# Kiểm tra đăng nhập bằng key CI
ssh -i "$env:USERPROFILE\.ssh\lw_ci_ed25519" azureuser@<VM_IP> "echo SSH_CI_OK"
```

---

## Bước 4 — Cấu hình Secrets và Variables trên GitHub

Vào repo **`phamkimtung/phan_tan`** trên GitHub ⇒ **Settings ▸ Secrets and variables ▸ Actions**.

### 4.1. Tab **Secrets** (Repository secrets)

Bấm **New repository secret** và thêm các mục sau:

| Tên Secret | Giá trị cần dán vào | Bắt buộc? |
|---|---|---|
| `VM_SSH_KEY` | Toàn bộ nội dung private key (`lw_ci_ed25519` hoặc `lw-vm-key.pem`), gồm cả dòng `-----BEGIN ...-----` và `-----END ...-----` | Bắt buộc |
| `APP_ENV_FILE` | Toàn bộ nội dung file `.env` đang chạy tốt ở máy bạn (Neon DB, Upstash Redis, Aiven Kafka, `SESSION_SECRET`...) | Bắt buộc |
| `KAFKA_CA_PEM` | Toàn bộ nội dung file `certs/ca.pem` của Aiven Kafka | Bắt buộc (nếu dùng Aiven SSL) |
| `PRODUCTION_ENV_FILE` | Nội dung `.env` riêng cho production (chỉ cần nếu muốn tách DB riêng với staging) | Tùy chọn |

Mẹo copy nhanh nội dung file vào clipboard trên PowerShell (không bị thiếu dòng):

```powershell
Get-Content -Raw "$env:USERPROFILE\.ssh\lw_ci_ed25519" | Set-Clipboard   # dán vào VM_SSH_KEY
Get-Content -Raw .env                                  | Set-Clipboard   # dán vào APP_ENV_FILE
Get-Content -Raw certs/ca.pem                          | Set-Clipboard   # dán vào KAFKA_CA_PEM
```

### 4.2. Tab **Variables** (Repository variables)

Bấm **New repository variable** và thêm:

| Tên Variable | Giá trị ví dụ | Bắt buộc? |
|---|---|---|
| `VM_HOST` | IP public hoặc DNS của VM (vd `20.212.xx.xx`) | Bắt buộc |
| `VM_USER` | `azureuser` | Bắt buộc |
| `STAGING_PORT` | `8080` (mặc định nếu bỏ trống) | Tùy chọn |
| `PRODUCTION_PORT` | `80` (mặc định nếu bỏ trống) | Tùy chọn |
| `VM_SSH_PORT` | `22` (mặc định nếu bỏ trống) | Tùy chọn |
| `PROD_DEPLOYERS` | `phamkimtung` (danh sách username GitHub được bấm Deploy Production, cách nhau bằng dấu phẩy) | Tùy chọn |

### 4.3. Kiểm tra quyền Actions

Vào **Settings ▸ Actions ▸ General**:
- **Actions permissions**: chọn *Allow all actions and reusable workflows*.
- **Workflow permissions**: mặc định *Read repository contents...* là đủ, vì workflow đã khai
  báo `permissions: { packages: write }` riêng cho job push image.

---

## Bước 5 — Đưa code CI/CD lên nhánh `main` và chạy thử

Vì workspace của bạn đang ở nhánh `loadtest-demo`, cần commit và đưa sang `main`:

```powershell
# Xem danh sách file đã thêm/sửa
git status

# Commit trên nhánh hiện tại (hoặc checkout sang main rồi merge)
git add .github .gitattributes .dockerignore .gitlab-ci.yml Jenkinsfile deploy docs/devops docker/Dockerfile auth-service/package-lock.json registration-service/package-lock.json
git commit -m "feat(devops): add CI/CD pipelines, VM deploy scripts and DevOps docs"

# Nếu muốn chạy pipeline ngay trên main:
git checkout main
git merge loadtest-demo
git push origin main
```

Sau khi `git push origin main`:
1. Mở tab **Actions** trên GitHub ⇒ chọn workflow **CI/CD** đang chạy.
2. Quan sát 5 stage: `1. Build` → `2. Test` & `3. Security Scan` (song song) → `4. Push image` → `5. Deploy staging`.
3. Khi xanh hết, mở trình duyệt vào `http://<VM_IP>:8080` để kiểm tra Staging.
4. Để đưa lên Production (Continuous Delivery):
   - Vào **Actions ▸ Deploy Production ▸ Run workflow**.
   - Nhập `image_tag` (vd `sha-a1b2c3d`, copy từ phần Summary của job `4. Push image`).
   - Nhập `confirm`: `DEPLOY` rồi bấm **Run workflow**.
   - Xong, mở `http://<VM_IP>` (cổng 80) để kiểm tra Production.

---

## Bước 6 — Kiểm tra & xử lý lỗi thường gặp

### Lệnh kiểm tra nhanh trên VM

```bash
# Xem trạng thái 6 container của staging và production
docker compose -p lw-staging    -f ~/lucky-wizard/staging/docker-compose.deploy.yml ps
docker compose -p lw-production -f ~/lucky-wizard/production/docker-compose.deploy.yml ps

# Xem log của gateway hoặc 1 service cụ thể
docker compose -p lw-staging -f ~/lucky-wizard/staging/docker-compose.deploy.yml logs -f auth

# Xem lịch sử deploy & rollback
cat ~/lucky-wizard/staging/deploy-history.log
cat ~/lucky-wizard/production/deploy-history.log
```

### Các lỗi hay gặp và cách xử lý

| Triệu chứng | Nguyên nhân thường gặp | Cách sửa |
|---|---|---|
| `Smoke test` timeout sau deploy | Azure NSG chưa mở cổng `8080` hoặc `80` | Mở Inbound port rule trong Azure Portal (Bước 1) |
| `Permission denied (publickey)` ở bước SSH | `VM_SSH_KEY` copy thiếu dòng hoặc sai `VM_USER` | Copy lại bằng `Get-Content -Raw ... \| Set-Clipboard`, kiểm tra `VM_USER` |
| `denied: installation not allowed to Write organization package` / lỗi 403 khi push GHCR | Package đã tồn tại nhưng chưa cấp quyền cho repo | Vào trang Package trên GitHub ▸ **Package settings ▸ Manage Actions access** ▸ thêm repo với quyền Write |
| Stage `3. Security Scan` fail vì Trivy phát hiện CVE | Có lỗ hổng `CRITICAL` đã có bản vá trong base image | Xem `trivy-report` trong Artifacts của job; rebuild để lấy bản `node:20-alpine` mới nhất hoặc nâng gói bị lỗi |
| Container bị `OOMKilled` trên VM nhỏ | VM 1 GB RAM không đủ cho 12 container Node | Dùng `Standard_B2s` (4 GB) hoặc chỉ bật 1 stack khi không demo (`docker compose -p lw-staging ... down`) |
| `deploy.sh` báo lỗi `$'\r': command not found` | File `.sh` bị lưu dạng CRLF | Đã có `.gitattributes` ép `eol=lf`; chạy `git add --renormalize .` nếu cần |
