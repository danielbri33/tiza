# Conectar una planilla de Google Sheets

Tiza mantiene al día una planilla de la academia y recibe los cambios que se hacen en la pestaña **Alumnos**.

| Pestaña                                   | Quién escribe   | Qué pasa                                               |
| ----------------------------------------- | --------------- | ------------------------------------------------------ |
| Clases, Asistencia, Pagos y Liquidaciones | Solo Tiza       | Se actualizan cada minuto. Están protegidas.           |
| Alumnos                                   | La academia     | Cada fila se valida y se guarda; "Estado" dice ✅ o ❌ |

Son tres partes: la **A** la hace una vez quien administra el servidor; la **B** y la **C**, la dueña o el dueño de cada academia.

## A. Configurar el servidor (una vez)

Tiza escribe en las planillas con una _cuenta de servicio_: un usuario de Google para programas, con su propio correo.

1. En [Google Cloud Console](https://console.cloud.google.com/), crea un proyecto (o elige uno).
2. En **APIs y servicios → Biblioteca**, busca **Google Sheets API** y habilítala.
3. En **IAM y administración → Cuentas de servicio**, crea una. No necesita ningún rol del proyecto.
4. Entra a la cuenta, pestaña **Claves → Agregar clave → Crear clave nueva → JSON**. Se descarga un archivo. Si Google dice que la creación de claves está inhabilitada, es una política de tu organización de Google Cloud (`iam.disableServiceAccountKeyCreation`): quien la administra puede hacer una excepción para este proyecto.
5. Copia dos valores de ese archivo a las variables de entorno (en local, `.env`):

   | Variable                              | Valor del JSON                                       |
   | ------------------------------------- | ---------------------------------------------------- |
   | `GOOGLE_SHEETS_SERVICE_ACCOUNT_EMAIL` | `client_email`                                       |
   | `GOOGLE_SHEETS_PRIVATE_KEY`           | `private_key`, en una línea y con los `\n` tal cual  |

6. Revisa que también estén `CREDENTIALS_KEY` (cifra la clave del script) y `APP_URL` (la dirección pública de Tiza). `.env.example` explica cómo generar la primera.
7. Reinicia el servidor y borra el JSON descargado.

> La clave privada permite editar todas las planillas compartidas con esa cuenta. No la subas al repositorio ni la mandes por correo.

Las escrituras salen del outbox, que procesa una tarea de Inngest cada minuto. Si Inngest no está corriendo, la planilla no se llena.

## B. Conectar la planilla (la academia)

1. Crea una planilla en Google Sheets. Lo más simple es que sea nueva: si usas una con pestañas llamadas Clases, Asistencia, Pagos, Liquidaciones o Alumnos, **renómbralas antes**, porque Tiza escribe encima.
2. En Tiza, entra a **Administración → Integraciones**. Ahí aparece el correo de la cuenta de servicio.
3. En la planilla, **Compartir** con ese correo como **Editor**.
4. Pega el enlace de la planilla en Tiza y presiona **Conectar planilla**.

En un par de minutos aparecen las cinco pestañas: clases de 60 días hacia atrás y hacia adelante, pagos y liquidaciones del último año, y todos los alumnos.

## C. Editar alumnos desde la planilla (la academia)

1. En Integraciones, sección **Editar alumnos desde la planilla**, presiona **Copiar script**.
2. En la planilla, abre **Extensiones → Apps Script**, reemplaza lo que haya por el script y guarda.
3. En Tiza, presiona **Crear clave**. Deja abierta la página: la clave se muestra una sola vez.
4. Recarga la planilla. Aparece el menú **Tiza**; elige **Conectar con Tiza**.
5. Google pide permiso la primera vez. Puede avisar que no verificó la aplicación: es el script que acabas de pegar, y solo accede a esa planilla. Acepta y, si hace falta, elige de nuevo **Conectar con Tiza**.
6. Pega la dirección y la clave.

Para probar, cambia el colegio de un alumno. En unos segundos "Estado" debería decir **✅ Guardado**.

### Cómo llenar la pestaña Alumnos

| Columna          | Obligatoria             | Detalle                                                                  |
| ---------------- | ----------------------- | ------------------------------------------------------------------------ |
| ID               | La llena Tiza           | No la edites. Vacía significa alumno nuevo.                              |
| Nombre           | Sí                      | Hasta 120 caracteres.                                                    |
| Correo           | Si es mayor de edad     | Es su cuenta: una vez puesto, no se cambia desde aquí.                   |
| Menor de edad    | Sí                      | "Sí", "No" o una casilla. En un alumno que ya existe no se cambia.       |
| Correo apoderado | Si es menor de edad     | Recibe la invitación y da el consentimiento.                             |
| Nivel y Colegio  | No                      | Si las vacías, se borran en Tiza.                                        |
| Estado           | La llena Tiza           | ✅ si se guardó; ❌ y el motivo si no.                                   |

- **Menor nuevo:** se crea su ficha y se invita al apoderado.
- **Mayor de edad nuevo:** se le invita; su ficha se crea cuando acepta.
- **Borrar una fila** no borra al alumno en Tiza.
- **Pegar muchas filas:** se envían hasta 100 por vez. Para cargas grandes conviene **Administración → Excel**.

### Quién puede editar

Los cambios se guardan con los permisos de quien creó la clave. Por eso, **quien pueda editar la planilla puede cambiar alumnos**: compártela solo con personas de confianza. Si la clave se filtra, crea una nueva en Integraciones (la anterior deja de servir al instante) y repite los pasos 4 a 6.

## Si algo falla

| Lo que ves                                       | Qué hacer                                                                                        |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| "Falta configurar Google en el servidor"         | Faltan las variables de la parte A, o no se reinició el servidor.                                |
| "La planilla no está compartida con…"            | Compártela como **Editor** con ese correo y vuelve a conectarla. Revisa que la API esté activa.  |
| Se queda en "Copiando los datos…"                | Inngest no está corriendo.                                                                       |
| "❌ La clave no es válida"                       | Se creó otra clave después. Crea una y elige de nuevo **Conectar con Tiza**.                     |
| "❌ Tiza no respondió"                           | Cuando vuelva, selecciona las filas y usa **Tiza → Enviar las filas seleccionadas**.             |
| "❌ Esta planilla no es la que está conectada…"  | El script está en una copia. Conecta esa planilla en Tiza o edita la original.                   |
| "Estado" no cambia al editar                     | Falta **Conectar con Tiza**, o se renombró la pestaña o alguno de sus encabezados.               |

## Probarlo en local

Google no puede llamar a `localhost`, así que la parte C necesita un túnel (por ejemplo, ngrok):

1. Levanta Tiza con `pnpm dev` e Inngest con `pnpm dlx inngest-cli@latest dev`.
2. Abre un túnel al puerto 3000 y pon su dirección en `APP_URL`.
3. Reinicia `pnpm dev` y crea la clave: la dirección que muestra Tiza ya será la del túnel.

Las partes A y B funcionan sin túnel.

## Cómo está hecho

- **App → Sheets:** cada caso de uso escribe un evento en `outbox_events`; el procesador lo convierte en filas ([`sheets.ts`](../src/modules/integrations/application/sheets.ts)).
- **Sheets → App:** [`Code.gs`](../apps-script/Code.gs) envía la fila a `POST /api/webhooks/sheets/{organización}` con dos cabeceras: `X-Tiza-Timestamp` y `X-Tiza-Signature`, que es el HMAC-SHA256 de `{timestamp}.{cuerpo}`. Una firma de más de 5 minutos se rechaza.
- **Reintentos:** cada envío lleva un `eventId`; si se repite, Tiza devuelve la misma respuesta sin guardar de nuevo.
- **Por qué solo Alumnos se edita en ambos lados:** [ADR 0001](adr/0001-sheets-sin-sincronizacion-libre.md).
