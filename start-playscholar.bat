@echo off
chcp 65001 >nul
title PlayScholar Launcher
cd /d "%~dp0"

if exist "%~dp0PlayScholar.exe" (
    start "" "%~dp0PlayScholar.exe"
    exit /b 0
)

set "PATH=%USERPROFILE%\.cargo\bin;%PATH%"

where pnpm >nul 2>nul
if errorlevel 1 (
    echo [PlayScholar] pnpm not found. Please install pnpm first.
    pause
    exit /b 1
)

where cargo >nul 2>nul
if errorlevel 1 (
    echo [PlayScholar] cargo not found in PATH or %%USERPROFILE%%\.cargo\bin.
    pause
    exit /b 1
)

if not exist "node_modules" (
    echo [PlayScholar] Installing frontend dependencies...
    call pnpm install
    if errorlevel 1 (
        pause
        exit /b 1
    )
)

echo [PlayScholar] Starting desktop app (Tauri v2)...
call pnpm tauri dev

if errorlevel 1 (
    echo.
    echo [PlayScholar] Exited with an error.
    pause
)
