# Architecture Diagram

Sơ đồ mô tả kiến trúc và các luồng chính của hệ thống đăng ký học phần phân tán theo mã nguồn hiện có. Đây là mô hình logic; cần đối chiếu cấu hình mạng, chứng chỉ và trạng thái migration trên môi trường triển khai thực tế.

## Application Architecture

<!-- mermaid-checked: no \n, no em-dash/en-dash, no {} in labels, subgraphs are id["label"], arrows are -->|"label"|, all subgraphs closed by end, ids unique -->
```mermaid
flowchart TD
    Browser["Trinh duyet"]
    Gateway["Auth Service / API Gateway"]

    subgraph ServiceLayer["Cac dich vu"]
        Registration["Registration Nodes<br/>CNTT, KT, CK"]
        Evaluate["Evaluate Service"]
        Publisher["Outbox Publisher"]
        Sync["Sync Service"]
    end

    subgraph DataLayer["Du lieu va ha tang"]
        FacultyDB[("PostgreSQL Node DBs")]
        SharedDB[("PostgreSQL Shared DB")]
        Redis[("Redis")]
        Kafka[("Kafka")]
    end

    Browser -->|"HTTP"| Gateway
    Gateway -->|"REST dang ky"| Registration
    Gateway -->|"REST tien quyet va diem"| Evaluate
    Gateway -->|"tai khoan va du lieu chung"| SharedDB
    Registration -->|"giao dich va outbox"| FacultyDB
    Registration -->|"cache, khoa, gioi han tai"| Redis
    FacultyDB -->|"su kien pending"| Publisher
    Publisher -->|"publish events"| Kafka
    Kafka -->|"su kien dang ky"| Sync
    Sync -->|"projection bat dong bo"| SharedDB
    Evaluate -->|"doc du lieu hoc tap"| SharedDB
    Evaluate -->|"doc danh sach lop"| FacultyDB
```

### Technology Stack Summary

| Layer | Technology | Version | Purpose |
|---|---|---|---|
| Web client | HTML, CSS, JavaScript | Plain frontend | Login, registration, schedule, and grade UI |
| Application | Node.js, Express | Node.js 18+ in project guide; Express 5.3 in Gateway/Evaluate and 4.19 in Registration/Sync manifests | HTTP APIs and microservices |
| Authentication | express-session, bcryptjs | 1.19, 3.0 | Login sessions and password hash verification |
| Relational storage | PostgreSQL on Neon | PostgreSQL provider version not specified | Shared data and three faculty-sharded databases |
| Cache and coordination | Redis client, Upstash Redis | redis client 4.7 | Slot counters, locks, read cache, and rate limiting |
| Event transport | KafkaJS, Aiven Kafka | KafkaJS 2.2 | Asynchronous event delivery from Node databases to Shared DB |
| Data access | node-postgres | pg 8.23 | PostgreSQL connection pools and SQL transactions |

Version values above come from project documentation and package manifests; they do not prove the exact versions deployed at runtime.

### Data Storage & External Services

Each faculty Registration service owns a separate Node PostgreSQL database for course registration. The Shared PostgreSQL database stores shared data and the registration read model. Redis is an optimization and coordination layer; PostgreSQL remains the final authority for seat and registration constraints. Kafka transports outbox events from the faculty Nodes to the Sync service, which updates the Shared DB asynchronously. Evaluate reads prerequisite and grade information from the databases. Neon, Upstash, and Aiven are configured as managed services through environment variables.

### Key Architectural Decisions

- Faculty registration data is sharded across three Node databases; shared data and the synchronized read model reside in the Shared DB.
- Registration writes use a database transaction and outbox; Kafka synchronization is asynchronous and idempotent.
- Redis accelerates reads and coordinates requests, while database constraints protect core correctness when Redis is unavailable.

## Component Relationships

<!-- mermaid-checked: no \n, no em-dash/en-dash, no {} in labels, subgraphs are id["label"], arrows are -->|"label"|, all subgraphs closed by end, ids unique -->
```mermaid
flowchart LR
    subgraph cClient["Nguoi dung"]
        cBrowser["Trinh duyet"]
    end
    subgraph cGatewayLayer["Gateway"]
        cAuth["Dang nhap, session, phan quyen"]
        cRouter["Tong hop va dinh tuyen"]
        cResilience["Rate limit, timeout, breaker"]
    end
    subgraph cServiceLayer["Dich vu nghiep vu"]
        cRegistration["Registration service"]
        cRules["Kiem tra tien quyet va diem"]
        cWorkers["Het han hold va doi soat slot"]
    end
    subgraph cDataLayer["Du lieu va dong bo"]
        cNodeDB[("PostgreSQL Node DBs")]
        cSharedDB[("PostgreSQL Shared DB")]
        cRedis[("Redis")]
        cPublisher["Outbox publisher"]
        cKafka[("Kafka")]
        cSync["Sync consumer va projection"]
    end

    cBrowser -->|"HTTP"| cAuth
    cAuth -->|"yeu cau da xac thuc"| cRouter
    cResilience -.->|"bao ve request"| cRouter
    cRouter -->|"dang ky theo khoa"| cRegistration
    cRouter -->|"kiem tra dieu kien"| cRules
    cRules -->|"doc diem va dieu kien"| cSharedDB
    cRules -->|"doc lop dang mo"| cNodeDB
    cRegistration -->|"transaction va outbox"| cNodeDB
    cRegistration -->|"slot, lock, cache"| cRedis
    cWorkers -->|"don hold va doi soat"| cNodeDB
    cWorkers -->|"cap nhat slot cache"| cRedis
    cNodeDB -->|"pending events"| cPublisher
    cPublisher -->|"publish"| cKafka
    cKafka -->|"consume"| cSync
    cSync -->|"dedupe va upsert"| cSharedDB
```

## Detailed Business Flows

Các sơ đồ dưới đây tách từng luồng để dễ đọc. Chúng mô tả luồng logic theo mã nguồn; chi tiết triển khai thực tế có thể phụ thuộc cấu hình môi trường.

### 1. Dang nhap

<!-- mermaid-checked: no \n, no em-dash/en-dash, no {} in labels, subgraphs are id["label"], arrows are -->|"label"|, all subgraphs closed by end, ids unique -->
```mermaid
flowchart TD
    lUser["Nguoi dung"]
    lLogin["POST login"]
    lValidate{"Du username va password"}
    lLookup["Tim tai khoan trong Shared DB"]
    lFound{"Tai khoan ton tai"}
    lLocked{"Tai khoan bi khoa"}
    lBcrypt["So sanh password voi bcrypt hash"]
    lMatch{"Mat khau dung"}
    lLastLogin["Cap nhat last_login"]
    lSession["Ghi user vao session"]
    lSuccess["Tra ket qua dang nhap"]
    lFail["Tra loi 400 hoac 401"]
    lDenied["Tra loi 403"]
    lError["Tra loi 500"]

    lUser -->|"gui thong tin"| lLogin
    lLogin --> lValidate
    lValidate -->|"khong"| lFail
    lValidate -->|"co"| lLookup
    lLookup --> lFound
    lFound -->|"khong"| lFail
    lFound -->|"co"| lLocked
    lLocked -->|"co"| lDenied
    lLocked -->|"khong"| lBcrypt
    lBcrypt --> lMatch
    lMatch -->|"khong"| lFail
    lMatch -->|"co"| lLastLogin
    lLastLogin --> lSession
    lSession --> lSuccess
    lLookup -.->|"loi DB"| lError
    lLastLogin -.->|"loi DB"| lError
```

### 2. Kiem tra truoc khi dang ky

<!-- mermaid-checked: no \n, no em-dash/en-dash, no {} in labels, subgraphs are id["label"], arrows are -->|"label"|, all subgraphs closed by end, ids unique -->
```mermaid
flowchart TD
    pRequest["Yeu cau dang ky"]
    pAuth["Gateway xac thuc session va vai tro"]
    pGuard["Rate limit, admission, khoa theo sinh vien"]
    pFull{"Redis bao lop da day"}
    pRead["Doc lop dang hoc tu ca 3 Node"]
    pNodes{"Ca 3 Node phan hoi"}
    pTarget["Tim Node va thong tin lop dich"]
    pExists{"Lop ton tai"}
    pPrereq["Evaluate kiem tra tien quyet va song hanh"]
    pEligible{"Du dieu kien"}
    pSchedule["So khop lich hoc voi cac lop hien co"]
    pOverlap{"Bi trung lich"}
    pRoute["Dinh tuyen sang Node cua khoa"]
    pReject["Dung va tra loi loi"]

    pRequest --> pAuth
    pAuth --> pGuard
    pGuard --> pFull
    pFull -->|"co"| pReject
    pFull -->|"khong hoac chua ro"| pRead
    pRead --> pNodes
    pNodes -->|"khong"| pReject
    pNodes -->|"co"| pTarget
    pTarget --> pExists
    pExists -->|"khong"| pReject
    pExists -->|"co"| pPrereq
    pPrereq --> pEligible
    pEligible -->|"khong"| pReject
    pEligible -->|"co"| pSchedule
    pSchedule --> pOverlap
    pOverlap -->|"co"| pReject
    pOverlap -->|"khong"| pRoute
```

### 3. Giu cho trong Node khoa

<!-- mermaid-checked: no \n, no em-dash/en-dash, no {} in labels, subgraphs are id["label"], arrows are -->|"label"|, all subgraphs closed by end, ids unique -->
```mermaid
flowchart TD
    rStart["Node nhan yeu cau register"]
    rRedis["Thu giu slot tren Redis"]
    rRedisFull{"Redis xac nhan het cho"}
    rLock["Khoa thao tac theo sinh vien"]
    rBegin["Bat dau transaction va khoa sinh vien trong DB"]
    rExpire["Huy hold cu da het han"]
    rClass["Kiem tra lop ton tai va dang mo"]
    rDuplicate{"Da co dang ky hieu luc hoac trung mon"}
    rReserveRedis["Neu can, thu giu slot Redis tu so lieu DB"]
    rRedisDecision{"Redis bao con cho"}
    rUpdate["Tru slot bang UPDATE co dieu kien"]
    rUpdated{"DB cap nhat duoc slot"}
    rInsert["Tao dang ky PENDING va han giu cho"]
    rOutbox["Ghi COURSE_HELD vao outbox"]
    rCommit["Commit transaction"]
    rResponse["Tra ket qua giu cho thanh cong"]
    rRollback["Rollback va hoan slot Redis neu da giu"]
    rRetry["Retry transaction khi deadlock hoac lock timeout"]
    rReject["Tra loi het cho, trung dang ky, lop dong hoac loi"]

    rStart --> rRedis
    rRedis --> rRedisFull
    rRedisFull -->|"co"| rReject
    rRedisFull -->|"khong hoac Redis loi"| rLock
    rLock --> rBegin
    rBegin --> rExpire
    rExpire --> rClass
    rClass -->|"khong ton tai hoac da dong"| rRollback
    rClass -->|"hop le"| rDuplicate
    rDuplicate -->|"co"| rRollback
    rDuplicate -->|"khong"| rReserveRedis
    rReserveRedis --> rRedisDecision
    rRedisDecision -->|"khong"| rRollback
    rRedisDecision -->|"co hoac Redis loi"| rUpdate
    rUpdate --> rUpdated
    rUpdated -->|"khong"| rRollback
    rUpdated -->|"co"| rInsert
    rInsert --> rOutbox
    rOutbox --> rCommit
    rCommit --> rResponse
    rRollback --> rReject
    rBegin -.->|"deadlock hoac serialization"| rRetry
    rRetry --> rBegin
```

### 4. Xac nhan, huy va het han giu cho

<!-- mermaid-checked: no \n, no em-dash/en-dash, no {} in labels, subgraphs are id["label"], arrows are -->|"label"|, all subgraphs closed by end, ids unique -->
```mermaid
flowchart TD
    hAction{"Loai thao tac"}
    hConfirm["Gateway doc hold tu ca 3 Node"]
    hAll{"Ca 3 Node phan hoi"}
    hCheck["Gateway kiem tra lai tien quyet"]
    hBatch["Gui confirm batch den tung Node co hold"]
    hTxn["Node khoa sinh vien va bat dau transaction"]
    hExpire["Don hold het han trong transaction"]
    hCAS["Chuyen PENDING sang CONFIRMED neu con han"]
    hRegEvent["Ghi COURSE_REGISTERED vao outbox"]
    hCancel["Gateway dinh tuyen cancel den Node cua lop"]
    hCancelTxn["Node khoa lop va dang ky trong transaction"]
    hCancelled["Chuyen dang ky sang CANCELLED va hoan slot DB"]
    hCancelEvent["Ghi COURSE_CANCELLED vao outbox"]
    hCommit["Commit thay doi"]
    hExpiryWorker["Job nen quet cac hold het han"]
    hExpireTxn["Khoa sinh vien va huy hold het han"]
    hRelease["Sau commit: hoan slot Redis va xoa cache"]
    hShared["Cap nhat Shared DB truc tiep hoac qua Kafka"]
    hResult["Tra ket qua; co the la xac nhan mot phan"]
    hError["Tra loi Node khong san sang hoac giao dich that bai"]

    hAction -->|"xac nhan"| hConfirm
    hConfirm --> hAll
    hAll -->|"khong"| hError
    hAll -->|"co"| hCheck
    hCheck -->|"khong du dieu kien"| hError
    hCheck -->|"du dieu kien"| hBatch
    hBatch --> hTxn
    hTxn --> hExpire
    hExpire --> hCAS
    hCAS -->|"da xac nhan"| hRegEvent
    hRegEvent --> hCommit
    hCAS -->|"hold het han"| hCommit
    hCommit --> hRelease
    hRelease --> hShared
    hShared --> hResult

    hAction -->|"huy"| hCancel
    hCancel --> hCancelTxn
    hCancelTxn --> hCancelled
    hCancelled --> hCancelEvent
    hCancelEvent --> hCommit

    hAction -->|"tu dong het han"| hExpiryWorker
    hExpiryWorker --> hExpireTxn
    hExpireTxn --> hRelease
```

### 5. Dong bo su kien qua Kafka

<!-- mermaid-checked: no \n, no em-dash/en-dash, no {} in labels, subgraphs are id["label"], arrows are -->|"label"|, all subgraphs closed by end, ids unique -->
```mermaid
flowchart TD
    kOutbox["Outbox PENDING trong Node DB"]
    kLock["Publisher lay batch bang SKIP LOCKED"]
    kPublish["Publish su kien len topic Kafka"]
    kPublished{"Kafka nhan thanh cong"}
    kMark["Danh dau outbox SENT va commit"]
    kRetry["Rollback; outbox van PENDING, thu lai sau"]
    kKafka[("Kafka topic")]
    kConsume["Sync consumer doc message"]
    kParse{"Message hop le"}
    kInvalid["Ghi log va commit message khong hop le"]
    kTxn["Bat dau transaction Shared DB"]
    kDedupe{"Event da duoc xu ly"}
    kProjection["Dedupe va upsert read model"]
    kDbCommit["Commit DB roi moi commit Kafka offset"]
    kDbError["Retry xu ly; khong commit offset"]
    kRestart["Consumer restart va doc lai message"]

    kOutbox --> kLock
    kLock --> kPublish
    kPublish --> kPublished
    kPublished -->|"co"| kMark
    kPublished -->|"co"| kKafka
    kPublished -->|"khong"| kRetry
    kRetry --> kOutbox
    kKafka --> kConsume
    kConsume --> kParse
    kParse -->|"khong"| kInvalid
    kParse -->|"co"| kTxn
    kTxn --> kDedupe
    kDedupe -->|"co"| kDbCommit
    kDedupe -->|"khong"| kProjection
    kProjection --> kDbCommit
    kTxn -.->|"loi tam thoi"| kDbError
    kDbError --> kRestart
    kRestart --> kConsume
```

### 6. Cham diem

<!-- mermaid-checked: no \n, no em-dash/en-dash, no {} in labels, subgraphs are id["label"], arrows are -->|"label"|, all subgraphs closed by end, ids unique -->
```mermaid
flowchart TD
    gRequest["Giang vien gui ma sinh vien, ma lop, diem"]
    gAuth["Gateway xac thuc session va role giang vien"]
    gEvaluate["Evaluate Service nhan yeu cau"]
    gValidate{"Diem tu 0 den 10, toi da mot chu so thap phan"}
    gSearch["Tim dang ky CONFIRMED tren ba Node DB"]
    gFound{"Tim thay dung mot dang ky"}
    gPrereq{"Mon hoc la tien quyet cua mon khac"}
    gStatus["Xep loai DAT neu diem tu 4, nguoc lai KHONG_DAT"]
    gSave["Upsert ket qua vao Shared DB"]
    gSuccess["Tra ket qua da luu"]
    gReject["Tra loi du lieu khong hop le hoac khong du dieu kien"]
    gError["Tra loi loi he thong"]

    gRequest --> gAuth
    gAuth -->|"hop le"| gEvaluate
    gAuth -->|"khong hop le"| gReject
    gEvaluate --> gValidate
    gValidate -->|"khong"| gReject
    gValidate -->|"co"| gSearch
    gSearch --> gFound
    gFound -->|"khong hoac bi trung"| gReject
    gFound -->|"dung mot"| gPrereq
    gPrereq -->|"khong"| gReject
    gPrereq -->|"co"| gStatus
    gStatus --> gSave
    gSave --> gSuccess
    gSearch -.->|"loi DB"| gError
    gSave -.->|"loi DB"| gError
```

### Component Inventory

| Component | Layer | Type | Responsibility |
|---|---|---|---|
| Web client | Presentation | Static frontend | Sends login, registration, schedule, and grade requests |
| Auth and API routes | Presentation | Express routes | Exposes authentication and Gateway APIs |
| Session and role checks | Security | Middleware and session | Maintains logged-in user context and checks roles |
| Gateway registration flow | Orchestration | API aggregation and routing | Collects classes, checks eligibility, selects faculty Node, and coordinates writes |
| Node client | Resilience | Internal HTTP client | Applies upstream timeout, circuit breaker, and bulkhead |
| Rate and admission guards | Resilience | Middleware | Limits write frequency and sheds excess concurrent load |
| Registration routes | Presentation | Express routes | Exposes internal registration APIs on each faculty Node |
| Registration controller | Business logic | Controller | Handles hold, confirm, cancel, class, and student registration operations |
| Student locks and transaction retry | Consistency | Database and Redis coordination | Serializes student operations and retries transient database conflicts |
| Prerequisite service | Business logic | Domain service | Evaluates passed prerequisites and concurrent-course conditions |
| Grade service | Business logic | Domain service | Reads rosters and saves grades |
| Hold expiry worker | Background processing | Scheduled worker | Cancels expired pending holds and releases seats |
| Faculty Node databases | Data access | PostgreSQL databases | Store faculty-owned course and registration data plus outbox events |
| Shared database | Data access | PostgreSQL database | Stores shared data and the synchronized registration projection |
| Redis | Infrastructure | Cache and coordination store | Supports rate limits, locks, slot counters, and short-lived read cache |
| Transactional outbox | Messaging | Database pattern | Records events in the same transaction as registration changes |
| Outbox publisher | Messaging | Background worker | Publishes pending events to Kafka and retries failures |
| Kafka topics | Messaging | Event broker | Carries events from faculty Nodes to the Sync service |
| Sync consumer | Messaging | Kafka consumer | Retries processing and commits offsets after successful database work |
| Registration projection and dedupe | Data projection | Consumer service | Deduplicates events and applies newer events to the Shared DB |
| Read cache and slot reconciler | Performance | Cache service and worker | Caches reads and periodically reconciles Redis seat counters with PostgreSQL |
