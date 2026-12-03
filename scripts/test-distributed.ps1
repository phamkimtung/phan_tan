# scripts/test-distributed.ps1
# ============================================================
# Chứng minh các tính chất PHÂN TÁN của hệ thống:
#   1. Phân mảnh dữ liệu: mỗi Node có DB riêng, chỉ chứa khoa của mình
#   2. Gateway tổng hợp dữ liệu từ 3 Node (aggregator)
#   3. Giao tiếp nội bộ qua Docker network; chỉ Gateway publish port
#   4. Node ghi DB cục bộ + Outbox, Kafka vận chuyển bất đồng bộ
#   5. Eventual consistency: Shared DB cập nhật sau khi Sync consume
#   6. Idempotency: mỗi event chỉ xử lý 1 lần (processed_event)
#   7. Partial availability: mất 1 Node vẫn đọc được dữ liệu còn lại
#   8. Fail-closed: mất Node/Evaluate thì từ chối ghi, không ghi sai
#   9. Circuit breaker: Node sập bị đánh dấu degraded, tự đóng khi hồi phục
#  10. Kafka topic nhiều partition + consumer group của Sync
#
# Cách dùng:
#   docker compose -f docker-compose.test.yml up --build -d
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts/test-distributed.ps1
# ============================================================

$ErrorActionPreference = "Continue"
$BASE = if ($env:TEST_GATEWAY_URL) { $env:TEST_GATEWAY_URL } else { "http://localhost:13000" }
$PG = "lw-test-pg"
$pass = 0
$fail = 0
$total = 0

function Write-Header($msg) {
    Write-Host ""
    Write-Host ("=" * 68) -ForegroundColor Cyan
    Write-Host " $msg" -ForegroundColor Cyan
    Write-Host ("=" * 68) -ForegroundColor Cyan
}

function Write-Step($msg) {
    Write-Host "  >> $msg" -ForegroundColor Yellow
}

function Assert-True {
    param([string]$Name, [bool]$Condition, [string]$Detail = "")
    $script:total++
    if ($Condition) {
        Write-Host "  PASS $Name" -ForegroundColor Green
        $script:pass++
    } else {
        Write-Host "  FAIL $Name $Detail" -ForegroundColor Red
        $script:fail++
    }
}

function Psql {
    param([string]$Db, [string]$Sql)
    $out = docker exec $PG psql -U testuser -d $Db -tAc $Sql 2>$null
    return (($out | Out-String).Trim())
}

function Get-JsonResponse {
    param([string]$Url, [hashtable]$Headers = @{}, $Session = $null)
    try {
        $params = @{
            Uri = $Url
            UseBasicParsing = $true
            TimeoutSec = 15
        }
        if ($Headers.Count -gt 0) { $params.Headers = $Headers }
        if ($Session) { $params.WebSession = $Session }
        $resp = Invoke-WebRequest @params -ErrorAction Stop
        return @{
            Status = [int]$resp.StatusCode
            Body = ($resp.Content | ConvertFrom-Json -ErrorAction SilentlyContinue)
            Headers = $resp.Headers
            Raw = $resp.Content
        }
    } catch {
        $status = 0; $raw = ""; $respHeaders = $null
        if ($_.Exception.Response) {
            $status = [int]$_.Exception.Response.StatusCode
            $respHeaders = $_.Exception.Response.Headers
            try {
                $reader = [System.IO.StreamReader]::new($_.Exception.Response.GetResponseStream())
                $raw = $reader.ReadToEnd()
            } catch {}
        }
        return @{
            Status = $status
            Body = ($raw | ConvertFrom-Json -ErrorAction SilentlyContinue)
            Headers = $respHeaders
            Raw = $raw
            Error = $_.Exception.Message
        }
    }
}

function Post-Json {
    param([string]$Url, [string]$Body, $Session, [hashtable]$Headers = @{})
    try {
        $params = @{
            Uri = $Url; Method = "POST"; Body = $Body
            ContentType = "application/json"; UseBasicParsing = $true
            TimeoutSec = 20
        }
        if ($Session) { $params.WebSession = $Session }
        if ($Headers.Count -gt 0) { $params.Headers = $Headers }
        $resp = Invoke-WebRequest @params -ErrorAction Stop
        return @{
            Status = [int]$resp.StatusCode
            Body = ($resp.Content | ConvertFrom-Json -ErrorAction SilentlyContinue)
            Raw = $resp.Content
        }
    } catch {
        $status = 0; $raw = ""
        if ($_.Exception.Response) {
            $status = [int]$_.Exception.Response.StatusCode
            try {
                $reader = [System.IO.StreamReader]::new($_.Exception.Response.GetResponseStream())
                $raw = $reader.ReadToEnd()
            } catch {}
        }
        return @{
            Status = $status
            Body = ($raw | ConvertFrom-Json -ErrorAction SilentlyContinue)
            Raw = $raw
        }
    }
}

function Wait-Condition {
    param([scriptblock]$Check, [int]$TimeoutSec = 30, [int]$IntervalMs = 500)
    $deadline = (Get-Date).AddSeconds($TimeoutSec)
    while ((Get-Date) -lt $deadline) {
        try {
            if (& $Check) { return $true }
        } catch {}
        Start-Sleep -Milliseconds $IntervalMs
    }
    return $false
}

function Wait-ContainerHealthy {
    param([string]$Name, [int]$TimeoutSec = 60)
    return Wait-Condition {
        $state = (docker inspect -f '{{.State.Health.Status}}' $Name 2>$null | Out-String).Trim()
        return ($state -eq 'healthy')
    } $TimeoutSec 1000
}

# ============================================================
# 0. Chuẩn bị
# ============================================================
Write-Header "0. CHUAN BI STACK"
foreach ($c in @('lw-test-pg', 'lw-test-auth', 'lw-test-evaluate', 'lw-test-node-cntt', 'lw-test-node-kt', 'lw-test-node-ck', 'lw-test-sync')) {
    docker start $c 2>&1 | Out-Null
}
$ready = Wait-Condition {
    try {
        $r = Invoke-WebRequest -Uri "$BASE/api/health/live" -UseBasicParsing -TimeoutSec 3 -ErrorAction Stop
        return ($r.StatusCode -eq 200)
    } catch { return $false }
} 90 1000
Assert-True "Gateway san sang" $ready
if (-not $ready) {
    Write-Host "  Stack chua san sang, dung test!" -ForegroundColor Red
    exit 1
}

$session = New-Object Microsoft.PowerShell.Commands.WebRequestSession
$login = Post-Json "$BASE/api/auth/login" '{"username":"sv002","password":"123456"}' $session
$token = ""
if ($login.Body.token) { $token = $login.Body.token }
$authHeaders = @{}
if ($token) { $authHeaders["Authorization"] = "Bearer $token" }
Assert-True "Dang nhap sv002 (KT)" ($login.Status -eq 200)

# Dọn trạng thái đăng ký cũ để test async sạch
Post-Json "$BASE/api/registration/cancel" '{"ma_lop":"LHP_KT_01"}' $session $authHeaders | Out-Null
Start-Sleep 2

# ============================================================
# 1. PHÂN MẢNH DỮ LIỆU (DATA PARTITIONING)
# ============================================================
Write-Header "1. PHAN MANH: MOI NODE MOT DB RIENG"

$nodes = @(
    @{ Name = 'CNTT'; Db = 'node_cntt'; Port = 3001 },
    @{ Name = 'KT';   Db = 'node_kt';   Port = 3002 },
    @{ Name = 'CK';   Db = 'node_ck';   Port = 3003 }
)

foreach ($n in $nodes) {
    $dbName = Psql $n.Db "SELECT current_database();"
    $faculties = Psql $n.Db "SELECT string_agg(DISTINCT ma_khoa, ',') FROM lop_hoc_phan;"
    $foreign = Psql $n.Db "SELECT COUNT(*) FROM lop_hoc_phan WHERE ma_khoa <> '$($n.Name)';"

    Assert-True "$($n.Db): dung database rieng ($dbName)" ($dbName -eq $n.Db)
    Assert-True "$($n.Db): chi chua lop khoa $($n.Name)" ($faculties -eq $n.Name)
    Assert-True "$($n.Db): khong co lop khoa khac" ($foreign -eq '0')

    $health = docker exec "lw-test-node-$($n.Name.ToLower())" wget -qO- "http://127.0.0.1:$($n.Port)/health" 2>$null | Out-String
    Assert-True "Node $($n.Name): health rieng qua port $($n.Port)" ($health -match '"ok"|status')
}

# ============================================================
# 2. GATEWAY TỔNG HỢP DỮ LIỆU 3 NODE
# ============================================================
Write-Header "2. AGGREGATOR: GATEWAY GOP DU LIEU 3 NODE"

$all = Get-JsonResponse "$BASE/api/registration/classes" -Headers $authHeaders
$classIds = @($all.Body | ForEach-Object { $_.ma_lop })
Assert-True "GET /classes: status 200" ($all.Status -eq 200) "status=$($all.Status)"
Assert-True "Gateway tra lop tu ca 3 node" ($classIds -contains 'LHP_CNTT_01' -and $classIds -contains 'LHP_KT_01' -and $classIds -contains 'LHP_CK_01')
Assert-True "Tong so lop >= 3" ($classIds.Count -ge 3) "count=$($classIds.Count)"

$ktOnly = Get-JsonResponse "$BASE/api/registration/classes?ma_khoa=KT" -Headers $authHeaders
$ktIds = @($ktOnly.Body | ForEach-Object { $_.ma_lop })
$ktWrong = @($ktIds | Where-Object { $_ -notmatch '^LHP_KT' })
Assert-True "Loc ?ma_khoa=KT chi tra lop KT" ($ktOnly.Status -eq 200 -and $ktWrong.Count -eq 0)

# ============================================================
# 3. GIAO TIẾP NỘI BỘ / CÔ LẬP PORT
# ============================================================
Write-Header "3. GIAO TIEP NOI BO QUA DOCKER NETWORK"

$internal = docker exec lw-test-auth wget -qO- http://node-kt:3002/health 2>$null | Out-String
Assert-True "Auth goi duoc node-kt qua DNS noi bo" ($internal -match '"ok"|status')

$evalPorts = docker port lw-test-evaluate 2>$null | Out-String
Assert-True "Evaluate khong publish port ra host" ([string]::IsNullOrWhiteSpace($evalPorts))

# ============================================================
# 4. GHI CỤC BỘ + OUTBOX, KAFKA BẤT ĐỒNG BỘ
# ============================================================
Write-Header "4. ASYNC: NODE GHI DB + OUTBOX, SYNC TAT"

Write-Step "docker stop lw-test-sync"
docker stop lw-test-sync 2>&1 | Out-Null
Start-Sleep 2

$baseline = Psql 'shared_db' "SELECT COALESCE(trang_thai,'') || '|' || COALESCE(last_event_id::text,'') FROM dang_ky_hoc_phan WHERE ma_sv='SV002' AND ma_lhp='LHP_KT_01';"
Write-Host "  INFO  Shared DB truoc khi dang ky: [$baseline]" -ForegroundColor Gray

$reg = Post-Json "$BASE/api/registration/register" '{"ma_lop":"LHP_KT_01"}' $session $authHeaders
$regDetail = "status=$($reg.Status)"
if ($reg.Body.code) { $regDetail += " code=$($reg.Body.code)" }
Assert-True "Dang ky van thanh cong khi Sync tat" ($reg.Status -eq 200) $regDetail

$nodeStatus = Psql 'node_kt' "SELECT trang_thai FROM dang_ky_hoc_phan WHERE ma_sv='SV002' AND ma_lop='LHP_KT_01';"
Assert-True "Node KT da ghi DB cuc bo (PENDING)" ($nodeStatus -eq 'PENDING') "status=$nodeStatus"

$outboxSent = Wait-Condition {
    $c = Psql 'node_kt' "SELECT COUNT(*) FROM outbox_event WHERE payload->>'ma_sv'='SV002' AND payload->>'ma_lop'='LHP_KT_01' AND event_type='COURSE_HELD' AND trang_thai='SENT';"
    return ($c -ne '' -and [int]$c -ge 1)
} 20
Assert-True "Outbox da publish COURSE_HELD len Kafka (SENT)" $outboxSent

$eventId = Psql 'node_kt' "SELECT MAX(id) FROM outbox_event WHERE payload->>'ma_sv'='SV002' AND payload->>'ma_lop'='LHP_KT_01' AND event_type='COURSE_HELD';"
Write-Host "  INFO  Event id cua lan dang ky: $eventId" -ForegroundColor Gray

Start-Sleep 2
$sharedDown = Psql 'shared_db' "SELECT COALESCE(trang_thai,'') || '|' || COALESCE(last_event_id::text,'') FROM dang_ky_hoc_phan WHERE ma_sv='SV002' AND ma_lhp='LHP_KT_01';"
Assert-True "Shared DB CHUA cap nhat khi Sync tat (eventual consistency)" ($sharedDown -eq $baseline) "shared=[$sharedDown] baseline=[$baseline]"

# ============================================================
# 5. SYNC CONSUME -> SHARED DB (EVENTUAL CONSISTENCY)
# ============================================================
Write-Header "5. SYNC CONSUME KAFKA -> SHARED DB"

Write-Step "docker start lw-test-sync"
$sw = [System.Diagnostics.Stopwatch]::StartNew()
docker start lw-test-sync 2>&1 | Out-Null

$applied = Wait-Condition {
    $r = Psql 'shared_db' "SELECT trang_thai || '|' || last_event_id::text FROM dang_ky_hoc_phan WHERE ma_sv='SV002' AND ma_lhp='LHP_KT_01';"
    return ($r -eq "PENDING|$eventId")
} 45
$sw.Stop()

Assert-True "Sync da ap dung event vao Shared DB" $applied
Assert-True "Do tre dong bo duoi 45s" ($sw.Elapsed.TotalSeconds -lt 45) "elapsed=$([math]::Round($sw.Elapsed.TotalSeconds,1))s"
Write-Host "  INFO  Do tre tu bat Sync den khi Shared DB cap nhat: $($sw.ElapsedMilliseconds) ms" -ForegroundColor Gray

$sharedFinal = Psql 'shared_db' "SELECT trang_thai || '|' || COALESCE(source_node,'') || '|' || COALESCE(last_event_id::text,'') FROM dang_ky_hoc_phan WHERE ma_sv='SV002' AND ma_lhp='LHP_KT_01';"
Assert-True "Shared DB dung trang thai + source_node + event id" ($sharedFinal -eq "PENDING|KT|$eventId") "value=[$sharedFinal]"

# ============================================================
# 6. IDEMPOTENCY / DEDUPE
# ============================================================
Write-Header "6. IDEMPOTENCY: MOI EVENT CHI XU LY 1 LAN"

$processed = Psql 'shared_db' "SELECT COUNT(*) FROM processed_event WHERE nguon_node='KT' AND event_id=$eventId AND consumer='shared-db-sync';"
Assert-True "processed_event co dung 1 ban ghi cho event $eventId" ($processed -eq '1') "count=$processed"

$rowCount = Psql 'shared_db' "SELECT COUNT(*) FROM dang_ky_hoc_phan WHERE ma_sv='SV002' AND ma_lhp='LHP_KT_01';"
Assert-True "Shared DB chi co 1 dong projection (khong nhan doi)" ($rowCount -eq '1') "count=$rowCount"

# Dọn đăng ký trước khi test lỗi
Post-Json "$BASE/api/registration/cancel" '{"ma_lop":"LHP_KT_01"}' $session $authHeaders | Out-Null
Start-Sleep 2

# ============================================================
# 7. PARTIAL AVAILABILITY + FAIL-CLOSED
# ============================================================
Write-Header "7. MAT 1 NODE: PARTIAL READ + FAIL-CLOSED WRITE"

Write-Step "docker stop lw-test-node-kt"
docker stop lw-test-node-kt 2>&1 | Out-Null
Start-Sleep 3

$partial = $null
for ($i = 0; $i -lt 3; $i++) {
    $partial = Get-JsonResponse "$BASE/api/registration/classes" -Headers $authHeaders
    Start-Sleep 1
}
$degHeader = ""
if ($partial.Headers -and $partial.Headers['X-Degraded-Nodes']) {
    $degHeader = ($partial.Headers['X-Degraded-Nodes'] -join ',')
}
Assert-True "Doc lop khi KT sap: status 200 (partial)" ($partial.Status -eq 200) "status=$($partial.Status)"
Assert-True "Van co du lieu CNTT + CK" ($partial.Raw -match 'LHP_CNTT' -and $partial.Raw -match 'LHP_CK')
Assert-True "Header X-Degraded-Nodes bao KT" ($degHeader -match 'KT') "header=[$degHeader]"

$ktHealth = Get-JsonResponse "$BASE/api/registration/classes?ma_khoa=KT" -Headers $authHeaders
Assert-True "Loc KT khi KT sap: 503 hoac rong" ($ktHealth.Status -eq 503 -or ($ktHealth.Status -eq 200 -and $ktHealth.Raw -match '^\s*\[\s*\]\s*$'))

$degradedSeen = Wait-Condition {
    $h = Get-JsonResponse "$BASE/api/health"
    return ($h.Body.degraded -eq $true -or $h.Raw -match '"degraded"\s*:\s*true')
} 15
Assert-True "Health bao degraded khi KT sap" $degradedSeen

$blocked = Post-Json "$BASE/api/registration/register" '{"ma_lop":"LHP_CNTT_02"}' $session $authHeaders
$blockedDetail = "status=$($blocked.Status)"
if ($blocked.Body.code) { $blockedDetail += " code=$($blocked.Body.code)" }
Assert-True "Ghi bi chan (fail-closed) khi thieu KT" ($blocked.Status -eq 503) $blockedDetail

Write-Step "docker start lw-test-node-kt"
docker start lw-test-node-kt 2>&1 | Out-Null
$ktBack = Wait-ContainerHealthy "lw-test-node-kt" 60
Assert-True "Node KT hoi phuc healthy" $ktBack

$recovered = Wait-Condition {
    $h = Get-JsonResponse "$BASE/api/health"
    return ($h.Body.degraded -eq $false -or $h.Raw -match '"degraded"\s*:\s*false')
} 25
Assert-True "Breaker dong lai, health het degraded" $recovered

# ============================================================
# 8. CÔ LẬP EVALUATE SERVICE
# ============================================================
Write-Header "8. EVALUATE SAP: DOC VAN OK, GHI BI CHAN"

Write-Step "docker stop lw-test-evaluate"
docker stop lw-test-evaluate 2>&1 | Out-Null
Start-Sleep 3

$classesNoEval = Get-JsonResponse "$BASE/api/registration/classes" -Headers $authHeaders
Assert-True "Xem lop van hoat dong khi Evaluate sap" ($classesNoEval.Status -eq 200) "status=$($classesNoEval.Status)"

$evalBlocked = Post-Json "$BASE/api/registration/register" '{"ma_lop":"LHP_KT_01"}' $session $authHeaders
$evalDetail = "status=$($evalBlocked.Status)"
if ($evalBlocked.Body.code) { $evalDetail += " code=$($evalBlocked.Body.code)" }
# Evaluate chet co the tra 503 (circuit mo) hoac 504 (timeout) - dieu quan trong la
# KHONG duoc ghi vao DB (fail-closed), nen chi can status >= 500.
Assert-True "Dang ky bi chan khi Evaluate sap (5xx)" ($evalBlocked.Status -ge 500) $evalDetail

Write-Step "docker start lw-test-evaluate"
docker start lw-test-evaluate 2>&1 | Out-Null
$evalBack = Wait-ContainerHealthy "lw-test-evaluate" 90
Assert-True "Evaluate hoi phuc healthy" $evalBack

# ============================================================
# 9. KAFKA: NHIỀU PARTITION + CONSUMER GROUP
# ============================================================
Write-Header "9. KAFKA: PARTITION + CONSUMER GROUP"

$desc = docker exec lw-test-kafka /opt/kafka/bin/kafka-topics.sh `
    --bootstrap-server localhost:9092 --describe --topic node-kt-events 2>&1 | Out-String
Assert-True "Topic node-kt-events co 3 partition" ($desc -match 'PartitionCount:\s*3') $desc.Trim()

$cg = docker exec lw-test-kafka /opt/kafka/bin/kafka-consumer-groups.sh `
    --bootstrap-server localhost:9092 --describe --group shared-db-registration-sync 2>&1 | Out-String
Assert-True "Consumer group shared-db-registration-sync dang hoat dong" ($cg -match 'node-kt-events|node-cntt-events') $cg.Trim()

# ============================================================
# 10. DỌN DẸP
# ============================================================
Write-Header "10. DON DEP"

foreach ($c in @('lw-test-sync', 'lw-test-node-cntt', 'lw-test-node-kt', 'lw-test-node-ck', 'lw-test-evaluate', 'lw-test-auth')) {
    docker start $c 2>&1 | Out-Null
}
Start-Sleep 3
Post-Json "$BASE/api/registration/cancel" '{"ma_lop":"LHP_KT_01"}' $session $authHeaders | Out-Null
Start-Sleep 2
$finalShared = Psql 'shared_db' "SELECT trang_thai FROM dang_ky_hoc_phan WHERE ma_sv='SV002' AND ma_lhp='LHP_KT_01';"
Write-Host "  INFO  Trang thai cuoi cua SV002/LHP_KT_01: $finalShared" -ForegroundColor Gray

# ============================================================
# KẾT QUẢ
# ============================================================
Write-Host ""
Write-Host ("=" * 68) -ForegroundColor Cyan
Write-Host " KET QUA TEST TINH PHAN TAN" -ForegroundColor Cyan
Write-Host ("=" * 68) -ForegroundColor Cyan
Write-Host " Tong so test : $total"
Write-Host " PASS          : $pass" -ForegroundColor Green
Write-Host " FAIL          : $fail" -ForegroundColor $(if ($fail -eq 0) { "Green" } else { "Red" })
Write-Host ""

if ($fail -gt 0) {
    Write-Host " CO $fail TEST THAT BAI!" -ForegroundColor Red
    exit 1
} else {
    Write-Host " TAT CA TEST PASS - HE THONG THE HIEN DUNG TINH CHAT PHAN TAN!" -ForegroundColor Green
    exit 0
}
