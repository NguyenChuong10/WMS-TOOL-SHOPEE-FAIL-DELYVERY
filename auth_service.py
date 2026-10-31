import os
import sys
import sqlite3
from datetime import datetime, timedelta
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from config_utils import CURRENT_DIR

CENTRAL_DIR = os.path.join(os.path.dirname(CURRENT_DIR), "Central_Hub")
if os.path.exists(CENTRAL_DIR) and CENTRAL_DIR not in sys.path:
    sys.path.insert(0, CENTRAL_DIR)

try:
    import auth as central_auth
except Exception:
    central_auth = None


class BookmarkletLoginRequest(BaseModel):
    email: str
    password: str


class BookmarkletTokenRequest(BaseModel):
    token: str


def has_autofd_permission(perms: dict) -> bool:
    if not perms:
        return False
    if perms.get("central_hub") == "admin":
        return True
    if "autofd" in perms:
        return True
    if "return" in perms:
        return True
    return False


def verify_bookmarklet_login_service(req: BookmarkletLoginRequest):
    email = req.email.strip().lower()
    plain_password = req.password

    db_file = os.path.join(CENTRAL_DIR, "central_users.db")
    if not os.path.exists(db_file):
        return JSONResponse({"success": False, "message": "Không tìm thấy cơ sở dữ liệu Central Hub!"}, status_code=500)

    try:
        conn = sqlite3.connect(db_file)
        conn.row_factory = sqlite3.Row
        c = conn.cursor()
        c.execute("SELECT id, email, password, status FROM users WHERE LOWER(email)=?", (email,))
        user = c.fetchone()

        if not user:
            conn.close()
            return JSONResponse({"success": False, "message": "Email hoặc mật khẩu không chính xác!"}, status_code=401)

        if user["status"] != "active":
            conn.close()
            return JSONResponse({"success": False, "message": "Tài khoản của bạn đã bị khóa hoặc ngừng kích hoạt!"}, status_code=403)

        pw_ok = False
        if central_auth:
            pw_ok = central_auth.verify_password(plain_password, user["password"])
        else:
            import bcrypt
            pw_ok = bcrypt.checkpw(plain_password.encode("utf-8"), user["password"].encode("utf-8"))

        if not pw_ok:
            conn.close()
            return JSONResponse({"success": False, "message": "Email hoặc mật khẩu không chính xác!"}, status_code=401)

        c.execute("SELECT project, role FROM permissions WHERE user_id=?", (user["id"],))
        perms = {row["project"]: row["role"] for row in c.fetchall()}
        conn.close()

        if not has_autofd_permission(perms):
            return JSONResponse({
                "success": False,
                "message": f"Tài khoản {email} chưa được cấp quyền sử dụng Tool Auto Fail Delivery trên Central Hub. Vui lòng liên hệ Admin!"
            }, status_code=403)

        import jwt
        token_data = {
            "sub": user["email"],
            "id": user["id"],
            "permissions": perms,
            "exp": datetime.utcnow() + timedelta(days=7)
        }
        secret = getattr(central_auth, "SECRET_KEY", "shopee_central_hub_super_secret")
        algorithm = getattr(central_auth, "ALGORITHM", "HS256")
        token = jwt.encode(token_data, secret, algorithm=algorithm)

        role_desc = "Admin" if perms.get("central_hub") == "admin" else (perms.get("autofd") or perms.get("return") or "User")

        return {
            "success": True,
            "email": user["email"],
            "role": role_desc,
            "token": token,
            "message": "Đăng nhập và xác thực thành công!"
        }
    except Exception as e:
        return JSONResponse({"success": False, "message": f"Lỗi xác thực: {str(e)}"}, status_code=500)


def verify_bookmarklet_token_service(req: BookmarkletTokenRequest):
    token = req.token
    if not token:
        return JSONResponse({"success": False, "message": "Token trống"}, status_code=401)

    try:
        import jwt
        secret = getattr(central_auth, "SECRET_KEY", "shopee_central_hub_super_secret")
        algorithm = getattr(central_auth, "ALGORITHM", "HS256")
        payload = jwt.decode(token, secret, algorithms=[algorithm])
        email = payload.get("sub", "").strip().lower()

        db_file = os.path.join(CENTRAL_DIR, "central_users.db")
        conn = sqlite3.connect(db_file)
        conn.row_factory = sqlite3.Row
        c = conn.cursor()
        c.execute("SELECT id, email, status FROM users WHERE LOWER(email)=?", (email,))
        user = c.fetchone()
        if not user or user["status"] != "active":
            conn.close()
            return JSONResponse({"success": False, "message": "Tài khoản không hoạt động"}, status_code=401)

        c.execute("SELECT project, role FROM permissions WHERE user_id=?", (user["id"],))
        perms = {row["project"]: row["role"] for row in c.fetchall()}
        conn.close()

        if not has_autofd_permission(perms):
            return JSONResponse({"success": False, "message": "Tài khoản chưa được cấp quyền Auto Fail Delivery"}, status_code=403)

        role_desc = "Admin" if perms.get("central_hub") == "admin" else (perms.get("autofd") or perms.get("return") or "User")

        return {
            "success": True,
            "email": user["email"],
            "role": role_desc,
            "permissions": perms
        }
    except Exception as e:
        return JSONResponse({"success": False, "message": f"Token hết hạn hoặc không hợp lệ: {str(e)}"}, status_code=401)

