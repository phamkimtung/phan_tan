# Phần 3 — Kịch bản trình bày & Demo trước lớp (10–15 phút)

---

## 0. Checklist chuẩn bị trước giờ báo cáo (làm trước 15 phút)

- [ ] Azure VM đang **Running** (không bị Deallocated).
- [ ] Mở sẵn 5 tab trình duyệt:
  1. Repo GitHub `phamkimtung/phan_tan`
  2. Tab **Actions** của repo
  3. Tab **Packages** (`lucky-wizard` trên `ghcr.io`)
  4. Staging: `http://<VM_IP>:8080`
  5. Production: `http://<VM_IP>`
- [ ] Mở sẵn 1 cửa sổ terminal đã SSH vào VM (`ssh azureuser@<VM_IP>`).
- [ ] Mở sẵn VS Code / IDE tại thư mục dự án, mở sẵn 1 file frontend nhỏ (vd `frontend/login.html`) để sửa chữ trong lúc demo.
- [ ] Ghi sẵn 1 tag image cũ đang chạy ổn trên Production (xem trong `~/lucky-wizard/production/.current_image`) để demo Rollback nếu còn thời gian.

---

## 1. Mở đầu & Lý thuyết (3–4 phút)

Trình bày ngắn gọn theo [01-LY-THUYET-CICD.md](01-LY-THUYET-CICD.md):

1. **Bài toán:** ứng dụng đăng ký học phần phân tán gồm 6 container (Gateway/Auth, Evaluate, 3 Node khoa CNTT/KT/CK, Sync Kafka) — build và deploy thủ công rất dễ sai sót.
2. **CI vs CD:**
   - **CI** (Continuous Integration): mỗi lần push/PR tự động build, chạy 66 unit test và quét bảo mật.
   - **Continuous Delivery** vs **Continuous Deployment**: phân biệt rõ ở bước lên **Production** (Delivery cần con người duyệt/bấm nút; Deployment tự động hoàn toàn).
3. **5 stage của pipeline:** `Build → Test & Scan (song song) → Push image (ghcr.io) → Deploy VM`.
4. **So sánh GitHub Actions vs GitLab CI vs Jenkins:** chiếu bảng so sánh và mở nhanh 3 file tương đương trong repo (`.github/workflows/ci-cd.yml`, `.gitlab-ci.yml`, `Jenkinsfile`) để chứng minh cùng 1 luồng nhưng cách viết và vận hành khác nhau.

---

## 2. Demo trực tiếp (7–8 phút)

### Cảnh 1 — Continuous Integration + Continuous Deployment lên Staging

1. Mở `http://<VM_IP>:8080` (Staging) và `http://<VM_IP>` (Production) cho lớp thấy giao diện hiện tại.
2. Sửa một chi tiết dễ thấy trong `frontend/login.html` (ví dụ đổi tiêu đề/subtitle thêm `(v2.1 - CI/CD Demo)`).
3. Commit và push lên `main`:
   ```powershell
   git add frontend/login.html
   git commit -m "demo: update login banner"
   git push origin main
   ```
4. Chuyển sang tab **Actions** trên GitHub, mở run đang chạy và thuyết minh từng job:
   - **1. Build**: cài dependencies (`npm ci`), kiểm tra cú pháp JS, build Docker image (dùng cache GHA nên nhanh), xuất artifact `image.tar`.
   - **2. Test** & **3. Security Scan** chạy **song song**:
     - Test: chạy 66 unit test `node:test` + kiểm tra container không chạy bằng `root`, không lọt `.env`.
     - Scan: `npm audit` + **Trivy** quét CVE trong image và quét secret trong source code.
   - **4. Push image**: chỉ chạy sau khi Test và Scan đều xanh; đẩy lên `ghcr.io` với tag `sha-<7 ký tự>` và `latest`.
   - **5. Deploy staging**: SSH vào Azure VM, đẩy `.env` từ GitHub Secrets, `docker compose pull && up -d`, chờ đủ 6 container `healthy`, chạy smoke test từ Internet.
5. **Kết quả:**
   - Mở tab **Packages** chỉ tag `sha-xxxxxxx` mới xuất hiện.
   - Quay lại `http://<VM_IP>:8080` bấm **F5** ⇒ thấy chữ `(v2.1 - CI/CD Demo)` đã cập nhật tự động (**Continuous Deployment**).
   - Quay lại `http://<VM_IP>` (Production) bấm **F5** ⇒ vẫn là bản cũ!

> **Mẹo tiết kiệm thời gian:** trong lúc chờ pipeline chạy (~2–3 phút), bạn có thể chuyển sang
> trình bày bảng so sánh 3 công cụ hoặc mở terminal trên VM gõ `docker ps` cho lớp xem.

### Cảnh 2 — Continuous Delivery lên Production

1. Giải thích: bản mới đã qua test, scan và chạy ổn trên Staging, giờ đội vận hành quyết định release lên Production.
2. Vào **Actions ▸ Deploy Production ▸ Run workflow**:
   - `image_tag`: dán `sha-xxxxxxx` (lấy từ Summary của job `4. Push image`).
   - `confirm`: gõ `DEPLOY`.
   - Bấm **Run workflow**.
3. Nhấn mạnh nguyên tắc **Build once, deploy many**: workflow này **không build lại**, chỉ xác nhận người chạy, kiểm tra image tồn tại trên `ghcr.io`, rồi kéo đúng image đó lên Production.
4. Khi xanh, bấm **F5** trên `http://<VM_IP>` ⇒ Production đã lên bản mới!
5. Trên terminal VM chạy:
   ```bash
   docker compose -p lw-production -f ~/lucky-wizard/production/docker-compose.deploy.yml ps
   cat ~/lucky-wizard/production/deploy-history.log
   ```
   Cho lớp thấy 6 container đều `healthy` và có lịch sử deploy rõ ràng.

### Cảnh 3 (điểm cộng, nếu còn 1–2 phút) — Rollback & PR Gate

- **Rollback:** chạy lại **Deploy Production** với tag `sha` cũ ⇒ sau ~30 giây Production quay về bản trước. Ngoài ra `deploy/deploy.sh` cũng **tự động rollback** nếu container mới không `healthy`.
- **PR Gate:** mở 1 Pull Request vào `main` ⇒ chỉ ra rằng job `4. Push image` và `5. Deploy staging` tự động bị bỏ qua (`skipped`), chỉ chạy `Build + Test + Scan` để bảo vệ nhánh `main`.

---

## 3. Câu hỏi vấn đáp thường gặp & gợi ý trả lời

1. **Tại sao tách `Test` và `Scan` chạy song song sau `Build`?**
   - Cả hai đều chỉ cần source code + `image.tar` từ `Build`, không phụ thuộc nhau ⇒ chạy song song giúp rút ngắn thời gian phản hồi của CI.
2. **Tại sao Scan nằm trước Push image?**
   - Theo nguyên tắc *Shift-left Security*: nếu image có lỗ hổng `CRITICAL` hoặc lộ secret thì chặn ngay, không đẩy artifact bẩn lên registry.
3. **Tại sao không dùng tag `latest` để deploy?**
   - `latest` thay đổi theo thời gian, khó biết server đang chạy commit nào và khó rollback. Dùng tag bất biến `sha-<commit>` giúp truy vết chính xác và rollback chỉ bằng cách deploy lại tag cũ.
4. **Secret `.env` đi từ đâu lên VM, có an toàn không?**
   - Không commit vào Git, không đưa vào Docker image (`.dockerignore` chặn). Lưu mã hóa trong **GitHub Secrets**, pipeline SSH qua key `ed25519` ghi trực tiếp lên VM với quyền `600`.
5. **Tại sao không dùng GitHub Environments Required Reviewers cho bước duyệt Production?**
   - Repo đang để **Private** trên gói miễn phí/cá nhân, mà tính năng *Required reviewers* trên repo private chỉ có ở GitHub Enterprise. Nhóm thay bằng workflow riêng dùng `workflow_dispatch` + xác nhận `DEPLOY` + kiểm tra danh sách `PROD_DEPLOYERS`, vừa chạy được trên repo private vừa thể hiện đúng bản chất Continuous Delivery.
6. **Tại sao không cài Jenkins cho demo này?**
   - Jenkins cần dựng thêm server riêng, cài và bảo trì plugin, mở webhook — tốn tài nguyên và công vận hành. Với repo sẵn trên GitHub, GitHub Actions + GHCR gọn nhẹ hơn; tuy nhiên nhóm đã viết cả `Jenkinsfile` và `.gitlab-ci.yml` tương đương để đối chiếu.
