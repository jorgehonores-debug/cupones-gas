'use strict';
// Contrato de la app de cupones: normalización del código leído, estados,
// vencimiento y forma de las llamadas a la API. La app corre sobre el mismo
// esquema que el lector de sacas: código de 10 dígitos, estado local y API propia.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const FUENTE = path.join(__dirname, '..', 'index.html');

function elemento() {
  return {
    value: '', textContent: '', innerHTML: '', className: '', disabled: false, style: {}, dataset: {},
    children: [], classList: { add() { }, remove() { }, toggle() { }, contains() { return false; } },
    addEventListener() { }, appendChild(c) { this.children.push(c); }, replaceChildren() { this.children = []; },
    setAttribute() { }, removeAttribute() { }, focus() { }, querySelector() { return null; },
  };
}

function cargar() {
  const html = fs.readFileSync(FUENTE, 'utf8');
  const bloques = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  const codigo = bloques.filter((b) => b.includes('normalizaCodigo'))[0];
  assert.ok(codigo, 'no encontré el script de la app');

  const nodos = {};
  const llamadas = [];
  const sandbox = {
    console,
    localStorage: { store: {}, getItem(k) { return this.store[k] ?? null; }, setItem(k, v) { this.store[k] = String(v); } },
    setInterval: () => 0,
    setTimeout: () => 0,
    fetch: (url, conf) => {
      llamadas.push({ url, conf });
      return Promise.resolve({ json: () => Promise.resolve({ ok: true, resumen: {}, cupones: [] }) });
    },
    document: {
      hidden: false,
      getElementById(id) { return (nodos[id] = nodos[id] || elemento()); },
      querySelectorAll() { return []; },
      createElement() { return elemento(); },
    },
    window: {},
    qrcode: () => ({ addData() { }, make() { }, createSvgTag: () => '<svg></svg>' }),
    Html5Qrcode: function () { },
    prompt: () => '',
  };
  vm.createContext(sandbox);
  vm.runInContext(codigo, sandbox, { filename: 'index.html' });
  return { api: sandbox, llamadas };
}

test('normaliza el código leído de un QR aunque venga con espacios o URL', () => {
  const { api } = cargar();
  assert.equal(api.normalizaCodigo('3444946568'), '3444946568');
  assert.equal(api.normalizaCodigo('  3444 946 568 \n'), '3444946568');
  assert.equal(api.normalizaCodigo('https://aplicaciones.lipigas.cl/cupon?c=3444946568'), '3444946568');
  assert.equal(api.normalizaCodigo('{"cupon":"3444946568"}'), '3444946568');
  assert.equal(api.normalizaCodigo('abc'), 'abc');
});

test('un cupón vence cuando la fecha es anterior a hoy', () => {
  const { api } = cargar();
  assert.equal(api.esVencido('2027-11-16', '2026-12-04'), false);
  assert.equal(api.esVencido('2026-12-03', '2026-12-04'), true);
  assert.equal(api.esVencido('', '2026-12-04'), false);
});

test('las etiquetas de estado son legibles para el gruero', () => {
  const { api } = cargar();
  assert.equal(api.etiquetaEstado('DISPONIBLE'), 'Disponible');
  assert.equal(api.etiquetaEstado('USADO'), 'Usado');
  assert.equal(api.etiquetaEstado('VENCIDO'), 'Vencido');
  assert.equal(api.etiquetaEstado('REVISAR'), 'Revisar');
});

test('ordena primero lo disponible y al final lo usado', () => {
  const { api } = cargar();
  const orden = api.ordenar([
    { codigo: '3', estado: 'USADO' },
    { codigo: '1', estado: 'DISPONIBLE' },
    { codigo: '2', estado: 'VENCIDO' },
  ]).map((c) => c.estado);
  assert.deepEqual(orden, ['DISPONIBLE', 'VENCIDO', 'USADO']);
});

test('escapa HTML en los datos que vienen de la planilla', () => {
  const { api } = cargar();
  assert.equal(api.esc('<b>a</b> & "c"'), '&lt;b&gt;a&lt;/b&gt; &amp; &quot;c&quot;');
});

test('la API usa GET para leer y POST text/plain para escribir', async () => {
  const { api, llamadas } = cargar();
  llamadas.length = 0;
  await api.api('list');
  await api.api('usar', { body: { codigo: '3444946568', grua: 'G' } });
  assert.equal(llamadas[0].conf.method, 'GET');
  assert.equal(llamadas[1].conf.method, 'POST');
  assert.equal(llamadas[1].conf.headers['Content-Type'], 'text/plain;charset=utf-8');
  assert.match(llamadas[1].url, /r=usar/);
  assert.match(llamadas[1].url, /k=/);
});

test('la URL de la API está configurada', () => {
  const html = fs.readFileSync(FUENTE, 'utf8');
  assert.doesNotMatch(html, /PEGAR_URL_APPS_SCRIPT/, 'falta la URL del Apps Script');
  assert.doesNotMatch(html, /PEGAR_TOKEN/, 'falta el token');
  assert.match(html, /https:\/\/script\.google\.com\/macros\/s\/[^/]+\/exec/);
});
