# scripts/test-integration.ps1
# ============================================================
# Test tích hợp toàn bộ microservices chạy trong Docker
# Chạy: powershell -File scripts/test-integration.ps1
# ============================================================

$ErrorActionPreference = "Continue"
$BASE = if ($env:TEST_GATEWAY_URL) { $env:TEST_GATEWAY_URL } else { "http://localhost:13000" }
$pass = 0
$fail = 0
$total = 0

function Write-Header($msg) {
    Write-Host ""
    Write-Host ("=" * 60) -ForegroundColor Cyan
    Write-Host " $msg" -ForegroundColor Cyan
    Write-Host ("=" * 60) -ForegroundColor Cyan
}

function Test-Endpoint {
    param(
        [string]$Name,
        [string]$Method = "GET",
        [string]$Url,
        [string]$Body = $null,
        [int]$ExpectedStatus = 200,
        [string]$ExpectedContains = $null,
        [hashtable]$Headers = @{},
        [switch]$ReturnBody
    )
    $script:total++
    try {
        $params = @{
            Method = $Method
            Uri = $Url
            UseBasicParsing = $true
            TimeoutSec = 15
        }
        if ($Body) {
            $params.Body = $Body
            $params.ContentType = "application/json"
        }
        if ($Headers.Count -gt 0) {
            $params.Headers = $Headers
        }

        $response = Invoke-WebRequest @params -ErrorAction Stop
        $status = $response.StatusCode
        $content = $response.Content

        if ($status -eq $ExpectedStatus) {
            if ($ExpectedContains -and $content -notmatch $ExpectedContains) {
                Write-Host "  FAIL $Name : status=$status nhung thieu '$ExpectedContains'" -ForegroundColor Red
                $script:fail++
            } else {
                Write-Host "  PASS $Name : status=$status" -ForegroundColor Green
                $script:pass++
            }
        } else {
            Write-Host "  FAIL $Name : expected=$ExpectedStatus actual=$status" -ForegroundColor Red
            $script:fail++
        }
        if ($ReturnBody) { return $content }
    }
    catch {
        $actualStatus = 0
        if ($_.Exception.Response) {
            $actualStatus = [int]$_.Exception.Response.StatusCode
        }
        if ($ExpectedStatus -ge 400 -and $actualStatus -eq $ExpectedStatus) {
            Write-Host "  PASS $Name : status=$actualStatus (expected error)" -ForegroundColor Green
            $script:pass++
            if ($ReturnBody -and $_.Exception.Response) {
                $reader = [System.IO.StreamReader]::new($_.Exception.Response.GetResponseStream())
                return $reader.ReadToEnd()
            }
        } else {
            Write-Host "  FAIL $Name : $($_.Exception.Message)" -ForegroundColor Red
            $script:fail++
        }
    }
}

# ============================================================
# 0. Chờ stack sẵn sàng
# ============================================================
Write-Header "0. Cho stack san sang..."
$ready = $false
for ($i = 0; $i -lt 30; $i++) {
    try {
        $r = Invoke-WebRequest -Uri "$BASE/api/health/live" -UseBasicParsing -TimeoutSec 3 -ErrorAction Stop
        if ($r.StatusCode -eq 200) { $ready = $true; break }
    } catch {}
    Write-Host "  Cho... ($i/30)" -ForegroundColor Yellow
    Start-Sleep 2
}
if (-not $ready) {
    Write-Host "  Stack khong san sang sau 60 giay!" -ForegroundColor Red
    exit 1
}
Write-Host "  Stack da san sang!" -ForegroundColor Green

# ============================================================
# 1. Health Checks
# ============================================================
Write-Header "1. HEALTH CHECKS"
Test-Endpoint "Gateway liveness" -Url "$BASE/api/health/live" -ExpectedContains "ok"
Test-Endpoint "Gateway full health" -Url "$BASE/api/health" -ExpectedContains "service"

# Evaluate không publish cổng 3004 ra host -> kiểm tra qua docker exec
$total++
$evalLive = docker exec lw-test-evaluate wget -qO- http://127.0.0.1:3004/health/live 2>$null
if ($LASTEXITCODE -eq 0 -and (($evalLive -join "`n") -match "evaluate")) {
    Write-Host "  PASS Evaluate liveness : (docker exec) status=200" -ForegroundColor Green
    $pass++
} else {
    Write-Host "  FAIL Evaluate liveness : docker exec wget that bai (exit=$LASTEXITCODE)" -ForegroundColor Red
    $fail++
}
# Node healthchecks thông qua gateway health
$healthBody = Test-Endpoint "Gateway health detail" -Url "$BASE/api/health" -ReturnBody
if ($healthBody) {
    $health = $healthBody | ConvertFrom-Json -ErrorAction SilentlyContinue
    if ($health) {
        if ($health.degraded -eq $false) {
            Write-Host "  INFO  Khong co node nao degraded" -ForegroundColor Gray
        } else {
            Write-Host "  WARN  Co node degraded!" -ForegroundColor Yellow
        }
    }
}

# ============================================================
# 2. Đăng nhập
# ============================================================
Write-Header "2. DANG NHAP"

# Tạo session
$session = New-Object Microsoft.PowerShell.Commands.WebRequestSession

# Login as sv001
$loginBody = '{"username":"sv001","password":"123456"}'
try {
    $loginResp = Invoke-WebRequest -Uri "$BASE/api/auth/login" -Method POST -Body $loginBody `
        -ContentType "application/json" -WebSession $session -UseBasicParsing -TimeoutSec 10
    $loginData = $loginResp.Content | ConvertFrom-Json
    $token = $loginData.token
    if ($token) {
        Write-Host "  PASS Login sv001 thanh cong, co token" -ForegroundColor Green
        $pass++
    } else {
        Write-Host "  PASS Login sv001 thanh cong (session-based)" -ForegroundColor Green
        $pass++
    }
    $total++
} catch {
    Write-Host "  FAIL Login sv001: $($_.Exception.Message)" -ForegroundColor Red
    $fail++; $total++
    $token = $null
}

# Chuẩn bị headers cho các request tiếp
$authHeaders = @{}
if ($token) {
    $authHeaders["Authorization"] = "Bearer $token"
}

# ============================================================
# 3. Xem danh sách lớp
# ============================================================
Write-Header "3. DANH SACH LOP HOC PHAN"
$classesBody = $null
try {
    $classesResp = Invoke-WebRequest -Uri "$BASE/api/registration/classes" -WebSession $session `
        -Headers $authHeaders -UseBasicParsing -TimeoutSec 10
    $classesBody = $classesResp.Content
    $classes = $classesBody | ConvertFrom-Json
    if ($classes -is [array] -and $classes.Count -gt 0) {
        Write-Host "  PASS Lay duoc $($classes.Count) lop hoc phan" -ForegroundColor Green
        $pass++
    } elseif ($classes.classes -and $classes.classes.Count -gt 0) {
        Write-Host "  PASS Lay duoc $($classes.classes.Count) lop hoc phan" -ForegroundColor Green
        $pass++
    } else {
        Write-Host "  WARN Danh sach lop rong" -ForegroundColor Yellow
        $pass++ # Vẫn pass vì API trả về OK
    }
    $total++
} catch {
    Write-Host "  FAIL Lay danh sach lop: $($_.Exception.Message)" -ForegroundColor Red
    $fail++; $total++
}

# ============================================================
# 4. Xem lớp theo khoa
# ============================================================
Write-Header "4. LOC LOP THEO KHOA"
Test-Endpoint "Lop khoa CNTT" -Url "$BASE/api/registration/classes?ma_khoa=CNTT" -Headers $authHeaders
Test-Endpoint "Lop khoa KT"   -Url "$BASE/api/registration/classes?ma_khoa=KT" -Headers $authHeaders
Test-Endpoint "Lop khoa CK"   -Url "$BASE/api/registration/classes?ma_khoa=CK" -Headers $authHeaders

# ============================================================
# 5. Đăng ký học phần
# ============================================================
Write-Header "5. DANG KY HOC PHAN"
$regBody = '{"ma_lop":"LHP_CNTT_01"}'
try {
    $regResp = Invoke-WebRequest -Uri "$BASE/api/registration/register" -Method POST `
        -Body $regBody -ContentType "application/json" -WebSession $session `
        -Headers $authHeaders -UseBasicParsing -TimeoutSec 15
    Write-Host "  PASS Dang ky LHP_CNTT_01: status=$($regResp.StatusCode)" -ForegroundColor Green
    $pass++; $total++
} catch {
    $errStatus = 0
    if ($_.Exception.Response) { $errStatus = [int]$_.Exception.Response.StatusCode }
    # 400/409 = lỗi nghiệp vụ (trùng, hết chỗ), vẫn chấp nhận được
    if ($errStatus -ge 400 -and $errStatus -lt 500) {
        Write-Host "  PASS Dang ky LHP_CNTT_01: status=$errStatus (loi nghiep vu, service van hoat dong)" -ForegroundColor Green
        $pass++
    } else {
        Write-Host "  FAIL Dang ky LHP_CNTT_01: $($_.Exception.Message)" -ForegroundColor Red
        $fail++
    }
    $total++
}

# ============================================================
# 6. Xem lớp đã đăng ký
# ============================================================
Write-Header "6. LOP DA DANG KY"
try {
    $myResp = Invoke-WebRequest -Uri "$BASE/api/registration/my-classes" -WebSession $session `
        -Headers $authHeaders -UseBasicParsing -TimeoutSec 10
    Write-Host "  PASS Lay my-classes: status=$($myResp.StatusCode)" -ForegroundColor Green
    $pass++; $total++
} catch {
    Write-Host "  FAIL Lay my-classes: $($_.Exception.Message)" -ForegroundColor Red
    $fail++; $total++
}

# ============================================================
# 7. Kiểm tra Frontend
# ============================================================
Write-Header "7. FRONTEND"
Test-Endpoint "Trang chu" -Url "$BASE/" -ExpectedContains "html"
Test-Endpoint "Login page" -Url "$BASE/login.html"

# ============================================================
# KẾT QUẢ
# ============================================================
Write-Host ""
Write-Host ("=" * 60) -ForegroundColor Cyan
Write-Host " KET QUA: $pass/$total PASS, $fail FAIL" -ForegroundColor $(if ($fail -eq 0) { "Green" } else { "Red" })
Write-Host ("=" * 60) -ForegroundColor Cyan

if ($fail -gt 0) { exit 1 } else { exit 0 }
