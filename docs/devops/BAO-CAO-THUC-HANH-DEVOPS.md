<div align="center">

**BỘ GIÁO DỤC VÀ ĐÀO TẠO**
**TRƯỜNG ĐẠI HỌC ..................................................**
**KHOA CÔNG NGHỆ THÔNG TIN**

---

<br/>

# BÁO CÁO BÀI TẬP LỚN
## MÔN HỌC: THỰC HÀNH DEVOPS

### ĐỀ TÀI:
## XÂY DỰNG QUY TRÌNH CI/CD, CONTAINER HÓA VÀ HỆ THỐNG SẴN SÀNG CAO (HIGH AVAILABILITY) CHO ỨNG DỤNG ĐĂNG KÝ HỌC PHẦN PHÂN TÁN (XLINK / LUCKY-WIZARD)

<br/>

| Thông tin | Chi tiết |
|---|---|
| **Giảng viên hướng dẫn** | .................................................. |
| **Sinh viên / Nhóm thực hiện** | .................................................. |
| **Mã số sinh viên** | .................................................. |
| **Lớp học phần** | .................................................. |
| **Kho lưu trữ mã nguồn** | `lucky-wizard` (XLink — Hệ thống Đăng ký Học phần Phân tán) |

<br/>

*Năm học 2025 – 2026*

</div>

---

## MỤC LỤC

- [DANH MỤC TỪ VIẾT TẮT](#danh-mục-từ-viết-tắt)
- [DANH MỤC BẢNG BIỂU VÀ HÌNH VẼ](#danh-mục-bảng-biểu-và-hình-vẽ)
- [MỞ ĐẦU](#mở-đầu)
- [CHƯƠNG 1: CƠ SỞ LÝ THUYẾT VỀ DEVOPS, CONTAINER HÓA VÀ CI/CD](#chương-1-cơ-sở-lý-thuyết-về-devops-container-hóa-và-cicd)
  - [1.1. Tổng quan về văn hóa và vòng đời DevOps](#11-tổng-quan-về-văn-hóa-và-vòng-đời-devops)
  - [1.2. Nguyên lý hoạt động của Container hóa và Docker](#12-nguyên-lý-hoạt-động-của-container-hóa-và-docker)
  - [1.3. Quy trình tích hợp và chuyển giao liên tục (CI/CD)](#13-quy-trình-tích-hợp-và-chuyển-giao-liên-tục-cicd)
  - [1.4. Tính sẵn sàng cao (High Availability), Cân bằng tải và Tự động co giãn](#14-tính-sẵn-sàng-cao-high-availability-cân-bằng-tải-và-tự-động-co-giãn)
  - [1.5. Đánh giá và so sánh các nền tảng CI/CD tiêu biểu](#15-đánh-giá-và-so-sánh-các-nền-tảng-cicd-tiêu-biểu)
- [CHƯƠNG 2: PHÂN TÍCH KIẾN TRÚC HỆ THỐNG ĐĂNG KÝ HỌC PHẦN PHÂN TÁN](#chương-2-phân-tích-kiến-trúc-hệ-thống-đăng-ký-học-phần-phân-tán)
  - [2.1. Đặc thù bài toán nghiệp vụ và thách thức vận hành](#21-đặc-thù-bài-toán-nghiệp-vụ-và-thách-thức-vận-hành)
  - [2.2. Kiến trúc Microservices phân mảnh dữ liệu theo khoa](#22-kiến-trúc-microservices-phân-mảnh-dữ-liệu-theo-khoa)
  - [2.3. Nguyên lý đảm bảo nhất quán dữ liệu và chống lỗi dây chuyền](#23-nguyên-lý-đảm-bảo-nhất-quán-dữ-liệu-và-chống-lỗi-dây-chuyền)
  - [2.4. Mô hình hạ tầng đa môi trường](#24-mô-hình-hạ-tầng-đa-môi-trường)
- [CHƯƠNG 3: THIẾT KẾ CONTAINER HÓA VÀ XÂY DỰNG PIPELINE CI/CD](#chương-3-thiết-kế-container-hóa-và-xây-dựng-pipeline-cicd)
  - [3.1. Chiến lược đóng gói Single-Image Multi-Process và gia cố bảo mật](#31-chiến-lược-đóng-gói-single-image-multi-process-và-gia-cố-bảo-mật)
  - [3.2. Thiết kế hệ sinh thái Docker Compose cho bốn kịch bản vận hành](#32-thiết-kế-hệ-sinh-thái-docker-compose-cho-bốn-kịch-bản-vận-hành)
  - [3.3. Thiết kế Pipeline CI/CD 5 giai đoạn trên GitHub Actions](#33-thiết-kế-pipeline-cicd-5-giai-đoạn-trên-github-actions)
  - [3.4. Quy trình Continuous Delivery có kiểm soát lên Production](#34-quy-trình-continuous-delivery-có-kiểm-soát-lên-production)
  - [3.5. Đối chiếu hiện thực hóa trên GitLab CI và Jenkins](#35-đối-chiếu-hiện-thực-hóa-trên-gitlab-ci-và-jenkins)
- [CHƯƠNG 4: TỰ ĐỘNG HÓA TRIỂN KHAI, CÂN BẰNG TẢI VÀ TỰ ĐỘNG CO GIÃN](#chương-4-tự-động-hóa-triển-khai-cân-bằng-tải-và-tự-động-co-giãn)
  - [4.1. Khởi tạo và gia cố hạ tầng máy chủ Azure VM](#41-khởi-tạo-và-gia-cố-hạ-tầng-máy-chủ-azure-vm)
  - [4.2. Cơ chế triển khai từ xa an toàn và tự động khôi phục (Auto-Rollback)](#42-cơ-chế-triển-khai-từ-xa-an-toàn-và-tự-động-khôi-phục-auto-rollback)
  - [4.3. Kiến trúc High Availability với Nginx Load Balancer và Stateless Session](#43-kiến-trúc-high-availability-với-nginx-load-balancer-và-stateless-session)
  - [4.4. Nguyên lý bộ điều khiển Auto-Scaling không gián đoạn dịch vụ](#44-nguyên-lý-bộ-điều-khiển-auto-scaling-không-gián-đoạn-dịch-vụ)
- [CHƯƠNG 5: KIỂM THỬ HỆ THỐNG, ĐÁNH GIÁ VÀ KHẢ NĂNG ỨNG DỤNG THỰC TẾ](#chương-5-kiểm-thử-hệ-thống-đánh-giá-và-khả-năng-ứng-dụng-thực-tế)
  - [5.1. Chiến lược kiểm thử tự động đa tầng](#51-chiến-lược-kiểm-thử-tự-động-đa-tầng)
  - [5.2. Kiểm chứng High Availability và Zero-Downtime Failover](#52-kiểm-chứng-high-availability-và-zero-downtime-failover)
  - [5.3. Kiểm thử chịu tải và tranh chấp tài nguyên với Locust](#53-kiểm-thử-chịu-tải-và-tranh-chấp-tài-nguyên-với-locust)
  - [5.4. Đánh giá tổng thể, hạn chế và khả năng mở rộng ứng dụng thực tế](#54-đánh-giá-tổng-thể-hạn-chế-và-khả-năng-mở-rộng-ứng-dụng-thực-tế)
- [KẾT LUẬN](#kết-luận)
- [TÀI LIỆU THAM KHẢO](#tài-liệu-tham-khảo)
- [PHỤ LỤC](#phụ-lục)

---

## DANH MỤC TỪ VIẾT TẮT

| Từ viết tắt | Tiếng Anh | Giải nghĩa tiếng Việt |
|---|---|---|
| **API** | Application Programming Interface | Giao diện lập trình ứng dụng |
| **CA** | Certificate Authority | Tổ chức cấp phát chứng chỉ số |
| **CD** | Continuous Delivery / Continuous Deployment | Chuyển giao liên tục / Triển khai liên tục |
| **CI** | Continuous Integration | Tích hợp liên tục |
| **CVE** | Common Vulnerabilities and Exposures | Danh mục lỗ hổng bảo mật công khai |
| **DLQ** | Dead Letter Queue | Hàng đợi thông điệp lỗi không xử lý được |
| **GHCR** | GitHub Container Registry | Kho lưu trữ Docker image của GitHub (`ghcr.io`) |
| **HA** | High Availability | Tính sẵn sàng cao |
| **HMAC** | Hash-based Message Authentication Code | Mã xác thực thông điệp dựa trên hàm băm |
| **HPA** | Horizontal Pod Autoscaler | Bộ tự động co giãn ngang trên Kubernetes |
| **IaC** | Infrastructure as Code | Hạ tầng dưới dạng mã nguồn |
| **LB** | Load Balancer | Bộ cân bằng tải |
| **NSG** | Network Security Group | Nhóm quy tắc bảo mật mạng trên Azure |
| **OCI** | Open Container Initiative | Chuẩn mở cho container và image |
| **RPS** | Requests Per Second | Số lượng yêu cầu xử lý trên mỗi giây |
| **SLA / SLO** | Service Level Agreement / Objective | Cam kết / Mục tiêu chất lượng dịch vụ |
| **SSH** | Secure Shell | Giao thức truy cập điều khiển từ xa có mã hóa |
| **TLS / SSL** | Transport Layer Security / Secure Sockets Layer | Giao thức bảo mật tầng giao vận |
| **TTL** | Time To Live | Thời gian sống của dữ liệu đệm hoặc khóa |
| **UFW** | Uncomplicated Firewall | Tường lửa cấu hình đơn giản trên Ubuntu |
| **VM** | Virtual Machine | Máy ảo |
| **VU** | Virtual User | Người dùng ảo trong kiểm thử chịu tải |

---

## DANH MỤC BẢNG BIỂU VÀ HÌNH VẼ

**Danh mục bảng biểu:**
- Bảng 1.1: Phân biệt Continuous Integration, Continuous Delivery và Continuous Deployment
- Bảng 1.2: So sánh đa tiêu chí giữa GitHub Actions, GitLab CI và Jenkins
- Bảng 2.1: Phân rã 6 tiến trình dịch vụ trong kiến trúc hệ thống XLink
- Bảng 2.2: Cơ chế phòng vệ đa tầng chống sự cố phân tán trong dự án
- Bảng 3.1: So sánh 4 tệp cấu hình Docker Compose theo mục đích sử dụng
- Bảng 3.2: Tổng hợp 5 giai đoạn trong pipeline CI/CD (`ci-cd.yml`)
- Bảng 3.3: Cơ chế kiểm soát triển khai Production không phụ thuộc gói trả phí
- Bảng 4.1: Phân tách hai môi trường Staging và Production trên cùng một Azure VM
- Bảng 4.2: Bộ tham số điều khiển của `scripts/autoscaler.js`
- Bảng 5.1: Tổng hợp kết quả kiểm thử tự động đa tầng của dự án
- Bảng 5.2: Đối chiếu giải pháp hiện tại với lộ trình mở rộng chuẩn doanh nghiệp

**Danh mục hình vẽ (sơ đồ):**
- Hình 1.1: Vòng đời DevSecOps kết hợp Shift-Left Security
- Hình 2.1: Kiến trúc tổng thể hệ thống đăng ký học phần phân tán XLink
- Hình 2.2: Máy trạng thái của Circuit Breaker trong `auth-service/lib/nodeClient.js`
- Hình 3.1: Luồng thực thi Pipeline CI/CD từ Commit đến Staging và Production
- Hình 4.1: Luồng triển khai tự động và cơ chế Auto-Rollback trên Azure VM
- Hình 4.2: Kiến trúc cụm High Availability với Nginx Load Balancer và 3 Gateway replica
- Hình 4.3: Vòng lặp điều khiển tự động co giãn (Scale-Out / Scale-In) trong `autoscaler.js`

---

## MỞ ĐẦU

### 1. Lý do chọn đề tài

Trong các hệ thống phần mềm hiện đại — đặc biệt là những hệ thống có kiến trúc vi dịch vụ (Microservices) và chịu lưu lượng đột biến theo chu kỳ như cổng đăng ký học phần đại học — chất lượng phần mềm không chỉ được quyết định bởi tính đúng đắn của thuật toán nghiệp vụ mà còn phụ thuộc trực tiếp vào năng lực đóng gói, kiểm chứng, triển khai và vận hành. Thực tế cho thấy, khi một hệ thống gồm nhiều tiến trình độc lập, nhiều cơ sở dữ liệu phân mảnh cùng các thành phần trung gian (Redis, Apache Kafka), quy trình triển khai thủ công thường dẫn đến sai lệch môi trường (*"chạy được trên máy lập trình viên nhưng lỗi trên máy chủ"*), rò rỉ thông tin nhạy cảm, thời gian gián đoạn dịch vụ kéo dài khi nâng cấp, và rủi ro sập toàn hệ thống khi lưu lượng tăng đột biến.

DevOps ra đời nhằm xóa bỏ khoảng cách giữa đội ngũ phát triển (Development) và đội ngũ vận hành (Operations) thông qua tự động hóa toàn diện vòng đời phần mềm, chuẩn hóa hạ tầng bằng mã nguồn và đặt bảo mật vào ngay từ giai đoạn sớm (DevSecOps). Trong học phần Thực hành DevOps, nhóm/sinh viên lựa chọn dự án **XLink (`lucky-wizard`) — Hệ thống Đăng ký Học phần Phân tán** làm đối tượng nghiên cứu và triển khai thực tế. Đây là một hệ thống có độ phức tạp đủ lớn (6 tiến trình dịch vụ, 4 cơ sở dữ liệu PostgreSQL, Redis, Apache Kafka) để thể hiện rõ giá trị của container hóa, pipeline CI/CD đa tầng, bảo mật chuỗi cung ứng, triển khai tự động kèm khôi phục lỗi (Auto-Rollback), cân bằng tải (Load Balancing) và tự động co giãn (Auto-Scaling).

### 2. Mục tiêu của báo cáo

Báo cáo hướng tới bốn mục tiêu trọng tâm:
1. Hệ thống hóa cơ sở lý thuyết cốt lõi của DevOps, Container hóa, CI/CD, DevSecOps và High Availability, đồng thời đối chiếu ưu nhược điểm của ba nền tảng CI/CD phổ biến (GitHub Actions, GitLab CI, Jenkins).
2. Phân tích rõ nguyên lý hoạt động của từng thành phần trong dự án thực tế: từ chiến lược đóng gói Docker image bảo mật, quy trình 5 giai đoạn CI/CD (`Build → Test & Scan → Push → Deploy Staging`) kết hợp duyệt tay lên Production, đến cơ chế cân bằng tải Nginx và vòng lặp tự động co giãn tài nguyên.
3. Chứng minh tính đúng đắn và độ ổn định của toàn bộ giải pháp thông qua tập kiểm thử tự động đa tầng (unit test, container smoke test, integration/chaos test trên Docker, failover test và load test bằng Locust).
4. Đánh giá khách quan các bài học kinh nghiệm, những giới hạn hiện tại của mô hình triển khai trên VM đơn lẻ, và đề xuất lộ trình nâng cấp để ứng dụng trong môi trường sản xuất quy mô lớn.

### 3. Phạm vi và phương pháp thực hiện

- **Phạm vi nghiên cứu:** Toàn bộ mã nguồn, tệp cấu hình Docker, quy trình CI/CD (`.github/workflows/`, `.gitlab-ci.yml`, `Jenkinsfile`), tập lệnh triển khai (`deploy/`), kịch bản kiểm thử tự động (`scripts/`, `loadtest/`) và hạ tầng vận hành thực tế trên máy chủ ảo Azure VM (Ubuntu 24.04 LTS) kết nối với các dịch vụ dữ liệu đám mây (NeonDB PostgreSQL, Upstash Redis, Aiven Kafka).
- **Phương pháp thực hiện:** Kết hợp nghiên cứu lý thuyết chuyên sâu với phương pháp thực nghiệm kỹ thuật (engineering experimentation) — triển khai thực tế trên môi trường thật, đo đạc hành vi hệ thống dưới các kịch bản lỗi (tắt nóng container, quá tải CPU bằng `bcrypt`, tranh chấp 1 slot cuối cùng với 50 người dùng ảo) và đối chiếu trực tiếp với các nguyên lý kỹ thuật phần mềm.

---

# CHƯƠNG 1: CƠ SỞ LÝ THUYẾT VỀ DEVOPS, CONTAINER HÓA VÀ CI/CD

## 1.1. Tổng quan về văn hóa và vòng đời DevOps

DevOps không đơn thuần là một tập hợp công cụ tự động hóa, mà là một phương pháp luận kết hợp giữa văn hóa tổ chức, quy trình kỹ thuật và hệ sinh thái công cụ nhằm rút ngắn thời gian đưa một thay đổi mã nguồn từ ý tưởng đến người dùng cuối, đồng thời duy trì độ tin cậy cao của hệ thống. Trong thực hành công nghiệp, nền tảng của DevOps thường được khái quát qua mô hình **CALMS**:

- **Culture (Văn hóa):** Phá bỏ rào cản trách nhiệm tách biệt giữa lập trình viên (ưu tiên tốc độ phát hành tính năng) và kỹ sư vận hành (ưu tiên độ ổn định hệ thống); cả hai cùng chia sẻ trách nhiệm về chất lượng dịch vụ trên môi trường sản xuất.
- **Automation (Tự động hóa):** Loại bỏ các thao tác thủ công dễ gây sai sót trong biên dịch, kiểm thử, quét lỗ hổng, đóng gói, cấp phát hạ tầng và triển khai.
- **Lean (Tinh gọn):** Chia nhỏ kích thước mỗi đợt phát hành (*small batch size*), phát hiện và xử lý điểm nghẽn sớm để giảm thiểu rủi ro khi xảy ra lỗi.
- **Measurement (Đo lường):** Ra quyết định dựa trên dữ liệu định lượng như tần suất triển khai (Deployment Frequency), thời gian từ commit đến production (Lead Time for Changes), tỷ lệ thay đổi gây lỗi (Change Failure Rate) và thời gian khôi phục trung bình (MTTR).
- **Sharing (Chia sẻ):** Minh bạch hóa tài liệu cấu hình, nhật ký triển khai, báo cáo sự cố và kịch bản vận hành ngay trong kho mã nguồn.

Cùng với sự gia tăng của các cuộc tấn công vào chuỗi cung ứng phần mềm (software supply chain), mô hình **DevSecOps** mở rộng vòng đời DevOps bằng nguyên lý **Shift-Left Security** (dịch chuyển bảo mật sang trái). Thay vì đợi đến trước ngày bàn giao mới kiểm tra an toàn thông tin, các bước kiểm tra phụ thuộc (SCA), quét lỗ hổng container image và rà soát bí mật bị lộ (Secret Scanning) được tích hợp trực tiếp vào mỗi lần đẩy mã nguồn.

```mermaid
flowchart LR
  Plan["1. Plan & Code<br/>Git, PR, Review"] --> Build["2. Build<br/>Đóng gói bất biến"]
  Build --> Test["3. Test<br/>Unit, Integration, Smoke"]
  Test --> Scan["4. Security Scan<br/>Shift-Left: CVE, Secret"]
  Scan --> Release["5. Release<br/>Registry & Versioning"]
  Release --> Deploy["6. Deploy<br/>Staging / Production"]
  Deploy --> Operate["7. Operate & Scale<br/>HA, LB, Auto-Scaling"]
  Operate --> Monitor["8. Monitor & Feedback<br/>Healthcheck, Audit, Loadtest"]
  Monitor -.->|"Phản hồi cải tiến"| Plan
```
*Hình 1.1: Vòng đời DevSecOps kết hợp Shift-Left Security.*

## 1.2. Nguyên lý hoạt động của Container hóa và Docker

Trước khi container phổ biến, việc cô lập ứng dụng chủ yếu dựa vào máy ảo (Virtual Machine — VM). Mỗi VM yêu cầu một hệ điều hành khách (Guest OS) đầy đủ chạy trên tầng Hypervisor, tiêu tốn hàng gigabyte RAM và mất hàng chục giây đến hàng phút để khởi động. **Container hóa** giải quyết điểm nghẽn này bằng cách cô lập ứng dụng ở mức tiến trình ngay trên nhân (kernel) của hệ điều hành máy chủ (Host OS) thông qua hai cơ chế cốt lõi của Linux kernel:

1. **Linux Namespaces:** Cung cấp góc nhìn tài nguyên độc lập cho từng container, bao gồm `PID` (cây tiến trình riêng), `NET` (card mạng, địa chỉ IP và bảng định tuyến riêng), `MNT` (hệ thống tệp riêng), `IPC` (giao tiếp liên tiến trình) và `UTS` (hostname riêng). Nhờ đó, một tiến trình trong container không thể nhìn thấy hay can thiệp vào tiến trình của container khác.
2. **Control Groups (cgroups):** Kiểm soát và giới hạn tài nguyên phần cứng (CPU, bộ nhớ RAM, băng thông I/O) mà mỗi container được phép tiêu thụ. Cơ chế này đặc biệt quan trọng trong môi trường chạy nhiều dịch vụ cùng lúc — ví dụ trong dự án `lucky-wizard`, mỗi bản sao `auth-service` ở cụm HA được giới hạn cứng `0.50 CPU` bằng cgroups để mô phỏng chính xác cơ chế `limits.cpu: 500m` trên Kubernetes và ngăn chặn hiện tượng một dịch vụ chiếm dụng toàn bộ CPU của máy chủ.

Về mặt lưu trữ, **Docker Image** được cấu trúc theo mô hình **hệ thống tệp phân tầng (Union File System / OverlayFS)**. Mỗi chỉ thị trong `Dockerfile` (`FROM`, `RUN`, `COPY`) tạo ra một lớp chỉ đọc (read-only layer) xếp chồng lên nhau; khi container khởi chạy, Docker gắn thêm một lớp đọc-ghi mỏng (thin writable layer) ở trên cùng. Nguyên lý này mang lại hai hệ quả kỹ thuật quan trọng:
- **Layer Caching (Bộ nhớ đệm theo tầng):** Nếu các tầng chứa mã nguồn ít thay đổi (như cài đặt thư viện từ `package.json`) được đặt trước các tầng chứa mã nguồn ứng dụng thường xuyên thay đổi, Docker sẽ tái sử dụng hoàn toàn lớp cache ở các lần build sau, giúp rút ngắn thời gian build từ vài phút xuống vài giây.
- **Image Hardening (Gia cố bảo mật image):** Do container chia sẻ nhân Linux với máy chủ, việc chạy tiến trình bên trong container bằng tài khoản `root` (UID 0) tiềm ẩn nguy cơ leo thang đặc quyền nếu xảy ra lỗ hổng thoát ly container (container escape). Do đó, thực hành chuẩn yêu cầu sử dụng base image tối giản (như Alpine Linux), gỡ bỏ các công cụ build không cần thiết lúc chạy thật (`npm`, `yarn`), chạy bằng user không có đặc quyền (`USER node`) và lọc chặt ngữ cảnh build qua `.dockerignore`.

## 1.3. Quy trình tích hợp và chuyển giao liên tục (CI/CD)

Trong thực tế, thuật ngữ CI/CD thường bị dùng lẫn lộn, song mỗi khái niệm đại diện cho một mức độ tự động hóa và kiểm soát rủi ro khác nhau:

| Tiêu chí | Continuous Integration (CI) | Continuous Delivery (CD — Chuyển giao) | Continuous Deployment (CD — Triển khai) |
|---|---|---|---|
| **Phạm vi tự động hóa** | Tự động build, kiểm tra cú pháp, chạy test và quét bảo mật sau mỗi commit/PR. | Mở rộng CI: tự động đóng gói artifact chuẩn hóa và sẵn sàng phát hành lên Production bất cứ lúc nào. | Tự động hóa toàn bộ chuỗi từ commit mã nguồn đến tận môi trường đích mà không cần thao tác tay. |
| **Điểm duyệt thủ công** | Duyệt mã nguồn (Code Review) trước khi merge vào nhánh chính. | **Có cổng phê duyệt (Manual Gate)** trước bước phát hành lên Production. | **Không có bước duyệt tay** sau khi vượt qua mọi cổng kiểm tra tự động. |
| **Mục tiêu cốt lõi** | Phát hiện sớm xung đột tích hợp và lỗi hồi quy (regression bug). | Đảm bảo bản phát hành luôn ở trạng thái "sẵn sàng chạy thật", quyền quyết định thời điểm thuộc về con người. | Tối đa hóa tốc độ phản hồi người dùng, phù hợp với môi trường Staging hoặc đội ngũ có độ phủ kiểm thử rất cao. |
| **Áp dụng trong dự án** | Giai đoạn `Build`, `Test`, `Security Scan` cho mọi PR và push `main`. | Workflow `Deploy Production` (`workflow_dispatch` + xác nhận `DEPLOY` + kiểm tra `PROD_DEPLOYERS`). | Giai đoạn `Deploy Staging` tự động ngay sau khi push lên nhánh `main` vượt qua kiểm định. |

*Bảng 1.1: Phân biệt Continuous Integration, Continuous Delivery và Continuous Deployment.*

Một nguyên lý nền tảng khác của CI/CD hiện đại là **"Build Once, Deploy Many" (Đóng gói một lần, triển khai nhiều nơi)**. Theo nguyên lý này, một mã nguồn tại một commit cụ thể chỉ được biên dịch và đóng gói thành Docker image **duy nhất một lần**, gắn định danh bất biến theo mã băm Git (ví dụ `sha-b8f38b1`). Chính bản image đó — không build lại — sẽ đi qua kiểm thử, quét lỗ hổng, triển khai lên Staging và cuối cùng được đẩy lên Production. Các cấu hình đặc thù theo từng môi trường (chuỗi kết nối DB, cổng dịch vụ, khóa bí mật) được tiêm vào lúc chạy (*runtime injection*) thông qua biến môi trường hoặc tệp cấu hình gắn ngoài. Cách tiếp cận này loại bỏ hoàn toàn rủi ro thay đổi phiên bản thư viện ngầm giữa lần build Staging và lần build Production, đồng thời cho phép **khôi phục phiên bản (Rollback)** chỉ bằng cách trỏ lại đúng thẻ `sha-xxxxxxx` cũ đã lưu trên Registry.

## 1.4. Tính sẵn sàng cao (High Availability), Cân bằng tải và Tự động co giãn

Khi một ứng dụng web phục vụ hàng nghìn người dùng đồng thời, một tiến trình đơn lẻ (Single Instance) luôn tồn tại hai điểm yếu cố hữu: (1) là **điểm lỗi đơn (Single Point of Failure — SPOF)** — nếu tiến trình treo hoặc máy chủ khởi động lại, toàn bộ dịch vụ gián đoạn; và (2) bị giới hạn bởi tài nguyên của một nhân CPU (đặc biệt với Node.js sử dụng mô hình đơn luồng sự kiện — single-threaded event loop).

Để khắc phục, kiến trúc hệ thống sẵn sàng cao áp dụng bốn nguyên lý liên kết chặt chẽ:
- **Mở rộng ngang (Horizontal Scaling / Scale-Out):** Thay vì chỉ nâng cấp phần cứng một máy (Scale-Up), hệ thống nhân bản nhiều thực thể (replica) giống hệt nhau của cùng một dịch vụ chạy song song.
- **Thiết kế phi trạng thái (Stateless Architecture):** Điều kiện tiên quyết để mở rộng ngang hiệu quả là các replica không được lưu trạng thái phiên đăng nhập cục bộ trong RAM. Khi sử dụng mã thông báo tự chứa có chữ ký số (như HMAC-SHA256 hoặc JWT) hoặc lưu phiên tập trung trên Redis, bất kỳ replica nào cũng có thể xác thực yêu cầu của người dùng mà không cần cơ chế dính phiên (*sticky session*).
- **Cân bằng tải (Load Balancing) và Chuyển đổi dự phòng không gián đoạn (Zero-Downtime Failover):** Một bộ cân bằng tải (Reverse Proxy tầng 7 như Nginx) đứng trước cụm replica để phân phối lưu lượng theo thuật toán (Round-Robin, Least Connections...). Khi một replica gặp sự cố kết nối hoặc trả mã lỗi 5xx, bộ cân bằng tải lập tức đánh dấu thực thể đó tạm ngưng nhận tải (passive healthcheck) và chuyển tiếp ngay chính yêu cầu đang dang dở sang replica khỏe mạnh kế tiếp (`proxy_next_upstream`), đảm bảo người dùng cuối không thấy lỗi.
- **Tự động co giãn (Auto-Scaling):** Dựa trên vòng lặp điều khiển khép kín (*Observe → Evaluate → Act*), hệ thống tự động tăng số lượng replica khi chỉ số tải (CPU, RPS, số yêu cầu đang xử lý đồng thời) vượt ngưỡng trong một khoảng thời gian xác định (*hysteresis/streak* để tránh phản ứng với nhiễu tức thời), và thu hẹp lại khi tải giảm thấp liên tục trong thời gian chờ (*cooldown*), luôn đi kèm bước rút tải an toàn (*graceful draining*) trước khi tắt container.

## 1.5. Đánh giá và so sánh các nền tảng CI/CD tiêu biểu

Việc lựa chọn công cụ CI/CD trong doanh nghiệp phụ thuộc vào mô hình lưu trữ mã nguồn, năng lực quản trị hạ tầng, ngân sách và yêu cầu bảo mật nội bộ. Bảng 1.2 đối chiếu ba nền tảng phổ biến nhất hiện nay — cả ba đều đã được hiện thực hóa bằng cấu hình tương đương trong kho mã nguồn của dự án:

| Tiêu chí đánh giá | GitHub Actions | GitLab CI/CD | Jenkins (Self-hosted) |
|---|---|---|---|
| **Mô hình vận hành** | SaaS quản lý hoàn toàn (hỗ trợ thêm self-hosted runner). | SaaS (`gitlab.com`) hoặc tự host trọn bộ GitLab. | Tự cài đặt, nâng cấp và bảo trì máy chủ controller & agent. |
| **Tệp định nghĩa Pipeline** | YAML phân tách theo workflow (`.github/workflows/*.yml`). | Một tệp YAML trung tâm (`.gitlab-ci.yml`). | Groovy DSL dạng khai báo hoặc kịch bản (`Jenkinsfile`). |
| **Cơ chế lập lịch giai đoạn** | Định nghĩa đồ thị phụ thuộc (DAG) qua `needs:`; job không phụ thuộc tự chạy song song. | Khai báo `stages:` tuần tự, hỗ trợ tối ưu DAG bằng `needs:`. | Khai báo `stages {}` tường minh, chạy song song bằng khối `parallel {}`. |
| **Container Registry tích hợp** | GitHub Container Registry (`ghcr.io`), xác thực sẵn bằng `GITHUB_TOKEN`. | GitLab Container Registry tích hợp sâu, xác thực bằng `$CI_JOB_TOKEN`. | Không tích hợp sẵn; cần kết nối registry ngoài qua Jenkins Credentials. |
| **Build Docker Image** | Runner Ubuntu có sẵn Docker Daemon trực tiếp, dùng `docker/build-push-action` + GHA cache. | Thường dùng Docker-in-Docker (`docker:dind`) hoặc Kaniko trên runner container. | Gọi Docker trực tiếp trên agent hoặc mount `/var/run/docker.sock`. |
| **Phê duyệt thủ công Production** | Environment Protection Rules (gói Enterprise cho repo private) hoặc `workflow_dispatch` có xác nhận. | Hỗ trợ sẵn `when: manual` + Protected Environment ngay cả trên gói Free. | Hỗ trợ sẵn bước `input` tạm dừng pipeline chờ xác nhận, miễn phí. |
| **Hệ sinh thái mở rộng** | GitHub Marketplace với hàng chục nghìn Action đóng gói sẵn. | CI/CD Catalog, Templates và khả năng kế thừa `extends:` rất mạnh. | Hơn 1.800 plugin, cực kỳ linh hoạt nhưng dễ phát sinh xung đột phiên bản plugin. |
| **Chi phí & công sức bảo trì** | Miễn phí hạn mức phút chạy hằng tháng; không tốn công bảo trì server CI. | Hạn mức phút chạy miễn phí cho nhóm nhỏ; tự host tốn tài nguyên RAM đáng kể. | Phần mềm mã nguồn mở miễn phí, nhưng tốn chi phí VM chạy 24/7 và nhân lực vá lỗi bảo mật. |
| **Phù hợp thực tế** | Dự án mã nguồn trên GitHub, startup, nhóm phát triển muốn triển khai nhanh và tối ưu chi phí vận hành. | Tổ chức muốn nền tảng DevSecOps "tất cả trong một" (Git + Issue + CI/CD + Registry + Security). | Doanh nghiệp lớn có hạ tầng on-premise nghiêm ngặt, quy trình build phức tạp hoặc hệ thống legacy. |

*Bảng 1.2: So sánh đa tiêu chí giữa GitHub Actions, GitLab CI và Jenkins.*

Với đặc thù dự án `lucky-wizard` lưu trữ mã nguồn trên GitHub, cần tích hợp nhanh với `ghcr.io`, tối ưu chi phí cho hạ tầng đám mây (chỉ cần một máy chủ VM chạy ứng dụng mà không phải nuôi thêm máy chủ CI 24/7), **GitHub Actions** là lựa chọn chính hợp lý nhất. Đồng thời, việc viết thêm `.gitlab-ci.yml` và `Jenkinsfile` sử dụng chung bộ script `deploy/` giúp chứng minh tư duy thiết kế tách biệt logic triển khai khỏi nền tảng CI (*CI-agnostic deployment scripts*).

---

# CHƯƠNG 2: PHÂN TÍCH KIẾN TRÚC HỆ THỐNG ĐĂNG KÝ HỌC PHẦN PHÂN TÁN

## 2.1. Đặc thù bài toán nghiệp vụ và thách thức vận hành

Hệ thống **XLink (`lucky-wizard`)** giải quyết bài toán đăng ký học phần tín chỉ trong môi trường đại học — một trong những bài toán điển hình nhất về **lưu lượng đột biến cực đoan (burst traffic)** và **tranh chấp ghi dữ liệu đồng thời (high-contention writes)**. Tại thời điểm mở cổng đăng ký, hàng trăm đến hàng nghìn sinh viên đồng thời truy vấn danh sách lớp mở, kiểm tra điều kiện tiên quyết và nhấn nút đăng ký vào cùng những lớp học phần có số lượng chỗ giới hạn.

Nếu xây dựng theo kiến trúc nguyên khối (Monolithic) dùng chung một cơ sở dữ liệu duy nhất, hệ thống dễ gặp bốn sự cố nghiêm trọng:
1. **Bán quá sĩ số (Overselling) và Cập nhật bị mất (Lost Update):** Hai giao dịch đọc cùng lúc thấy lớp còn 1 chỗ trống và cùng ghi nhận thành công, khiến sĩ số thực tế vượt quá giới hạn tối đa.
2. **Nghẽn cổ chai cơ sở dữ liệu (Database Bottleneck):** Các truy vấn đọc lặp lại (danh sách lớp, điều kiện tiên quyết) cạnh tranh tài nguyên khóa và kết nối với các giao dịch ghi đăng ký.
3. **Lỗi dây chuyền (Cascading Failure):** Khi một phân hệ (ví dụ khoa Công nghệ thông tin hoặc dịch vụ xét điều kiện tiên quyết) phản hồi chậm, các luồng chờ đợi tích tụ tại cổng vào làm cạn kiệt socket và kéo sập toàn bộ hệ thống.
4. **Điểm lỗi đơn tại tầng giao tiếp (Gateway SPOF):** Khi toàn bộ lưu lượng đi qua một tiến trình cổng vào duy nhất, chỉ cần tiến trình này quá tải CPU (đặc biệt do thuật toán băm mật khẩu `bcrypt` khi sinh viên đăng nhập dồn dập) là toàn bộ người dùng bị từ chối phục vụ.

## 2.2. Kiến trúc Microservices phân mảnh dữ liệu theo khoa

Để giải quyết triệt để các thách thức trên, dự án áp dụng kiến trúc **Microservices kết hợp phân mảnh ngang cơ sở dữ liệu theo khoa (Database-per-Service / Horizontal Sharding)** gồm 6 tiến trình độc lập và 4 cơ sở dữ liệu PostgreSQL riêng biệt:

```mermaid
flowchart TB
  Client["Trình duyệt / Locust<br/>HTML, CSS, JS thuần<br/>Authorization: Bearer HMAC Token"]
  Client -->|"HTTP :3000 (hoặc Nginx LB :3000)"| Auth["auth-service (API Gateway)<br/>Port 3000 | Xác thực, Định tuyến,<br/>Aggregator, Rate Limit, Circuit Breaker"]

  Auth -->|"HTTP nội bộ"| Eval["evaluate-service<br/>Port 3004 | Chấm điểm &<br/>Kiểm tra điều kiện tiên quyết"]
  Auth -->|"HTTP nội bộ"| CNTT["registration-service (CNTT)<br/>Port 3001 | Node Khoa CNTT"]
  Auth -->|"HTTP nội bộ"| KT["registration-service (KT)<br/>Port 3002 | Node Khoa KT"]
  Auth -->|"HTTP nội bộ"| CK["registration-service (CK)<br/>Port 3003 | Node Khoa CK"]

  CNTT --> DB_CNTT[("Node DB CNTT<br/>PostgreSQL")]
  KT --> DB_KT[("Node DB KT<br/>PostgreSQL")]
  CK --> DB_CK[("Node DB CK<br/>PostgreSQL")]

  CNTT & KT & CK -->|"Outbox Publisher"| Kafka[["Apache Kafka (Aiven / KRaft)<br/>node-cntt-events, node-kt-events, node-ck-events"]]
  Kafka -->|"Consumer Group + DLQ"| Sync["sync-service<br/>Port 3005 | Đồng bộ Read-Model"]

  Sync --> SharedDB[("Shared DB<br/>PostgreSQL")]
  Auth --> SharedDB
  Eval --> SharedDB

  Auth & Eval & CNTT & KT & CK -.->|"Slot Counter, Lock,<br/>Cache, Rate Limit"| Redis[("Redis<br/>Upstash / Local")]
```
*Hình 2.1: Kiến trúc tổng thể hệ thống đăng ký học phần phân tán XLink (`lucky-wizard`).*

Vai trò và đặc trưng kỹ thuật của từng tiến trình trong hệ thống được tổng hợp ở Bảng 2.1:

| Tiến trình dịch vụ | Cổng nội bộ | Cơ sở dữ liệu / Hạ tầng gắn kết | Vai trò chính trong hệ thống |
|---|---|---|---|
| `auth-service` | `3000` | Shared DB, Redis | API Gateway, phục vụ giao diện tĩnh `frontend/`, cấp & xác thực token phiên theo tab (HMAC-SHA256), gộp danh sách lớp từ 3 Node, thực thi Rate Limit, Admission Control, Circuit Breaker và Bulkhead. |
| `registration-service` (CNTT) | `3001` | Node DB CNTT, Redis, Kafka | Quản lý lớp học phần và giao dịch giữ chỗ/xác nhận/hủy của khoa CNTT; chạy job `outboxPublisher`, `holdExpiry`, `slotReconciler`, `outboxCleanup`. |
| `registration-service` (KT) | `3002` | Node DB KT, Redis, Kafka | Quản lý độc lập lớp học phần và giao dịch đăng ký của khoa Kinh tế (cùng mã nguồn với Node CNTT, cấu hình bằng biến `NODE_NAME=KT`). |
| `registration-service` (CK) | `3003` | Node DB CK, Redis, Kafka | Quản lý độc lập lớp học phần và giao dịch đăng ký của khoa Cơ khí (`NODE_NAME=CK`). |
| `evaluate-service` | `3004` | Shared DB, 3 Node DB, Redis | Chấm điểm cho giảng viên và kiểm tra điều kiện môn học tiên quyết (hỗ trợ `check` đơn và `check-batch`) có lớp đệm L1 RAM + L2 Redis. |
| `sync-service` | `3005` | Shared DB, Kafka | Tiêu thụ sự kiện từ 3 topic Kafka (`node-*-events`), cập nhật bảng read-model `dang_ky_hoc_phan` trên Shared DB theo cơ chế idempotent, quản lý Dead Letter Queue (DLQ). |

*Bảng 2.1: Phân rã 6 tiến trình dịch vụ trong kiến trúc hệ thống XLink.*

Điểm đáng chú ý về mặt thiết kế DevOps là ba tiến trình `node-cntt`, `node-kt`, `node-ck` dùng chung hoàn toàn một bộ mã nguồn `registration-service/` và chỉ khác nhau ở biến môi trường `NODE_NAME` và `PORT`. Cách thiết kế tuân thủ nguyên lý **12-Factor App (Factor III: Config)** giúp dễ dàng mở rộng thêm khoa mới chỉ bằng việc khai báo thêm một định nghĩa dịch vụ trong Docker Compose mà không cần nhân bản mã nguồn.

## 2.3. Nguyên lý đảm bảo nhất quán dữ liệu và chống lỗi dây chuyền

Dưới góc độ kỹ sư vận hành hệ thống (SRE / DevOps), một ứng dụng phân tán chỉ có thể triển khai tự động và vận hành ổn định khi bản thân ứng dụng sở hữu các cơ chế tự bảo vệ (resilience patterns). Hệ thống XLink triển khai mô hình phòng vệ đa tầng như sau:

| Lớp sự cố | Cơ chế triển khai thực tế trong mã nguồn | Nguyên lý hoạt động và hiệu quả vận hành |
|---|---|---|
| **Chống Oversell & Nghẽn DB** | `registration-service/lib/slotCounter.js`, migration `002_concurrency_safety.sql` | Redis chạy kịch bản Lua nguyên tử để chặn nhanh các yêu cầu khi hết chỗ (`409 CLASS_FULL`). PostgreSQL vẫn là nguồn chân lý cuối cùng (*source of truth*) với câu lệnh `UPDATE ... WHERE si_so_con_lai > 0 AND si_so_da_dang_ky < si_so_toi_da` và unique index; nếu Redis lỗi, hệ thống **fail-open** về DB mà vẫn không oversell. |
| **Chống Lost Update & Deadlock** | `shared/lock.js`, `registration-service/lib/concurrency.js`, migration `003` | Kết hợp khóa phân tán Redis (`SET NX PX`) theo sinh viên ở cả tầng Gateway và Node, khóa giao dịch `pg_advisory_xact_lock`, cột `version` kiểm soát đồng thời lạc quan và tự động thử lại (*retry*) khi gặp mã lỗi PostgreSQL `40P01`, `40001`, `55P03`. |
| **Đồng bộ bất đồng bộ & Chống mất sự kiện** | **Transactional Outbox** (`outboxPublisher.js`) + Kafka + `syncConsumer.js` + `dlq.js` | Giao dịch đăng ký và bản ghi `outbox_event` được ghi trong cùng một transaction ACID tại Node DB. Outbox Publisher đẩy sự kiện lên Kafka; `sync-service` ghi sang Shared DB theo mô hình nhất quán cuối cùng (*eventual consistency*), chống xử lý trùng bằng bảng `processed_event` và đẩy sự kiện lỗi vào DLQ để không làm tắc partition. |
| **Chống Node sập & Lỗi dây chuyền** | `auth-service/lib/nodeClient.js`, `auth-service/lib/guards.js` | Áp dụng đồng thời 4 lớp bảo vệ: (1) Timeout cứng cho mọi lời gọi HTTP (`2.5s` đọc, `8s` ghi, `2s` evaluate); (2) **Circuit Breaker** 3 trạng thái riêng cho từng service; (3) **Bulkhead** giới hạn tối đa `32` lời gọi đồng thời mỗi service; (4) **Fail-Closed** khi kiểm tra trùng lịch nếu có Node không phản hồi (`503 NODE_UNAVAILABLE`). |
| **An toàn vòng đời tiến trình** | `shared/runtime.js` | Cài đặt bộ bảo vệ `uncaughtException`, `unhandledRejection`, timeout socket HTTP (`requestTimeout`, `headersTimeout`) và **Graceful Shutdown** khi nhận `SIGINT`/`SIGTERM`: ngừng nhận kết nối mới, đóng tài nguyên (DB pool, Redis, Kafka) trong hạn cứng `SHUTDOWN_TIMEOUT_MS` rồi mới thoát để supervisor (Docker / `concurrently`) khởi động lại sạch sẽ. |

*Bảng 2.2: Cơ chế phòng vệ đa tầng chống sự cố phân tán trong dự án.*

Minh họa nguyên lý hoạt động của **Circuit Breaker** trong `auth-service/lib/nodeClient.js`:

```mermaid
stateDiagram-v2
  [*] --> CLOSED
  CLOSED --> OPEN: failures >= 5 lỗi hạ tầng liên tiếp\n(timeout, 5xx, network error)
  OPEN --> OPEN: Trong thời gian openMs (10s)\nFail-Fast ngay, không gọi mạng
  OPEN --> HALF_OPEN: Hết 10s -> Cho phép 1 request probe
  HALF_OPEN --> CLOSED: Probe thành công\n(reset failures = 0)
  HALF_OPEN --> OPEN: Probe thất bại\n(mở lại thêm chu kỳ 10s)
```
*Hình 2.2: Máy trạng thái của Circuit Breaker trong `auth-service/lib/nodeClient.js`.*

Một chi tiết kỹ thuật tinh tế trong `nodeClient.js` là hệ thống phân biệt rõ lỗi nghiệp vụ (`4xx` như `409 CLASS_FULL`, `400 PREREQUISITE_NOT_MET`) với lỗi hạ tầng (`timeout`, `5xx`, mất kết nối). Các phản hồi `4xx` không bị tính là lỗi mạch vì dịch vụ đích vẫn đang hoạt động khỏe mạnh — tránh tình trạng mạch bị mở nhầm khi lớp học vừa hết chỗ và hàng trăm sinh viên nhận mã `409`.

## 2.4. Mô hình hạ tầng đa môi trường

Trong vòng đời phát triển phần mềm thực tế, hệ thống XLink được vận hành xuyên suốt trên 5 chế độ môi trường khác nhau, tất cả đều được chuẩn hóa cấu hình trong kho mã nguồn:
1. **Môi trường phát triển cục bộ (Local Native):** Khởi chạy 6 tiến trình Node.js bằng `npm start` thông qua `concurrently --restart-tries -1 --restart-after 1000` (tự khởi động lại tiến trình lỗi sau 1 giây mà không dùng `--kill-others`, tránh một service chết kéo theo toàn bộ stack).
2. **Môi trường Docker Cloud Dev (`docker-compose.yml`):** Đóng gói 6 container chạy cục bộ kết nối tới dịch vụ dữ liệu đám mây (NeonDB PostgreSQL, Upstash Redis TLS, Aiven Kafka SASL/SSL).
3. **Môi trường Docker Test tự chứa (`docker-compose.test.yml`):** Tự khởi tạo hoàn toàn PostgreSQL 16, Redis 7 và Apache Kafka chế độ KRaft ngay trong mạng Docker cục bộ, không phụ thuộc Internet hay tài nguyên đám mây, phục vụ kiểm thử tích hợp và mô phỏng sự cố (chaos testing).
4. **Môi trường Staging & Production trên Azure VM (`deploy/docker-compose.deploy.yml`):** Chạy trên máy chủ ảo Ubuntu 24.04 LTS (`Standard_B2als_v2`: 2 vCPU, 4 GiB RAM) bằng image bất biến kéo từ `ghcr.io`, tách biệt hoàn toàn hai stack `lw-staging` (cổng `8080`) và `lw-production` (cổng `80`).
5. **Môi trường Cụm Sẵn sàng Cao (`docker-compose.ha.yml`):** Triển khai Nginx Load Balancer đứng trước 3 bản sao `auth-1`, `auth-2`, `auth-3` kết hợp bộ điều khiển tự động co giãn `scripts/autoscaler.js` nhằm kiểm chứng Horizontal Scaling, Zero-Downtime Failover và Auto-Scaling.

---

# CHƯƠNG 3: THIẾT KẾ CONTAINER HÓA VÀ XÂY DỰNG PIPELINE CI/CD

## 3.1. Chiến lược đóng gói Single-Image Multi-Process và gia cố bảo mật

Một quyết định kiến trúc quan trọng khi container hóa hệ thống gồm 4 dịch vụ Node.js (chạy thành 6 tiến trình) là lựa chọn giữa mô hình *Multi-Image* (mỗi service một Dockerfile và một repository image riêng) và mô hình *Single-Image Multi-Process* (một Docker image chung chứa toàn bộ 4 service, lựa chọn tiến trình chạy thông qua chỉ thị `command` trong Docker Compose).

Trong dự án `lucky-wizard`, tệp `docker/Dockerfile` áp dụng mô hình **Single-Image Multi-Process** xuất phát từ ba lý do thực tế:
1. Cả 4 dịch vụ đều sử dụng cùng runtime `node:20-alpine` và chia sẻ thư mục dùng chung `shared/` (chứa `redis.js`, `lock.js`, `runtime.js`), giúp quản lý đồng bộ phiên bản mã nguồn trên cùng một thẻ `sha-xxxxxxx` mà không gặp hiện tượng lệch phiên bản giữa Gateway và các Node khi triển khai.
2. Pipeline CI/CD chỉ cần build, quét Trivy, lưu trữ và phân phối **một artifact duy nhất** lên `ghcr.io`, giúp giảm đáng kể thời gian chạy pipeline và dung lượng đĩa trên máy chủ VM nhỏ (4 GiB RAM).
3. Mỗi service vẫn giữ được cây thư viện `node_modules` riêng (ví dụ `auth-service` và `evaluate-service` sử dụng Express 5, trong khi `registration-service` và `sync-service` sử dụng Express 4) nhờ lệnh cài đặt độc lập theo từng thư mục.

### Các kỹ thuật tối ưu và gia cố bảo mật trong `docker/Dockerfile`

Phân tích cấu trúc `docker/Dockerfile` cho thấy sáu lớp tối ưu hóa và bảo mật theo chuẩn DevSecOps:
- **Base image tối giản kết hợp vá lỗi OS chủ động:** Sử dụng `FROM node:20-alpine` và chạy ngay `RUN apk upgrade --no-cache`. Bước `apk upgrade` đảm bảo các gói hệ thống Alpine (như `openssl`, `musl`, `busybox`) luôn được cập nhật bản vá bảo mật mới nhất ngay tại thời điểm build, giảm thiểu cảnh báo CVE từ Trivy.
- **Tối ưu Layer Caching:** Các tệp `package.json` của từng service được `COPY` và chạy `npm install --omit=dev` **trước** khi `COPY` mã nguồn `.js`. Nhờ đó, khi lập trình viên chỉ sửa mã nghiệp vụ, Docker tái sử dụng hoàn toàn các lớp `node_modules` đã đệm. Riêng tham chiếu dev cục bộ `"phan-tan-system": "file:.."` được gỡ sạch bằng `npm pkg delete dependencies.phan-tan-system` để tránh vòng lặp phụ thuộc trong container.
- **Thu nhỏ bề mặt tấn công (Attack Surface Reduction):** Khi container chạy thật chỉ cần thực thi `node <service>/server.js`, trình quản lý gói `npm`, `npx` và `yarn` không còn cần thiết — đồng thời chúng thường đi kèm nhiều thư viện phụ thuộc chứa CVE trong image Node gốc. Do đó, Dockerfile chủ động xóa bỏ chúng trước khi đóng gói:
  ```dockerfile
  RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx \
             /opt/yarn* /usr/local/bin/yarn /usr/local/bin/yarnpkg
  ```
- **Nguyên tắc đặc quyền tối thiểu (Least Privilege):** Chuyển người dùng thực thi sang tài khoản không có quyền quản trị `USER node` (UID 1000). Việc này được kiểm chứng tự động ở Stage 2 của pipeline (`test "$(docker run --rm "$IMAGE" id -u)" != "0"`).
- **Kiểm soát ngữ cảnh build chặt chẽ (`.dockerignore`):** Loại trừ hoàn toàn tệp `.env`, `.env.*`, `.git`, `**/node_modules`, `**/tests`, `scripts`, `docs`, `.github`, `deploy`, `loadtest`, `*.tar`. Điều này vừa thu nhỏ kích thước build context, vừa đảm bảo tuyệt đối không có khóa bí mật nào lọt vào image.
- **Chuẩn hóa ký tự xuống dòng đa nền tảng (`.gitattributes`):** Khi nhóm phát triển làm việc trên Windows và triển khai lên runner/VM Linux, ký tự kết thúc dòng CRLF (`\r\n`) dễ làm script Bash báo lỗi `$'\r': command not found`. Tệp `.gitattributes` ép buộc `text eol=lf` cho toàn bộ tệp `*.sh`, `*.yml`, `*.yaml`, `Jenkinsfile` và `Dockerfile`.

## 3.2. Thiết kế hệ sinh thái Docker Compose cho bốn kịch bản vận hành

Thay vì dùng một tệp cấu hình duy nhất rồi sửa tay mỗi khi đổi môi trường, dự án tách bạch **4 tệp Docker Compose chuyên biệt**, áp dụng cú pháp YAML Anchors (`x-app: &app`, `x-common-env: &common-env`) để tái sử dụng cấu hình chung (`init: true`, `logging` xoay vòng tối đa `10m × 3` tệp tránh tràn ổ cứng VM, `NODE_OPTIONS: "--no-network-family-autoselection"` nhằm khắc phục lỗi Node.js chờ timeout IPv6 khi kết nối tới NeonDB ở region xa).

| Tệp cấu hình | Tên Project | Nguồn Image | Hạ tầng dữ liệu | Mục đích & Điểm thiết kế nổi bật |
|---|---|---|---|---|
| `docker-compose.yml` | `lucky-wizard` | Build cục bộ (`lucky-wizard-stack:local`) | Cloud (NeonDB, Upstash, Aiven qua `.env`) | Phát triển và chạy thử bản gần giống thật trên máy cục bộ. Chỉ mở duy nhất cổng `3000` của `auth`; 5 service còn lại nằm hoàn toàn trong mạng nội bộ `lucky-wizard`. |
| `docker-compose.test.yml` | `lucky-wizard-test` | Build cục bộ (`lucky-wizard-stack:test`) | Tự chứa cục bộ: Postgres 16 + Redis 7 + Kafka KRaft | Chạy kiểm thử tích hợp, kiểm thử sập node và chứng minh tính phân tán **không cần Internet**. Mở cổng `13000` để không xung đột với stack chính; có init-container `lw-test-kafka-init` tạo sẵn topic và DLQ trước khi các service khởi động (tránh lỗi race `This server does not host this topic-partition`). |
| `deploy/docker-compose.deploy.yml` | Động (`-p lw-staging` / `-p lw-production`) | Kéo từ `ghcr.io` theo biến `${IMAGE}` | Cloud (mount `./certs:/app/certs:ro` và `.env` từ VM) | Triển khai thực tế lên Azure VM. **Không cố định `container_name` và tên network** để Staging (`8080`) và Production (`80`) chạy song song hoàn toàn cô lập trên cùng một VM. |
| `docker-compose.ha.yml` | `lucky-wizard-ha` | Build cục bộ (`lucky-wizard-stack:local`) | Cloud + Nginx LB 1.27 | Chứng minh Horizontal Scaling, Load Balancing, Stateless Session, Zero-Downtime Failover và Auto-Scaling với 3 replica `auth-1`, `auth-2`, `auth-3` giới hạn `0.50 CPU` và `PG_POOL_MAX: "5"` mỗi replica để không chạm trần kết nối NeonDB. |

*Bảng 3.1: So sánh 4 tệp cấu hình Docker Compose theo mục đích sử dụng.*

Một chi tiết vận hành đáng lưu ý là chỉ thị `init: true` trên toàn bộ container. Trong Linux, tiến trình mang `PID 1` có trách nhiệm đặc biệt trong việc xử lý tín hiệu `SIGTERM` và thu dọn tiến trình con mồ côi (*zombie processes*). Node.js không được thiết kế để đóng vai trò `PID 1`; việc bật `init: true` sẽ chạy trình khởi tạo gọn nhẹ `tini` ở `PID 1`, giúp chuyển tiếp chính xác tín hiệu `SIGTERM` vào `shared/runtime.js` để kích hoạt quy trình **Graceful Shutdown** thay vì bị Docker chờ 10 giây rồi ép buộc `SIGKILL`.

## 3.3. Thiết kế Pipeline CI/CD 5 giai đoạn trên GitHub Actions

Pipeline chính trong tệp `.github/workflows/ci-cd.yml` được thiết kế theo mô hình đồ thị có hướng không chu trình (DAG) gồm 5 giai đoạn nối tiếp và song song hóa hợp lý:

```mermaid
flowchart LR
  Trigger["Push main / Pull Request<br/>(bỏ qua *.md, docs/**)"] --> S1["Stage 1: Build<br/>npm ci + node --check<br/>Docker Buildx + GHA Cache<br/>Xuất image.tar"]
  S1 --> S2["Stage 2: Test (song song)<br/>66 Unit Tests (node:test)<br/>Báo cáo JUnit XML<br/>Container Smoke Test"]
  S1 --> S3["Stage 3: Security Scan (song song)<br/>npm audit --audit-level=high<br/>Trivy CVE (image.tar)<br/>Trivy Secret Scan (source)"]
  S2 --> S4["Stage 4: Push Image<br/>(chỉ nhánh main)<br/>ghcr.io: sha-xxxxxxx + latest"]
  S3 --> S4
  S4 --> S5["Stage 5: Deploy Staging<br/>SSH Azure VM :8080<br/>Healthcheck + Auto-Rollback<br/>Smoke Test từ Internet"]
  S5 -.->|"Thủ công: Run workflow<br/>nhập sha-xxxxxxx + DEPLOY"| Prod["Workflow: Deploy Production<br/>Azure VM :80<br/>Continuous Delivery"]
```
*Hình 3.1: Luồng thực thi Pipeline CI/CD từ Commit đến Staging và Production.*

### Phân tích cơ chế vận hành chi tiết từng giai đoạn

| Giai đoạn | Điều kiện kích hoạt | Tác vụ kỹ thuật thực thi | Cổng chặn chất lượng (Quality / Security Gate) |
|---|---|---|---|
| **1. Build** | Mọi `push` vào `main` và mọi `pull_request` hướng tới `main` (bỏ qua thay đổi chỉ gồm tài liệu qua `paths-ignore`). | Cài đặt phụ thuộc xác định bằng `npm ci` cho root và 4 service; rà soát cú pháp toàn bộ mã nguồn JS bằng `node --check`; tính toán thẻ bất biến `sha-${GITHUB_SHA::7}`; build Docker image bằng Buildx có GHA layer cache; đóng gói `image.tar` làm artifact tạm (lưu 1 ngày). | Dừng ngay nếu lockfile không khớp `package.json`, có lỗi cú pháp JS hoặc build Docker thất bại. **Chưa push image lên registry** ở bước này. |
| **2. Test** | `needs: build` (chạy song song với Stage 3). | Chạy toàn bộ 66 unit test bằng runner tích hợp `node --test` trên 6 thư mục test, xuất đồng thời log `spec` và báo cáo `junit.xml`. Nạp `image.tar` để chạy **Container Smoke Test**: kiểm tra `uid != 0`, kiểm tra cú pháp 4 entrypoint bên trong container, xác minh thư viện `express`/`pg`, và kiểm tra không có tệp `.env` nào tồn tại trong `/app`. | Fail pipeline nếu bất kỳ 1/66 unit test thất bại, container chạy bằng quyền `root` hoặc phát hiện tệp `.env` lọt vào image. |
| **3. Security Scan** | `needs: build` (chạy song song với Stage 2). | Chạy `npm audit --omit=dev --audit-level=high` cho root và 4 service. Chạy Trivy bản ghim cố định `aquasec/trivy:0.69.3`: (1) xuất báo cáo đầy đủ lỗ hổng `HIGH,CRITICAL` lưu thành artifact `trivy-report`; (2) quét rò rỉ khóa bí mật trên toàn bộ mã nguồn (`trivy fs --scanners secret`); (3) cổng chặn bảo mật đối với lỗ hổng `CRITICAL` đã có bản vá (`--ignore-unfixed --exit-code 1`). | Chặn tuyệt đối artifact có lỗ hổng phụ thuộc mức `HIGH/CRITICAL`, có `CRITICAL` CVE đã có bản vá trong image hoặc có secret rò rỉ trong mã nguồn. |
| **4. Push Image** | `needs: [build, test, scan]` và chỉ khi `github.event_name != 'pull_request' && github.ref == 'refs/heads/main'`. | Tải đúng `image.tar` đã vượt qua bước Test và Scan (không build lại), đăng nhập `ghcr.io` bằng `GITHUB_TOKEN` (chỉ cấp quyền `packages: write` cục bộ cho job này), đẩy lên hai thẻ `sha-<7 ký tự>` và `latest`. | Đảm bảo mọi Pull Request đều được kiểm định đầy đủ nhưng không bao giờ làm ô nhiễm registry bằng mã chưa merge. |
| **5. Deploy Staging** | `needs: [build, push]` trên nhánh `main`. | Thực thi `deploy/remote-deploy.sh` qua SSH để đồng bộ cấu hình/bí mật lên Azure VM và chạy `deploy/deploy.sh` ở cổng `8080`, sau đó chạy `deploy/smoke-test.sh` kiểm tra từ Internet. | Kiểm tra đủ 6/6 container `healthy` trong tối đa 240 giây; tự động rollback nếu lỗi và xác nhận `/api/health/live` + `/login.html` trả HTTP 200 từ bên ngoài. |

*Bảng 3.2: Tổng hợp 5 giai đoạn trong pipeline CI/CD (`ci-cd.yml`).*

Hai quyết định kỹ thuật thể hiện rõ tư duy DevSecOps thực chiến trong `ci-cd.yml`:
- **Chính sách đồng thời thông minh (`concurrency`):** Cấu hình `cancel-in-progress: ${{ github.event_name == 'pull_request' }}` cho phép tự động hủy các lần chạy CI cũ trên cùng một Pull Request khi lập trình viên đẩy thêm commit mới (tiết kiệm phút chạy runner), nhưng **tuyệt đối không hủy** các lần chạy trên nhánh `main` để tránh làm gián đoạn quá trình deploy giữa chừng lên máy chủ Staging.
- **Bảo vệ chuỗi cung ứng công cụ quét (Supply-Chain Pinning):** Thay vì dùng thẻ động `aquasec/trivy:latest`, pipeline ghim cố định `TRIVY_IMAGE: aquasec/trivy:0.69.3` (phiên bản đã được xác minh an toàn, chủ động tránh các bản tag bị xâm nhập chuỗi cung ứng `0.69.4–0.69.6`). Đây là minh họa sát thực cho việc bảo vệ không chỉ mã nguồn ứng dụng mà cả các công cụ chạy trong pipeline.

## 3.4. Quy trình Continuous Delivery có kiểm soát lên Production

Khác với Staging được triển khai tự động hoàn toàn (*Continuous Deployment*), môi trường Production được quản lý bằng một workflow riêng biệt là `.github/workflows/deploy-production.yml` theo mô hình **Continuous Delivery**.

Trên thực tế, tính năng *Environment Required Reviewers* của GitHub chỉ hỗ trợ miễn phí cho kho lưu trữ công khai (public) hoặc gói GitHub Enterprise đối với kho riêng tư (private). Để vẫn đảm bảo cơ chế kiểm duyệt chặt chẽ trên kho private mà không phát sinh chi phí bản quyền, workflow này thiết kế **4 lớp rào chắn bảo vệ**:

| Lớp bảo vệ | Cơ chế thực hiện trong `deploy-production.yml` | Rủi ro được ngăn chặn |
|---|---|---|
| **Lớp 1: Kích hoạt chủ động** | Chỉ lắng nghe sự kiện `workflow_dispatch` (không gắn trigger `push`). | Ngăn chặn việc mã mới đẩy lên `main` tự động tràn ra người dùng thật trước khi được kiểm nghiệm trên Staging. |
| **Lớp 2: Xác nhận kép & kiểm tra đầu vào** | Yêu cầu người vận hành nhập tường minh `image_tag` (kiểm tra regex `^[A-Za-z0-9._-]+$` chống command injection) và gõ chính xác chuỗi `DEPLOY`. | Tránh thao tác bấm nhầm nút triển khai và chống chèn ký tự đặc biệt vào biến shell. |
| **Lớp 3: Danh sách ủy quyền (`PROD_DEPLOYERS`)** | Đối chiếu `${{ github.actor }}` với biến môi trường `vars.PROD_DEPLOYERS` (ví dụ danh sách trưởng nhóm/DevOps). | Phân tách quyền hạn giữa người có quyền viết mã và người có quyền phát hành lên Production. |
| **Lớp 4: Xác minh tồn tại artifact & Khóa đồng thời** | Chạy `docker manifest inspect` trên `ghcr.io` trước khi kết nối VM; đặt `concurrency: { group: deploy-production, cancel-in-progress: false }`. | Đảm bảo thẻ image thực sự đã tồn tại trên registry (tuân thủ *Build once, deploy many*) và ngăn hai đợt phát hành Production chồng chéo lên nhau. |

*Bảng 3.3: Cơ chế kiểm soát triển khai Production không phụ thuộc gói trả phí.*

Nhờ thiết kế này, thao tác **Rollback Production thủ công** trở nên cực kỳ đơn giản và có thể dự đoán trước: kỹ sư vận hành chỉ cần mở `Deploy Production → Run workflow`, nhập lại thẻ `sha-xxxxxxx` của phiên bản ổn định trước đó và gõ `DEPLOY`. Hệ thống không cần thực hiện `git revert` hay chờ build lại mã nguồn.

## 3.5. Đối chiếu hiện thực hóa trên GitLab CI và Jenkins

Để chứng minh khả năng ứng dụng linh hoạt giữa các hệ sinh thái CI/CD, dự án đồng thời cung cấp hai bản hiện thực tương đương của cùng quy trình 5 giai đoạn trên **GitLab CI** (`.gitlab-ci.yml`) và **Jenkins** (`Jenkinsfile`). Phân tích đối chiếu ba tệp cấu hình thực tế rút ra ba điểm khác biệt cốt lõi về mặt kỹ thuật:

1. **Cách thức thực thi Docker trong môi trường Runner:**
   - Trên *GitHub Actions*, máy ảo `ubuntu-latest` chạy Docker Daemon sẵn trên host nên dùng trực tiếp `docker/build-push-action@v6` cùng cache GHA.
   - Trên *GitLab CI*, mỗi job chạy bên trong một container biệt lập, do đó các job build/test/push image phải kế thừa template `.docker` sử dụng dịch vụ **Docker-in-Docker (`docker:27-dind`)** kèm `DOCKER_TLS_CERTDIR: "/certs"`.
   - Trên *Jenkins*, pipeline chạy trên agent tự quản trị, bọc các bước cài đặt và kiểm thử Node.js trong container `node:20-alpine` (không cần cài sẵn Node.js trên máy chủ Jenkins) và mount `/var/run/docker.sock` cho container Trivy để quét image cục bộ.
2. **Quản lý phê duyệt Production:**
   - *GitLab CI* khai báo ngay trong cùng tệp `.gitlab-ci.yml` với thuộc tính `when: manual` và `allow_failure: false` gắn vào `environment: production`.
   - *Jenkins* dùng trực tiếp bước `input message: "Deploy ${env.IMAGE_TAG} lên PRODUCTION?"` bọc trong `timeout(time: 1, unit: 'HOURS')`.
3. **Tính tái sử dụng lớp triển khai (CI-Agnostic Scripts):**
   - Cả ba nền tảng đều gọi chung một bộ kịch bản triển khai độc lập gồm `deploy/remote-deploy.sh` và `deploy/smoke-test.sh`, chỉ truyền khác nhau ở các biến môi trường (`REGISTRY_HOST`, `REGISTRY_USER`, `REGISTRY_TOKEN`). Điều này chứng minh một nguyên lý quan trọng trong thực tế doanh nghiệp: **không bao giờ nhúng logic triển khai phức tạp sâu vào cú pháp riêng của công cụ CI**, để khi tổ chức cần chuyển đổi nền tảng (ví dụ từ Jenkins sang GitHub Actions hoặc GitLab CI), chi phí chuyển đổi là tối thiểu.

---

# CHƯƠNG 4: TỰ ĐỘNG HÓA TRIỂN KHAI, CÂN BẰNG TẢI VÀ TỰ ĐỘNG CO GIÃN

## 4.1. Khởi tạo và gia cố hạ tầng máy chủ Azure VM

Hạ tầng triển khai thực tế của dự án được đặt trên máy chủ ảo **Microsoft Azure VM** chạy hệ điều hành Ubuntu Server 24.04 LTS (cấu hình `Standard_B2als_v2`: 2 vCPU, 4 GiB RAM). Thay vì cấu hình thủ công qua nhiều câu lệnh rời rạc dễ bỏ sót, toàn bộ quá trình chuẩn bị máy chủ được đóng gói trong tập lệnh **idempotent** (có thể chạy lặp lại an toàn) `deploy/setup-vm.sh`:

1. **Cài đặt Docker Engine từ kho chính thức:** Thiết lập khóa GPG và kho apt chính thức của Docker để cài `docker-ce`, `containerd.io`, `docker-buildx-plugin` và `docker-compose-plugin`, đảm bảo đồng bộ cú pháp Docker Compose v2 với môi trường phát triển.
2. **Phân quyền triển khai không cần `sudo`:** Thêm người dùng triển khai (`azureuser`) vào nhóm `docker` để pipeline CI/CD có thể SSH vào và điều khiển container mà không cần cấp quyền `root` qua SSH.
3. **Cấp phát bộ nhớ đệm Swap 2 GB:** Đây là bước tối ưu thực tiễn rất quan trọng trên VM 4 GiB RAM. Khi chạy đồng thời hai môi trường Staging và Production (tổng cộng 12 tiến trình Node.js) cùng lúc tải và giải nén Docker image mới, bộ nhớ vật lý có thể chạm ngưỡng đỉnh; vùng `/swapfile` 2 GB (quyền `600`, cấu hình cố định trong `/etc/fstab`) giúp ngăn chặn Linux OOM Killer đột ngột chấm dứt tiến trình đang phục vụ người dùng.
4. **Thiết lập tường lửa nhiều lớp (Defense-in-Depth):** Bật tường lửa nội bộ `UFW` chỉ cho phép các cổng TCP `22` (SSH), `80` (Production) và `8080` (Staging). Đồng thời, tập lệnh ghi chú rõ một cơ chế quan trọng của mạng Linux: Docker tự động chèn quy tắc `iptables` cho các cổng xuất bản (`-p`), có thể đi vòng qua UFW; do đó **Azure Network Security Group (NSG)** ở tầng mạng đám mây mới là tường lửa biên chủ đạo để chỉ mở đúng ba cổng nêu trên ra Internet.

Hai môi trường Staging và Production cùng tồn tại trên một máy chủ nhưng được cô lập hoàn toàn theo bảng 4.1:

| Thuộc tính cô lập | Môi trường Staging | Môi trường Production |
|---|---|---|
| **Thư mục làm việc trên VM** | `~/lucky-wizard/staging/` | `~/lucky-wizard/production/` |
| **Tên Docker Compose Project** | `lw-staging` | `lw-production` |
| **Mạng Docker nội bộ** | `lw-staging_backend` | `lw-production_backend` |
| **Cổng công khai (Public Port)** | `8080` | `80` |
| **Tệp theo dõi trạng thái** | `.current_image`, `.previous_image`, `deploy-history.log` độc lập | `.current_image`, `.previous_image`, `deploy-history.log` độc lập |

*Bảng 4.1: Phân tách hai môi trường Staging và Production trên cùng một Azure VM.*

## 4.2. Cơ chế triển khai từ xa an toàn và tự động khôi phục (Auto-Rollback)

Quá trình triển khai từ runner CI lên Azure VM được chia thành ba tập lệnh đảm nhiệm ba trách nhiệm tách biệt:

1. **Kênh truyền tải bí mật và điều phối từ xa (`deploy/remote-deploy.sh`):**
   - Tạo thư mục tạm thời bằng `mktemp -d` để lưu khóa riêng SSH `ed25519` (`chmod 600`) và tệp `known_hosts` (bật `StrictHostKeyChecking=yes` nhằm chống tấn công xen giữa MITM).
   - Đăng ký hàm `trap cleanup EXIT`: dù quá trình triển khai thành công hay lỗi giữa chừng, runner luôn thực hiện `docker logout` khỏi `ghcr.io` trên máy chủ đích (tránh để lại token trong `~/.docker/config.json` của VM) và xóa sạch thư mục khóa SSH tạm.
   - Truyền nội dung `.env` qua ống dẫn chuẩn (stdin) cùng `umask 077` để tệp `.env` trên VM ngay khi sinh ra đã có quyền `600` (chỉ chủ sở hữu được đọc), đồng thời ghi chứng chỉ CA của Aiven Kafka (`certs/ca.pem`) để mount chỉ đọc (`:ro`) vào container.

2. **Vòng đời triển khai và Tự động khôi phục (`deploy/deploy.sh`):**
   - Trước khi kéo image mới, tập lệnh đọc định danh bản đang chạy ổn định từ tệp `.current_image` vào biến `PREV_IMAGE`.
   - Sau khi `docker compose pull` và `up -d --remove-orphans`, hàm `wait_healthy()` liên tục truy vấn `docker inspect` mỗi 5 giây (tối đa `HEALTH_TIMEOUT_SEC=240s`) cho đến khi **100% (6/6 container)** đạt trạng thái `healthy` thông qua endpoint `/api/health/live` và `/health/live`.
   - Nếu toàn bộ container khỏe mạnh: cập nhật `.previous_image`, ghi mới `.current_image`, lưu nhật ký có dấu thời gian vào `deploy-history.log` và dọn dẹp image cũ không còn dùng (`docker image prune -f`) để tránh đầy ổ đĩa VM.
   - Nếu bất kỳ container nào không đạt trạng thái `healthy` trong thời hạn (hoặc crash khi khởi động): tập lệnh lập tức xuất 80 dòng log cuối để chẩn đoán, ghi trạng thái `FAILED`, sau đó **tự động gọi lại `deploy_image "$PREV_IMAGE"`** để khôi phục phiên bản ổn định trước đó, ghi nhận sự kiện `ROLLBACK` và trả mã thoát lỗi (`exit 1`) để đánh dấu đỏ trên GitHub Actions nhằm cảnh báo đội ngũ kỹ thuật.

3. **Kiểm chứng đầu-cuối từ mạng ngoài (`deploy/smoke-test.sh`):**
   - Chạy trực tiếp từ GitHub Actions runner gọi qua Internet tới `http://<VM_HOST>:<APP_PORT>`. Bước này không chỉ kiểm tra container còn sống ở nội bộ VM mà còn xác nhận toàn bộ đường truyền mạng (Azure NSG, định tuyến cổng Docker, phân giải giao diện tĩnh `/login.html` trả HTTP `200`, và trạng thái kết nối DB/Node/Redis/Kafka qua `/api/health`).

```mermaid
sequenceDiagram
  autonumber
  participant CI as GitHub Actions Runner
  participant VM as Azure VM (deploy.sh)
  participant Reg as ghcr.io Registry
  participant Stack as 6 Docker Containers

  CI->>VM: SSH (ed25519) + SCP compose/deploy.sh + ghi .env (chmod 600)
  CI->>VM: docker login tạm (GITHUB_TOKEN) & gọi deploy.sh
  VM->>VM: Đọc PREV_IMAGE từ .current_image
  VM->>Reg: docker compose pull NEW_IMAGE
  VM->>Stack: docker compose up -d --remove-orphans
  loop Mỗi 5s (tối đa 240s)
    VM->>Stack: docker inspect Health.Status (6/6 container)
  end
  alt Tất cả 6/6 container healthy
    VM->>VM: Cập nhật .current_image, ghi deploy-history.log (OK), prune image cũ
    VM-->>CI: Exit 0 (Deploy thành công)
    CI->>VM: docker logout (trap cleanup)
    CI->>Stack: smoke-test.sh qua Internet (/api/health/live, /login.html)
  else Có container lỗi / quá hạn 240s
    VM->>Stack: Thu thập 80 dòng log cuối
    VM->>Reg: Tự động Rollback -> kéo & chạy lại PREV_IMAGE
    VM->>VM: Ghi deploy-history.log (FAILED + ROLLBACK)
    VM-->>CI: Exit 1 (Báo lỗi về pipeline)
    CI->>VM: docker logout (trap cleanup)
  end
```
*Hình 4.1: Luồng triển khai tự động và cơ chế Auto-Rollback trên Azure VM.*

## 4.3. Kiến trúc High Availability với Nginx Load Balancer và Stateless Session

Trong cấu hình triển khai chuẩn 6 container, tầng `auth-service` (API Gateway) là cổng vào duy nhất tiếp nhận toàn bộ lưu lượng người dùng. Để loại bỏ điểm lỗi đơn (SPOF) và mở rộng năng lực xử lý các tác vụ tốn CPU như xác thực `bcrypt`, dự án xây dựng cụm sẵn sàng cao trong `docker-compose.ha.yml` kết hợp `docker/nginx-lb.conf`:

```mermaid
flowchart LR
  Users["Người dùng / Locust"] -->|"HTTP :3000"| Nginx["Nginx Reverse Proxy & LB<br/>Round-Robin | keepalive 32<br/>max_fails=1, fail_timeout=5s<br/>proxy_next_upstream"]
  Nginx --> A1["lw-ha-auth-1<br/>0.50 CPU | PG_POOL_MAX=5<br/>X-Instance-Id: auth-1"]
  Nginx --> A2["lw-ha-auth-2<br/>0.50 CPU | PG_POOL_MAX=5<br/>X-Instance-Id: auth-2"]
  Nginx --> A3["lw-ha-auth-3<br/>0.50 CPU | PG_POOL_MAX=5<br/>X-Instance-Id: auth-3"]
  A1 & A2 & A3 --> Services["evaluate + node-cntt + node-kt + node-ck + sync"]
  Services --> Data["NeonDB + Upstash Redis + Aiven Kafka"]
```
*Hình 4.2: Kiến trúc cụm High Availability với Nginx Load Balancer và 3 Gateway replica.*

### Ba nguyên lý kỹ thuật đảm bảo Zero-Downtime Failover

1. **Cân bằng tải và Chuyển tiếp tự động trong `docker/nginx-lb.conf`:**
   - Khối `upstream auth_cluster` phân phối lưu lượng luân phiên theo thuật toán Round-Robin tới `auth-1:3000`, `auth-2:3000`, `auth-3:3000` kèm `keepalive 32` để tái sử dụng kết nối TCP nội bộ, giảm chi phí bắt tay ba bước (3-way handshake).
   - **Phát hiện lỗi thụ động (Passive Healthcheck):** Tham số `max_fails=1 fail_timeout=5s` kết hợp `proxy_connect_timeout 2s` giúp Nginx phát hiện ngay lập tức khi một replica bị tắt đột ngột và tạm loại replica đó khỏi vòng chia tải trong 5 giây. Hết 5 giây, Nginx tự động gửi thử yêu cầu thăm dò; nếu replica đã sống lại, nó tự động quay lại pool mà không cần can thiệp thủ công.
   - **Thử lại tức thời ở tầng proxy:** Chỉ thị `proxy_next_upstream error timeout http_502 http_503 http_504;` cùng `proxy_next_upstream_tries 3;` là chìa khóa đạt **0% lỗi** khi sự cố xảy ra đúng thời điểm một request đang được chuyển vào replica vừa chết — Nginx tự động chuyển tiếp yêu cầu đó sang replica kế tiếp trước khi trả phản hồi về client.
   - **Khả năng quan sát trực tiếp (Observability):** Ứng dụng gắn header `X-Instance-Id` (nhận từ biến môi trường `INSTANCE_ID`) và Nginx gắn thêm `add_header X-LB-Upstream $upstream_addr always;`, giúp kỹ sư kiểm chứng trực quan replica nào đã xử lý từng yêu cầu ngay trên DevTools của trình duyệt hoặc trong script kiểm thử.

2. **Xác thực phi trạng thái bằng HMAC-SHA256 (`auth-service/lib/sessionToken.js`):**
   - Thay vì phụ thuộc vào bộ nhớ phiên cục bộ (`express-session` trong RAM), khi đăng nhập thành công, `auth-service` tạo mã thông báo có cấu trúc `<base64url(payload)>.<hmac_sha256_signature>` ký bằng khóa bí mật chung `SESSION_SECRET`.
   - Khi xác thực trên bất kỳ replica nào (`auth-1`, `auth-2` hay `auth-3`), hàm `verifyToken()` kiểm tra chữ ký bằng hàm so sánh thời gian hằng số **`crypto.timingSafeEqual`** (chống tấn công đo thời gian — *timing side-channel attack*), kiểm tra cấu trúc claim và hạn dùng `exp`.
   - Do không có trạng thái phiên gắn với từng container, người dùng đăng nhập tại `auth-1` có thể gửi liên tiếp các yêu cầu sau sang `auth-2` và `auth-3` mà không cần *sticky session* và không bị văng đăng nhập khi `auth-1` sập.

3. **Kiểm soát ngân sách kết nối cơ sở dữ liệu khi nhân bản:**
   - Một cạm bẫy phổ biến khi mở rộng ngang (Scale-Out) là số kết nối đồng thời tới PostgreSQL tăng tuyến tính theo số replica, dễ gây cạn kiệt connection pool của cơ sở dữ liệu đám mây (NeonDB). Trong `docker-compose.ha.yml`, nhóm đã tính toán và hạ `PG_POOL_MAX: "5"` trên mỗi replica `auth-*` (tổng tối đa 15 kết nối cho 3 replica) để đảm bảo an toàn cho tầng dữ liệu khi mở rộng.

## 4.4. Nguyên lý bộ điều khiển Auto-Scaling không gián đoạn dịch vụ

Để tiến thêm một bước từ cân bằng tải tĩnh sang quản trị tài nguyên đàn hồi (Elasticity) tương tự cơ chế **Horizontal Pod Autoscaler (HPA)** của Kubernetes, dự án xây dựng bộ điều khiển tự động co giãn `scripts/autoscaler.js`.

### Thiết kế vòng lặp điều khiển (Control Loop)

Cứ mỗi 2 giây (`AUTOSCALE_POLL_MS = 2000`), bộ điều khiển thu thập đồng thời **ba tín hiệu đo lường đa chiều** (multi-metric) thay vì chỉ nhìn duy nhất CPU:
1. **Tỷ lệ sử dụng CPU (`CPUPerc`)** lấy từ `docker stats --no-stream` (vì mỗi container `auth-*` bị giới hạn `0.50 CPU`, mức `25%` CPU trên toàn máy tương đương `50%` hạn mức quota của container đó).
2. **Thông lượng thực tế (`rps10s`)** — số request trung bình mỗi giây trong cửa sổ trượt 10 giây gần nhất, được `auth-service` xuất trực tiếp tại `/api/health/live`.
3. **Độ sâu hàng đợi xử lý (`inflight`)** — số request đang được tiến trình xử lý đồng thời.

| Tham số cấu hình | Giá trị mặc định | Ý nghĩa kỹ thuật |
|---|---|---|
| `SCALE_UP_CPU` | `25%` | Ngưỡng CPU kích hoạt Scale-Out (tương đương 50% quota của container 0.5 CPU). |
| `SCALE_UP_RPS` | `15 req/s` | Ngưỡng thông lượng kích hoạt Scale-Out trên `auth-1`. |
| `SCALE_UP_INFLIGHT` | `8 requests` | Ngưỡng số yêu cầu đang xử lý đồng thời kích hoạt Scale-Out. |
| `SCALE_UP_STREAK` | `2 nhịp` (4 giây) | Số nhịp đo vượt ngưỡng liên tiếp bắt buộc trước khi Scale-Out (chống nhiễu). |
| `SCALE_DOWN_CPU` | `10%` | Ngưỡng CPU trung bình của cụm để xét Scale-In. |
| `SCALE_DOWN_RPS` | `8 req/s` | Ngưỡng tổng thông lượng cả cụm để xét Scale-In (kèm `inflight <= 2`). |
| `SCALE_DOWN_COOLDOWN_SEC` | `20 giây` | Thời gian tải thấp liên tục bắt buộc trước khi thu hẹp cụm (chống dao động flapping). |

*Bảng 4.2: Bộ tham số điều khiển của `scripts/autoscaler.js`.*

```mermaid
flowchart TD
  Start["Khởi tạo: 1 replica (auth-1)<br/>Tắt auth-2, auth-3 | Nginx -> auth-1"] --> Poll["Chu kỳ 2s: Thu thập CPU% (docker stats)<br/>+ RPS10s & inflight (/api/health/live)"]
  Poll --> CheckMode{"Đang ở trạng thái<br/>scaledOut?"}

  CheckMode -->|"Chưa (1 replica)"| Over{"CPU >= 25% HOẶC<br/>RPS >= 15 HOẶC<br/>inflight >= 8?"}
  Over -->|"Không"| ResetUp["highLoadStreak = 0"] --> Poll
  Over -->|"Có"| IncUp["highLoadStreak++"] --> Streak{"streak >= 2?"}
  Streak -->|"Chưa"| Poll
  Streak -->|"Đủ 2 nhịp"| ScaleOut["SCALE-OUT:<br/>1. docker start auth-2, auth-3<br/>2. Chờ /api/health/live = 200<br/>3. Ghi Nginx conf (3 server) + nginx -t + reload"] --> SetOut["scaledOut = true"] --> Poll

  CheckMode -->|"Đang scale (3 replica)"| Low{"CPU TB < 10% VÀ<br/>Tổng RPS < 8 VÀ<br/>inflight <= 2?"}
  Low -->|"Không"| ResetDown["lowLoadSince = null"] --> Poll
  Low -->|"Có"| Cooldown{"Duy trì liên tục<br/>>= 20 giây?"}
  Cooldown -->|"Chưa"| Poll
  Cooldown -->|"Đủ 20s"| ScaleIn["SCALE-IN (Graceful Draining):<br/>1. Cập nhật Nginx chỉ còn auth-1 + reload<br/>2. Chờ 2s cho request dở hoàn tất<br/>3. docker stop auth-2, auth-3"] --> SetIn["scaledOut = false"] --> Poll
```
*Hình 4.3: Vòng lặp điều khiển tự động co giãn (Scale-Out / Scale-In) trong `autoscaler.js`.*

### Hai điểm thiết kế chuẩn mực công nghiệp trong `autoscaler.js`

- **Trình tự đảo ngược an toàn giữa Scale-Out và Scale-In (Zero-Downtime Sequencing):**
  - Khi **Scale-Out**, bộ điều khiển **khởi động container trước → thăm dò `/api/health/live` đến khi sẵn sàng → mới ghi cấu hình mới, kiểm tra cú pháp bằng `nginx -t` rồi tải lại cấu hình nóng `nginx -s reload`** (Nginx giữ nguyên các kết nối cũ trên worker cũ và tạo worker mới nhận cấu hình mới, không ngắt kết nối nào).
  - Khi **Scale-In**, trình tự đảo ngược hoàn toàn: **cập nhật Nginx rút lưu lượng khỏi `auth-2`, `auth-3` trước → chờ 2 giây cho các yêu cầu đang xử lý dở hoàn tất (Graceful Connection Draining) → mới chạy `docker stop`**. Nếu làm ngược lại (tắt container trước khi reload Nginx), các yêu cầu đang trên đường truyền sẽ bị lỗi kết nối.
- **Chống dao động biên độ (Anti-Flapping / Hysteresis):** Việc yêu cầu `SCALE_UP_STREAK = 2` khi tăng tải kết hợp `SCALE_DOWN_COOLDOWN_SEC = 20s` và khoảng trễ ngưỡng rõ ràng giữa tăng (`CPU >= 25%`, `RPS >= 15`) và giảm (`CPU < 10%`, `RPS < 8`) ngăn chặn hiện tượng hệ thống liên tục bật-tắt container khi tải dao động quanh ngưỡng.

---

# CHƯƠNG 5: KIỂM THỬ HỆ THỐNG, ĐÁNH GIÁ VÀ KHẢ NĂNG ỨNG DỤNG THỰC TẾ

## 5.1. Chiến lược kiểm thử tự động đa tầng

Trong DevOps, tự động hóa triển khai chỉ thực sự an toàn khi đi kèm một mạng lưới kiểm thử tự động đủ sâu để chứng minh cả tính đúng đắn nghiệp vụ, tính an toàn bảo mật lẫn khả năng chịu lỗi hạ tầng. Dự án xây dựng kim tự tháp kiểm thử gồm 5 tầng từ nhanh đến chuyên sâu:

| Tầng kiểm thử | Công cụ / Tập lệnh | Số lượng & Phạm vi kiểm chứng | Môi trường thực thi |
|---|---|---|---|
| **Tầng 1: Kiểm thử đơn vị (Unit Test)** | `node --test` (Node.js native test runner) | **66 test case** trải đều 6 nhóm: `shared` (12), `auth-service` (13), `evaluate-service` (14), `registration-service` (7), `sync-service` (14), `scripts` (6). Kiểm tra Circuit Breaker, Bulkhead, HMAC token, process guard, retry deadlock, khóa Redis, tiên quyết, chuẩn hóa event Kafka và DLQ. | Cục bộ & Stage 2 trên CI/CD (xuất `junit.xml`). |
| **Tầng 2: Kiểm thử đóng gói & Bảo mật** | Docker CLI, `npm audit`, Trivy `0.69.3` | Xác minh `uid != 0`, 4 entrypoint hợp lệ, không chứa `.env`, không có lỗ hổng dependency `HIGH/CRITICAL`, không có `CRITICAL` CVE đã có bản vá và không lộ secret. | Stage 2 & Stage 3 trên CI/CD. |
| **Tầng 3: Kiểm thử tích hợp & Phân tán trên Docker** | `docker-compose.test.yml` + `scripts/test-integration.ps1`, `test-node-crash.ps1`, `test-distributed.ps1` | **73 kịch bản kiểm thử đầu-cuối (E2E):** 13 test tích hợp toàn luồng, 18 test mô phỏng sập node và cách ly lỗi, 42 test chứng minh phân mảnh DB theo khoa, đồng bộ Kafka bất đồng bộ, eventual consistency và fail-closed. | Stack Docker tự chứa cục bộ (Postgres 16 + Redis 7 + Kafka KRaft). |
| **Tầng 4: Kiểm chứng HA & Failover** | `docker-compose.ha.yml` + `scripts/test-ha-failover.js` | Kiểm chứng 4 pha tự động: Round-Robin, Stateless Session xuyên 3 replica, tắt nóng 2/3 replica (Zero-Downtime) và Auto-Recovery. | Cụm HA cục bộ (Nginx + 3 Gateway + 5 Backend). |
| **Tầng 5: Kiểm thử chịu tải & Tranh chấp** | Locust (`loadtest/locustfile.py`) | 3 mô hình tải thực tế: `BrowseStudent` (đọc tải cao), `RaceStudent` (50 VU tranh đúng 1 slot cuối cùng), `LoginBurstStudent` (tạo tải CPU `bcrypt` kích hoạt Auto-Scaler). | Cụm HA hoặc Stack chính. |

*Bảng 5.1: Tổng hợp kết quả kiểm thử tự động đa tầng của dự án.*

Trên thực tế kiểm chứng, toàn bộ **66/66 unit test** đều vượt qua ở cả môi trường phát triển lẫn Stage 2 của GitHub Actions; `npm audit --omit=dev --audit-level=high` không phát hiện lỗ hổng ở root và 4 service; toàn bộ **5/5 giai đoạn** của pipeline `ci-cd.yml` trên nhánh `main` (commit `b8f38b1`) đã chạy xanh, đẩy image lên `ghcr.io` và triển khai thành công 6 container khỏe mạnh lên Azure VM. Trên stack Docker test sạch, toàn bộ **13/13** test tích hợp, **18/18** test sập node và **42/42** test tính phân tán đều đạt kết quả PASS.

## 5.2. Kiểm chứng High Availability và Zero-Downtime Failover

Kịch bản `scripts/test-ha-failover.js` (chạy bằng lệnh `npm run test:ha`) tự động hóa quy trình kiểm chứng tính sẵn sàng cao qua 4 pha nối tiếp nhau và tự động dọn dẹp (bật lại các container đã dừng trong khối `finally`) để không làm hỏng trạng thái cụm sau khi chạy:

1. **Pha 1 — Chứng minh cân bằng tải Round-Robin:** Gửi liên tiếp 30 yêu cầu tới `/api/health/live` qua cổng `3000` của Nginx và thống kê header `X-Instance-Id`. Kết quả xác nhận `30/30` yêu cầu trả mã `200 OK` và phân phối đều trên cả ba thực thể (`auth-1`, `auth-2`, `auth-3`).
2. **Pha 2 — Chứng minh xác thực phi trạng thái (Stateless Session):** Đăng nhập duy nhất một lần bằng tài khoản `sv001` để nhận Bearer token, sau đó dùng chính token đó gửi 18 yêu cầu `GET /api/me`. Cả 18 yêu cầu đều trả `200 OK` với đầy đủ thông tin sinh viên và đi qua cả 3 replica, khẳng định phiên đăng nhập không bị ràng buộc với bất kỳ container nào.
3. **Pha 3 — Chứng minh Zero-Downtime Failover dưới tải nền:** Khởi chạy một luồng yêu cầu nền gửi `GET /api/me` định kỳ mỗi 150ms. Giữa lúc luồng nền đang chạy liên tục, kịch bản lần lượt thực thi `docker stop lw-ha-auth-1` và sau đó `docker stop lw-ha-auth-2` (tắt nóng 2 trên 3 Gateway, chỉ giữ lại `auth-3`). Kết quả đo đạc chứng minh:
   - Sau khi tắt `auth-1`, `12/12` yêu cầu chuyển toàn bộ sang `auth-2` và `auth-3`.
   - Sau khi tắt tiếp `auth-2`, `10/10` yêu cầu dồn 100% sang `auth-3` và phiên đăng nhập vẫn giữ nguyên.
   - Luồng yêu cầu nền ghi nhận **0 yêu cầu thất bại (`bgFail === 0`)** trong suốt quá trình tắt nóng hai container nhờ cơ chế `proxy_next_upstream` của Nginx.
4. **Pha 4 — Chứng minh tự động hồi phục (Auto-Recovery):** Khởi động lại `lw-ha-auth-1` và `lw-ha-auth-2`. Sau khi container sẵn sàng và hết thời gian `fail_timeout=5s`, Nginx tự động thăm dò và đưa cả hai replica quay trở lại nhóm chia tải mà không cần khởi động lại Nginx.

## 5.3. Kiểm thử chịu tải và tranh chấp tài nguyên với Locust

Để đánh giá hành vi hệ thống dưới áp lực tương tự giờ mở cổng đăng ký học phần thực tế, dự án sử dụng **Locust** (`loadtest/locustfile.py`) với bộ công cụ tạo dữ liệu riêng (`loadtest:seed`, `loadtest:reset`, `loadtest:cleanup`) tách biệt khỏi dữ liệu mẫu thông thường. Ba kịch bản tải đại diện cho ba bài toán vận hành cốt lõi:

1. **Kịch bản đọc tải cao (`BrowseStudent`):** Mô phỏng sinh viên đăng nhập và duyệt dữ liệu với trọng số thực tế: tải danh sách lớp mở (trọng số 5), xem lớp của tôi (3), kiểm tra điều kiện tiên quyết (2), xem danh mục môn học (1) và thông tin cá nhân (1), thời gian nghỉ ngẫu nhiên 1–3 giây. Kịch bản này đánh giá hiệu quả của lớp đệm L1/L2 (Redis + RAM) ở `evaluate-service` và cơ chế gộp lớp từ 3 Node của Gateway.
2. **Kịch bản tranh chấp đồng thời (`RaceStudent`):** Mô phỏng 50 sinh viên ảo (`lt0001..lt0050`) sử dụng tài khoản riêng biệt (`AccountPool(unique=True)`), thực hiện bước làm nóng kết nối (`_warmup` để mở sẵn DB pool ở cả 3 Node), đồng bộ hóa mốc thời gian chung (`RACE_START_AT`) rồi **đồng loạt bắn `POST /api/registration/register`** vào đúng một lớp chỉ còn 1 chỗ trống (`TEST01_L01`).
   - Kịch bản phân loại rõ phản hồi nghiệp vụ đúng (`200 NHẬN SLOT` và `409 CLASS_FULL`) tách biệt khỏi lỗi hệ thống (`429`, `503`, `504`).
   - Kết quả kỳ vọng và đã kiểm chứng: **đúng 1 sinh viên nhận mã `200`, 49 sinh viên còn lại nhận mã `409 CLASS_FULL`, 0 trường hợp oversell**, khẳng định sự phối hợp chặt chẽ giữa Redis Lua counter và ràng buộc nguyên tử của PostgreSQL.
3. **Kịch bản quá tải CPU kích hoạt Auto-Scaling (`LoginBurstStudent`):** Liên tục gọi `POST /api/auth/login` với khoảng nghỉ ngắn 0.1–0.3 giây. Vì hàm xác thực mật khẩu `bcrypt` tiêu tốn nhiều chu kỳ CPU trên luồng sự kiện Node.js, khi chạy với 40 người dùng ảo trên cụm HA:
   - *Giai đoạn 1 (1 replica `auth-1` giới hạn 0.5 CPU):* CPU của `auth-1` nhanh chóng tăng vọt lên mức 40–50% (gần 100% quota được cấp), độ trễ p95 trên biểu đồ Locust tăng rõ rệt.
   - *Giai đoạn 2 (Scale-Out tự động):* Sau 2 nhịp liên tiếp vượt ngưỡng, `scripts/autoscaler.js` tự động khởi động `auth-2` và `auth-3`, chờ sẵn sàng và reload Nginx. Ngay lập tức, tải CPU chia đều cho 3 container, thông lượng RPS tăng mạnh và độ trễ p95 giảm sâu trong khi tỷ lệ lỗi giữ nguyên `0%`.
   - *Giai đoạn 3 (Scale-In tự động):* Khi dừng tải Locust và duy trì trạng thái tải thấp liên tục 20 giây, bộ điều khiển rút traffic về `auth-1` rồi tắt `auth-2`, `auth-3` để giải phóng tài nguyên.

## 5.4. Đánh giá tổng thể, hạn chế và khả năng mở rộng ứng dụng thực tế

### 5.4.1. Những kết quả đạt được và giá trị thực tiễn

Từ góc độ kỹ thuật phần mềm và vận hành hệ thống, dự án đã chuyển hóa thành công các khái niệm lý thuyết của môn Thực hành DevOps thành một hệ thống chạy thật, kiểm chứng được từ đầu đến cuối:
- **Tính hoàn chỉnh của chuỗi CI/CD và DevSecOps:** Kết hợp hài hòa giữa *Continuous Deployment* (Staging tự động) và *Continuous Delivery* (Production có cổng phê duyệt và kiểm tra quyền), đặt kiểm thử và quét lỗ hổng trước bước xuất bản artifact (*Shift-Left*), đồng thời chống rủi ro chuỗi cung ứng qua việc ghim phiên bản công cụ quét.
- **Tính di động và tái lập cao:** Mọi lập trình viên hoặc giảng viên chấm bài đều có thể dựng toàn bộ hệ thống phân tán kèm PostgreSQL, Redis, Kafka chỉ bằng một lệnh Docker Compose mà không cần phụ thuộc tài khoản cloud bên ngoài.
- **Tính tự chữa lành và sẵn sàng cao:** Từ mức ứng dụng (Circuit Breaker, Bulkhead, Graceful Shutdown, Outbox + DLQ) đến mức triển khai (Auto-Rollback khi healthcheck thất bại) và mức hạ tầng (Nginx Zero-Downtime Failover, Auto-Scaling có rút tải an toàn).

### 5.4.2. Các hạn chế hiện tại của mô hình triển khai

Đánh giá một cách khách quan để định hướng phát triển khi đưa vào môi trường sản xuất quy mô hàng chục nghìn sinh viên của một trường đại học lớn, thiết kế hiện tại còn tồn tại 5 giới hạn:
1. **Hạ tầng máy chủ đơn lẻ (Single VM Host):** Dù đã tách Staging và Production theo Docker Compose project, cả hai vẫn chia sẻ cùng một máy ảo Azure VM (`Standard_B2als_v2`), nên bản thân máy ảo này vẫn là điểm lỗi đơn về mặt phần cứng và tài nguyên.
2. **Triển khai `docker compose up -d` trên VM có khoảng gián đoạn ngắn:** Khác với cụm HA đứng sau Nginx, trên VM deploy tiêu chuẩn (`docker-compose.deploy.yml`), chỉ có một container `auth` nên khi container cũ bị thay thế bởi container mới sẽ có vài giây gián đoạn kết nối.
3. **Chưa có HTTPS/TLS chấm dứt tại biên (TLS Termination):** Cổng `80` và `8080` trên VM hiện phục vụ HTTP thuần; trong thực tế bắt buộc phải gắn tên miền và chứng chỉ SSL/TLS (Let's Encrypt / Certbot hoặc Reverse Proxy Nginx/Caddy) để mã hóa Bearer token và mật khẩu đăng nhập trên đường truyền.
4. **Hạ tầng chưa được khai báo hoàn toàn bằng IaC bậc cao:** Việc dựng Azure VM và quy tắc NSG vẫn thao tác qua Azure Portal kết hợp bash script (`setup-vm.sh`), chưa dùng Terraform/Bicep để quản lý vòng đời tài nguyên đám mây.
5. **Giám sát và tập trung hóa nhật ký (Observability) còn ở mức cơ bản:** Hệ thống đã có endpoint `/api/health`, `/dlq/stats` và script audit, nhưng chưa có hệ thống thu thập chỉ số thời gian thực (Prometheus + Grafana), tập trung log (Loki/ELK) và cảnh báo tự động (Alertmanager/Slack/Telegram).

### 5.4.3. Lộ trình nâng cấp ứng dụng vào thực tế doanh nghiệp

Toàn bộ kiến trúc và các mẫu thiết kế trong `lucky-wizard` đã được xây dựng đúng hướng để chuyển dịch mượt mà lên hạ tầng Cloud-Native chuẩn doanh nghiệp mà không cần viết lại logic nghiệp vụ:

| Hạng mục | Giải pháp hiện tại trong dự án | Hướng nâng cấp cho môi trường Production quy mô lớn |
|---|---|---|
| **Điều phối Container & Co giãn** | Docker Compose + Nginx LB + `scripts/autoscaler.js` | **Kubernetes (AKS / EKS / GKE)** với `Deployment`, `Service`, `Ingress` và **Horizontal Pod Autoscaler (HPA)** / **KEDA** co giãn theo CPU, RPS hoặc Kafka consumer lag. |
| **Chiến lược phát hành không gián đoạn** | `docker compose up -d` + Healthcheck + Auto-Rollback | **Rolling Update**, **Blue-Green Deployment** hoặc **Canary Release** (Argo Rollouts / Nginx Ingress) kết hợp mô hình **GitOps (ArgoCD)**. |
| **Quản lý hạ tầng (IaC)** | `deploy/setup-vm.sh` + cấu hình Azure Portal | **Terraform** hoặc **Azure Bicep** kết hợp **Ansible** để quản lý đồng bộ VM/AKS, VNet, NSG, Key Vault dưới dạng mã nguồn có quản lý trạng thái. |
| **Bảo mật biên & Bí mật** | GitHub Secrets → SSH ghi `.env` (`chmod 600`) | **HTTPS/TLS tự động** (cert-manager / Cloudflare), quản lý bí mật tập trung bằng **Azure Key Vault** hoặc **HashiCorp Vault** với cơ chế xoay vòng khóa định kỳ. |
| **Giám sát & Quan sát (Observability)** | `/api/health`, `docker stats`, `deploy-history.log` | Bộ ba **Prometheus + Grafana** (metrics), **Grafana Loki / ELK** (logs), **OpenTelemetry + Jaeger** (distributed tracing xuyên suốt Gateway → Node → Evaluate → Kafka → Sync). |

*Bảng 5.2: Đối chiếu giải pháp hiện tại với lộ trình mở rộng chuẩn doanh nghiệp.*

---

# KẾT LUẬN

Qua quá trình nghiên cứu lý thuyết và trực tiếp thiết kế, cài đặt, kiểm thử quy trình DevOps trên dự án **Hệ thống Đăng ký Học phần Phân tán XLink (`lucky-wizard`)**, báo cáo đã giải quyết trọn vẹn các mục tiêu đề ra và rút ra những kết luận cốt lõi sau:

1. **Làm chủ nguyên lý cốt lõi từ lý thuyết đến mã nguồn thực thi:** Các khái niệm trọng tâm của DevOps — gồm Container hóa an toàn, CI, Continuous Delivery, Continuous Deployment, Shift-Left Security, *Build once, deploy many*, Stateless Horizontal Scaling, Zero-Downtime Failover và Control-Loop Auto-Scaling — không dừng ở mức mô tả lý thuyết mà đều được chứng minh bằng cấu hình và kịch bản chạy thật trong kho mã nguồn.
2. **Thiết kế đồng bộ giữa ứng dụng và hạ tầng:** Kinh nghiệm thực tế từ dự án cho thấy DevOps chỉ phát huy tối đa hiệu quả khi mã nguồn ứng dụng được thiết kế sẵn sàng cho vận hành phân tán (có endpoint liveness/readiness tách biệt, Graceful Shutdown, Circuit Breaker, Bulkhead, xác thực phi trạng thái HMAC-SHA256 và giới hạn pool kết nối DB khi nhân bản).
3. **Tính linh hoạt và sẵn sàng ứng dụng thực tế:** Việc tách biệt kịch bản triển khai (`deploy/*.sh`) khỏi công cụ CI cụ thể (chứng minh qua 3 bản pipeline tương đương trên GitHub Actions, GitLab CI và Jenkins), cùng mô hình cụm HA và bộ kiểm thử đa tầng (66 unit test, 73 Docker E2E/chaos test, failover test và Locust load test) tạo nên nền tảng kỹ thuật vững chắc để tiếp tục mở rộng lên Kubernetes, Terraform và hệ sinh thái Observability trong các dự án doanh nghiệp thực tế.

---

# TÀI LIỆU THAM KHẢO

[1] G. Kim, J. Humble, P. Debois, and J. Willis, *The DevOps Handbook: How to Create World-Class Agility, Reliability, & Security in Technology Organizations*, 2nd ed. Portland, OR, USA: IT Revolution Press, 2021.

[2] J. Humble and D. Farley, *Continuous Delivery: Reliable Software Releases through Build, Test, and Deployment Automation*. Boston, MA, USA: Addison-Wesley Professional, 2010.

[3] M. Kleppmann, *Designing Data-Intensive Applications: The Big Ideas Behind Reliable, Scalable, and Maintainable Systems*. Sebastopol, CA, USA: O'Reilly Media, 2017.

[4] S. Newman, *Building Microservices: Designing Fine-Grained Systems*, 2nd ed. Sebastopol, CA, USA: O'Reilly Media, 2021.

[5] A. Wiggins, "The Twelve-Factor App," Heroku. [Online]. Available: https://12factor.net/

[6] Docker Inc., "Docker Documentation — Best practices for writing Dockerfiles & Compose Specification." [Online]. Available: https://docs.docker.com/

[7] GitHub Inc., "GitHub Actions & GitHub Container Registry (GHCR) Documentation." [Online]. Available: https://docs.github.com/en/actions

[8] Aqua Security, "Trivy — Comprehensive and versatile security scanner Documentation." [Online]. Available: https://trivy.dev/

[9] F5 NGINX, "NGINX HTTP Load Balancing & Passive Health Checks Documentation." [Online]. Available: https://nginx.org/en/docs/http/ngx_http_upstream_module.html

[10] Locust Project, "Locust — An open source load testing tool Documentation." [Online]. Available: https://docs.locust.io/

---

# PHỤ LỤC

## Phụ lục A: Danh mục các tệp cấu hình và tập lệnh DevOps trọng yếu trong dự án

| Đường dẫn tệp | Nhóm chức năng | Mô tả ngắn gọn |
|---|---|---|
| `docker/Dockerfile` | Container hóa | Image `node:20-alpine` dùng chung 6 tiến trình, vá OS, gỡ `npm/yarn`, chạy `USER node`. |
| `.dockerignore` & `.gitattributes` | Tối ưu & Chuẩn hóa | Loại trừ `.env`/test/docs khỏi build context; ép chuẩn `LF` cho script/YAML. |
| `docker-compose.yml` | Vận hành cục bộ | Stack 6 container kết nối NeonDB, Upstash Redis và Aiven Kafka. |
| `docker-compose.test.yml` | Kiểm thử tự chứa | Stack độc lập kèm PostgreSQL 16, Redis 7, Kafka KRaft và `kafka-init`. |
| `docker-compose.ha.yml` | High Availability | Stack 9 container: Nginx LB + 3 replica `auth-*` (0.5 CPU) + 5 backend service. |
| `docker/nginx-lb.conf` | Cân bằng tải | Cấu hình Round-Robin, `max_fails=1 fail_timeout=5s`, `proxy_next_upstream`. |
| `.github/workflows/ci-cd.yml` | CI & CD Staging | Pipeline 5 giai đoạn: Build → Test & Security Scan → Push GHCR → Deploy Staging. |
| `.github/workflows/deploy-production.yml` | CD Production | Workflow duyệt tay (`workflow_dispatch`, xác nhận `DEPLOY`, `PROD_DEPLOYERS`). |
| `.gitlab-ci.yml` & `Jenkinsfile` | Đối chiếu đa nền tảng | Hai bản pipeline tương đương trên GitLab CI và Jenkins Declarative. |
| `deploy/setup-vm.sh` | Cấp phát hạ tầng | Cài Docker Engine/Compose, swap 2 GB, UFW (`22`, `80`, `8080`), thư mục deploy. |
| `deploy/remote-deploy.sh` | Điều phối triển khai | Chạy trên CI runner: SSH `ed25519`, đẩy cấu hình/secret, login/logout tạm GHCR. |
| `deploy/deploy.sh` | Triển khai & Rollback | Chạy trên VM: pull, up, kiểm tra 6/6 container `healthy`, tự động rollback khi lỗi. |
| `deploy/smoke-test.sh` | Kiểm chứng sau deploy | Kiểm tra `/api/health/live`, `/login.html` và `/api/health` từ Internet. |
| `scripts/autoscaler.js` | Auto-Scaling | Vòng lặp điều khiển co giãn 1 ↔ 3 replica theo CPU, RPS, inflight (Zero-Downtime). |
| `scripts/test-ha-failover.js` | Kiểm chứng HA | Kiểm thử tự động 4 pha: Round-Robin, Stateless, tắt nóng 2 replica, Auto-Recovery. |
| `loadtest/locustfile.py` | Kiểm thử chịu tải | 3 kịch bản Locust: `BrowseStudent`, `RaceStudent` (50 VU tranh 1 slot), `LoginBurstStudent`. |

## Phụ lục B: Nhóm tập lệnh vận hành và kiểm chứng nhanh (`npm scripts`)

```powershell
# 1. Chạy toàn bộ 66 unit test (6 nhóm)
npm run test:runtime ; npm run test:auth ; npm run test:evaluate
npm run test:reg ; npm run test:sync ; npm run test:scripts

# 2. Kiểm thử tích hợp, sập node và tính phân tán trên Docker tự chứa (73 test)
npm run test:docker:up
npm run test:docker:integration   # 13/13 PASS
npm run test:docker:crash         # 18/18 PASS
npm run test:docker:distributed   # 42/42 PASS
npm run test:docker:down

# 3. Dựng cụm HA, kiểm chứng Zero-Downtime Failover và Auto-Scaling
npm run ha:up
npm run test:ha                   # 4 pha kiểm chứng HA tự động
npm run ha:autoscale              # Bật bộ điều khiển tự động co giãn 1 <-> 3 replica

# 4. Kiểm thử chịu tải và tranh chấp slot với Locust
npm run loadtest:seed
npm run loadtest:race             # 50 VU tranh 1 slot lớp TEST01_L01
npm run loadtest:both             # Mở Locust Web UI chọn Browse / Race / LoginBurst
```
