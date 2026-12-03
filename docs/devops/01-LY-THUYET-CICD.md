# Phần 1 — Lý thuyết CI/CD (áp dụng cho dự án lucky-wizard)

> Tài liệu này dùng cho phần **Nội dung** của bài tập lớn. Phần hướng dẫn cài đặt nằm ở
> [02-HUONG-DAN-TRIEN-KHAI.md](02-HUONG-DAN-TRIEN-KHAI.md), kịch bản trình bày ở
> [03-KICH-BAN-DEMO.md](03-KICH-BAN-DEMO.md).

---

## 1. CI — Continuous Integration (Tích hợp liên tục)

**Định nghĩa:** lập trình viên tích hợp (merge) code vào nhánh chính **thường xuyên**
(nhiều lần/ngày). Mỗi lần tích hợp được một hệ thống tự động **build và test** để phát hiện
lỗi sớm nhất có thể.

**Nguyên tắc cốt lõi**

| Nguyên tắc | Trong dự án này |
|---|---|
| Một repo duy nhất, mọi thứ để build đều nằm trong repo | Code 4 service + `docker/Dockerfile` + workflow trong `.github/` |
| Build tự động | Job **1. Build**: `npm ci`, `node --check`, `docker build` |
| Build tự kiểm tra (self-testing) | Job **2. Test**: 66 unit test `node:test` + container smoke test |
| Mỗi commit lên main đều được build | `on: push: branches: [main]` và `pull_request` |
| Sửa build hỏng ngay | Pipeline đỏ ⇒ PR không được merge (bật *branch protection*) |
| Phản hồi nhanh | Test và Scan chạy **song song**, dùng cache npm + cache Docker layer |

**Lợi ích:** phát hiện lỗi tích hợp sớm (rẻ hơn sửa ở production), luôn có một bản build
“xanh”, giảm “merge hell”, tạo niềm tin để release thường xuyên.

---

## 2. CD — hai nghĩa khác nhau

Chữ **CD** có 2 nghĩa, đây là điểm hay bị nhầm:

| | **Continuous Delivery** (Chuyển giao liên tục) | **Continuous Deployment** (Triển khai liên tục) |
|---|---|---|
| Ý tưởng | Mọi thay đổi qua pipeline đều **sẵn sàng** để release bất cứ lúc nào | Mọi thay đổi qua pipeline được **tự động** release |
| Bước cuối lên production | **Thủ công** — con người quyết định *khi nào* (bấm nút) | **Tự động** — không có người can thiệp |
| Yêu cầu | CI tốt + artifact đã đóng gói + deploy tự động hoá (chỉ thiếu “cú bấm”) | Tất cả của Delivery + bộ test/monitoring đủ tin cậy để thay con người |
| Rủi ro | Thấp hơn, có “cổng” kiểm soát | Cao hơn nếu test yếu; cần rollback tự động |
| Phù hợp | Ngân hàng, hệ thống có quy trình phê duyệt, phát hành theo lịch | SaaS, web app release nhiều lần/ngày |

```mermaid
flowchart LR
  A[Commit] --> B[Build] --> C[Test] --> D[Scan] --> E[Push image]
  E --> F[Deploy STAGING]
  F -->|"tự động"| G1["Production<br/>(Continuous Deployment)"]
  F -->|"người bấm duyệt"| G2["Production<br/>(Continuous Delivery)"]
```

**Cách dự án này thể hiện cả hai:**

- **Staging** = *Continuous Deployment*: push lên `main` ⇒ tự động deploy lên
  `http://<VM>:8080`, không ai can thiệp.
- **Production** = *Continuous Delivery*: image đã sẵn sàng trên registry, nhưng chỉ lên
  `http://<VM>` khi có người chạy workflow **Deploy Production**, nhập tag và gõ `DEPLOY`.
  Chỉ người có quyền write repo (và nằm trong `PROD_DEPLOYERS`, nếu có đặt) mới chạy được.

> **Build once, deploy many:** production dùng **chính image** (cùng digest) đã chạy trên
> staging, không build lại ⇒ thứ được test chính là thứ được release.

---

## 3. Các stage của pipeline

```mermaid
flowchart LR
  subgraph CI["Continuous Integration"]
    B["1. Build<br/>npm ci, node --check<br/>docker build"] --> T["2. Test<br/>node:test (66 test)<br/>container smoke test"]
    B --> S["3. Scan<br/>npm audit<br/>Trivy image + secret"]
  end
  subgraph CD["Continuous Delivery / Deployment"]
    P["4. Push image<br/>ghcr.io"] --> DS["5. Deploy staging<br/>SSH + docker compose<br/>health check, rollback"]
    DS -.->|"Run workflow (thủ công)"| DP["Deploy production"]
  end
  T --> P
  S --> P
```

| Stage | Mục đích | Công cụ trong dự án | Điều kiện fail |
|---|---|---|---|
| **1. Build** | Biến source code thành artifact chạy được | `npm ci` (cài đúng theo lockfile), `node --check`, Docker Buildx + cache GHA, `docker/metadata-action` gắn tag & nhãn OCI | Lockfile lệch, lỗi cú pháp, Dockerfile lỗi |
| **2. Test** | Chứng minh artifact đúng chức năng | `node --test` cho 6 thư mục test (failover, circuit breaker, lock, DLQ, projection...). Container test: không chạy root, entrypoint hợp lệ, có deps, không lọt `.env` | Bất kỳ test nào fail |
| **3. Scan** (DevSecOps) | Phát hiện lỗ hổng **trước** khi đưa lên registry | `npm audit` (lỗ hổng thư viện — SCA), **Trivy**: quét CVE trong image + quét secret trong source | Có CVE **HIGH/CRITICAL** ở deps, CVE **CRITICAL** đã có bản vá trong image, hoặc lộ secret |
| **4. Push image** | Lưu artifact bất biến, có version | GitHub Container Registry `ghcr.io/phamkimtung/lucky-wizard`, tag `sha-<7 ký tự commit>` + `latest` | Chỉ chạy trên `main`, sau khi Test **và** Scan pass |
| **5. Deploy** | Đưa artifact lên môi trường chạy | SSH vào Azure VM ⇒ `deploy.sh`: `docker compose pull/up`, chờ 6 container **healthy**, **tự rollback** nếu lỗi, smoke test từ Internet | Container không healthy trong 240s, smoke test fail |

**Các thực hành tốt đã áp dụng**

- **Shift-left security:** scan nằm *trước* push ⇒ image có lỗ hổng không bao giờ lên registry.
- **Least privilege:** `permissions:` từng job (chỉ job push có `packages: write`); token
  registry trên VM được logout sau khi pull; container chạy user `node` (không root);
  image đã gỡ `npm/yarn`.
- **Không có secret trong repo/image:** `.env` và `ca.pem` lưu ở GitHub Secrets, được ghi
  lên VM lúc deploy (chmod 600); `.dockerignore` loại `.env`.
- **Supply-chain:** ghim phiên bản Trivy `0.69.3` (tháng 3/2026 các tag `0.69.4–0.69.6`
  của Trivy và nhiều tag `trivy-action` bị chèn mã đánh cắp credential) ⇒ bài học: không
  dùng tag trôi (`latest`) cho công cụ chạy trong CI.
- **Immutable tag:** deploy theo `sha-xxxxxxx`, không deploy `latest` ⇒ truy vết được
  production đang chạy commit nào, rollback = deploy lại tag cũ.
- **Zero-config VM:** VM chỉ cần Docker; mọi cấu hình được pipeline đẩy lên.

---

## 4. So sánh GitHub Actions, GitLab CI và Jenkins

Repo có sẵn 3 file pipeline **tương đương nhau** để đối chiếu:
[`.github/workflows/ci-cd.yml`](../../.github/workflows/ci-cd.yml),
[`.gitlab-ci.yml`](../../.gitlab-ci.yml), [`Jenkinsfile`](../../Jenkinsfile).

| Tiêu chí | **GitHub Actions** | **GitLab CI/CD** | **Jenkins** |
|---|---|---|---|
| Mô hình | SaaS, tích hợp trong GitHub | SaaS (gitlab.com) hoặc self-hosted, tích hợp trong GitLab | **Self-hosted** mã nguồn mở, độc lập với Git server |
| File cấu hình | `.github/workflows/*.yml` (YAML, nhiều file) | `.gitlab-ci.yml` (YAML, 1 file + `include`) | `Jenkinsfile` (Groovy DSL: Declarative / Scripted) |
| Đơn vị | workflow → job → step | pipeline → stage → job | pipeline → stage → step |
| Thứ tự chạy | Job song song mặc định, nối bằng `needs:` | Theo `stages:`; cùng stage chạy song song; `needs:` tạo DAG | Tuần tự; song song bằng `parallel {}` |
| Runner / Agent | GitHub-hosted (Ubuntu/Windows/macOS) hoặc self-hosted | Shared runner hoặc tự cài GitLab Runner | Tự cài controller + agent (VM, Docker, K8s) |
| Tái sử dụng | **Marketplace** >20.000 action (`uses:`) | `include:`, `extends:`, CI/CD Catalog | >1.800 **plugin**, Shared Library |
| Container registry | GHCR (`ghcr.io`), login bằng `GITHUB_TOKEN` | Có sẵn trong mỗi project, `$CI_REGISTRY_IMAGE` + `$CI_JOB_TOKEN` | Không có — dùng registry ngoài |
| Bảo mật tích hợp | Dependabot, CodeQL, secret scanning (GHAS — repo private phải trả phí) | SAST/DAST/Dependency/Container scanning templates (đầy đủ ở Ultimate) | Qua plugin (OWASP DC, Trivy...) |
| Secret | Repo/Org/Environment secrets | CI/CD Variables (masked, protected) | Credentials store + plugin Credentials Binding |
| Duyệt tay (Delivery) | Environment **Required reviewers** (repo private cần Enterprise) ⇒ dự án dùng `workflow_dispatch` | `when: manual` + Protected Environments | Step `input` (miễn phí) |
| Chi phí | Repo public miễn phí; private 2.000 phút/tháng (Free) | 400 phút compute/tháng (Free) | Phần mềm miễn phí, **trả tiền hạ tầng + công vận hành** |
| Bảo trì | Gần như không | Thấp (SaaS) / trung bình (self-host) | **Cao**: cập nhật Jenkins, plugin, bảo mật controller |
| Điểm mạnh | Dễ bắt đầu, gắn chặt với PR/issue GitHub, hệ sinh thái action lớn | All-in-one DevOps (repo, CI, registry, issue, security) trong 1 sản phẩm | Linh hoạt tối đa, chạy on-premise/air-gapped, hỗ trợ mọi Git server |
| Điểm yếu | Phụ thuộc GitHub; action bên thứ 3 là rủi ro supply-chain | Tính năng nâng cao nằm ở gói trả phí | Giao diện cũ, plugin xung đột, Groovy khó debug |
| Phù hợp | Dự án trên GitHub, team nhỏ–vừa, open source | Doanh nghiệp muốn 1 nền tảng DevOps thống nhất | Doanh nghiệp lớn, hạ tầng nội bộ, yêu cầu tuỳ biến sâu |

**Cùng một việc, 3 cú pháp** — ví dụ bước duyệt tay production:

```yaml
# GitHub Actions (.github/workflows/deploy-production.yml)
on:
  workflow_dispatch:
    inputs:
      image_tag: { required: true, type: string }
      confirm:   { required: true, type: string }   # phải gõ DEPLOY
```

```yaml
# GitLab CI (.gitlab-ci.yml)
deploy:production:
  stage: deploy-production
  rules:
    - if: $CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH
      when: manual          # nút ▶ trong pipeline
  environment: { name: production }
```

```groovy
// Jenkins (Jenkinsfile)
stage('6. Deploy production') {
  steps {
    input message: "Deploy ${env.IMAGE_TAG} lên PRODUCTION?", ok: 'Deploy'
    deployTo('production', '80')
  }
}
```

**Lý do chọn GitHub Actions cho demo:** code đã nằm trên GitHub, không cần dựng server CI,
có sẵn registry GHCR và `GITHUB_TOKEN` tự cấp quyền ⇒ ít thành phần phải vận hành nhất.

---

## 5. Kiến trúc triển khai

```mermaid
flowchart LR
  Dev["Developer<br/>git push"] --> GH["GitHub repo<br/>phamkimtung/phan_tan"]
  GH --> GA["GitHub Actions<br/>runner ubuntu-latest"]
  GA -->|"docker push"| GHCR[("ghcr.io<br/>lucky-wizard:sha-xxxx")]
  GA -->|"SSH + scp<br/>.env, compose, deploy.sh"| VM
  subgraph VM["Azure VM Ubuntu (Docker)"]
    direction TB
    ST["lw-staging :8080<br/>auth, evaluate, node-cntt/kt/ck, sync"]
    PR["lw-production :80<br/>auth, evaluate, node-cntt/kt/ck, sync"]
  end
  GHCR -->|"docker compose pull"| VM
  VM --> Cloud["Neon PostgreSQL<br/>Upstash Redis<br/>Aiven Kafka"]
  User["Người dùng"] -->|"HTTP"| VM
```

Staging và production chạy trên **cùng một VM**, tách nhau bằng *Compose project name*
(`lw-staging`, `lw-production`), thư mục riêng và cổng riêng. Hai stack dùng chung DB
cloud, tương đương chạy 2 replica — chấp nhận được cho bài tập vì ứng dụng đã thiết kế cho
nhiều instance (outbox dùng `FOR UPDATE SKIP LOCKED`, khoá advisory theo sinh viên, 2
consumer Kafka cùng group sẽ chia partition chứ không xử lý trùng). Trong thực tế nên tách
DB staging riêng (workflow production đã hỗ trợ secret `PRODUCTION_ENV_FILE`), hoặc tắt
staging sau khi kiểm tra: `docker compose -p lw-staging -f docker-compose.deploy.yml down`.
