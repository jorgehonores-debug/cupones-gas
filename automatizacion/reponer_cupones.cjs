'use strict';
/*
 * Reposición automática de vales de gas para grúas (Planta San Bernardo).
 *
 * Cada día lee cuántos cupones quedan disponibles en la app. Si quedan UMBRAL o menos:
 *   1. sube la solicitud de compra en Sistema de Compras (artículo 10090001, ADMINISTRACION SAN BERNARDO, CECO 231),
 *   2. envía el aviso a Claudio Arriagada con el número de solicitud.
 * Pide una sola vez por lote: se vuelve a armar cuando la app vuelve a tener más de UMBRAL cupones (llegó el lote nuevo).
 *
 * Uso:  node reponer_cupones.cjs            (en seco: muestra lo que haría, no escribe ni envía)
 *       node reponer_cupones.cjs --real     (tarea programada: escribe y envía)
 * Aprobación permanente de Jorge: ver APROBACION_JORGE.
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

// ---------- configuración ----------
const RAIZ_SB = 'G:/Unidades compartidas/Recupac Jorge - Compartido/Planta San Bernardo';
const TOOLKIT = RAIZ_SB + '/.agents/skills/sbjh-recepcion-facturas-sistema-compras/scripts/compras_toolkit.js';
const ENVIAR = RAIZ_SB + '/.agents/skills/sbjh-buscar-correos/scripts/enviar_correo.py';
const PYTHON = 'C:/Users/jhonores/AppData/Local/SB_Hermes/venv/Scripts/python.exe';
const API = 'https://script.google.com/macros/s/AKfycbzVnDfBQ37QOxAfA3DH_seBPfouXeCTsbP8GGnnm3zo2RlDtKAyv5YivZiePulcbm6-vQ/exec';
const TOKEN = '0e76022cdb7441a89add0318';

const UMBRAL = 28;              // pide cuando quedan 28 o menos (Jorge: «entre 20 y 28»)
const CANTIDAD = 60;            // últimas tres solicitudes: 60 vales
const PRECIO_REF = 20610;       // último precio real por vale (solicitud 16368, 30-06-2026)
const ARTICULO = '10090001';    // Planta - Gas grúa
const DIAS_DUPLICADO = 30;      // si ya hay una solicitud de gas de los últimos 30 días, no pide otra
const PARA = 'claudio.arriagada@recupac.cl';
const CC = 'daniela.araneda@recupac.cl';   // siempre en copia (Jorge, 10-12-2026)
const APROBACION_JORGE = process.env.CUPONES_APROBACION || '';

const ESTADO_DIR = path.join(process.env.LOCALAPPDATA || '.', 'SB_CuponesGas');
const ESTADO = path.join(ESTADO_DIR, 'estado.json');
const LOG_DIR = path.join(__dirname, 'log');

const REAL = process.argv.includes('--real');

// ---------- utilidades ----------
function hoy() { return new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Santiago' }); }
function log(msg) {
  const linea = new Date().toLocaleTimeString('es-CL', { timeZone: 'America/Santiago' }) + ' ' + msg;
  console.log(linea);
  try { fs.mkdirSync(LOG_DIR, { recursive: true }); fs.appendFileSync(path.join(LOG_DIR, hoy() + '.log'), linea + '\n'); } catch (e) { }
}
function leerEstado() {
  try { return JSON.parse(fs.readFileSync(ESTADO, 'utf8')); } catch (e) { return { armado: true, ultima: null }; }
}
function guardarEstado(e) {
  if (!REAL) return;
  fs.mkdirSync(ESTADO_DIR, { recursive: true });
  fs.writeFileSync(ESTADO, JSON.stringify(e, null, 2));
}

async function disponibles() {
  const r = await fetch(API + '?r=list&k=' + TOKEN, { redirect: 'follow' });
  const d = await r.json();
  if (!d.ok) throw new Error('API de cupones: ' + (d.error || 'sin ok'));
  return d.resumen.disponibles;
}

function correo(numero, quedan) {
  return {
    asunto: 'Solicitud ' + numero + ', vales de gas grúas San Bernardo',
    cuerpo: [
      'Hola Claudio,',
      'Subí la solicitud ' + numero + ' por ' + CANTIDAD + ' vales de gas para las grúas de San Bernardo en Sistema de Compras.',
      'Por favor tu ayuda para avanzar con la compra.',
      'Saludos,',
    ].join('\n\n'),
  };
}

function enviarCorreo(numero, quedan) {
  const c = correo(numero, quedan);
  const args = [ENVIAR, '--nuevo-hilo', '--para', PARA, '--cc', CC, '--asunto', c.asunto, '--cuerpo', c.cuerpo, '--agente', 'cupones-gas-auto'];
  if (!REAL) args.push('--dry-run');
  const salida = execFileSync(PYTHON, args, { cwd: RAIZ_SB, encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
  return { ...c, salida: salida.trim().slice(-400) };
}

// Solicitud de gas reciente (de cualquier vía) para no duplicar.
async function solicitudReciente(T) {
  const r = await T.buscarSolicitudes(ARTICULO, { limite: 5 });
  const limite = Date.now() - DIAS_DUPLICADO * 86400000;
  return r.solicitudes.find(s => new Date(s.creada) >= limite && s.estado !== 'Rechazada' && s.estado !== 'Borrador') || null;
}

// ---------- flujo ----------
// Candado: una sola corrida real a la vez (la tarea corre cada 30 min). Se libera solo si quedó de hace más de 20 min.
const CANDADO = path.join(ESTADO_DIR, 'corriendo.lock');
function tomarCandado() {
  if (!REAL) return true;
  fs.mkdirSync(ESTADO_DIR, { recursive: true });
  try { fs.writeFileSync(CANDADO, String(Date.now()), { flag: 'wx' }); return true; }
  catch (e) {
    const t = Number(fs.readFileSync(CANDADO, 'utf8')) || 0;
    if (Date.now() - t > 20 * 60000) { fs.writeFileSync(CANDADO, String(Date.now())); return true; }
    return false;
  }
}
function soltarCandado() { if (REAL) try { fs.unlinkSync(CANDADO); } catch (e) { } }

(async () => {
  if (!tomarCandado()) { log('Otra corrida en curso: salgo.'); return; }
  try { await flujo(); } finally { soltarCandado(); }
})().catch(e => {
  log('ERROR: ' + (e && e.message) + (e && e.parcial ? ' | parcial: ' + JSON.stringify(e.parcial) : ''));
  process.exitCode = 1;
});

async function flujo() {
  log('--- inicio ' + (REAL ? 'REAL' : 'en seco'));
  const estado = leerEstado();
  const quedan = await disponibles();
  log('Cupones disponibles: ' + quedan + ' (umbral ' + UMBRAL + ')');

  // Llegó el lote nuevo: se vuelve a armar.
  if (quedan > UMBRAL) {
    if (!estado.armado) log('Rearmado: la app volvió a tener más de ' + UMBRAL + ' cupones.');
    estado.armado = true;
    guardarEstado(estado);
    log('Nada que pedir.');
    return;
  }

  // Aviso que no salió en una corrida anterior.
  if (estado.ultima && estado.ultima.numero && !estado.ultima.aviso && !estado.ultima.manual) {
    const c = enviarCorreo(estado.ultima.numero, quedan);
    estado.ultima.aviso = REAL ? new Date().toISOString() : null;
    guardarEstado(estado);
    log('Aviso pendiente enviado a ' + PARA + ': ' + c.asunto);
    return;
  }

  if (!estado.armado) {
    log('Ya se pidió en este lote (solicitud ' + (estado.ultima && estado.ultima.numero) + '). Espera que lleguen los cupones nuevos.');
    return;
  }

  const T = require(TOOLKIT);
  const previa = await solicitudReciente(T);
  if (previa) {
    log('Ya existe una solicitud de gas reciente: ' + previa.id + ' (' + previa.creada + ', ' + previa.estado + '). No se pide otra.');
    estado.armado = false;
    estado.ultima = { numero: String(previa.id).replace('PAPELSA-', ''), fecha: previa.creada, manual: true, aviso: null };
    guardarEstado(estado);
    return;
  }

  const prep = await T.prepararSolicitud({
    asunto: 'Vales de gas grúas San Bernardo',
    departamento: 'ADMIN',
    lineas: [{
      codigo: ARTICULO, cantidad: CANTIDAD, precio: PRECIO_REF,
      descripcionAdicional: CANTIDAD + ' vales de gas 15 kg para grúas horquilla San Bernardo. Precio referencial de la solicitud 16368, sujeto a cotización.',
    }],
  });
  log('Resumen:\n' + prep.resumen);
  if (prep.errores.length) throw new Error('La solicitud tiene errores: ' + prep.errores.join(' | '));

  if (!REAL) {
    const c = correo('NÚMERO', quedan);
    log('EN SECO: no se crea la solicitud. Correo que saldría a ' + PARA + ' con copia a ' + CC + ':\nAsunto: ' + c.asunto + '\n' + c.cuerpo);
    return;
  }

  if (APROBACION_JORGE.trim().length < 2) throw new Error('Falta CUPONES_APROBACION (aprobación permanente de Jorge).');
  const r = await T.crearSolicitud(prep, { confirmado: true, aprobacion: APROBACION_JORGE });
  const numero = String(r.secuencia || r.id).replace('PAPELSA-', '');
  log('Solicitud creada: ' + numero + ' (' + r.estado + ', ' + r.tenencia + ')');
  estado.armado = false;
  estado.ultima = { numero, fecha: hoy(), quedan, aviso: null };
  guardarEstado(estado);

  const c = enviarCorreo(numero, quedan);
  estado.ultima.aviso = new Date().toISOString();
  guardarEstado(estado);
  log('Aviso enviado a ' + PARA + ' con copia a ' + CC + ': ' + c.asunto);
}
