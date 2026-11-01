from fastapi import FastAPI, HTTPException, Depends, status
from fastapi.security import OAuth2PasswordBearer, OAuth2PasswordRequestForm
from pydantic import BaseModel
import uuid
from db import get_db_connection
from kafka_client import send_event
from auth import verify_password, create_access_token, get_password_hash

app = FastAPI(title="Hệ thống đăng ký học phần phân tán")
@app.get("/")
def read_root():
    return {"message": "Server đang chạy ngon lành!"}

oauth2_scheme = OAuth2PasswordBearer(tokenUrl="api/login")

# --- API 1: TẠO TÀI KHOẢN MẪU (Chạy 1 lần để test) ---
def seed_user():
    conn = get_db_connection()
    cursor = conn.cursor()
    hashed_pw = get_password_hash("123456") 
    try:
        # Đã đổi thành SV2025001 (lấy từ dữ liệu bạn có sẵn trên Neon)
        cursor.execute("""
            INSERT INTO tai_khoan (username, password_hash, ma_sv, vai_tro)
            VALUES (%s, %s, %s, 'SINH_VIEN')
            ON CONFLICT (username) DO NOTHING;
        """, ("SV2025001", hashed_pw, "SV2025001")) 
        conn.commit()
        return {"message": "Đã tạo tài khoản mẫu: username=SV2025001, password=123456"}
    except Exception as e:
        conn.rollback()
        raise HTTPException(status_code=500, detail=str(e))
    finally:
        conn.close()

# --- API 2: ĐĂNG NHẬP ---
@app.post("/api/login")
def login(form_data: OAuth2PasswordRequestForm = Depends()):
    conn = get_db_connection() # Kết nối Shared DB
    cursor = conn.cursor()
    
    # Tìm user trong bảng tai_khoan
    cursor.execute("SELECT username, password_hash, vai_tro, ma_sv FROM tai_khoan WHERE username = %s", (form_data.username,))
    user = cursor.fetchone()
    conn.close()

    # Kiểm tra user tồn tại và mật khẩu có khớp không
    if not user or not verify_password(form_data.password, user[1]):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Tài khoản hoặc mật khẩu không chính xác",
            headers={"WWW-Authenticate": "Bearer"},
        )

    # Tạo Token chứa thông tin (username, vai trò, mã sv)
    access_token = create_access_token(
        data={"sub": user[0], "vai_tro": user[2], "ma_sv": user[3]}
    )
    
    return {"access_token": access_token, "token_type": "bearer", "vai_tro": user[2]}
