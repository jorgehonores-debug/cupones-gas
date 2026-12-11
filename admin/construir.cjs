'use strict';
// Arma admin/dist para clasp: Backend.gs (derivado de backend/Code.gs) + Admin.gs + Pagina.html + appsscript.json.
// Uso: node admin/construir.cjs   y luego, dentro de admin/: clasp push -f
const fs = require('fs');
const path = require('path');

const RAIZ = path.join(__dirname, '..');
const DIST = path.join(__dirname, 'dist');

// Mismo código del backend, con tres cambios: las entradas de la API quedan privadas
// (la web app de admin tiene su propio doGet) y el libro se abre por ID (este proyecto no está ligado a la hoja).
function derivarBackend(code) {
  const cambios = [
    [/^function doGet\(e\)/m, 'function apiDoGet_(e)'],
    [/^function doPost\(e\)/m, 'function apiDoPost_(e)'],
    [/SpreadsheetApp\.getActive\(\)/g, 'libro_()'],
  ];
  for (const [re, por] of cambios) {
    if (!new RegExp(re.source, re.flags.replace('g', '')).test(code)) {
      throw new Error('backend/Code.gs cambió: no encontré ' + re + '. Revisa admin/construir.cjs.');
    }
    code = code.replace(re, por);
  }
  return '// GENERADO por admin/construir.cjs desde backend/Code.gs. No editar aquí.\n' + code;
}

function construir() {
  fs.rmSync(DIST, { recursive: true, force: true });
  fs.mkdirSync(DIST);
  const code = fs.readFileSync(path.join(RAIZ, 'backend', 'Code.gs'), 'utf8');
  fs.writeFileSync(path.join(DIST, 'Backend.gs'), derivarBackend(code));
  for (const f of ['Admin.gs', 'Pagina.html', 'appsscript.json']) {
    fs.copyFileSync(path.join(__dirname, f), path.join(DIST, f));
  }
  return fs.readdirSync(DIST);
}

module.exports = { derivarBackend, construir };

if (require.main === module) {
  console.log('admin/dist listo: ' + construir().join(', '));
}
