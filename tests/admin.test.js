'use strict';
// Web app de carga (admin/): el backend derivado corre fuera de la hoja y solo atiende a la lista de admins.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const { derivarBackend } = require('../admin/construir.cjs');

const RAIZ = path.join(__dirname, '..');
const backend = derivarBackend(fs.readFileSync(path.join(RAIZ, 'backend', 'Code.gs'), 'utf8'));
const admin = fs.readFileSync(path.join(RAIZ, 'admin', 'Admin.gs'), 'utf8');

function hojaFalsa() {
  let datos = [];
  const celda = (r, c) => (datos[r - 1] && datos[r - 1][c - 1] !== undefined ? datos[r - 1][c - 1] : '');
  const rango = (r, c, nr = 1, nc = 1) => ({
    getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => celda(r + i, c + j))),
    getValue: () => celda(r, c),
    setValues: (v) => { v.forEach((fila, i) => { datos[r - 1 + i] = datos[r - 1 + i] || []; fila.forEach((x, j) => { datos[r - 1 + i][c - 1 + j] = x; }); }); },
    setNumberFormat() { }, setFontWeight() { },
  });
  return {
    getRange: (r, c, nr, nc) => (typeof r === 'string' ? rango(1, 1) : rango(r, c, nr, nc)),
    getLastRow: () => datos.length,
    appendRow: (f) => { datos.push(f.slice()); },
    clear: () => { datos = []; },
    setFrozenRows() { }, setColumnWidth() { },
    _datos: () => datos,
  };
}

function entorno(correo) {
  const hojas = {};
  const libro = {
    getSheetByName: (n) => hojas[n] || null,
    insertSheet: (n) => (hojas[n] = hojaFalsa()),
    setSpreadsheetTimeZone() { },
  };
  const abiertos = [];
  const ctx = {
    console,
    SpreadsheetApp: {
      openById: (id) => { abiertos.push(id); return libro; },
      getActive: () => { throw new Error('getActive no existe fuera de la hoja'); },
    },
    Session: { getActiveUser: () => ({ getEmail: () => correo }) },
    LockService: { getScriptLock: () => ({ waitLock() { }, releaseLock() { } }) },
    PropertiesService: { getScriptProperties: () => ({ getProperty: () => 'x', setProperty() { } }) },
    ContentService: {
      MimeType: { JSON: 'json', JAVASCRIPT: 'js' },
      createTextOutput: (s) => ({ getContent: () => s, setMimeType() { return this; } }),
    },
    Utilities: {
      formatDate: (d) => d.toISOString().slice(0, 10),
      getUuid: () => '00000000-0000-0000-0000-000000000000',
      DigestAlgorithm: { SHA_256: 'sha256' }, Charset: { UTF_8: 'utf8' },
      computeDigest: (_a, t) => Array.from(crypto.createHash('sha256').update(t).digest()),
    },
    HtmlService: {},
  };
  vm.createContext(ctx);
  vm.runInContext(backend + '\n' + admin, ctx);
  return { ctx, hojas, abiertos };
}

const LOTE = { cods: '1111111111,2222222222,3444946568', factura: '9999999999', emitido: '2026-12-10', vence: '2027-12-10',
  producto: '1 Carga de Gas', archivo: 'prueba.pdf', huella: 'abc' };

test('el backend derivado no usa getActive ni expone doGet/doPost propios', () => {
  assert.equal(/SpreadsheetApp\.getActive\(\)/.test(backend), false);
  assert.equal(/^function doGet\(/m.test(backend), false);
  assert.equal(/^function doPost\(/m.test(backend), false);
  assert.match(admin, /^function doGet\(/m);
});

test('simular revisa sin escribir y cargar escribe solo los nuevos', () => {
  const { ctx, hojas, abiertos } = entorno('jorge.honores@recupac.cl');
  const sim = ctx.adminCargar(Object.assign({ simular: '1' }, LOTE));
  assert.equal(sim.ok, true);
  assert.equal(sim.simulado, true);
  assert.deepEqual(sim.nuevos, ['1111111111', '2222222222']);
  assert.equal(sim.ya_existian.length, 1);
  assert.equal(ctx.adminLotes().lotes.length, 0);
  assert.ok(abiertos.every((id) => id === '1RlieiMvX6-9tWTVu3QbtmTEovdP4NYdMuOCQdEjK7C4'));

  const res = ctx.adminCargar(LOTE);
  assert.equal(res.ok, true);
  assert.equal(res.cargados, 2);
  const lotes = ctx.adminLotes().lotes;
  assert.equal(lotes.length, 1);
  assert.equal(lotes[0].factura, '9999999999');
  assert.equal(hojas.Cupones._datos().length, 1 + 64 + 2);

  const otraVez = ctx.adminCargar(LOTE);
  assert.equal(otraVez.ok, false);
  assert.equal(otraVez.codigo_error, 'pdf_repetido');
});

test('quien no está en la lista no puede leer ni cargar', () => {
  for (const correo of ['otra.persona@recupac.cl', '']) {
    const { ctx } = entorno(correo);
    assert.throws(() => ctx.adminLotes(), /Sin acceso/);
    assert.throws(() => ctx.adminCargar(LOTE), /Sin acceso/);
  }
});

test('la página llama solo a las funciones de admin y no pide clave', () => {
  const html = fs.readFileSync(path.join(RAIZ, 'admin', 'Pagina.html'), 'utf8');
  assert.match(html, /google\.script\.run/);
  assert.match(html, /adminLotes\(\)/);
  assert.match(html, /adminCargar\(/);
  assert.equal(/clave|localStorage|confirm\(/i.test(html.replace(/<style>[\s\S]*?<\/style>/, '')), false);
});
