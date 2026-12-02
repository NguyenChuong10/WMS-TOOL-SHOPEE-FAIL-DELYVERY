@echo off
chcp 65001 >nul
title Shopee WMS Smart RPA v5.1 - Launcher
cd /d "%~dp0"

if exist "python-portable\python.exe" (
    set "PY_EXE=python-portable\python.exe"
) else if exist "..\python-portable\python.exe" (
    set "PY_EXE=..\python-portable\python.exe"
) else (
    set "PY_EXE=python"
)

:MENU
cls
echo ============================================================
echo   SHOPEE WMS SMART RPA v5.1 (Good Ro Le / Damage Ro Chan)
echo ============================================================
echo.
echo   [1] Mo Desktop CustomTkinter (Giao dien chinh)
echo   [2] Mo Desktop PySide6
echo   [3] Mo Web Local Server + Bookmarklet (Port 8005)
echo   [0] Thoat
echo.
set /p CHOICE=Chon che do (mac dinh 1): 
if "%CHOICE%"=="" set "CHOICE=1"

if "%CHOICE%"=="1" (
    echo Dang khoi dong Desktop CustomTkinter...
    "%PY_EXE%" FDauto_v4.py
    goto CHECK_ERR
)
if "%CHOICE%"=="2" (
    echo Dang khoi dong Desktop PySide6...
    "%PY_EXE%" FDauto_v4_pyside.py
    goto CHECK_ERR
)
if "%CHOICE%"=="3" (
    echo Dang khoi dong Web Server tai http://127.0.0.1:8005 ...
    "%PY_EXE%" autofd.py
    goto CHECK_ERR
)
if "%CHOICE%"=="0" exit /b 0
goto MENU

:CHECK_ERR
if %errorlevel% neq 0 (
    echo.
    echo [LOI] Chuong trinh vua dong voi ma loi %errorlevel%.
    pause
)
