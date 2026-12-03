# Tổng kết phần DevOps — Hệ thống Đăng ký Học phần Phân tán (`lucky-wizard`)

Tài liệu tóm tắt toàn bộ những hạng mục DevOps (CI/CD, hạ tầng triển khai, bảo mật và tài liệu)
đã hoàn thành cho dự án **Hệ thống Đăng ký Học phần Phân tán**.

> Bộ tài liệu chi tiết trong thư mục `docs/devops/`:
> - [01-LY-THUYET-CICD.md](01-LY-THUYET-CICD.md) — Lý thuyết CI/CD, phân tích 5 stage, so sánh GitHub Actions / GitLab CI / Jenkins
> - [02-HUONG-DAN-TRIEN-KHAI.md](02-HUONG-DAN-TRIEN-KHAI.md) — Hướng dẫn dựng Azure VM và cấu hình GitHub Actions từ đầu
> - [03-KICH-BAN-DEMO.md](03-KICH-BAN-DEMO.md) — Kịch bản trình bày demo 10–15 phút và câu hỏi vấn đáp

---

## 1. Đối chiếu với yêu cầu đề bài

| Yêu cầu đề bài | Kết quả đã làm được |
|---|---|
| **Lý thuyết CI & CD** (phân biệt Continuous Delivery vs Continuous Deployment) | Trình bày đầy đủ trong [01-LY-THUYET-CICD.md](01-LY-THUYET-CICD.md) và thể hiện trực tiếp bằng 2 môi trường thật: **Staging** tự động deploy (*Continuous Deployment*) và **Production** duyệt tay qua `workflow_dispatch` (*Continuous Delivery*). |
| **Pipeline 5 stage:** `build → test → scan → push image → deploy` | Xây dựng hoàn chỉnh trong [`.github/workflows/ci-cd.yml`](../../.github/workflows/ci-cd.yml), với `test` và `scan` chạy song song sau `build`. |
| **So sánh GitHub Actions, GitLab CI, Jenkins** | Có bảng so sánh chi tiết 14 tiêu chí kèm **3 file pipeline tương đương nhau** trong repo: [`.github/workflows/ci-cd.yml`](../../.github/workflows/ci-cd.yml), [`.gitlab-ci.yml`](../../.gitlab-ci.yml), [`Jenkinsfile`](../../Jenkinsfile). |
| **Demo thực tế:** push code lên GitHub → tự build Docker image → đẩy lên registry → deploy lên VM | Đã cấu hình và chạy xanh toàn bộ 5 stage trên GitHub Actions: push lên `main` tự đẩy image lên **GitHub Container Registry (`ghcr.io`)** và tự SSH triển khai 6 container lên **Azure VM**. |

---

## 2. Kiến trúc & Luồng CI/CD đã xây dựng

```mermaid
flowchart LR
  Push["git push / PR (main)"] --> B["1. Build<br/>npm ci, node --check<br/>Docker Buildx + cache"]
  B --> T["2. Test<br/>66 unit test (node:test)<br/>Container smoke test"]
  B --> S["3. Security Scan<br/>npm audit<br/>Trivy (CVE + secret)"]
  T --> P["4. Push image<br/>ghcr.io (chỉ push main)<br/>tag sha-xxxxxxx + latest"]
  S --> P
  P --> DS["5. Deploy Staging<br/>Azure VM :8080<br/>(Continuous Deployment)"]
  DS -.->|"Run workflow + gõ DEPLOY"| DP["Deploy Production<br/>Azure VM :80<br/>(Continuous Delivery)"]
```

### Chi tiết từng stage

1. **1. Build**
   - Cài dependency đúng theo lockfile (`npm ci`) cho root và 4 service (`auth-service`, `evaluate-service`, `registration-service`, `sync-service`).
   - Kiểm tra cú pháp toàn bộ file `.js` bằng `node --check`.
   - Build Docker image từ `docker/Dockerfile` bằng Docker Buildx + cache GHA, gắn nhãn OCI và xuất artifact `image.tar` (chưa push lên registry khi chưa qua test & scan).
2. **2. Test** *(chạy song song với Scan)*
   - Chạy **66 unit test** bằng `node --test` cho 6 nhóm test (`auth-service`, `evaluate-service`, `registration-service`, `sync-service`, `shared`, `scripts`) và xuất báo cáo JUnit (`test-results/junit.xml`).
   - **Container smoke test:** kiểm tra container không chạy bằng `root` (`uid != 0`), cả 4 entrypoint hợp lệ cú pháp, dependency đã có sẵn và không có file `.env` lọt vào image.
3. **3. Security Scan** *(chạy song song với Test)*
   - `npm audit --omit=dev --audit-level=high` cho root và cả 4 service.
   - **Trivy** (`aquasec/trivy:0.69.3`) quét lỗ hổng CVE trong `image.tar` (xuất báo cáo `trivy-report`, fail nếu có `CRITICAL` đã có bản vá) và quét secret bị lộ trong mã nguồn.
4. **4. Push image** *(chỉ chạy khi push vào `main`, bỏ qua với Pull Request)*
   - Đăng nhập `ghcr.io` bằng `GITHUB_TOKEN` (chỉ cấp `packages: write` riêng cho job này) và push image lên `ghcr.io/phamkimtung/lucky-wizard` với tag bất biến `sha-<7 ký tự>` và `latest`.
5. **5. Deploy Staging (Continuous Deployment)**
   - Chạy `deploy/remote-deploy.sh`: SSH vào Azure VM bằng key `ed25519`, copy `docker-compose.deploy.yml`, `deploy.sh`, ghi `.env` (`chmod 600`) và `certs/ca.pem` từ GitHub Secrets, đăng nhập tạm `ghcr.io` để pull image (rồi logout ngay).
   - Chạy `deploy/deploy.sh` trên VM: khởi động 6 container (`auth`, `evaluate`, `node-cntt`, `node-kt`, `node-ck`, `sync`), chờ đủ 6 container đạt trạng thái `healthy` (tối đa 240s); **tự động rollback** về image trước nếu thất bại và ghi lịch sử vào `deploy-history.log`.
   - Chạy `deploy/smoke-test.sh` kiểm tra `/api/health/live`, `/login.html` và `/api/health` từ Internet.
6. **Deploy Production (Continuous Delivery)** — [`.github/workflows/deploy-production.yml`](../../.github/workflows/deploy-production.yml)
   - Chỉ chạy khi người có quyền bấm **Run workflow**, nhập tag `sha-xxxxxxx` đã qua staging và gõ `DEPLOY` (hỗ trợ giới hạn danh sách người deploy qua biến `PROD_DEPLOYERS`, hoạt động được trên repo Private mà không cần GitHub Enterprise).
   - Tuân thủ nguyên tắc **Build once, deploy many**: không build lại, xác minh image tồn tại trên `ghcr.io` rồi deploy đúng image đó lên cổng `80`. Hỗ trợ rollback nhanh bằng cách chạy lại workflow với tag cũ.

---

## 3. Hạ tầng & Cấu hình đã triển khai thực tế

- **Azure VM (`devops`)**: Ubuntu Server 24.04 LTS (`Standard_B2als_v2` — 2 vCPU, 4 GiB RAM), chạy song song 2 môi trường trên cùng 1 VM nhưng tách hoàn toàn theo Docker Compose project name và thư mục:
  - Staging: project `lw-staging`, thư mục `~/lucky-wizard/staging`, cổng **`8080`**
  - Production: project `lw-production`, thư mục `~/lucky-wizard/production`, cổng **`80`**
- **Chuẩn bị VM bằng `deploy/setup-vm.sh`**: cài Docker Engine + Docker Compose plugin, thêm `azureuser` vào group `docker`, tạo swap 2 GB, bật tường lửa UFW (`22`, `80`, `8080`).
- **Mạng (Azure NSG)**: mở Inbound TCP cho `22` (SSH), `80` (Production), `8080` (Staging).
- **Quản lý bí mật trên GitHub (`phamkimtung/phan_tan`)**:
  - **Secrets:** `VM_SSH_KEY` (khóa SSH `ed25519` riêng cho CI), `APP_ENV_FILE` (`.env` kết nối Neon PostgreSQL, Upstash Redis, Aiven Kafka), `KAFKA_CA_PEM` (`certs/ca.pem`).
  - **Variables:** `VM_HOST`, `VM_USER`.

---

## 4. Các thực hành tốt (Best Practices / DevSecOps) đã áp dụng

- **Shift-left Security:** đặt `Test` và `Security Scan` trước `Push image`, chặn artifact lỗi/có CVE nghiêm trọng trước khi lên registry.
- **Tối ưu & bảo mật Docker image (`docker/Dockerfile`, `.dockerignore`):**
  - Chạy `apk upgrade --no-cache` để vá gói hệ điều hành mới nhất.
  - Gỡ `npm` và `yarn` khỏi runtime image (giảm bề mặt tấn công và CVE).
  - Chạy container bằng user không có quyền root (`USER node`).
  - Chặn `.env`, thư mục `.github`, `deploy`, `docs`, `loadtest`, `tests` khỏi build context.
- **Chống rủi ro supply-chain:** ghim phiên bản Trivy `aquasec/trivy:0.69.3` (tránh tag `latest` và các bản từng bị ảnh hưởng).
- **Least privilege & bảo vệ secret:** không lưu credential trong Git hay Docker image; phân quyền `permissions:` tối thiểu cho từng job; token registry trên VM bị `docker logout` ngay sau khi pull; `.env` trên VM đặt quyền `600`.
- **Immutable artifact & Auto-rollback:** deploy theo tag `sha-xxxxxxx` để truy vết chính xác commit đang chạy; tự động rollback nếu container không `healthy`.
- **Chuẩn hóa đa nền tảng:** thêm `.gitattributes` ép `eol=lf` cho `*.sh`, `*.yml`, `Jenkinsfile`, `Dockerfile` để tránh lỗi CRLF khi làm việc trên Windows.

---

## 5. Danh sách các file đã tạo và cập nhật

| Đường dẫn | Vai trò |
|---|---|
| [`.github/workflows/ci-cd.yml`](../../.github/workflows/ci-cd.yml) | Pipeline chính (Build → Test & Scan → Push `ghcr.io` → Deploy Staging) |
| [`.github/workflows/deploy-production.yml`](../../.github/workflows/deploy-production.yml) | Workflow Continuous Delivery duyệt tay lên Production |
| [`.gitlab-ci.yml`](../../.gitlab-ci.yml) | Pipeline GitLab CI tương đương để so sánh |
| [`Jenkinsfile`](../../Jenkinsfile) | Pipeline Jenkins Declarative tương đương để so sánh |
| [`deploy/docker-compose.deploy.yml`](../../deploy/docker-compose.deploy.yml) | Compose chạy 6 service trên VM từ image trên registry |
| [`deploy/setup-vm.sh`](../../deploy/setup-vm.sh) | Script cài Docker, swap 2 GB, UFW trên VM mới |
| [`deploy/remote-deploy.sh`](../../deploy/remote-deploy.sh) | Script chạy trên CI runner: SSH, đồng bộ cấu hình/secret và kích hoạt deploy |
| [`deploy/deploy.sh`](../../deploy/deploy.sh) | Script chạy trên VM: pull, up, kiểm tra healthcheck, tự rollback |
| [`deploy/smoke-test.sh`](../../deploy/smoke-test.sh) | Kiểm tra dịch vụ sau deploy từ Internet |
| [`docker/Dockerfile`](../../docker/Dockerfile) | Cập nhật vá gói Alpine và gỡ `npm/yarn` khỏi runtime image |
| [`.dockerignore`](../../.dockerignore) | Loại trừ file CI/CD, deploy và file tạm khỏi image |
| [`.gitattributes`](../../.gitattributes) | Giữ chuẩn xuống dòng LF cho script/YAML |
| [`auth-service/package-lock.json`](../../auth-service/package-lock.json), [`registration-service/package-lock.json`](../../registration-service/package-lock.json) | Đồng bộ lockfile để `npm ci` chạy ổn định trong CI |
| [`docs/devops/01-LY-THUYET-CICD.md`](01-LY-THUYET-CICD.md) | Tài liệu lý thuyết và bảng so sánh 3 công cụ CI/CD |
| [`docs/devops/02-HUONG-DAN-TRIEN-KHAI.md`](02-HUONG-DAN-TRIEN-KHAI.md) | Hướng dẫn cấu hình Azure VM & GitHub Actions từng bước |
| [`docs/devops/03-KICH-BAN-DEMO.md`](03-KICH-BAN-DEMO.md) | Kịch bản trình bày demo & gợi ý trả lời vấn đáp |

---

## 6. Kết quả kiểm chứng

- **Kiểm tra local:** toàn bộ file YAML hợp lệ cú pháp; 4 script bash đạt `bash -n` và chuẩn LF; 66/66 unit test pass; `npm audit --omit=dev --audit-level=high` không có lỗ hổng ở root và 4 service.
- **Kiểm tra thực tế trên GitHub Actions:** sau khi đẩy code lên nhánh `main` (commit `b8f38b1`), toàn bộ 5 stage (`1. Build`, `2. Test`, `3. Security Scan`, `4. Push image`, `5. Deploy staging`) đã chạy thành công và triển khai ứng dụng lên Azure VM.
