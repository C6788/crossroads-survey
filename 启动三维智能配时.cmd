@echo off
cd /d "%~dp0"
python -X utf8 bridge\nl_crossroads.py
if errorlevel 1 pause
