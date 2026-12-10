'use strict';
// Blindaje de la reposición automática: nunca más de una solicitud ni más de un correo por lote,
// aunque la tarea corra cada 30 minutos con pocos cupones durante meses.
const test = require('node:test');
const assert = require('node:assert');
const { correr, CFG } = require('../automatizacion/reponer_cupones.cjs');

const MIN = 60000, DIA = 86400000;

function mundo({ quedan = 7, enCompras = null, fallaCrear = false, fallaEnviar = false } = {}) {
  const m = { t: Date.parse('2026-12-10T19:00:00Z'), quedan, estado: null, creadas: [], correos: [], enCompras, fallaCrear, fallaEnviar };
  m.deps = {
    real: true, log() { }, ahora: () => m.t,
    estado: { leer: () => (m.estado ? JSON.parse(JSON.stringify(m.estado)) : null), guardar: (e) => { m.estado = JSON.parse(JSON.stringify(e)); } },
    disponibles: async () => m.quedan,
    buscarReciente: async (dias, propias = []) => {
      const todas = [...m.creadas, ...(m.enCompras ? [m.enCompras] : [])];
      return todas.find(s => m.t - Date.parse(s.creada) < dias * DIA && !propias.includes(s.id.replace('PAPELSA-', ''))) || null;
    },
    preparar: async () => ({ errores: [], resumen: 'r' }),
    crear: async () => {
      if (m.fallaCrear) throw new Error('caída a mitad');
      const n = 18588 + m.creadas.length;
      m.creadas.push({ id: 'PAPELSA-' + n, creada: new Date(m.t).toISOString(), estado: 'Pendiente' });
      return { secuencia: n, estado: 'Pendiente', tenencia: 'Comprador' };
    },
    alertar: async (motivo) => { (m.alertas = m.alertas || []).push(motivo); },
    enviar: async (n) => { m.correos.push(n); if (m.fallaEnviar) throw new Error('smtp'); return { asunto: 'Solicitud ' + n }; },
  };
  m.correr = async (veces = 1) => { for (let i = 0; i < veces; i++) { try { await correr(m.deps); } catch (e) { } m.t += 30 * MIN; } };
  return m;
}

test('con 7 cupones durante 30 días (1.440 corridas): una solicitud y un correo', async () => {
  const m = mundo({ quedan: 7 });
  await m.correr(1440);
  assert.equal(m.creadas.length, 1);
  assert.equal(m.correos.length, 1);
});

test('se rearma solo cuando llega el lote nuevo, y vuelve a pedir una vez', async () => {
  const m = mundo({ quedan: 25 });
  await m.correr(10);
  m.t += 25 * DIA; m.quedan = 85; await m.correr(5);     // llegó el lote
  m.quedan = 27; await m.correr(500);
  assert.equal(m.creadas.length, 2);
  assert.equal(m.correos.length, 2);
});

test('si se borra el estado, Compras y el tope impiden otra solicitud', async () => {
  const m = mundo({ quedan: 7 });
  await m.correr(3);
  m.estado = null;                                        // alguien borró el archivo
  await m.correr(500);
  assert.equal(m.creadas.length, 1);
  assert.equal(m.correos.length, 1);
});

test('una solicitud de gas subida a mano en Compras evita la automática', async () => {
  const m = mundo({ quedan: 20, enCompras: { id: 'PAPELSA-18500', creada: '2026-12-01T12:00:00Z', estado: 'Borrador' } });
  await m.correr(200);
  assert.equal(m.creadas.length, 0);
  assert.equal(m.correos.length, 0);
});

test('si la creación se cae a mitad, no reintenta: queda bloqueado', async () => {
  const m = mundo({ quedan: 7, fallaCrear: true });
  await m.correr(300);
  assert.equal(m.estado.bloqueado.includes('no terminó'), true);
  m.fallaCrear = false; await m.correr(300);
  assert.equal(m.creadas.length, 0);
  assert.equal(m.correos.length, 0);
});

test('si el correo falla, se intenta una sola vez y queda bloqueado', async () => {
  const m = mundo({ quedan: 7, fallaEnviar: true });
  await m.correr(300);
  assert.equal(m.creadas.length, 1);
  assert.equal(m.correos.length, 1);
  assert.match(m.estado.bloqueado, /correo/);
});

test('el correo no menciona cuántos cupones quedan y lleva copia a Daniela', () => {
  const { correoDe } = require('../automatizacion/reponer_cupones.cjs');
  const c = correoDe('18588');
  assert.doesNotMatch(c.cuerpo, /quedan|cupones\./i);
  assert.equal(CFG.CC, 'daniela.araneda@recupac.cl');
  assert.equal(CFG.PARA, 'claudio.arriagada@recupac.cl');
});

test('un bloqueo avisa a Jorge una sola vez aunque corra cientos de veces', async () => {
  const m = mundo({ quedan: 7, fallaCrear: true });
  await m.correr(500);
  assert.equal((m.alertas || []).length, 1);
  const m2 = mundo({ quedan: 7, fallaEnviar: true });
  await m2.correr(500);
  assert.equal((m2.alertas || []).length, 1);
});

test('la alerta va solo a Jorge y respeta su estilo', () => {
  const { alertaDe } = require('../automatizacion/reponer_cupones.cjs');
  const c = alertaDe('prueba');
  assert.equal(CFG.ALERTA, 'jorge.honores@recupac.cl');
  assert.doesNotMatch(c.cuerpo, /;|—|–/);
  assert.match(c.cuerpo, /Saludos,$/);
});
