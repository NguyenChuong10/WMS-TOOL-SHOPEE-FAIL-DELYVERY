@echo off
title Shopee WMS Smart RPA v4 (Portable Edition)
cd /d "%~dp0"

if exist "python-portable\python.exe" (
    set "PY_EXE=python-portable\python.exe"
) else if exist "..\Shopee_WMS_FDauto_v4_Windows\python-portable\python.exe" (
    set "PY_EXE=..\Shopee_WMS_FDauto_v4_Windows\python-portable\python.exe"
) else (
    set "PY_EXE=python"
)

echo Dang khoi dong Shopee WMS Smart RPA v4 (CustomTkinter)...
"%PY_EXE%" FDauto_v4.py

if %errorlevel% neq 0 (
    echo.
    echo Chuong trinh vua dong voi ma loi %errorlevel%.
    pause
)
