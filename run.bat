@echo off
title VK Music Stream Overlay Server
echo ==============================================
echo       VK Music Stream Overlay Server
echo ==============================================
echo.

python --version >nul 2>&1
if not errorlevel 1 goto python_ok
echo [ERROR] Python is not installed or not in PATH.
echo Please install Python 3.10+ from https://www.python.org/
echo and check the "Add Python to PATH" option during installation.
echo.
pause
exit /b

:python_ok
if exist .venv goto venv_ok
echo [INFO] Creating Python Virtual Environment (.venv)...
python -m venv .venv
if not errorlevel 1 goto venv_ok
echo [ERROR] Failed to create virtual environment.
pause
exit /b

:venv_ok
echo [INFO] Activating Virtual Environment...
call .venv\Scripts\activate

echo [INFO] Installing/Updating requirements...
python -m pip install --upgrade pip
pip install -r requirements.txt
if not errorlevel 1 goto requirements_ok
echo [ERROR] Failed to install dependencies.
pause
exit /b

:requirements_ok
echo.
echo ==============================================
echo Server is ready! Starting now...
echo Connect your OBS widget to: ws://localhost:9000
echo Open widget/index.html in OBS Browser Source
echo ==============================================
echo.

python -u server.py

pause
