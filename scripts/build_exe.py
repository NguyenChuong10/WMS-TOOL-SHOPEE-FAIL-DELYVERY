"""Build standalone Windows .exe (Shopee_WMS_Smart_RPA_v5.1.exe) via PyInstaller."""

import os
import subprocess
import sys

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.dirname(SCRIPT_DIR)


def main():
    entry = os.path.join(PROJECT_ROOT, "FDauto_v4.py")
    dist_dir = os.path.join(PROJECT_ROOT, "dist")
    build_dir = os.path.join(PROJECT_ROOT, "build")

    cmd = [
        sys.executable,
        "-m",
        "PyInstaller",
        "--noconfirm",
        "--clean",
        "--onefile",
        "--windowed",
        "--name",
        "Shopee_WMS_Smart_RPA_v5.1",
        "--distpath",
        dist_dir,
        "--workpath",
        os.path.join(build_dir, "work"),
        "--specpath",
        build_dir,
        "--paths",
        PROJECT_ROOT,
        "--collect-all",
        "customtkinter",
        "--hidden-import",
        "PIL._tkinter_imaging",
        "--hidden-import",
        "openpyxl",
        "--hidden-import",
        "pandas",
        "--hidden-import",
        "requests",
        "--hidden-import",
        "playwright.sync_api",
        "--hidden-import",
        "winsound",
        "--add-data",
        f"{os.path.join(PROJECT_ROOT, 'config', 'config.example.json')};config",
        "--add-data",
        f"{os.path.join(PROJECT_ROOT, 'config', 'api_patterns.example.json')};config",
        "--add-data",
        f"{os.path.join(PROJECT_ROOT, 'config', 'sku_block.example.json')};config",
        "--add-data",
        f"{os.path.join(PROJECT_ROOT, 'static')};static",
        "--add-data",
        f"{os.path.join(PROJECT_ROOT, 'web', 'templates')};web/templates",
        "--add-data",
        f"{os.path.join(PROJECT_ROOT, 'desktop', 'styles')};desktop/styles",
        entry,
    ]
    print("Running:", " ".join(cmd))
    res = subprocess.run(cmd, cwd=PROJECT_ROOT)
    sys.exit(res.returncode)


if __name__ == "__main__":
    main()
