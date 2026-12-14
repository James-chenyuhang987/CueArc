@echo off
setlocal
rem CueArc one-click launcher (Windows) -- double-click this file.
rem To stop: close the minimized backend console window, or press Ctrl+C there.

cd /d "%~dp0"

rem Optional config (TME cloud generation keys, port...): edit config.env in this folder
if exist config.env (
  for /f "usebackq eol=# delims== tokens=1,*" %%a in ("config.env") do (
    if not "%%a"=="" set "%%a=%%b"
  )
)

rem Runtime data goes into the extracted folder for persistence
if "%PORT%"=="" set "PORT=3000"
set "OUTPUT_DIR=%CD%\output\sessions"
set "PROJECTS_DIR=%CD%\output\projects"
set "SOUNDFONT_DIR=%CD%\soundfonts"
set "SCORE_PREFS_PATH=%CD%\output\score_prefs.json"
if exist "%CD%\fluidsynth\fluidsynth.exe" set "PATH=%CD%\fluidsynth;%PATH%"
if not exist "%OUTPUT_DIR%" mkdir "%OUTPUT_DIR%"
if not exist "%PROJECTS_DIR%" mkdir "%PROJECTS_DIR%"

if /i not "%~1"=="--wait-only" (
  echo Starting CueArc backend...
  start "CueArc Backend" /min cmd /c "CueArc\CueArc.exe"
)

rem First launch can take longer than a few seconds. Verify the CueArc page before opening it.
powershell.exe -NoProfile -NonInteractive -Command ^
  "$ProgressPreference = 'SilentlyContinue'; $deadline = [DateTime]::UtcNow.AddSeconds(90);" ^
  "$url = 'http://127.0.0.1:' + [int]$env:PORT + '/';" ^
  "do { try { $page = Invoke-WebRequest -UseBasicParsing -Uri $url -TimeoutSec 2 -MaximumRedirection 0 -ErrorAction Stop;" ^
  "if ($page.StatusCode -eq 200 -and $page.Content.Contains('CueArc</title>')) { exit 0 }" ^
  "} catch {} Start-Sleep -Milliseconds 500 } while ([DateTime]::UtcNow -lt $deadline); exit 1"
if errorlevel 1 (
  echo CueArc did not start. Check the backend window and PORT in config.env.
  if /i not "%~1"=="--wait-only" pause
  exit /b 1
)
if /i "%~1"=="--wait-only" exit /b 0
start "" "http://127.0.0.1:%PORT%/"
