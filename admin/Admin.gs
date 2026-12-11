/*************************************************************
 * Cupones de gas · Carga de lotes (solo administración)
 *
 * Web app propia con acceso solo para cuentas de recupac.cl.
 * Google pide la cuenta al entrar y aquí se revisa la lista de correos.
 * Sin clave de administración.
 *
 * La lógica de carga es la del backend: admin/construir.cjs copia
 * backend/Code.gs a Backend.gs, renombra doGet/doPost y abre el libro por ID.
 *************************************************************/

var ID_LIBRO = '1RlieiMvX6-9tWTVu3QbtmTEovdP4NYdMuOCQdEjK7C4';
var ADMINS = ['jorge.honores@recupac.cl'];

var _libro = null;
function libro_() {
  if (!_libro) { _libro = SpreadsheetApp.openById(ID_LIBRO); }
  return _libro;
}

function correo_() {
  return String(Session.getActiveUser().getEmail() || '').trim().toLowerCase();
}

function autorizado_() {
  return ADMINS.indexOf(correo_()) !== -1;
}

function exigirAdmin_() {
  if (!autorizado_()) { throw new Error('Sin acceso: esta página es solo para administración.'); }
}

function doGet() {
  if (!autorizado_()) {
    var quien = correo_();
    return HtmlService.createHtmlOutput(
      '<p style="font-family:system-ui,sans-serif;padding:24px">Sin acceso. Esta página es solo para administración' +
      (quien ? ' (entraste como ' + quien.replace(/[<>&"]/g, '') + ')' : '') + '.</p>')
      .setTitle('Cargar cupones de gas');
  }
  var t = HtmlService.createTemplateFromFile('Pagina');
  t.correo = correo_();
  return t.evaluate()
    .setTitle('Cargar cupones de gas')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

// Lo que devuelve el backend viene como TextOutput JSON: se pasa a objeto.
function aObjeto_(salida) {
  return JSON.parse(salida.getContent());
}

function adminLotes() {
  exigirAdmin_();
  return { ok: true, lotes: lotesPrevios_() };
}

function adminCargar(p) {
  exigirAdmin_();
  _CB = '';
  return aObjeto_(cargarLote_({ parameter: p || {} }));
}
