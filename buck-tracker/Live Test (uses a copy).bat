@echo off
setlocal
title Buck Tracker live test
cd /d "%~dp0"
set "PYTHONUTF8=1"
if not defined BUCK_TRACKER_VENV set "BUCK_TRACKER_VENV=%LOCALAPPDATA%\BuckTracker\venv"
set "VPY=%BUCK_TRACKER_VENV%\Scripts\python.exe"
if not exist "%VPY%" (
  echo   Start Buck Tracker once first, with the internet connected, then run this again.
  pause
  exit /b 1
)
"%VPY%" -c "import anthropic" >nul 2>nul
if errorlevel 1 "%VPY%" -m pip install --quiet --only-binary=:all: -r requirements-enhanced.txt
echo.
echo   This tests enhanced recognition on a COPY of your data. Your real data is only read.
echo   It sends antler close-ups to Anthropic and can spend at most 10 dollars on your API key.
echo.
set /p GO=  Type YES and press Enter to go ahead: 
if /i not "%GO%"=="YES" exit /b
"%VPY%" -m bucktracker.livetest %*
echo.
set "LOOK="
set /p LOOK=  Type OPEN and press Enter to look at the copy in Buck Tracker, or just press Enter to finish: 
if /i not "%LOOK%"=="OPEN" exit /b
if not defined BUCK_TRACKER_DATA set "BUCK_TRACKER_DATA=%USERPROFILE%\BuckTrackerData"
set "BUCK_TRACKER_DATA=%BUCK_TRACKER_DATA%\..\BuckTrackerLiveTest"
set "BUCK_TRACKER_PORT=8790"
"%VPY%" -m bucktracker
