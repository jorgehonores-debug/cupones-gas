'use strict';
/*
 * Reposición automática de vales de gas para grúas (Planta San Bernardo).
 *
 * Cada 30 min lee cuántos cupones quedan en la app. Si quedan UMBRAL o menos:
 *   1. sube la solicitud de compra (artículo 10090001, ADMINISTRACION SAN BERNARDO, CECO 231),
 *   2. envía el aviso a Claudio Arriagada con copia a Daniela Araneda.
 *
 * BLINDAJE contra repeticiones (pedido de Jorge, 10-12-2026: «no quiero infinitas solicitudes ni correos»):
 *   - Una sola solicitud por lote. Se rearma solo cuando la app vuelve a tener más de UMBRAL cupones.
 *   - Tope duro: nunca más de 1 solicitud cada DIAS_ENTRE_SOLICITUDES, aunque se rearme o se borre el estado.
 *   - Registro previo: antes de crear o enviar se anota el intento. Si algo se corta a mitad, NO se reintenta:
 *     queda BLOQUEADO hasta que Jorge lo revise (se borra el bloqueo a mano).
 *   - Un solo correo por solicitud. Si el envío falla o queda en duda, no se reintenta: queda BLOQUEADO.
 *   - Compras: si existe una solicitud de gas (incluso borrador) de los últimos DIAS_DUPLICADO días, no crea otra.
 *   - Estado en dos lugares (LOCALAPPDATA y la carpeta log del repo): manda el más restrictivo.
 *   - Candado: una sola corrida a la vez.
 *
 * Uso:  node reponer_cupones.cjs            (en seco: muestra lo que haría, no escribe ni envía)
 *       node reponer_cupones.cjs --real     (tarea programada)
 */
const fs = require('fs');
const path = require('path');

// ---------- configuración ----------
const CFG = {
  UMBRAL: 28,                    // pide cuando quedan 28 o menos (Jorge: «entre 20 y 28»)
  CANTIDAD: 60,                  // últimas tres solicitudes: 60 vales
  PRECIO_REF: 20610,             // último precio real por vale (solicitud 16368, 30-06-2026)
  ARTICULO: '10090001',          // Planta - Gas grúa
  DIAS_DUPLICADO: 60,            // solicitud de gas en Compras en los últimos 60 días: no se pide otra
  DIAS_ENTRE_SOLICITUDES: 20,    // tope duro entre dos solicitudes automáticas
  PARA: 'claudio.arriagada@recupac.cl',
  CC: 'daniela.araneda@recupac.cl', // siempre en copia (Jorge, 10-12-2026)
  ALERTA: 'jorge.honores@recupac.cl', // aviso a Jorge si se bloquea o falla (un correo por bloqueo, uno por día por error)
};

function alertaDe(motivo) {
  return {
    asunto: 'Reposición de gas grúas detenida',
    cuerpo: [
      'Hola Jorge,',
      'La reposición automática de vales de gas se detuvo y no va a pedir nada hasta que la revises.',
      'Motivo: ' + motivo + '.',
      'El detalle está en el log de cupones-gas/automatizacion/log. Para reactivarla, revisa Compras y los enviados y después borra el campo bloqueado del estado.',
      'Saludos,',
    ].join('\n\n'),
  };
}

function correoDe(numero) {
  return {
    asunto: 'Solicitud ' + numero + ', vales de gas grúas San Bernardo',
    cuerpo: [
      'Hola Claudio,',
      'Subí la solicitud ' + numero + ' por ' + CFG.CANTIDAD + ' vales de gas para las grúas de San Bernardo en Sistema de Compras.',
      'Por favor tu ayuda para avanzar con la compra.',
      'Saludos,',
    ].join('\n\n'),
  };
}

const DIA = 86400000;

/*
 * Lógica pura y probada (tests/reposicion.test.js). `d` trae todo lo externo:
 *   real, ahora(), disponibles(), estado.leer()/guardar(e), buscarReciente(dias), preparar(), crear(prep), enviar(numero), log(msg)
 */
async function correr(d) {
  const e = Object.assign({ armado: true, bloqueado: null, ultima: null, historial: [] }, d.estado.leer() || {});
  e.historial = e.historial || [];
  const guardar = () => { if (d.real) d.estado.guardar(e); };
  const ahora = d.ahora();

  // Bloquea, guarda y avisa a Jorge UNA vez por bloqueo (se marca antes de enviar: nunca se repite).
  const bloquear = async (motivo) => {
    e.bloqueado = motivo;
    guardar();
    d.log('BLOQUEADO: ' + motivo);
    if (!e.alertado) {
      e.alertado = new Date(ahora).toISOString();
      guardar();
      try { await d.alertar(motivo); d.log('Alerta enviada a ' + CFG.ALERTA); } catch (x) { d.log('No se pudo enviar la alerta: ' + x.message); }
    }
    return 'bloqueado';
  };

  if (e.bloqueado) {
    if (!e.alertado) return await bloquear(e.bloqueado);
    d.log('BLOQUEADO: ' + e.bloqueado + '. No hago nada hasta que Jorge lo revise.');
    return 'bloqueado';
  }

  const quedan = await d.disponibles();
  d.log('Cupones disponibles: ' + quedan + ' (umbral ' + CFG.UMBRAL + ')');
  if (!(typeof quedan === 'number' && quedan >= 0)) { d.log('Conteo inválido: no hago nada.'); return 'sin_dato'; }

  if (quedan > CFG.UMBRAL) {
    if (!e.armado) d.log('Rearmado: la app volvió a tener más de ' + CFG.UMBRAL + ' cupones.');
    e.armado = true;
    guardar();
    return 'nada';
  }

  // Solicitud creada cuyo correo no quedó confirmado.
  if (e.ultima && e.ultima.numero && !e.ultima.aviso && !e.ultima.manual) {
    // Ya hubo un intento: no se insiste (podría haber salido igual). Se bloquea.
    if (e.ultima.intento_aviso) {
      return await bloquear('el correo de la solicitud ' + e.ultima.numero + ' quedó sin confirmar (' + e.ultima.intento_aviso + '). Revisar enviados antes de desbloquear');
    }
    return await avisar(d, e, guardar, ahora);
  }

  // Intento de creación anterior cortado a mitad: nunca reintentar.
  if (e.ultima && e.ultima.intento_crear && !e.ultima.numero) {
    return await bloquear('la creación de solicitud del ' + e.ultima.intento_crear + ' no terminó. Revisar Compras, puede haber un borrador, antes de desbloquear');
  }

  if (!e.armado) { d.log('Ya se pidió en este lote (solicitud ' + (e.ultima && e.ultima.numero) + '). Espero el lote nuevo.'); return 'ya_pedido'; }

  // Tope duro por historial, aunque el estado se haya rearmado.
  const ultimaVez = e.historial.map(h => Date.parse(h.en)).filter(Boolean).sort((a, b) => a - b).pop();
  if (ultimaVez && ahora - ultimaVez < CFG.DIAS_ENTRE_SOLICITUDES * DIA) {
    d.log('Tope: hubo una solicitud automática hace menos de ' + CFG.DIAS_ENTRE_SOLICITUDES + ' días. No pido otra.');
    e.armado = false;
    guardar();
    return 'tope';
  }

  // Compras manda: cualquier solicitud de gas reciente (también borrador) bloquea una nueva.
  // Las solicitudes propias ya están en el historial (y su lote llegó): no cuentan como duplicado.
  const propias = e.historial.map(h => String(h.numero));
  const previa = await d.buscarReciente(CFG.DIAS_DUPLICADO, propias);
  if (previa) {
    d.log('Ya existe una solicitud de gas reciente: ' + previa.id + ' (' + previa.creada + ', ' + previa.estado + '). No pido otra.');
    e.armado = false;
    e.ultima = { numero: String(previa.id).replace('PAPELSA-', ''), creada_en: previa.creada, manual: true };
    guardar();
    return 'duplicado';
  }

  const prep = await d.preparar(quedan);
  if (prep.errores && prep.errores.length) throw new Error('La solicitud tiene errores: ' + prep.errores.join(' | '));
  d.log('Resumen:\n' + prep.resumen);
  if (!d.real) {
    const c = correoDe('NÚMERO');
    d.log('EN SECO. Correo a ' + CFG.PARA + ' con copia a ' + CFG.CC + ':\nAsunto: ' + c.asunto + '\n' + c.cuerpo);
    return 'en_seco';
  }

  // Registro previo: si el proceso muere desde aquí, la próxima corrida se bloquea en vez de crear otra.
  e.armado = false;
  e.ultima = { intento_crear: new Date(ahora).toISOString() };
  guardar();
  const r = await d.crear(prep);
  const numero = String(r.secuencia || r.id).replace('PAPELSA-', '');
  e.ultima.numero = numero;
  e.ultima.creada_en = new Date(ahora).toISOString();
  e.historial.push({ numero, en: e.ultima.creada_en });
  guardar();
  d.log('Solicitud creada: ' + numero + ' (' + r.estado + ', ' + r.tenencia + ')');
  return await avisar(d, e, guardar, ahora);
}

async function avisar(d, e, guardar, ahora) {
  e.ultima.intento_aviso = new Date(ahora).toISOString();
  guardar();
  const c = await d.enviar(e.ultima.numero);
  e.ultima.aviso = new Date(ahora).toISOString();
  guardar();
  d.log('Aviso enviado a ' + CFG.PARA + ' con copia a ' + CFG.CC + ': ' + c.asunto);
  return 'pedido';
}

module.exports = { correr, CFG, correoDe, alertaDe };

// ---------- conexión real (solo al ejecutar por CLI) ----------
if (require.main === module) {
  const { execFileSync } = require('child_process');
  const RAIZ_SB = 'G:/Unidades compartidas/Recupac Jorge - Compartido/Planta San Bernardo';
  const TOOLKIT = RAIZ_SB + '/.agents/skills/sbjh-recepcion-facturas-sistema-compras/scripts/compras_toolkit.js';
  const ENVIAR = RAIZ_SB + '/.agents/skills/sbjh-buscar-correos/scripts/enviar_correo.py';
  const PYTHON = 'C:/Users/jhonores/AppData/Local/SB_Hermes/venv/Scripts/python.exe';
  const API = 'https://script.google.com/macros/s/AKfycbzVnDfBQ37QOxAfA3DH_seBPfouXeCTsbP8GGnnm3zo2RlDtKAyv5YivZiePulcbm6-vQ/exec';
  const TOKEN = '0e76022cdb7441a89add0318';
  const APROBACION = process.env.CUPONES_APROBACION || '';
  const REAL = process.argv.includes('--real');
  const DIR = path.join(process.env.LOCALAPPDATA || '.', 'SB_CuponesGas');
  const ESTADO = path.join(DIR, 'estado.json');
  const LOG_DIR = path.join(__dirname, 'log');
  const ESPEJO = path.join(LOG_DIR, 'estado_espejo.json');
  const CANDADO = path.join(DIR, 'corriendo.lock');
  const hoy = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'America/Santiago' });
  const log = (m) => {
    const l = new Date().toLocaleTimeString('es-CL', { timeZone: 'America/Santiago' }) + ' ' + m;
    console.log(l);
    try { fs.mkdirSync(LOG_DIR, { recursive: true }); fs.appendFileSync(path.join(LOG_DIR, hoy() + '.log'), l + '\n'); } catch (x) { }
  };
  const leerJson = (p) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (x) { return null; } };
  // Del par estado/espejo manda el más restrictivo: bloqueado o desarmado gana, y el historial se une.
  const leerEstado = () => {
    const a = leerJson(ESTADO), b = leerJson(ESPEJO);
    if (!a && !b) return null;
    if (!a || !b) return a || b;
    const hist = [...(a.historial || []), ...(b.historial || [])].filter((h, i, l) => l.findIndex(x => x.numero === h.numero) === i);
    return Object.assign({}, b, a, { armado: a.armado !== false && b.armado !== false, bloqueado: a.bloqueado || b.bloqueado || null, historial: hist });
  };
  const guardarEstado = (e) => {
    fs.mkdirSync(DIR, { recursive: true }); fs.mkdirSync(LOG_DIR, { recursive: true });
    const s = JSON.stringify(e, null, 2);
    fs.writeFileSync(ESTADO, s); fs.writeFileSync(ESPEJO, s);
  };
  let T = null;
  const toolkit = () => (T = T || require(TOOLKIT));
  const deps = {
    real: REAL, log, ahora: () => Date.now(),
    estado: { leer: leerEstado, guardar: guardarEstado },
    async disponibles() {
      const r = await fetch(API + '?r=list&k=' + TOKEN, { redirect: 'follow' });
      const j = await r.json();
      if (!j.ok) throw new Error('API de cupones: ' + (j.error || 'sin ok'));
      return j.resumen.disponibles;
    },
    async buscarReciente(dias, propias = []) {
      const r = await toolkit().buscarSolicitudes(CFG.ARTICULO, { limite: 10 });
      const limite = Date.now() - dias * DIA;
      return r.solicitudes.find(s => new Date(s.creada) >= limite && s.estado !== 'Rechazada' &&
        !propias.includes(String(s.id).replace('PAPELSA-', ''))) || null;
    },
    preparar() {
      return toolkit().prepararSolicitud({
        asunto: 'Vales de gas grúas San Bernardo', departamento: 'ADMIN',
        lineas: [{ codigo: CFG.ARTICULO, cantidad: CFG.CANTIDAD, precio: CFG.PRECIO_REF,
          descripcionAdicional: CFG.CANTIDAD + ' vales de gas 15 kg para grúas horquilla San Bernardo. Precio referencial de la solicitud 16368, sujeto a cotización.' }],
      });
    },
    crear(prep) {
      if (APROBACION.trim().length < 2) throw new Error('Falta CUPONES_APROBACION (aprobación permanente de Jorge).');
      return toolkit().crearSolicitud(prep, { confirmado: true, aprobacion: APROBACION });
    },
    async alertar(motivo) {
      const c = alertaDe(motivo);
      const args = [ENVIAR, '--nuevo-hilo', '--para', CFG.ALERTA, '--asunto', c.asunto, '--cuerpo', c.cuerpo, '--agente', 'cupones-gas-auto'];
      if (!REAL) args.push('--dry-run');
      execFileSync(PYTHON, args, { cwd: RAIZ_SB, encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
    },
    async enviar(numero) {
      const c = correoDe(numero);
      const args = [ENVIAR, '--nuevo-hilo', '--para', CFG.PARA, '--cc', CFG.CC, '--asunto', c.asunto, '--cuerpo', c.cuerpo, '--agente', 'cupones-gas-auto'];
      if (!REAL) args.push('--dry-run');
      execFileSync(PYTHON, args, { cwd: RAIZ_SB, encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
      return c;
    },
  };
  const tomar = () => {
    if (!REAL) return true;
    fs.mkdirSync(DIR, { recursive: true });
    try { fs.writeFileSync(CANDADO, String(Date.now()), { flag: 'wx' }); return true; }
    catch (x) {
      const t = Number(fs.readFileSync(CANDADO, 'utf8')) || 0;
      if (Date.now() - t > 20 * 60000) { fs.writeFileSync(CANDADO, String(Date.now())); return true; }
      return false;
    }
  };
  (async () => {
    if (!tomar()) { log('Otra corrida en curso: salgo.'); return; }
    log('--- inicio ' + (REAL ? 'REAL' : 'en seco'));
    try { log('Resultado: ' + await correr(deps)); }
    finally { if (REAL) try { fs.unlinkSync(CANDADO); } catch (x) { } }
  })().catch(e => {
    log('ERROR: ' + (e && e.message) + (e && e.parcial ? ' | parcial: ' + JSON.stringify(e.parcial) : ''));
    process.exitCode = 1;
    // Error inesperado: un solo correo por día a Jorge (marca antes de enviar).
    if (REAL) {
      const marca = path.join(DIR, 'alerta_error_' + hoy() + '.txt');
      try {
        fs.writeFileSync(marca, String(e && e.message), { flag: 'wx' });
        deps.alertar('error inesperado: ' + String(e && e.message).slice(0, 200)).then(() => log('Alerta de error enviada.'), (x) => log('No se pudo enviar la alerta: ' + x.message));
      } catch (x) { /* ya se avisó hoy */ }
    }
  });
}
