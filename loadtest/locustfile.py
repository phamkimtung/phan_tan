"""
Locust load test cho hệ thống đăng ký học phần Lucky Wizard.

Hai chế độ (chọn bằng biến môi trường LOADTEST_MODE):

  browse  - nhiều sinh viên đăng nhập rồi liên tục tải danh sách lớp,
            lớp đã đăng ký, điều kiện tiên quyết, môn học... (đọc tải cao).
  race    - mỗi sinh viên đăng nhập rồi tranh đúng 1 slot của lớp
            LOADTEST_CLASS (mặc định TEST01_L01). 409 CLASS_FULL là kết quả
            ĐÚNG, không phải lỗi hệ thống.

Chạy:
  python -m locust -f loadtest/locustfile.py --host http://localhost:3000
  # hoặc dùng npm scripts:
  npm run loadtest:ui
  npm run loadtest:race

Xem loadtest/README.md để biết cách seed tài khoản, reset và đọc kết quả.
"""

from __future__ import annotations

import json
import logging
import os
import threading
import time
from collections import Counter, defaultdict
from pathlib import Path
from typing import Any

import gevent
from locust import HttpUser, between, constant, events, task
from locust.exception import StopUser

# Console Windows mặc định có thể là cp1252; in tiếng Việt sẽ lỗi
# UnicodeEncodeError. Chuyển stdout/stderr sang UTF-8 để log demo đọc được.
import sys

for _stream in (sys.stdout, sys.stderr):
    try:
        _stream.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

log = logging.getLogger(__name__)

LOADTEST_DIR = Path(__file__).resolve().parent
ACCOUNTS_FILE = Path(os.getenv("LOADTEST_ACCOUNTS", str(LOADTEST_DIR / "accounts.json")))

MODE = os.getenv("LOADTEST_MODE", "browse").strip().lower()
TARGET_CLASS = os.getenv("LOADTEST_CLASS", "TEST01_L01").strip()
DEFAULT_HOST = os.getenv("LOADTEST_HOST", "http://localhost:3000").strip()
RACE_HOLD_SECONDS = max(1.0, float(os.getenv("LOADTEST_RACE_HOLD_SECONDS", "120")))
RACE_WARMUP_SECONDS = max(0.0, float(os.getenv("LOADTEST_RACE_WARMUP", "0")))

REGISTER_NAME = "POST /api/registration/register"
LOGIN_NAME = "POST /api/auth/login"

if MODE not in ("browse", "race", "both"):
    raise SystemExit(
        f"LOADTEST_MODE={MODE!r} không hợp lệ. Chỉ dùng 'browse', 'race' hoặc 'both'."
    )


# ---------------------------------------------------------------------------
# Nạp danh sách tài khoản do `npm run loadtest:seed` sinh ra
# ---------------------------------------------------------------------------
def _load_accounts() -> list[dict[str, Any]]:
    if not ACCOUNTS_FILE.exists():
        raise SystemExit(
            f"Không tìm thấy {ACCOUNTS_FILE}.\n"
            "Chạy trước: npm run loadtest:seed"
        )

    try:
        raw = json.loads(ACCOUNTS_FILE.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise SystemExit(f"Không đọc được {ACCOUNTS_FILE}: {exc}") from exc

    if isinstance(raw, list):
        users = raw
        default_password = os.getenv("LOADTEST_PASSWORD", "loadtest123")
    else:
        users = raw.get("users") or []
        default_password = raw.get("password") or os.getenv(
            "LOADTEST_PASSWORD", "loadtest123"
        )

    cleaned: list[dict[str, Any]] = []
    for item in users:
        if not isinstance(item, dict):
            continue
        username = str(item.get("username") or "").strip()
        if not username:
            continue
        cleaned.append(
            {
                "username": username,
                "ma_sv": str(item.get("ma_sv") or username).strip(),
                "password": str(item.get("password") or default_password),
            }
        )

    if not cleaned:
        raise SystemExit(f"{ACCOUNTS_FILE} không có tài khoản nào. Chạy lại loadtest:seed.")

    return cleaned


ACCOUNTS = _load_accounts()


class AccountPool:
    """Cấp tài khoản riêng cho từng VU.

    - race:  mỗi tài khoản dùng đúng 1 lần. Hết tài khoản thì VU dừng.
    - browse: dùng hết danh sách thì quay vòng (chỉ đọc nên dùng lại an toàn).
    """

    def __init__(self, accounts: list[dict[str, Any]], unique: bool) -> None:
        self._accounts = accounts
        self._unique = unique
        self._next = 0
        self._lock = threading.Lock()

    def take(self) -> dict[str, Any] | None:
        with self._lock:
            if self._next < len(self._accounts):
                account = self._accounts[self._next]
                self._next += 1
                return account
            if self._unique:
                return None
            self._next = 0
            account = self._accounts[0]
            self._next = 1
            return account


BROWSE_POOL = AccountPool(ACCOUNTS, unique=False)
RACE_POOL = AccountPool(ACCOUNTS, unique=True)


# ---------------------------------------------------------------------------
# Thống kê riêng cho kịch bản race (Locust chỉ gộp chung một dòng request)
# ---------------------------------------------------------------------------
RACE_COUNTS: Counter[str] = Counter()
RACE_LATENCIES: dict[str, list[float]] = defaultdict(list)
RACE_START_AT = 0.0


def _classify_register(response: Any) -> str:
    if response is None:
        return "KHÔNG CÓ RESPONSE"
    status = int(getattr(response, "status_code", 0) or 0)
    code = ""
    try:
        body = response.json()
        if isinstance(body, dict):
            code = str(body.get("code") or "")
    except Exception:
        code = ""

    if status == 200:
        return "200 NHẬN SLOT"
    if status == 409 and code == "CLASS_FULL":
        return "409 CLASS_FULL (đúng)"
    if status == 409:
        return f"409 {code or 'CONFLICT'}"
    if status == 429:
        return "429 RATE_LIMITED"
    if status == 503:
        if code == "NODE_UNAVAILABLE":
            return "503 NODE_UNAVAILABLE"
        if code == "OVERLOADED":
            return "503 OVERLOADED"
        return f"503 {code or 'SERVICE_UNAVAILABLE'}"
    if status == 504:
        return f"504 {code or 'TIMEOUT'}"
    if status == 401:
        return "401 AUTH"
    return f"{status} {code}".strip()


@events.request.add_listener
def _on_request(
    request_type: str,
    name: str,
    response: Any,
    response_time: float,
    exception: Any,
    **_: Any,
) -> None:
    if MODE not in ("race", "both") or not (
        name == REGISTER_NAME or name.startswith("POST /register -> ")
    ):
        return
    if response is None:
        RACE_COUNTS["EXCEPTION"] += 1
        return
    label = _classify_register(response)
    RACE_COUNTS[label] += 1
    RACE_LATENCIES[label].append(float(response_time))


@events.test_start.add_listener
def _on_test_start(environment: Any, **_: Any) -> None:
    global RACE_START_AT
    RACE_START_AT = time.time() + RACE_WARMUP_SECONDS if RACE_WARMUP_SECONDS else 0.0

    target = getattr(environment.runner, "target_user_count", None)
    print("")
    print("=" * 64)
    print(" LOAD TEST - LUCKY WIZARD")
    print("=" * 64)
    print(f" Mode        : {MODE}")
    print(f" Host        : {environment.host or DEFAULT_HOST}")
    print(f" Tài khoản   : {len(ACCOUNTS)}")
    if MODE in ("race", "both"):
        print(f" Lớp tranh   : {TARGET_CLASS}")
        print(f" Warm-up     : {RACE_WARMUP_SECONDS:.1f}s trước khi đồng loạt đăng ký")
        print(f" Giữ VU      : {RACE_HOLD_SECONDS:.0f}s sau khi đăng ký")
        if target and target > len(ACCOUNTS):
            print(
                f" CẢNH BÁO    : {target} VU > {len(ACCOUNTS)} tài khoản; "
                "VU dư sẽ dừng. Hãy seed thêm tài khoản."
            )
    print("=" * 64)


@events.test_stop.add_listener
def _on_test_stop(environment: Any, **_: Any) -> None:
    if MODE not in ("race", "both"):
        return
    if MODE == "both" and not RACE_COUNTS:
        return

    print("")
    print("=" * 64)
    print(" KẾT QUẢ TRANH SLOT")
    print("=" * 64)
    if not RACE_COUNTS:
        print(" Chưa có request đăng ký nào được ghi nhận.")
        print("=" * 64)
        return

    for label, count in RACE_COUNTS.most_common():
        times = RACE_LATENCIES.get(label) or []
        if times:
            avg = sum(times) / len(times)
            p95 = sorted(times)[max(0, int(len(times) * 0.95) - 1)]
            print(f" {label:<28} {count:>5}   avg {avg:7.1f}ms   p95 {p95:7.1f}ms")
        else:
            print(f" {label:<28} {count:>5}")

    wins = RACE_COUNTS.get("200 NHẬN SLOT", 0)
    full = RACE_COUNTS.get("409 CLASS_FULL (đúng)", 0)
    print("-" * 64)
    print(f" Nhận slot   : {wins}")
    print(f" Hết chỗ     : {full}")
    if wins == 1:
        print(" KẾT LUẬN    : ĐÚNG - đúng 1 người nhận slot, không oversell.")
    elif wins == 0:
        print(" KẾT LUẬN    : Không ai nhận slot. Chạy `npm run loadtest:reset` trước.")
    else:
        print(f" KẾT LUẬN    : CẢNH BÁO - {wins} người cùng nhận slot (oversell?).")
    print("=" * 64)


# ---------------------------------------------------------------------------
# User cơ sở: đăng nhập bằng token theo tab (Authorization: Bearer)
# ---------------------------------------------------------------------------
class StudentBase(HttpUser):
    abstract = True
    host = DEFAULT_HOST
    account_pool: AccountPool = BROWSE_POOL

    def on_start(self) -> None:
        account = self.account_pool.take()
        if account is None:
            log.error(
                "Đã hết tài khoản load-test cho VU mới. "
                "Seed thêm bằng: npm run loadtest:seed -- --count <N>"
            )
            raise StopUser()

        self.account = account
        self.username = account["username"]
        self.ma_sv = account["ma_sv"]
        self.token: str | None = None
        self._race_done = False
        self._warmed = False

        if not self.login():
            raise StopUser()

    def login(self) -> bool:
        with self.client.post(
            "/api/auth/login",
            json={"username": self.username, "password": self.account["password"]},
            name=LOGIN_NAME,
            catch_response=True,
        ) as response:
            if response.status_code != 200:
                response.failure(
                    f"login {response.status_code}: {response.text[:160]}"
                )
                return False
            try:
                token = (response.json() or {}).get("token")
            except Exception:
                token = None
            if not token:
                response.failure("login 200 nhưng thiếu token")
                return False
            response.success()
            self.token = str(token)
            self.client.headers.update({"Authorization": f"Bearer {self.token}"})
            return True

    def api_get(self, path: str, name: str) -> None:
        with self.client.get(path, name=name, catch_response=True) as response:
            if response.status_code == 200:
                response.success()
            else:
                response.failure(f"{response.status_code}: {response.text[:160]}")


# ---------------------------------------------------------------------------
# Kịch bản 1: đọc tải cao (đăng nhập + duyệt dữ liệu)
# ---------------------------------------------------------------------------
class BrowseTasks:
    wait_time = between(1.0, 3.0)

    @task(5)
    def list_classes(self) -> None:
        self.api_get(
            "/api/registration/classes",
            "GET /api/registration/classes",
        )

    @task(3)
    def my_classes(self) -> None:
        self.api_get(
            "/api/registration/my-classes",
            "GET /api/registration/my-classes",
        )

    @task(2)
    def prerequisites(self) -> None:
        self.api_get(
            "/api/registration/prerequisites",
            "GET /api/registration/prerequisites",
        )

    @task(1)
    def courses(self) -> None:
        self.api_get(
            "/api/registration/courses",
            "GET /api/registration/courses",
        )

    @task(1)
    def me(self) -> None:
        self.api_get("/api/me", "GET /api/me")


# ---------------------------------------------------------------------------
# Kịch bản 2: nhiều sinh viên tranh 1 slot
# ---------------------------------------------------------------------------
class RaceTasks:
    wait_time = constant(RACE_HOLD_SECONDS)

    def _warmup(self) -> None:
        """Gọi nhẹ my-classes để mở sẵn pool DB ở cả 3 node.

        Gateway kiểm tra trùng lịch bằng cách gọi my-classes trên cả 3 node.
        Nếu node KT (Neon region xa) chưa có connection trong pool, 50 request
        đồng thời có thể làm nó timeout và trả 503 NODE_UNAVAILABLE. Gọi trước
        một lần, rải theo spawn rate, giúp pool ấm trước cú bắn chính.
        """
        if self._warmed:
            return
        self._warmed = True
        with self.client.get(
            "/api/registration/my-classes",
            name="GET /my-classes (warmup)",
            catch_response=True,
        ) as response:
            if response.status_code != 200:
                log.warning(
                    "Warm-up my-classes trả %s: %s",
                    response.status_code,
                    response.text[:120],
                )
            # Đây chỉ là request làm nóng, không tính là lỗi nghiệp vụ.
            response.success()

    @task
    def register_once(self) -> None:
        if self._race_done:
            # Đã đăng ký xong; giữ VU im lặng để không tạo thêm tải.
            return
        self._race_done = True

        if RACE_WARMUP_SECONDS > 0:
            self._warmup()

        # Chờ đến mốc chung để mọi VU đã đăng nhập xong rồi cùng bắn request.
        if RACE_START_AT:
            delay = RACE_START_AT - time.time()
            if delay > 0:
                gevent.sleep(delay)

        with self.client.post(
            "/api/registration/register",
            json={"ma_lop": TARGET_CLASS},
            name=REGISTER_NAME,
            catch_response=True,
        ) as response:
            status = response.status_code
            code = None
            try:
                code = (response.json() or {}).get("code")
            except Exception:
                code = None

            # Tách tên dòng theo kết quả (200 vs 409) để thấy rõ số lượng ngay trên Web UI
            if getattr(response, "request_meta", None) is not None:
                response.request_meta["name"] = (
                    f"POST /register -> {_classify_register(response)}"
                )

            if status == 200:
                response.success()
            elif status == 409 and code == "CLASS_FULL":
                # Kết quả mong đợi: lớp đã đầy, không phải lỗi hệ thống.
                response.success()
            elif status == 429:
                response.failure("429 RATE_LIMITED - tài khoản bị giới hạn tần suất")
            elif status == 503:
                response.failure(
                    f"503 {code or 'SERVICE_UNAVAILABLE'} - node không phản hồi/quá tải"
                )
            else:
                response.failure(f"{status} {code or ''}: {response.text[:160]}")


class LoginBurstTasks:
    """Gọi POST /api/auth/login liên tục để tạo tải CPU thật (bcrypt) cho auth-service,
    dùng để demo Auto-Scaling (1 replica quá tải -> tự scale ra 3 replica)."""

    wait_time = between(0.1, 0.3)

    @task
    def login_burst(self) -> None:
        with self.client.post(
            "/api/auth/login",
            json={"username": self.username, "password": self.account["password"]},
            name="POST /api/auth/login (burst)",
            catch_response=True,
        ) as response:
            if response.status_code == 200:
                response.success()
            else:
                response.failure(f"login {response.status_code}: {response.text[:160]}")


if MODE == "race":
    class StudentUser(RaceTasks, StudentBase):
        account_pool = RACE_POOL
        # Mixin thường (không phải User) không được Locust tự quét @task,
        # nên khai báo danh sách task tường minh ở lớp cụ thể.
        tasks = {RaceTasks.register_once: 1}
elif MODE == "both":
    class BrowseStudent(BrowseTasks, StudentBase):
        account_pool = BROWSE_POOL
        tasks = {
            BrowseTasks.list_classes: 5,
            BrowseTasks.my_classes: 3,
            BrowseTasks.prerequisites: 2,
            BrowseTasks.courses: 1,
            BrowseTasks.me: 1,
        }

    class RaceStudent(RaceTasks, StudentBase):
        account_pool = RACE_POOL
        tasks = {RaceTasks.register_once: 1}

    class LoginBurstStudent(LoginBurstTasks, StudentBase):
        account_pool = BROWSE_POOL
        tasks = {LoginBurstTasks.login_burst: 1}
else:
    class StudentUser(BrowseTasks, StudentBase):
        account_pool = BROWSE_POOL
        tasks = {
            BrowseTasks.list_classes: 5,
            BrowseTasks.my_classes: 3,
            BrowseTasks.prerequisites: 2,
            BrowseTasks.courses: 1,
            BrowseTasks.me: 1,
        }
