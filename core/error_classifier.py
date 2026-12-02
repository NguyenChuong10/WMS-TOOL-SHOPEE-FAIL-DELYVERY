# =============================================================================
# 3-TIER ERROR CLASSIFIER – Shopee WMS Smart RPA v5 (Turbo 3-Wave)
# Phân loại chuẩn hóa mọi lỗi Shopee WMS & mạng thành:
#   - AUTH_EXPIRED        (Tầng 0): Hết session / CSRF -> Dừng bảo vệ Lô
#   - TIER1_TRANSIENT     (Tầng 1): Lỗi tạm thời / lock / not found receiveTask -> Tự động Retry
#   - TIER2_BOX_CONSTRAINT(Tầng 2): Similar SKU Cannot Mix / Rổ đầy -> Box phụ (Wave 3b) hoặc gom cuối lô
#   - TIER3_HARD_BUSINESS (Tầng 3): Thiếu ASN, sai kho, blocklist, hủy -> Bỏ qua chạy tiếp + Cảnh báo rổ vật lý
# =============================================================================

from dataclasses import dataclass, asdict
from enum import Enum
from typing import Any, Dict, Optional


class ErrorTier(str, Enum):
    NONE = ""
    AUTH_EXPIRED = "AUTH_EXPIRED"
    TIER1_TRANSIENT = "TIER1_TRANSIENT"
    TIER2_BOX_CONSTRAINT = "TIER2_BOX_CONSTRAINT"
    TIER3_HARD_BUSINESS = "TIER3_HARD_BUSINESS"


@dataclass
class ClassifiedError:
    tier: ErrorTier
    phase: str
    code: str
    retcode: Optional[int] = None
    http_status: Optional[int] = None
    message: str = ""
    user_summary: str = ""
    physical_action: str = ""
    retryable: bool = False

    def to_dict(self) -> Dict[str, Any]:
        d = asdict(self)
        d["tier"] = self.tier.value if isinstance(self.tier, ErrorTier) else str(self.tier)
        return d


# Retcodes & patterns đã xác minh từ Shopee WMS
TRANSIENT_RETCODES = {-3042000, -3071009, -1, 429, 500, 502, 503, 504}
AUTH_HTTP_STATUSES = {401, 403}
TRANSIENT_HTTP_STATUSES = {408, 425, 429, 500, 502, 503, 504}

_AUTH_KEYWORDS = (
    "csrf",
    "unauthorized",
    "not login",
    "not logged in",
    "please login",
    "session expired",
    "login required",
    "invalid token",
    "token expired",
    "no permission",
    "<!doctype html",
    "<html",
)

_TIER2_BOX_KEYWORDS = (
    "similar",
    "cannot mix",
    "can not mix",
    "not allow mix",
    "put in the box with good",
    "box with good skus",
    "box full",
    "box is full",
    "container full",
    "device full",
    "max capacity",
    "exceed max",
    "device is occupied",
    "device occupied",
    "not bind device",
    "invalid device",
)

_TIER1_TRANSIENT_KEYWORDS = (
    "not found receivetask",
    "receive task not found",
    "receivetask",
    "not found judge task",
    "not found judgetask",
    "judge task not found",
    "judgetask",
    "timeout",
    "timed out",
    "read timed out",
    "connection aborted",
    "connection reset",
    "connection refused",
    "temporarily unavailable",
    "too many requests",
    "rate limit",
    "system busy",
    "system error",
    "try again",
    "lock",
    "deadlock",
    "busy",
    "network",
    "ssl",
    "bad gateway",
    "service unavailable",
    "gateway timeout",
)


def classify_wms_error(
    phase: str,
    retcode: Optional[int] = None,
    http_status: Optional[int] = None,
    message: str = "",
    raw_body: str = "",
    explicit_code: str = "",
) -> ClassifiedError:
    """Phân loại lỗi Shopee WMS hoặc lỗi mạng sang đúng 1 trong 4 tầng (0/1/2/3)."""
    phase_norm = (phase or "UNKNOWN").strip().upper()
    msg_clean = str(message or "").replace("GRPC ERROR:", "").strip()
    msg_low = msg_clean.lower()
    raw_low = str(raw_body or "")[:400].lower()
    combined_low = f"{msg_low} {raw_low}".strip()

    # Tầng 0: Hết Session / CSRF / HTML Login
    if explicit_code == "AUTH_EXPIRED" or (http_status in AUTH_HTTP_STATUSES) or any(k in combined_low for k in _AUTH_KEYWORDS):
        return ClassifiedError(
            tier=ErrorTier.AUTH_EXPIRED,
            phase=phase_norm,
            code="AUTH_EXPIRED",
            retcode=retcode,
            http_status=http_status,
            message=msg_clean or f"HTTP {http_status} - Phiên đăng nhập Shopee WMS đã hết hạn",
            user_summary="🔒 Hết phiên đăng nhập WMS / CSRF hết hạn",
            physical_action="Đăng nhập lại Shopee WMS rồi bấm chạy tiếp (các đơn đã OK sẽ được bỏ qua).",
            retryable=False,
        )

    # Tầng 3 rõ ràng theo mã nội bộ (Sai kho / Blocklist / Thiếu ASN)
    if explicit_code == "WRONG_WAREHOUSE":
        return ClassifiedError(
            tier=ErrorTier.TIER3_HARD_BUSINESS,
            phase=phase_norm,
            code="WRONG_WAREHOUSE",
            retcode=retcode,
            http_status=http_status,
            message=msg_clean or "Đơn thuộc kho khác",
            user_summary=f"🔴 Sai kho: {msg_clean}",
            physical_action="RÚT KHỎI RỔ VẬT LÝ và chuyển sang khu vực kho đúng.",
            retryable=False,
        )

    if explicit_code == "NO_ASN":
        return ClassifiedError(
            tier=ErrorTier.TIER3_HARD_BUSINESS,
            phase=phase_norm,
            code="NO_ASN",
            retcode=retcode,
            http_status=http_status,
            message=msg_clean or "Không tìm thấy ASN trên Shopee WMS",
            user_summary="🔴 Không tìm thấy ASN / Chưa Arrive",
            physical_action="RÚT KHỎI RỔ VẬT LÝ — kiểm tra lại Arrive hoặc tra cứu tay trên WMS.",
            retryable=False,
        )

    if explicit_code == "SKU_BLOCKED":
        return ClassifiedError(
            tier=ErrorTier.TIER3_HARD_BUSINESS,
            phase=phase_norm,
            code="SKU_BLOCKED",
            retcode=retcode,
            http_status=http_status,
            message=msg_clean or "SKU nằm trong danh sách bị chặn",
            user_summary="🔴 SKU bị chặn (Blocklist)",
            physical_action="RÚT KHỎI RỔ VẬT LÝ — xử lý riêng theo danh sách SKU chặn.",
            retryable=False,
        )

    # Tầng 2: Lỗi Rổ / Box (ưu tiên kiểm tra trước Tier 1 ở pha Receive)
    if explicit_code in ("SIMILAR_SKU", "BOX_FULL", "DAMAGE_GOOD_MIX_CONFLICT") or any(k in msg_low for k in _TIER2_BOX_KEYWORDS):
        is_dmg_mix = "box with good" in msg_low or explicit_code == "DAMAGE_GOOD_MIX_CONFLICT"
        is_similar = (not is_dmg_mix) and ("similar" in msg_low or "mix" in msg_low or explicit_code == "SIMILAR_SKU")
        if is_dmg_mix:
            code = "DAMAGE_GOOD_MIX_CONFLICT"
            summary = "🟠 Xung đột Rổ Good/Damage (Không trộn chung Box)"
            action = "ĐỔI SANG ĐÚNG RỔ CHẴN (Damage) hoặc RỔ LẺ (Good) rồi bấm Chạy lại."
        elif is_similar:
            code = "SIMILAR_SKU"
            summary = "🟠 Trùng SKU cùng loại (Similar SKU)"
            action = "CHUYỂN SANG RỔ PHỤ hoặc đổi mã Box mới rồi bấm Chạy lại nhóm Similar."
        else:
            code = "BOX_FULL"
            summary = f"🟠 Lỗi Box / Rổ đầy: {msg_clean[:60]}"
            action = "ĐỔI SANG RỔ MỚI rồi bấm Chạy lại đơn lỗi."
        return ClassifiedError(
            tier=ErrorTier.TIER2_BOX_CONSTRAINT,
            phase=phase_norm,
            code=code,
            retcode=retcode,
            http_status=http_status,
            message=msg_clean or "Lỗi ràng buộc Box trên WMS",
            user_summary=summary,
            physical_action=action,
            retryable=False,
        )

    # Tầng 1: Lỗi tạm thời có thể Auto-Retry (WMS chưa tạo receiveTask, lock -3042000, 429/5xx, timeout)
    is_transient_code = (retcode in TRANSIENT_RETCODES) or (http_status in TRANSIENT_HTTP_STATUSES)
    is_transient_msg = any(k in msg_low for k in _TIER1_TRANSIENT_KEYWORDS)
    # Tránh nhầm retcode=-1 khi thông báo rõ ràng là lỗi nghiệp vụ cứng (ví dụ không tìm thấy đơn/ASN)
    is_hard_not_found = any(
        w in msg_low
        for w in (
            "cannot find any inbound",
            "no related ri",
            "doesn't exist",
            "does not exist",
            "không lấy được asn",
            "không tìm thấy asn",
            "cancelled",
            "canceled",
            "closed",
            "invalid sku",
        )
    ) and "receivetask" not in msg_low and "judge task" not in msg_low and "judgetask" not in msg_low

    if (is_transient_code or is_transient_msg) and not is_hard_not_found:
        if "receivetask" in msg_low or retcode == -3071009:
            code = "RECEIVE_TASK_NOT_READY"
            summary = "🟡 WMS chưa kịp tạo ReceiveTask (tự thử lại)"
        elif "judge task" in msg_low or "judgetask" in msg_low:
            code = "JUDGE_TASK_NOT_READY"
            summary = "🟡 WMS chưa kịp tạo JudgeTask (tự thử lại)"
        elif retcode == -3042000:
            code = "WMS_BUSY_LOCK"
            summary = "🟡 WMS đang bận ghi dữ liệu (-3042000)"
        elif http_status == 429 or "429" in msg_low or "rate limit" in msg_low:
            code = "RATE_LIMITED"
            summary = "🟡 WMS giới hạn tần suất (429)"
        else:
            code = "TRANSIENT_NETWORK"
            summary = f"🟡 Lỗi tạm thời: {msg_clean[:60] or 'Mạng / Server WMS'}"
        return ClassifiedError(
            tier=ErrorTier.TIER1_TRANSIENT,
            phase=phase_norm,
            code=code,
            retcode=retcode,
            http_status=http_status,
            message=msg_clean or "Lỗi tạm thời từ server Shopee WMS",
            user_summary=summary,
            physical_action="Nếu vẫn lỗi sau Auto-Retry: RÚT KHỎI RỔ VẬT LÝ hoặc bấm Chạy lại đơn lỗi.",
            retryable=True,
        )

    # Tầng 3: Lỗi nghiệp vụ cứng còn lại
    return ClassifiedError(
        tier=ErrorTier.TIER3_HARD_BUSINESS,
        phase=phase_norm,
        code=explicit_code or "BUSINESS_ERROR",
        retcode=retcode,
        http_status=http_status,
        message=msg_clean or "Lỗi nghiệp vụ Shopee WMS",
        user_summary=f"🔴 Lỗi {phase_norm}: {msg_clean[:70] or 'WMS từ chối'}",
        physical_action="RÚT KHỎI RỔ VẬT LÝ — kiểm tra trực tiếp mã đơn trên WMS.",
        retryable=False,
    )
