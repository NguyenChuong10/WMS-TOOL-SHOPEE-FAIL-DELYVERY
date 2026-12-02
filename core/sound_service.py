# =============================================================================
# CROSS-PLATFORM SOUND & TTS SERVICE – Shopee WMS Smart RPA v5
# Hỗ trợ debounce tránh bão tiến trình PowerShell khi chạy đa luồng Turbo 3-Wave
# =============================================================================

import sys
import time
import queue
import platform
import subprocess
import threading

from config.settings import WINSOUND_OK, winsound


class SoundService:
    _lock = threading.Lock()
    _last_speak_ts: float = 0.0
    _last_speak_text: str = ""
    _last_beep_ts: float = 0.0
    _tts_queue: "queue.Queue[str]" = queue.Queue(maxsize=2)
    _tts_started: bool = False

    @staticmethod
    def _ensure_tts_worker():
        if SoundService._tts_started:
            return
        with SoundService._lock:
            if SoundService._tts_started:
                return
            SoundService._tts_started = True

        def _tts_loop():
            sys_name = platform.system()
            ps_proc = None
            while True:
                phrase = SoundService._tts_queue.get()
                if not phrase:
                    continue
                if sys_name == "Windows":
                    try:
                        if ps_proc is None or ps_proc.poll() is not None or ps_proc.stdin is None:
                            cf = getattr(subprocess, "CREATE_NO_WINDOW", 0)
                            ps_proc = subprocess.Popen(
                                ["powershell", "-NonInteractive", "-NoProfile", "-Command", "-"],
                                stdin=subprocess.PIPE,
                                stdout=subprocess.DEVNULL,
                                stderr=subprocess.DEVNULL,
                                text=True,
                                encoding="utf-8",
                                creationflags=cf,
                            )
                            ps_proc.stdin.write(
                                "Add-Type -AssemblyName System.Speech\n"
                                "$__s = New-Object System.Speech.Synthesis.SpeechSynthesizer\n"
                                "$__s.Volume = 100\n"
                                "$__s.Rate = 1\n"
                            )
                            ps_proc.stdin.flush()
                        safe_text = phrase.replace("'", "''")
                        ps_proc.stdin.write(f"$__s.Speak('{safe_text}')\n")
                        ps_proc.stdin.flush()
                    except Exception:
                        try:
                            if ps_proc is not None:
                                ps_proc.kill()
                        except Exception:
                            pass
                        ps_proc = None
                elif sys_name == "Darwin":
                    try:
                        subprocess.Popen(["say", phrase])
                    except Exception:
                        pass
                else:
                    sys.stdout.write("\a")
                    sys.stdout.flush()

        threading.Thread(target=_tts_loop, daemon=True).start()

    @staticmethod
    def speak(text: str, min_interval: float = 0.6):
        clean_text = str(text or "").strip()
        if not clean_text:
            return
        now = time.monotonic()
        with SoundService._lock:
            if (
                clean_text == SoundService._last_speak_text
                and (now - SoundService._last_speak_ts) < max(min_interval, 1.5)
            ):
                return
            if (now - SoundService._last_speak_ts) < min_interval:
                return
            SoundService._last_speak_ts = now
            SoundService._last_speak_text = clean_text

        SoundService._ensure_tts_worker()
        try:
            while SoundService._tts_queue.full():
                try:
                    SoundService._tts_queue.get_nowait()
                except queue.Empty:
                    break
            SoundService._tts_queue.put_nowait(clean_text)
        except Exception:
            pass

    @staticmethod
    def beep_error():
        now = time.monotonic()
        with SoundService._lock:
            if (now - SoundService._last_beep_ts) < 0.25:
                return
            SoundService._last_beep_ts = now

        def _worker():
            if WINSOUND_OK:
                try:
                    winsound.MessageBeep(winsound.MB_ICONHAND)
                except Exception:
                    pass
            elif platform.system() == "Darwin":
                try:
                    subprocess.Popen(["afplay", "/System/Library/Sounds/Sosumi.aiff"])
                except Exception:
                    sys.stdout.write("\a")
                    sys.stdout.flush()
            else:
                sys.stdout.write("\a")
                sys.stdout.flush()

        threading.Thread(target=_worker, daemon=True).start()

    @staticmethod
    def beep_success():
        now = time.monotonic()
        with SoundService._lock:
            if (now - SoundService._last_beep_ts) < 0.2:
                return
            SoundService._last_beep_ts = now

        def _worker():
            if WINSOUND_OK:
                try:
                    winsound.Beep(1000, 120)
                except Exception:
                    pass
            elif platform.system() == "Darwin":
                try:
                    subprocess.Popen(["afplay", "/System/Library/Sounds/Tink.aiff"])
                except Exception:
                    pass

        threading.Thread(target=_worker, daemon=True).start()

    @staticmethod
    def beep_physical_alert():
        """Âm cảnh báo kép nhắc nhân viên kiểm tra/rút đơn lỗi khỏi rổ vật lý."""
        def _worker():
            if WINSOUND_OK:
                try:
                    winsound.Beep(880, 140)
                    time.sleep(0.08)
                    winsound.Beep(660, 180)
                    time.sleep(0.08)
                    winsound.Beep(880, 200)
                except Exception:
                    pass
            else:
                SoundService.beep_error()

        threading.Thread(target=_worker, daemon=True).start()
