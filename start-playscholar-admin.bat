@echo off
chcp 65001 >nul
if exist "%~dp0PlayScholar.exe" (
    powershell -NoProfile -Command "Start-Process -FilePath '%~dp0PlayScholar.exe' -Verb RunAs"
    exit /b 0
)
powershell -NoProfile -Command "Start-Process -FilePath '%~dp0start-playscholar.bat' -Verb RunAs"
