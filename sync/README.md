# Sincronización con Lipigas

El portal `https://aplicaciones.lipigas.cl/cupones/` usa reCAPTCHA Enterprise con reto visual, por lo que requiere validación humana en una ventana real de Chrome.

## Ejecución

```powershell
C:\Users\jhonores\AppData\Local\SB_Hermes\venv\Scripts\python.exe sync\sync_lipigas.py
```

- Por defecto consulta solo los cupones en estado `DISPONIBLE`. Usa `--todos` para consultar los 64.
- Usa el perfil persistente en `C:\Users\jhonores\AppData\Local\Temp\opencode\lipi_perfil`.
- Cuando `#btnEnviar` quede habilitado, consulta cada código con producto `1215` y guarda el resultado en `lipigas_estado` vía `POST ?r=lipigas&k=TOKEN`.
