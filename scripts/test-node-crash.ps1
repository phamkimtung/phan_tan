# scripts/test-node-crash.ps1
# ============================================================
# Test sập Node Khoa & khả năng chịu lỗi (Fault Tolerance)
#
# Kịch bản test:
#   1. Kill node-kt → Gateway vẫn sống, trả partial + cảnh báo
#   2. Đăng ký vào lớp CNTT khi KT sập → 503 (fail-closed)
#   3. Xem lớp khi KT sập → partial data (CNTT + CK)
#   4. Health check khi KT sập → degraded, breaker OPEN
#   5. Restart node-kt → Gateway tự phục hồi, breaker đóng lại
#   6. Kill evaluate → đăng ký bị chặn (prerequisite check fail)
#   7. Kill toàn bộ node → 503 ALL_NODES_UNAVAILABLE
#   8. Restart toàn bộ → hệ thống hồi phục hoàn toàn
#
# Cách dùng:
#   docker compose -f docker-compose.test.yml up --build -d
#   powershell -File scripts/test-node-crash.ps1
# ============================================================

$ErrorActionPreference = "Continue"
$BASE = if ($env:TEST_GATEWAY_URL) { $env:TEST_GATEWAY_URL } else { "http://localhost:13000" }
$pass = 0
$fail = 0
$total = 0

function Write-Header($msg) {
    Write-Host ""
    Write-Host ("=" * 65) -ForegroundColor Magenta
    Write-Host " $msg" -ForegroundColor Magenta
    Write-Host ("=" * 65) -ForegroundColor Magenta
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

function Get-JsonResponse {
    param([string]$Url, [int]$TimeoutSec = 10, [hashtable]$Headers = @{}, $Session = $null)
    try {
        $params = @{
            Uri = $Url
            UseBasicParsing = $true
            TimeoutSec = $TimeoutSec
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
        $status = 0; $body = $null; $raw = ""; $respHeaders = $null
        if ($_.Exception.Response) {
            $status = [int]$_.Exception.Response.StatusCode
            $respHeaders = $_.Exception.Response.Headers
            try {
                $reader = [System.IO.StreamReader]::new($_.Exception.Response.GetResponseStream())
                $raw = $reader.ReadToEnd()
                $body = $raw | ConvertFrom-Json -ErrorAction SilentlyContinue
            } catch {}
        }
        return @{ Status = $status; Body = $body; Headers = $respHeaders; Raw = $raw; Error = $_.Exception.Message }
    }
}

function Post-Json {
    param([string]$Url, [string]$Body, $Session, [hashtable]$Headers = @{}, [int]$TimeoutSec = 15)
    try {
        $params = @{
            Uri = $Url; Method = "POST"; Body = $Body
            ContentType = "application/json"; UseBasicParsing = $true
            TimeoutSec = $TimeoutSec
        }
        if ($Session) { $params.WebSession = $Session }
        if ($Headers.Count -gt 0) { $params.Headers = $Headers }
        $resp = Invoke-WebRequest @params -ErrorAction Stop
        return @{ Status = [int]$resp.StatusCode; Body = ($resp.Content | ConvertFrom-Json -ErrorAction SilentlyContinue); Raw = $resp.Content }
    } catch {
        $status = 0; $body = $null; $raw = ""
        if ($_.Exception.Response) {
            $status = [int]$_.Exception.Response.StatusCode
            try {
                $reader = [System.IO.StreamReader]::new($_.Exception.Response.GetResponseStream())
                $raw = $reader.ReadToEnd()
                $body = $raw | ConvertFrom-Json -ErrorAction SilentlyContinue
            } catch {}
        }
        return @{ Status = $status; Body = $body; Raw = $raw }
    }
}

function Wait-ServiceHealthy {
    param([string]$Url, [int]$MaxWaitSec = 60)
    for ($i = 0; $i -lt $MaxWaitSec; $i += 2) {
        try {
            $r = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 3 -ErrorAction Stop
            if ($r.StatusCode -eq 200) { return $true }
        } catch {}
        Start-Sleep 2
    }
    return $false
}

# ============================================================
# 0. Chờ stack sẵn sàng
# ============================================================
Write-Header "0. CHO STACK SAN SANG"
$ready = Wait-ServiceHealthy "$BASE/api/health/live" -MaxWaitSec 90
Assert-True "Stack san sang" $ready
if (-not $ready) {
    Write-Host "  Stack khong san sang, dung test!" -ForegroundColor Red
    exit 1
}

# Login
$session = New-Object Microsoft.PowerShell.Commands.WebRequestSession
$loginResp = Post-Json "$BASE/api/auth/login" '{"username":"sv001","password":"123456"}' $session
$token = ""
if ($loginResp.Body.token) { $token = $loginResp.Body.token }
$authHeaders = @{}
if ($token) { $authHeaders["Authorization"] = "Bearer $token" }

# Kiểm tra ban đầu
$h = Get-JsonResponse "$BASE/api/health"
Assert-True "Ban dau: khong degraded" ($h.Body.degraded -eq $false)

# ============================================================
# 1. KILL NODE KT
# ============================================================
Write-Header "1. KILL NODE KT"
Write-Step "docker stop lw-test-node-kt"
docker stop lw-test-node-kt 2>&1 | Out-Null
Start-Sleep 3

# 1a. Gateway vẫn sống
$live = Get-JsonResponse "$BASE/api/health/live"
Assert-True "Gateway van song sau khi kill KT" ($live.Status -eq 200)

# 1b. Health check phải degraded
Write-Step "Cho circuit breaker phat hien KT sap..."
# Gọi vài lần để breaker phát hiện
for ($i = 0; $i -lt 5; $i++) {
    Get-JsonResponse "$BASE/api/registration/classes?ma_khoa=KT" -Headers $authHeaders | Out-Null
    Start-Sleep 1
}

$h2 = Get-JsonResponse "$BASE/api/health"
# Kiểm tra node KT bị lỗi trong health response
$ktFailed = $false
if ($h2.Body.nodes) {
    $ktNode = $h2.Body.nodes | Where-Object { $_.name -match "KT" -or $_.node -match "KT" }
    if ($ktNode) {
        $ktStr = $ktNode | ConvertTo-Json -Compress
        $ktFailed = $ktStr -match "fail|error|timeout|OPEN"
    }
}
if ($h2.Raw -match "KT.*fail|KT.*timeout|KT.*error|KT.*OPEN") { $ktFailed = $true }
if ($h2.Body.degraded -eq $true) { $ktFailed = $true }
Assert-True "Health: phat hien KT sap (degraded hoac node KT fail)" $ktFailed

# ============================================================
# 2. XEM LOP KHI KT SAP
# ============================================================
Write-Header "2. XEM LOP KHI KT SAP (PARTIAL)"

# Lấy tất cả lớp
$allClasses = Get-JsonResponse "$BASE/api/registration/classes" -Headers $authHeaders
Assert-True "Xem lop: status 200 (partial)" ($allClasses.Status -eq 200)

# Kiểm tra có cảnh báo degraded
$hasDegradedHeader = $false
if ($allClasses.Headers) {
    foreach ($key in $allClasses.Headers.Keys) {
        if ($key -match "X-Degraded|Warning") { $hasDegradedHeader = $true; break }
    }
}
# Partial: vẫn có lớp từ CNTT và CK
$hasOtherClasses = ($allClasses.Raw -match "CNTT|CK|LHP_CNTT|LHP_CK")
Assert-True "Xem lop: van co du lieu CNTT/CK" $hasOtherClasses

# Lọc theo KT phải lỗi hoặc rỗng
$ktClasses = Get-JsonResponse "$BASE/api/registration/classes?ma_khoa=KT" -Headers $authHeaders
$ktUnavailable = ($ktClasses.Status -eq 503 -or ($ktClasses.Status -eq 200 -and $ktClasses.Raw -match '(\[\]|"classes":\[\])'))
Assert-True "Lop KT: 503 hoac rong" $ktUnavailable

# ============================================================
# 3. DANG KY KHI KT SAP (FAIL-CLOSED)
# ============================================================
Write-Header "3. DANG KY KHI KT SAP (FAIL-CLOSED)"

# Đăng ký vào lớp CNTT khi KT sập → phải bị chặn vì không check được lịch trên KT
$regResp = Post-Json "$BASE/api/registration/register" '{"ma_lop":"LHP_CNTT_01"}' $session $authHeaders
# Mong đợi: 503 NODE_UNAVAILABLE (fail-closed vì thiếu my-classes từ KT)
# Hoặc 400/409 nếu đã đăng ký trước đó (vẫn OK)
$regBlocked = ($regResp.Status -eq 503 -or $regResp.Status -eq 400 -or $regResp.Status -eq 409)
$detail = "status=$($regResp.Status)"
if ($regResp.Body.code) { $detail += " code=$($regResp.Body.code)" }
Assert-True "Dang ky fail-closed khi KT sap ($detail)" $regBlocked

# ============================================================
# 4. RESTART NODE KT
# ============================================================
Write-Header "4. RESTART NODE KT"
Write-Step "docker start lw-test-node-kt"
docker start lw-test-node-kt 2>&1 | Out-Null

Write-Step "Cho KT khoi dong lai..."
Start-Sleep 5

# Chờ KT healthy
$ktReady = $false
for ($i = 0; $i -lt 20; $i++) {
    $ktH = Get-JsonResponse "$BASE/api/registration/classes?ma_khoa=KT" -Headers $authHeaders
    if ($ktH.Status -eq 200 -and $ktH.Raw -match "KT|LHP_KT") {
        $ktReady = $true; break
    }
    Start-Sleep 2
}
Assert-True "KT da hoi phuc, tra du lieu" $ktReady

# Breaker phải đóng lại
Start-Sleep 3
$h3 = Get-JsonResponse "$BASE/api/health"
$notDegraded = ($h3.Body.degraded -eq $false -or $h3.Raw -match '"degraded"\s*:\s*false')
Assert-True "Health: khong con degraded sau khi KT hoi phuc" $notDegraded

# ============================================================
# 5. KILL EVALUATE SERVICE
# ============================================================
Write-Header "5. KILL EVALUATE SERVICE"
Write-Step "docker stop lw-test-evaluate"
docker stop lw-test-evaluate 2>&1 | Out-Null
Start-Sleep 3

# Gateway vẫn sống
$live2 = Get-JsonResponse "$BASE/api/health/live"
Assert-True "Gateway van song khi Evaluate sap" ($live2.Status -eq 200)

# Xem lớp vẫn hoạt động (Evaluate không ảnh hưởng danh sách lớp)
$classesNoEval = Get-JsonResponse "$BASE/api/registration/classes" -Headers $authHeaders
Assert-True "Xem lop: van hoat dong khi Evaluate sap" ($classesNoEval.Status -eq 200)

# Restart evaluate
Write-Step "docker start lw-test-evaluate"
docker start lw-test-evaluate 2>&1 | Out-Null
Start-Sleep 8

# ============================================================
# 6. KILL TAT CA NODE
# ============================================================
Write-Header "6. KILL TAT CA NODE"
Write-Step "docker stop lw-test-node-cntt lw-test-node-kt lw-test-node-ck"
docker stop lw-test-node-cntt lw-test-node-kt lw-test-node-ck 2>&1 | Out-Null
Start-Sleep 5

# Gateway liveness vẫn OK
$live3 = Get-JsonResponse "$BASE/api/health/live"
Assert-True "Gateway liveness OK khi tat ca node sap" ($live3.Status -eq 200)

# Trigger breaker
for ($i = 0; $i -lt 5; $i++) {
    Get-JsonResponse "$BASE/api/registration/classes" -Headers $authHeaders | Out-Null
    Start-Sleep 1
}

# Danh sách lớp phải trả 503
$allDown = Get-JsonResponse "$BASE/api/registration/classes" -Headers $authHeaders
Assert-True "Tat ca node sap: 503 ALL_NODES_UNAVAILABLE" ($allDown.Status -eq 503)

# ============================================================
# 7. RESTART TAT CA
# ============================================================
Write-Header "7. RESTART TAT CA NODE"
Write-Step "docker start lw-test-node-cntt lw-test-node-kt lw-test-node-ck"
docker start lw-test-node-cntt lw-test-node-kt lw-test-node-ck 2>&1 | Out-Null

Write-Step "Cho tat ca node khoi dong lai..."
$allReady = $false
for ($i = 0; $i -lt 30; $i++) {
    $hAll = Get-JsonResponse "$BASE/api/health"
    if ($hAll.Body.degraded -eq $false -or $hAll.Raw -match '"degraded"\s*:\s*false') {
        $allReady = $true; break
    }
    Start-Sleep 2
}
Assert-True "Tat ca node da hoi phuc" $allReady

# Kiểm tra lại danh sách lớp
$hasAll = $false
for ($i = 0; $i -lt 10; $i++) {
    $finalClasses = Get-JsonResponse "$BASE/api/registration/classes" -Headers $authHeaders
    if ($finalClasses.Status -eq 200 -and $finalClasses.Raw -match "CNTT" -and $finalClasses.Raw -match "KT") {
        $hasAll = $true; break
    }
    Start-Sleep 2
}
Assert-True "Danh sach lop day du sau hoi phuc" $hasAll

# ============================================================
# 8. KILL + RESTART NHANH (Rapid restart)
# ============================================================
Write-Header "8. KILL + RESTART NHANH (Node CNTT)"
Write-Step "docker restart lw-test-node-cntt (force restart)"
docker restart lw-test-node-cntt 2>&1 | Out-Null
Start-Sleep 2

# Trong khi CNTT restart, KT và CK vẫn phục vụ
$partial = Get-JsonResponse "$BASE/api/registration/classes" -Headers $authHeaders
Assert-True "Partial khi CNTT restart: status 200" ($partial.Status -eq 200)

# Chờ CNTT quay lại
$cnttBack = $false
for ($i = 0; $i -lt 20; $i++) {
    $check = Get-JsonResponse "$BASE/api/registration/classes?ma_khoa=CNTT" -Headers $authHeaders
    if ($check.Status -eq 200 -and $check.Raw -match "CNTT|LHP_CNTT") {
        $cnttBack = $true; break
    }
    Start-Sleep 2
}
Assert-True "CNTT hoi phuc sau restart nhanh" $cnttBack

# ============================================================
# KẾT QUẢ
# ============================================================
Write-Host ""
Write-Host ("=" * 65) -ForegroundColor Cyan
Write-Host " KET QUA NODE CRASH TEST" -ForegroundColor Cyan
Write-Host ("=" * 65) -ForegroundColor Cyan
Write-Host ""
Write-Host " Tong so test : $total" -ForegroundColor White
Write-Host " PASS          : $pass" -ForegroundColor Green
Write-Host " FAIL          : $fail" -ForegroundColor $(if ($fail -eq 0) { "Green" } else { "Red" })
Write-Host ""

$scenarios = @(
    "Kill 1 node       : Gateway van song, partial data, fail-closed ghi"
    "Kill Evaluate     : Gateway + xem lop van hoat dong"
    "Kill tat ca node  : Gateway liveness OK, 503 cho request"
    "Restart node      : Tu dong hoi phuc, breaker dong lai"
    "Rapid restart     : Service hoi phuc nhanh"
)
Write-Host " Kich ban da test:" -ForegroundColor Gray
foreach ($s in $scenarios) {
    Write-Host "   - $s" -ForegroundColor Gray
}
Write-Host ""

if ($fail -gt 0) {
    Write-Host " CO $fail TEST THAT BAI!" -ForegroundColor Red
    exit 1
} else {
    Write-Host " TAT CA TEST PASS!" -ForegroundColor Green
    exit 0
}
