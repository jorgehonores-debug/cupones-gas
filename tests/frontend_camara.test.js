'use strict';
// La cámara del celular debe ser la trasera. En html5-qrcode 2.3.8 el config con
// videoConstraints manda sobre el primer argumento de start(), así que el
// facingMode tiene que ir DENTRO de videoConstraints. Ya nos pasó en el lector
// de sacas y la cámara abría de frente.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

test('pide la cámara trasera dentro de videoConstraints', () => {
  const bloque = html.slice(html.indexOf('var config = {'), html.indexOf('lector.start('));
  assert.match(bloque, /videoConstraints\s*:/);
  assert.match(bloque, /facingMode:\s*'environment'/);
});

test('reintenta con la lista de cámaras si el navegador rechaza la trasera', () => {
  assert.match(html, /Html5Qrcode\.getCameras\(\)/);
});

test('detiene y limpia el lector al cerrar o al leer', () => {
  assert.match(html, /function detenerLector\(\)/);
  assert.match(html, /l\.stop\(\)/);
  assert.match(html, /l\.clear\(\)/);
});

test('acepta el código leído como código de 10 dígitos o URL', () => {
  assert.match(html, /function alLeer\(texto\)/);
  assert.match(html, /normalizaCodigo\(texto\)/);
});
