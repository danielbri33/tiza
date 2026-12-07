# Tiza · Especificación v1

> Nombre provisional. Plataforma web (SaaS) para academias de reforzamiento escolar y preuniversitario PAES en Chile. También sirve a profesores independientes.
> Proyecto 01 del portafolio. Fecha: diciembre 2026.

**Problema:** las academias pequeñas agendan por WhatsApp, llevan pagos y liquidaciones en planillas y pierden plata por inasistencias y cobros olvidados.
**Solución:** agenda, cobranza, liquidación de profesores y seguimiento de alumnos en un solo lugar, conectado en tiempo real con Google Sheets.
**Principio:** pocas cosas, resueltas como en un producto real.

---

## 1. Concepto
- **Espacio** = una cuenta (organización). Una academia tiene N profes; un profe independiente es un espacio de 1 miembro. Mismo código y mismo modelo para ambos.
- Sin marketplace. Motivo: el problema de un marketplace es atraer oferta y demanda y generar confianza (verificar a profes que trabajan con menores), no la ingeniería. Se explica en el README.
- **4 módulos de la v1:** Clases y agenda · Cobranza · Liquidación de profesores ⭐ · Seguimiento.

## 2. Usuarios y roles
| Rol | Resumen |
|---|---|
| Dueño | Todo. Único que aprueba liquidaciones, anula pagos y cambia tarifas. |
| Admin | Operación: alumnos, agenda, pagos, conciliación. Prepara liquidaciones. |
| Profe | Solo sus clases y sus alumnos. No ve montos de pagos. |
| Apoderado | Sus pupilos: agenda, progreso, estado de cuenta, pagar, reservar. |
| Alumno | Clases, tareas, materiales. Menor de 18: cuenta limitada creada por el apoderado, sin pagos. Mayor: cuenta completa. |
| Soporte plataforma | Solo lectura en cualquier espacio, siempre auditado. |

- Los roles están en la **membresía** (usuario + espacio + rol). Una persona puede tener varios roles y estar en varios espacios.
- Un apoderado puede tener varios pupilos; un alumno puede tener hasta 2 apoderados (1 es el responsable de pago).
- **Ingreso:** el personal entra con Google o contraseña, con 2FA (TOTP) obligatorio para dueño y admin. Las familias entran con enlace mágico por correo. Las altas son solo por invitación (enlace de un solo uso, vence en 7 días).
- **Consentimiento** del apoderado registrado para menores (Ley 21.719): quién lo dio, cuándo y qué versión del texto.
- **Demo:** botones "Entrar como dueña / admin / profe / apoderado / alumno".

### Matriz de permisos
(✅ modifica · 👁 ve · ❌ no ve)
| Acción | Dueño | Admin | Profe | Apoderado | Alumno |
|---|---|---|---|---|---|
| Configurar academia | ✅ | 👁 | ❌ | ❌ | ❌ |
| Invitar / dar de baja personal | ✅ | ✅ solo profes | ❌ | ❌ | ❌ |
| Datos de alumnos y apoderados | ✅ | ✅ | 👁 sus alumnos | ✅ contacto de sus pupilos | 👁 suyos |
| Disponibilidad del profe | ✅ | ✅ | ✅ la suya | ❌ | ❌ |
| Reservar / cancelar / reagendar | ✅ | ✅ | ✅ sus clases | ✅ sus pupilos (respeta plazo) | ✅ si es mayor · 👁 si es menor |
| Asistencia | ✅ | ✅ corrige con motivo | ✅ sus clases | 👁 | 👁 |
| Notas, tareas, materiales | ✅ | 👁 | ✅ sus alumnos | 👁 | 👁 y entrega tareas |
| Estado de cuenta y pagos | ✅ | ✅ registra y concilia | ❌ | 👁 y paga | mayor 👁 y paga · menor ❌ |
| Anular pago / reembolsar | ✅ | pide al dueño | ❌ | ❌ | ❌ |
| Liquidaciones | ✅ aprueba y marca pagada | ✅ prepara | 👁 las suyas y objeta | ❌ | ❌ |
| Reportes | ✅ | ✅ operativos | 👁 suyos | 👁 de su pupilo | ❌ |
| Auditoría | 👁 | ❌ | ❌ | ❌ | ❌ |

## 3. Flujos
**Reservar**
- *Horario fijo:* el alumno se inscribe en un **grupo** (ej. "PAES M1 · Grupo A", lun y mié 17:00, máx. 8 alumnos). Las clases del mes se generan solas desde la regla semanal y se saltan los feriados chilenos.
- *Clase puntual:* asignatura → profe → horario libre → confirmar. Descuenta del paquete o se paga en el momento. El horario queda **retenido 10 min** mientras se paga.

**Pagar**
- Plan mensual: el cargo se genera el día 1 y vence el día 5.
- Paquete o clase suelta: se paga antes de la clase.

**Hacer la clase**
- Presencial (dirección y sala) u online (enlace generado, ver sección 6).

**Asistencia**
- El profe marca *presente / ausente con aviso / ausente sin aviso* desde que empieza la clase y hasta **48 h** después. Después se bloquea: solo el admin corrige, con motivo, y queda en la auditoría.
- Si no se marca en 48 h → alerta al admin.
- Al marcarla se actualizan cobro, liquidación y métricas. Si el alumno falta, se avisa al apoderado.

**Cancelar / reagendar**
- Con ≥ 24 h: gratis. En plan mensual genera una **recuperación** válida 30 días.
- Con < 24 h: cuenta como dictada (se cobra y se le paga al profe).

**Inasistencias**
- Alumno no llega: se cobra y se paga al profe. 2 faltas seguidas → aviso al apoderado.
- Profe cancela o no llega: no se cobra, no se le paga, y cada alumno recibe una recuperación.

> Todos los plazos se configuran por espacio (`org_settings`).

**Estados de una clase:** `scheduled → completed | cancelled_in_time | cancelled_late | cancelled_by_teacher`. Cada alumno tiene además su estado de asistencia: `pending | present | absent_notice | absent_no_notice`. Todo cambio queda en el historial.

## 4. Funcionalidades
### v1
- **Clases y agenda:** calendario por profe y general; grupos con horario fijo; clases puntuales; feriados; reagendar, cancelar, recuperaciones; asistencia con alertas; página pública del espacio con su oferta y reserva.
- **Cobranza:** estado de cuenta por alumno; planes mensuales, paquetes (créditos en minutos, con vencimiento) y clase suelta; descuentos en % (hermanos, beca); Mercado Pago; transferencias informadas y conciliadas; morosidad (al día / por vencer / vencido); recordatorios; bloqueo opcional de reservas por deuda (> 15 días); prorrateo al entrar a mitad de mes.
- **Liquidaciones:** tarifa por hora por profe (con excepciones por tipo de clase); reglas configurables; flujo borrador → revisión → aprobada → pagada; ajustes; objeciones del profe; bruto / retención / líquido; PDF y CSV.
- **Seguimiento:** nota por clase (tema y resumen); tareas con entrega y nota de 1,0 a 7,0; materiales (archivos y enlaces); progreso por alumno; reporte mensual al apoderado (PDF + correo).
- **Transversal:** roles e invitaciones; 2FA; consentimiento; Google Sheets en tiempo real; importar y exportar Excel; paneles en vivo con métricas; correo; campanita de notificaciones; auditoría; demo que se reinicia cada noche.

### v2
WhatsApp · disponibilidad editable desde Sheets · sincronización con el Google Calendar del profe · salas · PWA con notificaciones push.

### A futuro
Directorio de academias · varias sedes · Terraform para AWS · resumen de progreso con IA · boletas con el SII · plan de suscripción del SaaS para las academias.

## 5. Pagos
- **Montos:** pesos chilenos **enteros** (`integer`). Los porcentajes se guardan en puntos base (15,25 % = 1525) y el redondeo es hacia abajo, siempre en el dominio.
- **Libro de movimientos (ledger) de doble partida:** cada cargo, pago, descuento o reembolso es un asiento con líneas debe/haber que suman cero. El saldo de un alumno es la suma de las líneas de su cuenta. **Nada se borra ni se edita:** los errores se corrigen con un asiento de reverso.
  - Cuentas: `receivable:{alumno}`, `revenue:tuition`, `revenue:packages`, `contra_revenue:discounts`, `cash:mercadopago`, `cash:bank`, `payable:teacher:{profe}`, `withholding:payable`.
- **Productos:** plan mensual (cargo automático el día 1), paquete (créditos en minutos que vencen) y clase suelta.
- **Prorrateo:** si el alumno entra a mitad de mes, se cobra solo por las clases que quedan.
- **Mercado Pago (modo de prueba):** Checkout Pro. Se crea una preferencia por el saldo adeudado o por un cargo puntual, con `external_reference` = id del cargo. El webhook se valida con la firma `x-signature`, se guarda en `webhook_events` con un id único (idempotente: el duplicado se ignora) y luego se consulta el pago en la API antes de registrarlo.
- **Transferencia:** el apoderado la informa (monto, fecha, comprobante opcional) y queda `pending_reconciliation`. El admin la concilia y recién ahí se genera el asiento.
- **Reembolsos:** solo los aprueba el dueño. Se registran como asiento de reverso; si el pago fue por Mercado Pago, se llama a su API de reembolso (sandbox).
- **Morosidad:** al día (saldo ≤ 0), por vencer (cargos no vencidos), vencido (cargos con fecha de vencimiento pasada). Recordatorios a los 3 días antes, el día del vencimiento y 7 días después.
- **Comisión de la plataforma:** ninguna en la v1. Cada espacio usa sus propias credenciales de Mercado Pago, guardadas cifradas.
- **Liquidación:** al aprobarla se generan asientos `payable:teacher` / `withholding:payable`. Al marcarla pagada, se cancela la cuenta por pagar.

## 6. Clases online
- Interfaz `VideoProvider` con dos implementaciones:
  1. **Google Meet:** si el profe conectó su cuenta de Google, se crea un evento en su calendario con `conferenceData` y se guarda el enlace de Meet.
  2. **Enlace fijo del profe:** el profe pega su sala permanente (Zoom, Meet, Teams).
- Si ninguno está configurado, la clase queda marcada "sin enlace" y se alerta al profe y al admin 24 h antes.
- El enlace solo lo ven los participantes y el personal, y se muestra destacado desde 15 min antes de la clase.
- Se envía en el correo de recordatorio (24 h y 1 h antes).

## 7. Seguimiento del alumno
- **Nota por clase:** tema, resumen, observaciones privadas (solo personal) y públicas (apoderado y alumno).
- **Tareas:** título, instrucciones, fecha de entrega, archivo adjunto. El alumno entrega y el profe califica de 1,0 a 7,0 con comentario.
- **Materiales:** por grupo o por alumno. Archivos en almacenamiento tipo S3, con URL firmada que vence en 10 min.
- **Progreso:** asistencia %, promedio de notas, tareas entregadas y temas vistos, con gráfico por mes.
- **Reporte mensual al apoderado:** se genera el día 2 (PDF + correo) con asistencia, temas, notas, comentario del profe y estado de pago. Queda guardado como registro inmutable.

## 8. Modelo de datos y arquitectura
### Tablas (PostgreSQL)
Todas las tablas de negocio llevan `organization_id` y están protegidas con Row-Level Security.

| Grupo | Tablas |
|---|---|
| Identidad | `users`, `organizations`, `org_settings`, `memberships(role)`, `invitations`, `consents`, `sessions` / `accounts` (auth) |
| Personas | `teachers`, `students`, `guardians`, `student_guardians(is_payer)` |
| Catálogo | `subjects`, `groups(weekly_slots, capacity)`, `plans(kind: monthly/package/single)`, `discounts`, `student_discounts`, `teacher_rates` |
| Agenda | `availability_rules`, `availability_exceptions`, `holidays`, `enrollments`, `packages`, `lessons`, `lesson_attendees(attendance)`, `lesson_events` (historial), `makeups`, `slot_holds` |
| Dinero | `journal_entries`, `journal_lines`, `charges` (cargos con vencimiento), `payments`, `webhook_events`, `refunds` |
| Liquidaciones | `withholding_rates(year)`, `payroll_periods`, `payroll_runs`, `payroll_lines`, `payroll_adjustments`, `payroll_objections` |
| Seguimiento | `lesson_notes`, `assignments`, `submissions`, `materials`, `files`, `monthly_reports` |
| Plataforma | `notifications`, `audit_log`, `outbox_events`, `sheet_connections`, `sheet_row_links`, `import_jobs` |

**Restricciones clave**
- `lessons`: `EXCLUDE USING gist (teacher_id WITH =, tstzrange(starts_at, ends_at) WITH &&) WHERE (status NOT LIKE 'cancelled%')`. Lo mismo para `slot_holds` activos.
- `journal_lines`: un trigger o CHECK diferido que exige que cada asiento sume cero. Las tablas del ledger no permiten `UPDATE` ni `DELETE` (permisos + trigger).
- `payroll_runs` aprobadas: no se editan (trigger). Las correcciones van como `payroll_adjustments` en el período siguiente.
- `webhook_events(provider, external_event_id)`: UNIQUE.
- Fechas en `timestamptz` (UTC). Montos en `integer`.

### Arquitectura
- **Monolito modular** en un solo repositorio, con módulos `identity`, `scheduling`, `billing`, `payroll`, `tracking`, `integrations`, `notifications`.
- En cada módulo:
  - `domain/`: funciones puras, sin base de datos ni red (reglas de cancelación, cálculo de liquidación, saldo). Es la zona del desarrollador.
  - `application/`: casos de uso (transacciones, permisos, eventos).
  - `infrastructure/`: Prisma, Mercado Pago, Google, R2, Resend.
- **Permisos:** una sola capa `can(user, action, resource)` usada por todos los casos de uso, más RLS como segunda barrera. Cada transacción ejecuta `SET LOCAL app.org_id`.
- **Eventos:** cada caso de uso escribe en `outbox_events` dentro de la misma transacción. Un proceso aparte los publica a Google Sheets, correo, notificaciones y paneles en vivo, con reintentos.
- **Tareas programadas:** cargo mensual, cierre de período, recordatorios, alertas de asistencia, expiración de retenciones, reporte mensual, reinicio de la demo. Todas idempotentes (clave única por período o entidad).
- **Tiempo real:** Server-Sent Events. El endpoint lee eventos nuevos desde el último id visto (`Last-Event-ID`); si la conexión se corta, el navegador reconecta y retoma sin perder eventos.
- **Google Sheets:**
  - App → Sheets: el outbox escribe en las pestañas Clases, Asistencia, Pagos y Liquidaciones, protegidas como solo lectura.
  - Sheets → App: la pestaña **Alumnos** es editable. Un Apps Script (`onEdit` instalable) envía la fila a un webhook firmado con HMAC; la app valida, guarda y escribe en la columna "Estado" ✅ o ❌ con el error.
  - Anti-eco: cada fila guarda `row_version` y `last_written_by`; los cambios que la propia app escribió no se reprocesan.
  - Conflictos: gana la última versión válida, y el cambio queda en la auditoría.

```mermaid
flowchart LR
  U[Navegador] -->|HTTPS| W[Next.js en Vercel]
  W -->|Prisma + RLS| DB[(PostgreSQL · Neon)]
  W --> OB[(outbox_events)]
  OB --> J[Tareas · Inngest]
  J --> GS[Google Sheets]
  J --> RS[Correo · Resend]
  J --> SSE[Paneles en vivo]
  GS -->|Apps Script + HMAC| W
  MP[Mercado Pago] -->|webhook firmado| W
  W --> R2[(Archivos · R2 / S3)]
  W --> GC[Google Calendar / Meet]
```

## 9. Stack técnico
| Capa | Elección | Por qué |
|---|---|---|
| Lenguaje | **TypeScript** (modo estricto) | Un solo lenguaje para todo y de los más pedidos en empresas. |
| Web + API | **Next.js** (App Router, Server Actions + Route Handlers) | El framework de React más usado; despliegue simple en Vercel. |
| UI | **React, Tailwind CSS, shadcn/ui**, tipografía sans (Inter o Geist Sans), FullCalendar, TanStack Table, Recharts | Estándar actual, accesible y con aspecto profesional. Sin fuentes monoespaciadas en la UI. |
| Formularios y validación | **React Hook Form + Zod** | Zod valida lo mismo en el cliente, el servidor y los webhooks. |
| Base de datos | **PostgreSQL 17** en **Neon** (Docker en local) | La más usada; tiene restricciones de exclusión, RLS y ramas por PR. |
| ORM | **Prisma** + migraciones SQL a mano para RLS, exclusiones y triggers | El ORM más conocido, y además muestra que sabes SQL de verdad. |
| Auth | **Better Auth** (Google, contraseña, enlace mágico, 2FA, organizaciones) | Trae los plugins justos para este caso. Alternativa: Auth.js. |
| Tareas y cron | **Inngest** | Reintentos, cron y pasos durables sin mantener un servidor (revisar los límites del plan gratuito). |
| Correo | **Resend + React Email** | Simple y con plan gratuito. |
| Archivos | **Cloudflare R2** con el SDK de **AWS S3** | Gratis hasta 10 GB y con la misma API que S3. |
| Pagos | **Mercado Pago** Checkout Pro (sandbox) | El estándar en Chile. |
| Integraciones | `googleapis` (Sheets, Calendar) + Apps Script | Oficiales. |
| Documentos | `@react-pdf/renderer` (PDF), **ExcelJS** (xlsx) | Liquidaciones, reportes e importación/exportación. |
| Fechas | `date-fns` + `@date-fns/tz` | Para manejar America/Santiago correctamente. |
| Tests | **Vitest**, **Testcontainers** (Postgres real), **Playwright** + **axe** | Unitarios, de integración y end-to-end con accesibilidad. |
| CI/CD | **GitHub Actions** + rama de Neon por PR + despliegues de vista previa en Vercel | Cada PR con su propia base de datos de prueba. |
| Observabilidad | **Sentry** (errores), **pino** (logs estructurados) | Estándar en la industria. |
| Herramientas | pnpm, ESLint, Prettier, Husky + lint-staged, Conventional Commits | Repositorio ordenado. |

## 10. Calidad
- **Tests:**
  - Dominio con cobertura ≥ 90 %, con casos límite (cancelación justo a las 24 h, cambio de horario de verano en Chile, feriados, redondeos).
  - Integración contra un Postgres real: RLS (un espacio no ve a otro), restricción de exclusión (dos reservas simultáneas → solo una pasa), ledger que suma cero, webhook duplicado.
  - **Matriz de permisos:** un test por cada combinación de rol × acción de la tabla.
  - Playwright: 6 recorridos clave (reservar y pagar, marcar asistencia, conciliar transferencia, cerrar y aprobar liquidación, importar Excel, editar fila en Sheets → aparece en la app).
- **CI:** lint, typecheck, unitarios, integración, E2E y build en cada PR. Despliegue a producción al hacer merge en `main`.
- **Seguridad:**
  - Revisión contra el OWASP Top 10: CSRF (Server Actions), CSP y cabeceras, rate limiting en login, enlace mágico y webhooks.
  - Secretos solo en variables de entorno; credenciales de Mercado Pago y Google cifradas (AES-GCM).
  - Verificación de firmas en todos los webhooks. Dependabot activado.
- **Privacidad (Ley 21.719, vigente desde el 1-12-2026):**
  - Minimización: no se pide RUT de alumnos; para los profes es opcional (solo para liquidación).
  - Consentimiento del apoderado para menores, con versión del texto.
  - Exportar y eliminar datos a pedido (con anonimización en el ledger, que no se puede borrar).
  - Plazos de retención definidos y página de privacidad.
  - Los profes solo ven a sus alumnos.
- **Accesibilidad:** WCAG 2.2 AA (contraste, teclado, foco visible, etiquetas), con axe en los tests E2E. Diseño responsive pensado primero para el celular de los apoderados.

## 11. Presentación en el portafolio
- **Demo en vivo** con los datos de `seed-demo.json`:
  - Botones "Entrar como..." para cada rol.
  - Banner "Demo: los datos se reinician cada noche".
  - Mercado Pago en sandbox con tarjetas de prueba.
- **README:**
  - El problema en una frase y un GIF de 20 s.
  - Enlace a la demo.
  - Sección "Decisiones técnicas" que enlaza a los ADR.
  - Diagrama de arquitectura (Mermaid) y del modelo de datos.
  - Cómo correrlo en local con un comando (`docker compose up` + `pnpm dev`).
  - Badges de CI y cobertura.
- **ADR** (Architecture Decision Records), 1 página cada uno: por qué no marketplace, por qué ledger, por qué RLS + capa de permisos, por qué outbox, por qué no hay sincronización libre en ambos sentidos con Sheets.
- **Capturas:** panel de la dueña, liquidación en PDF, estado de cuenta del apoderado, planilla de Google Sheets actualizándose.
- **Qué destacar en la tarjeta:** "Cero dobles reservas garantizado en la base de datos · Ledger contable inmutable · Liquidaciones con aprobación · Google Sheets en tiempo real · Multi-tenant con RLS".

## 12. Nombre y marca
- **Provisional: "Tiza".** Corto, chileno, de sala de clases. Alternativas: *Pupitre*, *Pizarra*, *Repaso*.
- **Pendiente:** revisar el dominio y que el nombre no esté registrado antes de usarlo públicamente.
- **Estilo:** limpio y profesional, coherente con el portafolio pero sobrio (es una herramienta de trabajo); un color de acento; tipografía sans; nada monoespaciado.
- **Academia de la demo:** "Academia Cumbre" (ficticia).
