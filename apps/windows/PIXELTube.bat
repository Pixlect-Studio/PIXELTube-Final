@echo off
setlocal EnableExtensions
title PIXELTube
cd /d "%~dp0"

set "RUNTIME=%LOCALAPPDATA%\PIXELTube\runtime"
set "PY=%RUNTIME%\python.exe"
set "PYVER=3.12.10"
set "PYURL=https://www.python.org/ftp/python/%PYVER%/python-%PYVER%-embed-amd64.zip"

if exist "%PY%" goto launch

echo.
echo   PIXELTube is installing its private Python runtime (one time).
echo   This needs an internet connection; no admin rights are used.
echo.

powershell -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference='Stop'; $dir=Join-Path $env:LOCALAPPDATA 'PIXELTube\runtime'; New-Item -ItemType Directory -Force -Path $dir | Out-Null; $zip=Join-Path $env:TEMP 'pixeltube-python-embed.zip'; Invoke-WebRequest -UseBasicParsing -Uri '%PYURL%' -OutFile $zip; Expand-Archive -LiteralPath $zip -DestinationPath $dir -Force; Remove-Item $zip -Force"

if not exist "%PY%" (
  echo.
  echo   Setup failed. Check your connection and try again.
  echo   Already have Python 3? Run:  python pixeltube_app.py
  echo.
  pause
  exit /b 1
)

:launch
"%PY%" "%~dp0pixeltube_app.py" --root "%~dp0www" %*
if errorlevel 1 pause
endlocal
