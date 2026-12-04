# Sincronización con Lipigas

El portal `https://aplicaciones.lipigas.cl/cupones/` usa reCAPTCHA Enterprise con reto visual. El cruce corre solo: Chromium carga la extensión NopeCHA (`sync/nopecha`), que resuelve el reto, y el script consulta cada cupón pendiente y guarda el resultado en la planilla.

## Ejecución manual

Doble clic en `Sincronizar_Lipigas.cmd`, o:

```powershell
C:\Users\jhonores\AppData\Local\SB_Hermes\venv\Scripts\python.exe sync\sync_lipigas.py
```

- Por defecto consulta solo los cupones `DISPONIBLE`. Usa `--todos` para los 64 y `--limite N` para una prueba.
- `--manual` corre sin la extensión y espera que una persona resuelva el captcha.
- Perfil de navegador: `%TEMP%\opencode\lipi_nopecha`. Extensión: `sync/nopecha` (NopeCHA 0.6.1, copia local del release de GitHub).
- Cada consulta pide un token nuevo, así que el script resuelve un captcha por cupón.

## Automático

Tarea programada de Windows `Cupones gas - sync Lipigas`, todos los días a las 07:40, con `pythonw` y `--auto`. Abre Chromium fuera de pantalla y escribe el log en `sync/log/AAAA-MM-DD.log`. No hace falta tocar nada: si no hay cupones pendientes termina sin gastar captchas.

NopeCHA en su plan gratuito permite 100 captchas por día por IP. Una corrida normal gasta uno por cupón pendiente.

## Límite conocido

Si el portal cambia el producto o el orden del formulario, hay que ajustar `PRODUCTO_ID` o los selectores de `sync_lipigas.py`. El estado consultado se guarda textual en `lipigas_estado` y, si dice canjeado, la API marca el cupón como `USADO` con origen Lipigas.
