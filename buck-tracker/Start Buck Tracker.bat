@echo off
setlocal
title Buck Tracker
cd /d "%~dp0"
set "PYTHONUTF8=1"
set "PIP_DISABLE_PIP_VERSION_CHECK=1"
if not defined BUCK_TRACKER_VENV set "BUCK_TRACKER_VENV=%LOCALAPPDATA%\BuckTracker\venv"
set "VPY=%BUCK_TRACKER_VENV%\Scripts\python.exe"

if exist "%VPY%" (
  "%VPY%" -c "import sys" >nul 2>nul && goto :check
)

rem ---- First run: find Python 3.11 to 3.14 ----
set "PY="
for %%V in (3.13 3.14 3.12 3.11) do (
  if not defined PY py -%%V -c "import sys" >nul 2>nul && set "PY=py -%%V"
)
if not defined PY python -c "import sys; sys.exit(not (3,11) <= sys.version_info[:2] <= (3,14))" >nul 2>nul && set "PY=python"
if not defined PY goto :nopython

echo Setting up Buck Tracker for the first time. This takes a minute or two and needs the internet once.
%PY% -m venv --clear "%BUCK_TRACKER_VENV%"
if errorlevel 1 goto :failed

:check
fc /b requirements.txt "%BUCK_TRACKER_VENV%\installed.txt" >nul 2>nul && goto :extra
"%VPY%" -m pip install --quiet --only-binary=:all: -r requirements.txt
if errorlevel 1 goto :failed
copy /y requirements.txt "%BUCK_TRACKER_VENV%\installed.txt" >nul

:extra
rem ---- Optional: only used if Enhanced recognition is switched on in Settings. Buck Tracker runs without it. ----
fc /b requirements-enhanced.txt "%BUCK_TRACKER_VENV%\installed-enhanced.txt" >nul 2>nul && goto :run
"%VPY%" -m pip install --quiet --retries 0 --timeout 8 --only-binary=:all: -r requirements-enhanced.txt >nul 2>nul
if not errorlevel 1 copy /y requirements-enhanced.txt "%BUCK_TRACKER_VENV%\installed-enhanced.txt" >nul

:run
rem ---- Once: put a Buck Tracker icon on the Desktop and in the Start menu, so this file isn't needed again. ----
"%VPY%" -m bucktracker.launch --shortcuts
"%VPY%" -m bucktracker %*
if errorlevel 1 pause
exit /b

:nopython
echo.
echo   Buck Tracker needs Python, a free program from python.org.
echo.
echo   1. Open the Start menu, type "PowerShell" and open it
echo   2. Paste this line and press Enter:   winget install Python.Python.3.13
echo   3. When it finishes, double-click "Start Buck Tracker" again
echo.
pause
exit /b 1

:failed
echo.
echo   Setup did not finish. Check your internet connection and try again.
echo   Your photos and data have not been touched.
echo.
pause
exit /b 1
