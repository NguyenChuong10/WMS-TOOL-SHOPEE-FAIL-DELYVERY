# =============================================================================
# CROSS-PLATFORM SOUND & TTS SERVICE – Shopee WMS Smart RPA v4
# =============================================================================

import sys
import platform
import subprocess
import threading

from constants import WINSOUND_OK, winsound


class SoundService:
    @staticmethod
    def speak(text: str):
        def _worker():
            sys_name = platform.system()
            if sys_name == "Windows":
                try:
                    cmd = (
                        "Add-Type -AssemblyName System.Speech; "
                        "$s = New-Object System.Speech.Synthesis.SpeechSynthesizer; "
                        "$s.Volume = 100; "
                        f"$s.Speak('{text}')"
                    )
                    subprocess.Popen(["powershell", "-NonInteractive", "-Command", cmd],
                                     creationflags=subprocess.CREATE_NO_WINDOW)
                except Exception:
                    pass
            elif sys_name == "Darwin":
                try:
                    subprocess.Popen(["say", text])
                except Exception:
                    pass
            else:
                sys.stdout.write("\a")
                sys.stdout.flush()

        threading.Thread(target=_worker, daemon=True).start()

    @staticmethod
    def beep_error():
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

