/*************************************************************
 * Cupones de gas para grúas · Planta San Bernardo
 * API propia sobre Google Sheets. Sin navegador ni captcha.
 *
 * GET  ?r=meta&k=TOKEN
 * GET  ?r=list&k=TOKEN
 * GET  ?r=cupon&c=CODIGO&k=TOKEN
 * POST ?r=usar&k=TOKEN    {codigo, grua, sector, quien}
 * POST ?r=liberar&k=TOKEN {codigo, motivo, quien}
 * POST ?r=lipigas&k=TOKEN {codigo, estado}
 * GET  ?r=cargar&ka=CLAVE_ADMIN&cods=a,b,c&factura=&emitido=&vence=&producto=&archivo=&huella=&simular=1
 *      Carga un lote nuevo desde el PDF de Lipigas. simular=1 solo clasifica (no escribe).
 *************************************************************/

var HOJA = 'Cupones';
var HOJA_MAESTRO = 'Maestro';
var HOJA_MOV = 'Movimientos';
var HOJA_LOTES = 'Lotes';
// SHA-256 (hex) de la clave de administración de Jorge. La clave vive en su carpeta privada, nunca en el repo.
var HUELLA_CLAVE_ADMIN = 'b017ada15c93cbe35e9f3da79b754da41985d40c3245f1d6ad08120c7aaa97c2';

var CABECERA = [
  'codigo', 'producto', 'producto_nombre', 'factura', 'emitido', 'vence',
  'estado', 'grua', 'sector', 'usado_por', 'usado_en', 'nota',
  'lipigas_estado', 'lipigas_consultado', 'origen'
];

var PRODUCTO = '1215';
var PRODUCTO_NOMBRE = '1 Carga de Gas Env.15 Kg Auto Aluminio';
var FACTURA = '0933906883';
var EMITIDO = '2026-11-16';
var VENCE = '2027-11-16';
var ORIGEN = '7R6nsqqd1n7Ma8Yjlnjn.pdf';

var GRUAS = [
  { id: '7001384', nombre: 'Grúa 7001384' },
  { id: '7001385', nombre: 'Grúa 7001385' }
];

var SECTORES = ['Andén recepción', 'Playa camiones', 'Zona prensa', 'Patio sacas', 'Bodega insumos', 'Taller'];

var CODIGOS = [
  '3444946568', '1719367593', '0149487662', '1855733031', '3629686244', '0953980149',
  '2646867242', '3043652243', '0964358016', '1008024961', '2079459942', '2519183679',
  '4041738076', '4145462605', '1293165538', '2411554091', '1777697144', '0186490969',
  '1134265758', '2766027351', '3934206420', '4177375909', '1606790042', '4185005251',
  '3968027760', '4054712369', '1155027414', '4181866607', '3187545420', '4262778109',
  '2594010194', '1944385883', '0050737256', '0169065737', '0924798734', '1508510599',
  '4129847748', '2664662101', '2359582218', '0122051315', '2198080864', '1481651937',
  '0401300806', '1191187359', '2535868220', '1646600365', '3399960770', '2082120075',
  '1160168280', '2274938297', '2923125886', '2613227703', '2516802996', '2733181445',
  '0985076858', '3837406499', '0616313424', '2010571153', '0504507574', '2147762895',
  '3761216812', '1165140061', '1873322290', '1993432507'
];

/* ---------------- utilidades ---------------- */

function texto_(v) { return String(v == null ? '' : v).trim(); }

function hoy_() {
  return Utilities.formatDate(new Date(), 'America/Santiago', 'yyyy-MM-dd');
}

function token_() {
  var p = PropertiesService.getScriptProperties();
  var t = p.getProperty('TOKEN_API');
  if (!t) { t = Utilities.getUuid().replace(/-/g, '').slice(0, 24); p.setProperty('TOKEN_API', t); }
  return t;
}

function hoja_(nombre) {
  var sh = SpreadsheetApp.getActive().getSheetByName(nombre);
  if (!sh) {
    sh = SpreadsheetApp.getActive().insertSheet(nombre);
  }
  return sh;
}

function normalizarCodigo_(v) {
  var s = texto_(v).replace(/\s+/g, '');
  var m = s.match(/(\d{10})/);
  return m ? m[1] : s;
}

var _CB = '';

function json_(obj) {
  var s = JSON.stringify(obj);
  if (_CB) {
    return ContentService.createTextOutput(_CB + '(' + s + ')')
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return ContentService.createTextOutput(s).setMimeType(ContentService.MimeType.JSON);
}

function falla_(codigo, mensaje, extra) {
  var o = { ok: false, error: mensaje, codigo_error: codigo };
  // extra nunca pisa ok, error ni codigo_error (antes un rechazo con el resultado adjunto salía con ok: true)
  if (extra) { for (var k in extra) { if (!(k in o)) { o[k] = extra[k]; } } }
  return json_(o);
}

function requiereToken_(e) {
  var k = texto_(e.parameter.k);
  return k && k === token_();
}

/* ---------------- inicialización ---------------- */

function inicializar_() {
  var sh = hoja_(HOJA);
  var primera = sh.getRange(1, 1, 1, CABECERA.length).getValues()[0];
  if (texto_(primera[0]) !== CABECERA[0]) {
    sh.clear();
    sh.getRange(1, 1, 1, CABECERA.length).setValues([CABECERA]);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, CABECERA.length).setFontWeight('bold');
    sh.getRange('A:A').setNumberFormat('@');
    sh.getRange('D:F').setNumberFormat('@');
    try { SpreadsheetApp.getActive().setSpreadsheetTimeZone('America/Santiago'); } catch (err) { }
    var filas = CODIGOS.map(function (c) {
      var f = new Array(CABECERA.length).fill('');
      f[0] = c; f[1] = PRODUCTO; f[2] = PRODUCTO_NOMBRE; f[3] = FACTURA;
      f[4] = EMITIDO; f[5] = VENCE; f[6] = 'DISPONIBLE'; f[14] = ORIGEN;
      return f;
    });
    sh.getRange(2, 1, filas.length, CABECERA.length).setValues(filas);
    sh.getRange(2, 1, filas.length, 1).setNumberFormat('@');
    sh.setColumnWidth(1, 110);
  }
  var mv = hoja_(HOJA_MOV);
  if (texto_(mv.getRange(1, 1).getValue()) !== 'fecha') {
    mv.clear();
    mv.getRange(1, 1, 1, 6).setValues([['fecha', 'codigo', 'accion', 'grua', 'sector', 'quien']]);
    mv.setFrozenRows(1);
  }
  var ma = hoja_(HOJA_MAESTRO);
  if (texto_(ma.getRange(1, 1).getValue()) !== 'gruas') {
    ma.clear();
    ma.getRange(1, 1, 1, 2).setValues([['gruas', 'sectores']]);
    ma.getRange(2, 1, GRUAS.length, 1).setValues(GRUAS.map(function (g) { return [g.id + ' · ' + g.nombre]; }));
    ma.getRange(2, 2, SECTORES.length, 1).setValues(SECTORES.map(function (s) { return [s]; }));
  }
}

function leerMaestro_() {
  var ma = hoja_(HOJA_MAESTRO);
  var gruas = [], sectores = [];
  var datos = ma.getRange(2, 1, Math.max(ma.getLastRow(), 1), 2).getValues();
  datos.forEach(function (f) {
    var g = texto_(f[0]), s = texto_(f[1]);
    if (g && gruas.indexOf(g) === -1) { gruas.push(g); }
    if (s && sectores.indexOf(s) === -1) { sectores.push(s); }
  });
  return { gruas: gruas, sectores: sectores };
}

/* ---------------- lectura ---------------- */

function indiceCodigos_(sh) {
  var ultima = sh.getLastRow();
  if (ultima < 2) { return {}; }
  var cods = sh.getRange(2, 1, ultima - 1, 1).getValues();
  var idx = {};
  for (var i = 0; i < cods.length; i++) { idx[texto_(cods[i][0])] = i + 2; }
  return idx;
}

function estadoVisible_(estado, vence) {
  var e = texto_(estado).toUpperCase() || 'DISPONIBLE';
  if (e === 'USADO' || e === 'REVISAR') { return e; }
  var h = hoy_();
  if (vence && fecha_(vence) < h) { return 'VENCIDO'; }
  return 'DISPONIBLE';
}

function fecha_(v) {
  if (v instanceof Date) { return Utilities.formatDate(v, 'America/Santiago', 'yyyy-MM-dd'); }
  return texto_(v);
}

function filaAObjeto_(f) {
  return {
    codigo: texto_(f[0]), producto: texto_(f[1]), producto_nombre: texto_(f[2]),
    factura: texto_(f[3]), emitido: fecha_(f[4]), vence: fecha_(f[5]),
    estado: estadoVisible_(f[6], fecha_(f[5])),
    grua: texto_(f[7]), sector: texto_(f[8]), usado_por: texto_(f[9]),
    usado_en: f[10] instanceof Date ? f[10].toISOString() : texto_(f[10]),
    nota: texto_(f[11]), lipigas_estado: texto_(f[12]),
    lipigas_consultado: f[13] instanceof Date ? f[13].toISOString() : texto_(f[13])
  };
}

function listar_(e) {
  inicializar_();
  var sh = hoja_(HOJA);
  var ultima = sh.getLastRow();
  var filas = ultima > 1 ? sh.getRange(2, 1, ultima - 1, CABECERA.length).getValues() : [];
  var cupones = filas.map(filaAObjeto_);
  var disponibles = 0, usados = 0, revisar = 0;
  cupones.forEach(function (c) {
    if (c.estado === 'DISPONIBLE') { disponibles++; }
    else if (c.estado === 'USADO') { usados++; }
    else if (c.estado === 'REVISAR') { revisar++; }
  });
  return json_({
    ok: true, actualizado: new Date().toISOString(),
    resumen: { total: cupones.length, disponibles: disponibles, usados: usados, revisar: revisar },
    cupones: cupones
  });
}

function cupon_(e) {
  inicializar_();
  var codigo = normalizarCodigo_(e.parameter.codigo || e.parameter.cod);
  var sh = hoja_(HOJA);
  var fila = indiceCodigos_(sh)[codigo];
  if (!fila) { return falla_('no_encontrado', 'Ese cupón no está en la lista.', { codigo: codigo }); }
  var datos = sh.getRange(fila, 1, 1, CABECERA.length).getValues()[0];
  return json_({ ok: true, cupon: filaAObjeto_(datos) });
}

/* ---------------- escritura ---------------- */

function marcarUsado_(cuerpo) {
  inicializar_();
  var codigo = normalizarCodigo_(cuerpo.codigo);
  var grua = texto_(cuerpo.grua);
  var sector = texto_(cuerpo.sector);
  var quien = texto_(cuerpo.quien);

  if (!codigo) { return falla_('falta_codigo', 'Falta el código del cupón.'); }
  if (!grua) { return falla_('falta_grua', 'Elige la grúa.'); }
  if (!quien) { return falla_('falta_quien', 'Escribe tu nombre.'); }

  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var sh = hoja_(HOJA);
    var fila = indiceCodigos_(sh)[codigo];
    if (!fila) { return falla_('no_encontrado', 'Ese cupón no está en la lista.', { codigo: codigo }); }
    var datos = sh.getRange(fila, 1, 1, CABECERA.length).getValues()[0];
    var actual = filaAObjeto_(datos);
    if (actual.estado === 'USADO') {
      return falla_('ya_usado', 'Ese cupón ya figura usado por ' + (actual.usado_por || 'otra persona') + '.', { cupon: actual });
    }
    if (actual.estado === 'VENCIDO') {
      return falla_('vencido', 'Ese cupón venció el ' + actual.vence + '.', { cupon: actual });
    }
    var ahora = new Date();
    sh.getRange(fila, 7).setValue('USADO');
    sh.getRange(fila, 8).setValue(grua);
    sh.getRange(fila, 9).setValue(sector);
    sh.getRange(fila, 10).setValue(quien);
    sh.getRange(fila, 11).setValue(ahora);
    anotarMov_(ahora, codigo, 'usar', grua, sector, quien);
    return json_({ ok: true, cupon: filaAObjeto_(sh.getRange(fila, 1, 1, CABECERA.length).getValues()[0]) });
  } finally {
    lock.releaseLock();
  }
}

function liberar_(cuerpo) {
  inicializar_();
  var codigo = normalizarCodigo_(cuerpo.codigo);
  var motivo = texto_(cuerpo.motivo);
  var quien = texto_(cuerpo.quien);
  if (!codigo) { return falla_('falta_codigo', 'Falta el código del cupón.'); }

  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var sh = hoja_(HOJA);
    var fila = indiceCodigos_(sh)[codigo];
    if (!fila) { return falla_('no_encontrado', 'Ese cupón no está en la lista.', { codigo: codigo }); }
    var actual = filaAObjeto_(sh.getRange(fila, 1, 1, CABECERA.length).getValues()[0]);
    if (actual.estado !== 'USADO') {
      return falla_('no_usado', 'Ese cupón no está marcado como usado.');
    }
    var ahora = new Date();
    sh.getRange(fila, 7).setValue('DISPONIBLE');
    sh.getRange(fila, 8).setValue('');
    sh.getRange(fila, 9).setValue('');
    sh.getRange(fila, 10).setValue('');
    sh.getRange(fila, 11).setValue('');
    sh.getRange(fila, 12).setValue(motivo || 'Liberado por ' + (quien || 'planta'));
    anotarMov_(ahora, codigo, 'liberar', '', '', quien || motivo);
    return json_({ ok: true, cupon: filaAObjeto_(sh.getRange(fila, 1, 1, CABECERA.length).getValues()[0]) });
  } finally {
    lock.releaseLock();
  }
}

function guardarLipigas_(cuerpo) {
  inicializar_();
  var codigo = normalizarCodigo_(cuerpo.codigo);
  var estado = texto_(cuerpo.estado);
  if (!codigo || !estado) { return falla_('faltan_datos', 'Falta el código o el estado de Lipigas.'); }

  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var sh = hoja_(HOJA);
    var fila = indiceCodigos_(sh)[codigo];
    if (!fila) { return falla_('no_encontrado', 'Ese cupón no está en la lista.', { codigo: codigo }); }
    sh.getRange(fila, 13).setValue(estado);
    sh.getRange(fila, 14).setValue(new Date());
    var actual = filaAObjeto_(sh.getRange(fila, 1, 1, CABECERA.length).getValues()[0]);
    if (esCanjeado_(estado) && actual.estado === 'DISPONIBLE') {
      sh.getRange(fila, 7).setValue('USADO');
      sh.getRange(fila, 10).setValue('Lipigas');
      sh.getRange(fila, 11).setValue(new Date());
      actual = filaAObjeto_(sh.getRange(fila, 1, 1, CABECERA.length).getValues()[0]);
    }
    return json_({ ok: true, cupon: actual });
  } finally {
    lock.releaseLock();
  }
}

function esCanjeado_(estado) {
  var t = texto_(estado);
  if (/habilitado para canjear|^DISPONIBLE\b/i.test(t)) { return false; }
  return /ya fue canjead|canjead|utiliz|usad|ocupad|^CANJEADO\b/i.test(t);
}

function anotarMov_(fecha, codigo, accion, grua, sector, quien) {
  var mv = hoja_(HOJA_MOV);
  mv.appendRow([fecha, codigo, accion, grua, sector, quien]);
}

/* ---------------- carga de lotes (solo Jorge) ---------------- */

function sha256Hex_(t) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(t), Utilities.Charset.UTF_8)
    .map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
}

function esAdmin_(e) {
  var ka = texto_(e.parameter.ka);
  return ka.length >= 12 && sha256Hex_(ka) === HUELLA_CLAVE_ADMIN;
}

function hojaLotes_() {
  var sh = hoja_(HOJA_LOTES);
  if (texto_(sh.getRange(1, 1).getValue()) !== 'fecha') {
    sh.clear();
    sh.getRange(1, 1, 1, 8).setValues([['fecha', 'archivo', 'huella_pdf', 'factura', 'cupones_pdf', 'nuevos', 'ya_existian', 'codigos']]);
    sh.setFrozenRows(1);
    sh.getRange('C:D').setNumberFormat('@');
  }
  return sh;
}

function lotesPrevios_() {
  var sh = hojaLotes_();
  var u = sh.getLastRow();
  if (u < 2) return [];
  return sh.getRange(2, 1, u - 1, 7).getValues().map(function (f) {
    return { fecha: f[0] instanceof Date ? f[0].toISOString() : texto_(f[0]), archivo: texto_(f[1]), huella: texto_(f[2]),
      factura: texto_(f[3]), cupones_pdf: f[4], nuevos: f[5], ya_existian: f[6] };
  });
}

function cargarLote_(e) {
  inicializar_();
  var cods = texto_(e.parameter.cods).split(',').map(normalizarCodigo_).filter(function (c) { return /^\d{10}$/.test(c); });
  var factura = normalizarCodigo_(e.parameter.factura);
  var emitido = texto_(e.parameter.emitido), vence = texto_(e.parameter.vence);
  var producto = texto_(e.parameter.producto) || PRODUCTO_NOMBRE;
  var archivo = texto_(e.parameter.archivo), huella = texto_(e.parameter.huella);
  var simular = texto_(e.parameter.simular) === '1';
  if (!cods.length) { return falla_('sin_cupones', 'No llegaron códigos de cupón.'); }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(vence)) { return falla_('sin_vencimiento', 'Falta la fecha de vencimiento del lote.'); }

  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var sh = hoja_(HOJA);
    var idx = indiceCodigos_(sh);
    var vistos = {}, nuevos = [], existentes = [], repetidosPdf = [];
    cods.forEach(function (c) {
      if (vistos[c]) { repetidosPdf.push(c); return; }
      vistos[c] = true;
      if (idx[c]) {
        var f = filaAObjeto_(sh.getRange(idx[c], 1, 1, CABECERA.length).getValues()[0]);
        existentes.push({ codigo: c, estado: f.estado, factura: f.factura });
      } else { nuevos.push(c); }
    });
    var previos = lotesPrevios_();
    var mismoPdf = previos.filter(function (l) { return huella && l.huella === huella; })[0] || null;
    var mismaFactura = previos.filter(function (l) { return factura && l.factura === factura; })[0] || null;
    var res = { ok: true, simulado: simular, cupones_pdf: cods.length, nuevos: nuevos, ya_existian: existentes,
      repetidos_en_pdf: repetidosPdf, mismo_pdf: mismoPdf, misma_factura: mismaFactura, factura: factura, vence: vence };
    if (simular) { return json_(res); }
    if (mismoPdf) { return falla_('pdf_repetido', 'Este PDF ya se cargó el ' + mismoPdf.fecha.slice(0, 10) + '.', res); }
    if (!nuevos.length) { return falla_('sin_nuevos', 'Todos los cupones de este PDF ya estaban cargados.', res); }

    var filas = nuevos.map(function (c) {
      var f = new Array(CABECERA.length).fill('');
      f[0] = c; f[1] = PRODUCTO; f[2] = producto; f[3] = factura; f[4] = emitido; f[5] = vence;
      f[6] = 'DISPONIBLE'; f[14] = archivo || 'PDF';
      return f;
    });
    var desde = sh.getLastRow() + 1;
    sh.getRange(desde, 1, filas.length, 1).setNumberFormat('@');
    sh.getRange(desde, 4, filas.length, 3).setNumberFormat('@');
    sh.getRange(desde, 1, filas.length, CABECERA.length).setValues(filas);
    var ahora = new Date();
    hojaLotes_().appendRow([ahora, archivo, huella, factura, cods.length, nuevos.length, existentes.length, nuevos.join(' ')]);
    nuevos.forEach(function (c) { anotarMov_(ahora, c, 'cargar', '', '', 'Jorge (lote ' + factura + ')'); });
    res.cargados = nuevos.length;
    return json_(res);
  } finally {
    lock.releaseLock();
  }
}

/* ---------------- router ---------------- */

function doGet(e) {
  var r = texto_(e.parameter.r) || 'list';
  var cb = texto_(e.parameter.cb);
  _CB = /^[A-Za-z_][A-Za-z0-9_]*$/.test(cb) ? cb : '';
  if (r === 'ping') { return json_({ ok: true, version: 'v1' }); }
  if (r === 'cargar' || r === 'lotes') {
    if (!esAdmin_(e)) { return falla_('clave', 'Clave de administración inválida.'); }
    if (r === 'lotes') { return json_({ ok: true, lotes: lotesPrevios_() }); }
    return cargarLote_(e);
  }
  if (!requiereToken_(e)) { return falla_('token', 'Token inválido.'); }
  if (r === 'list') { return listar_(e); }
  if (r === 'cupon') { return cupon_(e); }
  if (r === 'usar') {
    return marcarUsado_({
      codigo: e.parameter.codigo || e.parameter.cod, grua: e.parameter.grua,
      sector: e.parameter.sector, quien: e.parameter.quien
    });
  }
  if (r === 'liberar') {
    return liberar_({ codigo: e.parameter.codigo || e.parameter.cod, motivo: e.parameter.motivo, quien: e.parameter.quien });
  }
  if (r === 'meta') { inicializar_(); return json_({ ok: true, maestro: leerMaestro_() }); }
  if (r === 'reiniciar') {
    SpreadsheetApp.getActive().getSheetByName(HOJA).clear();
    inicializar_();
    return json_({ ok: true, reiniciado: true, total: CODIGOS.length });
  }
  return falla_('ruta', 'Ruta desconocida: ' + r);
}

function doPost(e) {
  var r = texto_(e.parameter.r);
  if (!requiereToken_(e)) { return falla_('token', 'Token inválido.'); }
  var cuerpo = {};
  try { cuerpo = JSON.parse(texto_(e.postData && e.postData.contents) || '{}'); } catch (err) { cuerpo = {}; }
  if (r === 'usar') { return marcarUsado_(cuerpo); }
  if (r === 'liberar') { return liberar_(cuerpo); }
  if (r === 'lipigas') { return guardarLipigas_(cuerpo); }
  return falla_('ruta', 'Ruta desconocida: ' + r);
}

