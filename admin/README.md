# Carga de lotes (admin)

Web app de Apps Script para cargar cupones nuevos desde el PDF de Lipigas.
Reemplaza a `cargar.html` de GitHub Pages desde el 2026-12-11.

- Link: https://script.google.com/a/macros/recupac.cl/s/AKfycbzdOlP2-T3CAxpQtu5V4-t7v9_yTnS8GdcPR9yv1iy_s-32zScYU9ihRBQntSacMtNLmg/exec
- Proyecto: `1UdqgduFsP6TcVukl6uvA6eod8-4eEnkGONlE6OYfXB6Vt5BDTxXoOqTv` (cuenta jorge.honores@recupac.cl)
- Acceso: solo cuentas de recupac.cl (`DOMAIN`) y además la lista `ADMINS` de `Admin.gs`. Sin clave.
- Corre como el dueño y abre la hoja de cupones por ID.

## Archivos

- `Admin.gs`: `doGet` con la revisión de correo, `adminLotes()` y `adminCargar()`.
- `Pagina.html`: la página (lector del PDF con pdf.js y `google.script.run`).
- `construir.cjs`: arma `dist/` con `Backend.gs` derivado de `backend/Code.gs` (renombra `doGet`/`doPost` y cambia `SpreadsheetApp.getActive()` por `libro_()`). La lógica de carga es una sola.

## Publicar

Hay un `.clasp.json` suelto en `C:/Users/honor` que clasp toma si no encuentra uno más cerca. Usa siempre `-P .` dentro de `admin/`.

```
node admin/construir.cjs
cd admin
clasp -P . push -f
clasp -P . update-deployment AKfycbzdOlP2-T3CAxpQtu5V4-t7v9_yTnS8GdcPR9yv1iy_s-32zScYU9ihRBQntSacMtNLmg -d "descripción"
```

Publicar una versión nueva pide el OK de Jorge. Pruebas: `node --test tests/admin.test.js`.
