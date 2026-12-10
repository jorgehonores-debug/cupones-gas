@echo off
rem Reposición automática de vales de gas. La corre la tarea "Cupones gas - reposicion" (cada 30 min, 07:00 a 20:00) por reponer_oculto.vbs.
rem Aprobación permanente de Jorge al formato fijo (60 vales 10090001, CECO 231, correo a Claudio con copia a Daniela).
cd /d "%~dp0"
set CUPONES_APROBACION=Jorge 10-12-2026, respuesta al resumen final en Claude Code: "Si, activala"
"C:\Program Files\nodejs\node.exe" reponer_cupones.cjs --real %*
