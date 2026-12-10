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
  const guiones = [];
  const sandbox = {
    console,
    localStorage: { store: {}, getItem(k) { return this.store[k] ?? null; }, setItem(k, v) { this.store[k] = String(v); } },
    setInterval: () => 0,
    setTimeout: () => 1,
    clearTimeout: () => 0,
    document: {
      hidden: false,
      head: { appendChild(nodo) { guiones.push(nodo); } },
      getElementById(id) { return (nodos[id] = nodos[id] || elemento()); },
      querySelectorAll() { return []; },
      createElement() { return elemento(); },
      addEventListener() { },
    },
    window: { scrollTo() { } },
    confirm: () => true,
    alert: () => { },
    qrcode: () => ({ addData() { }, make() { }, createSvgTag: () => '<svg></svg>' }),
    prompt: () => '',
  };
  vm.createContext(sandbox);
  vm.runInContext(codigo, sandbox, { filename: 'index.html' });
  // resuelve las llamadas del arranque para no dejar promesas colgadas
  guiones.slice().forEach((g) => {
    const n = (g.src || '').match(/[?&]cb=([A-Za-z0-9_]+)/);
    if (n && typeof sandbox.window[n[1]] === 'function') {
      sandbox.window[n[1]]({ ok: true, resumen: {}, cupones: [], maestro: { gruas: [], sectores: [] } });
    }
  });
  guiones.length = 0;
  return { api: sandbox, guiones, nodos };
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

test('la API lee y escribe por JSONP, sin CORS', async () => {
  const { api, guiones } = cargar();
  const promesa = api.api('usar', { opciones: 1, params: { cod: '3444946568', grua: '7001384' } });
  assert.equal(guiones.length, 1);
  const src = guiones[0].src;
  assert.match(src, /[?&]r=usar(&|$)/);
  assert.match(src, /[?&]k=/);
  assert.match(src, /[?&]cod=3444946568/);
  const nombre = src.match(/[?&]cb=([A-Za-z0-9_]+)/)[1];
  assert.equal(typeof api.window[nombre], 'function');
  api.window[nombre]({ ok: true });
  assert.deepEqual(await promesa, { ok: true });
});

test('rechaza cuando el script no carga', async () => {
  const { api, guiones } = cargar();
  const promesa = api.api('list');
  guiones[0].onerror();
  await assert.rejects(promesa, /red/);
});

test('la URL de la API está configurada', () => {
  const html = fs.readFileSync(FUENTE, 'utf8');
  assert.doesNotMatch(html, /PEGAR_URL_APPS_SCRIPT/, 'falta la URL del Apps Script');
  assert.doesNotMatch(html, /PEGAR_TOKEN/, 'falta el token');
  assert.match(html, /https:\/\/script\.google\.com\/macros\/s\/[^/]+\/exec/);
});


test('el próximo cupón es el primero disponible que no esté en la cola', () => {
  const { api } = cargar();
  const lista = [
    { codigo: '1', estado: 'USADO', vence: '2027-11-16' },
    { codigo: '2', estado: 'DISPONIBLE', vence: '2027-11-16' },
    { codigo: '3', estado: 'DISPONIBLE', vence: '2027-11-16' },
  ];
  assert.equal(api.siguienteDisponible(lista, [], '2026-12-10').codigo, '2');
  assert.equal(api.siguienteDisponible(lista, ['2'], '2026-12-10').codigo, '3');
  assert.equal(api.siguienteDisponible(lista, ['2', '3'], '2026-12-10'), null);
  assert.equal(api.siguienteDisponible([{ codigo: '9', estado: 'DISPONIBLE', vence: '2026-01-01' }], [], '2026-12-10'), null);
});

test('el contador descuenta al tiro lo que está por guardar', () => {
  const { api } = cargar();
  const lista = [
    { codigo: '1', estado: 'USADO' }, { codigo: '2', estado: 'DISPONIBLE' }, { codigo: '3', estado: 'DISPONIBLE' },
  ];
  assert.equal(api.contarDisponibles(lista, []), 2);
  assert.equal(api.contarDisponibles(lista, ['2']), 1);
});

test('la app no pide grúa, sector ni nombre', () => {
  const html = fs.readFileSync(FUENTE, 'utf8');
  assert.doesNotMatch(html, /id="selGrua"|id="selSector"|id="inpQuien"/);
});

test('un QR mostrado queda pendiente hasta responder si se usó', () => {
  const html = fs.readFileSync(FUENTE, 'utf8');
  assert.match(html, /fijarPendiente\(actual\)/);
  assert.match(html, /function preguntarPendiente\(\)/);
});

test('cuenta consumo por semana y mes con la fecha real de canje', () => {
  const { api } = cargar();
  const lista = [
    { codigo: '1', estado: 'USADO', usado_en: '2026-12-09T13:47:00Z', lipigas_estado: 'CANJEADO | Cupon YA FUE canjeado el 03.12.2026' },
    { codigo: '2', estado: 'USADO', usado_en: '2026-12-09T13:52:00Z', lipigas_estado: 'Cupon YA FUE canjeado el 27.11.2026' },
    { codigo: '3', estado: 'USADO', usado_en: '2026-12-08T15:00:00', lipigas_estado: '' },
    { codigo: '4', estado: 'DISPONIBLE' },
  ];
  assert.equal(api.fechaUso(lista[0]), '2026-12-03');
  // jueves 10-12-2026: semana desde el lunes 07-12
  const r = api.consumo(lista, ['4'], '2026-12-10');
  assert.equal(r.semana, 2); // el 3 (08-12) y el 4 en cola
  assert.equal(r.mes, 3);    // 03-12, 08-12 y el de la cola
});

test('ningún botón marca un cupón salvo el SÍ de la pregunta', () => {
  const html = fs.readFileSync(FUENTE, 'utf8');
  const llamadas = html.match(/confirmarUsado\(actual\)/g) || [];
  assert.equal(llamadas.length, 1, 'confirmarUsado solo debe llamarse desde btnSi');
  const bloqueSi = html.slice(html.indexOf("getElementById('btnSi').addEventListener"), html.indexOf("getElementById('btnNo').addEventListener"));
  assert.match(bloqueSi, /confirmarUsado\(actual\)/);
  for (const id of ['btnOtro', 'btnListo', 'btnQrCerrar']) {
    const linea = html.split('\n').find((l) => l.includes(`getElementById('${id}').addEventListener`));
    assert.doesNotMatch(linea, /confirmarUsado/, id + ' no puede marcar');
  }
});
