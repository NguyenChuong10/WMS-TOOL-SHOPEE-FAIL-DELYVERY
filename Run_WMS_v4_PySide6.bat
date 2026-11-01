@echo off
chcp 65001 >nul
title Shopee WMS Smart RPA v4 (PySide6 Edition 2026)
cd /d "%~dp0"

echo ========================================================
echo   Shopee WMS Smart RPA v4 - PySide6 Ultra Edition 2026
echo ========================================================
echo.
echo [1/2] Dang kiem tra moi truong Python Portable...

if exist "python-portable\python.exe" (
    set "PY_EXE=python-portable\python.exe"
) else if exist "..\Shopee_WMS_FDauto_v4_Windows\python-portable\python.exe" (
    set "PY_EXE=..\Shopee_WMS_FDauto_v4_Windows\python-portable\python.exe"
) else (
    set "PY_EXE=python"
)

echo [2/2] Dang khoi dong giao dien PySide6 hien dai...
"%PY_EXE%" FDauto_v4_pyside.py

if errorlevel 1 (
    echo.
    echo [LOI] Khong the khoi dong tool!
    pause
)
