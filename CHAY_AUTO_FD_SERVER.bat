@echo off
chcp 65001 >nul
title Auto Fail Delivery Server (FastAPI Port 8005)
cd /d "%~dp0"

set "PY_EXE=..\Shopee_WMS_FDauto_v4_Windows\python-portable\python.exe"
if not exist "%PY_EXE%" (
    if exist "..\python-portable\python.exe" (
        set "PY_EXE=..\python-portable\python.exe"
    ) else (
        set "PY_EXE=python"
    )
)

echo ========================================================
echo   Auto Fail Delivery Server - Shopee WMS
echo   Trang chu & Bookmarklet: http://127.0.0.1:8005
echo ========================================================
echo.
"%PY_EXE%" autofd.py

if errorlevel 1 (
    echo.
    echo [LOI] Server bi dung!
    pause
)

