@echo off
rem Sincroniza el estado de los cupones de Lipigas (reCAPTCHA resuelto con NopeCHA).
rem Doble clic para correr a mano; la tarea programada usa pythonw con --auto.
cd /d "%~dp0"
"C:\Users\jhonores\AppData\Local\SB_Hermes\venv\Scripts\python.exe" -u sync\sync_lipigas.py %*
pause
