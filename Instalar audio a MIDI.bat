@echo off
title MidiToDlc - instalar audio a MIDI (Demucs + Basic Pitch)
setlocal
cd /d "%~dp0audio2midi"

echo Instalando la generacion de MIDI desde el audio.
echo Descarga cerca de 1 GB (PyTorch, Demucs y Basic Pitch). Puede tardar varios minutos.
echo.

where py >nul 2>nul
if errorlevel 1 (
  echo No se encontro Python. Instala Python 3.12 desde https://www.python.org/downloads/ y vuelve a ejecutar este archivo.
  pause
  exit /b 1
)

if not exist ".venv\Scripts\python.exe" (
  py -3.12 -m venv .venv || py -3 -m venv .venv
)
if not exist ".venv\Scripts\python.exe" (
  echo No se pudo crear el entorno de Python.
  pause
  exit /b 1
)

".venv\Scripts\python.exe" -m pip install --upgrade pip
".venv\Scripts\python.exe" -m pip install -r requirements.txt --extra-index-url https://download.pytorch.org/whl/cpu
if errorlevel 1 goto fallo
".venv\Scripts\python.exe" -m pip install basic-pitch==0.4.0 --no-deps
if errorlevel 1 (
  :fallo
  echo.
  echo La instalacion fallo. Revisa los mensajes de arriba.
  pause
  exit /b 1
)

echo.
echo Listo. Abre MidiToDlc y usa el boton "Generarlo desde el audio".
pause
