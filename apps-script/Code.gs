/**
 * Tiza · Google Sheets → App
 *
 * Cada vez que alguien edita la pestaña "Alumnos", envía la fila a Tiza
 * (firmada con HMAC-SHA256) y escribe la respuesta en "Estado": ✅ o ❌.
 *
 * Instalación: Extensiones → Apps Script, pega este archivo, guarda y recarga
 * la planilla. Después, menú Tiza → Conectar con Tiza.
 *
 * @OnlyCurrentDoc  (pide permiso solo para esta planilla, no para todo tu Drive)
 */
var TAB = "Alumnos";
var STATUS = "Estado";
var ID = "ID";
/** Al pegar muchas filas: más que esto no cabe en el tiempo que da Google. */
var MAX_ROWS = 100;

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu("Tiza")
    .addItem("Conectar con Tiza", "connectTiza")
    .addItem("Enviar las filas seleccionadas", "sendSelection")
    .addToUi();
}

/** Pide la dirección y la clave (pantalla Integraciones de Tiza) e instala el aviso de edición. */
function connectTiza() {
  var ui = SpreadsheetApp.getUi();
  var url = ui.prompt("Conectar con Tiza", "Pega la dirección:", ui.ButtonSet.OK_CANCEL);
  if (url.getSelectedButton() !== ui.Button.OK) return;
  var key = ui.prompt("Conectar con Tiza", "Pega la clave:", ui.ButtonSet.OK_CANCEL);
  if (key.getSelectedButton() !== ui.Button.OK) return;

  PropertiesService.getScriptProperties().setProperties({
    TIZA_URL: url.getResponseText().trim(),
    TIZA_KEY: key.getResponseText().trim(),
  });
  // Uno solo, aunque se conecte varias veces.
  ScriptApp.getProjectTriggers().forEach(function (trigger) {
    if (trigger.getHandlerFunction() === "onStudentEdit") ScriptApp.deleteTrigger(trigger);
  });
  ScriptApp.newTrigger("onStudentEdit")
    .forSpreadsheet(SpreadsheetApp.getActive())
    .onEdit()
    .create();
  ui.alert("Listo. Edita la pestaña " + TAB + " y mira la columna " + STATUS + ".");
}

/** Activador instalable: se ejecuta cuando una persona edita (no cuando escribe Tiza). */
function onStudentEdit(e) {
  if (e && e.range) sendRange(e.range);
}

/** Para reintentar, o para enviar filas que ya estaban escritas. */
function sendSelection() {
  sendRange(SpreadsheetApp.getActiveRange());
}

function sendRange(range) {
  var sheet = range.getSheet();
  if (sheet.getName() !== TAB) return;
  var width = sheet.getLastColumn();
  var headers = sheet.getRange(1, 1, 1, width).getValues()[0].map(String);
  var statusColumn = headers.indexOf(STATUS) + 1;
  var idColumn = headers.indexOf(ID) + 1;
  if (!statusColumn || !idColumn) return;
  // Si solo se tocó "Estado", no hay nada que enviar.
  if (range.getColumn() === statusColumn && range.getNumColumns() === 1) return;

  var first = Math.max(range.getRow(), 2);
  var last = Math.min(range.getLastRow(), sheet.getLastRow());

  // De a una edición a la vez: la siguiente ya ve el ID que escribió la anterior.
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(60000)) {
    if (first <= last) {
      sheet
        .getRange(first, statusColumn)
        .setValue("❌ Había muchos cambios a la vez. Usa Tiza → Enviar las filas seleccionadas.");
    }
    return;
  }
  try {
    for (var r = first; r <= last; r++) {
      var status = sheet.getRange(r, statusColumn);
      if (r - first >= MAX_ROWS) {
        status.setValue("❌ Sin enviar: selecciona desde aquí y usa Tiza → Enviar las filas.");
        break;
      }
      var values = sheet.getRange(r, 1, 1, width).getValues()[0];
      var row = {};
      var empty = true;
      headers.forEach(function (header, i) {
        if (!header || header === STATUS) return;
        row[header] = values[i] instanceof Date ? values[i].toISOString() : values[i];
        // Una casilla sin marcar (false) no cuenta como escrita.
        if (values[i] !== "" && values[i] !== false) empty = false;
      });
      if (empty) {
        status.clearContent();
        continue;
      }
      var answer = sendRow(row);
      status.setValue(answer.status);
      if (answer.id) sheet.getRange(r, idColumn).setValue(answer.id);
      SpreadsheetApp.flush();
    }
  } finally {
    lock.releaseLock();
  }
}

/** Envía una fila. Si Tiza no responde, reintenta con el mismo eventId (no se duplica). */
function sendRow(row) {
  var properties = PropertiesService.getScriptProperties();
  var url = properties.getProperty("TIZA_URL");
  var key = properties.getProperty("TIZA_KEY");
  if (!url || !key) return { status: "❌ Falta conectar: menú Tiza → Conectar con Tiza." };

  var body = JSON.stringify({
    eventId: Utilities.getUuid(),
    spreadsheetId: SpreadsheetApp.getActive().getId(),
    row: row,
  });
  for (var attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) Utilities.sleep(1000 * attempt);
    try {
      var timestamp = String(Date.now());
      var response = UrlFetchApp.fetch(url, {
        method: "post",
        contentType: "application/json",
        payload: body,
        headers: {
          "X-Tiza-Timestamp": timestamp,
          "X-Tiza-Signature": sign(timestamp + "." + body, key),
        },
        muteHttpExceptions: true,
      });
      var code = response.getResponseCode();
      if (code === 200) return JSON.parse(response.getContentText());
      if (code === 401) return { status: "❌ La clave no es válida. Crea otra en Tiza y reconecta." };
      if (code < 500) return { status: "❌ Tiza no aceptó la fila (" + code + ")." };
    } catch (error) {
      console.error(error);
    }
  }
  return { status: "❌ Tiza no respondió. Usa Tiza → Enviar las filas seleccionadas." };
}

/** HMAC-SHA256 en hexadecimal. Apps Script entrega bytes con signo (-128 a 127). */
function sign(message, key) {
  return Utilities.computeHmacSha256Signature(message, key, Utilities.Charset.UTF_8)
    .map(function (byte) {
      return ("0" + (byte & 0xff).toString(16)).slice(-2);
    })
    .join("");
}
