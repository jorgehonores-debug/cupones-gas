'use strict';
// Lector del PDF de cupones de Lipigas (admin/Pagina.html, antes cargar.html).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'admin', 'Pagina.html'), 'utf8');
const js = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]).join('\n');
const fuente = js.slice(js.indexOf('function fechaIso'), js.indexOf('function fechaCl'));
const ctx = {}; vm.createContext(ctx); vm.runInContext(fuente, ctx);
const FIX = path.join(__dirname, 'fixtures', 'lipigas_20261116.txt');
if (!fs.existsSync(FIX)) { test('PDF real no disponible en este equipo', { skip: true }, () => { }); return; }
const texto = fs.readFileSync(FIX, 'utf8');
const ESPERADOS = ['3444946568', '1719367593', '1993432507', '0050737256'];

test('lee los 64 cupones del PDF real y separa la factura', () => {
  const p = ctx.parsearCupones(texto);
  assert.equal(p.factura, '0933906883');
  assert.equal(p.cupones.length, 64);
  assert.equal(p.cupones.includes('0933906883'), false);
  ESPERADOS.forEach(c => assert.ok(p.cupones.includes(c), c));
  assert.equal(p.emitido, '2026-11-16');
  assert.equal(p.vence, '2027-11-16');
  assert.deepEqual(p.repetidos, []);
});

test('funciona igual con el texto en una sola línea (como lo entrega pdf.js)', () => {
  const p = ctx.parsearCupones(texto.replace(/\n/g, ' '));
  assert.equal(p.cupones.length, 64);
  assert.equal(p.factura, '0933906883');
});

test('detecta un cupón repetido dentro del mismo PDF', () => {
  const bloque = texto.split('1 Carga de Gas')[1];
  const p = ctx.parsearCupones(texto + ' 1 Carga de Gas' + bloque);
  assert.equal(p.cupones.length, 64);
  assert.equal(p.repetidos.length, 1);
});
