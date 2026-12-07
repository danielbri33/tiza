# Prompt para Claude Code · por fases

**Cómo usarlo**
1. Crea una carpeta vacía `tiza/` y pon ahí `CLAUDE.md`. Crea `docs/` con `SPEC.md` y este archivo, y `prisma/seed/` con `seed-demo.json`.
2. Abre Claude Code en esa carpeta y pega **una fase a la vez**. Empieza una conversación nueva en cada fase.
3. Al cerrar cada fase: tests en verde, commit y verificar que la app corre.

Las tareas **[TÚ]** son tuyas: Claude escribe los tests y la firma de la función, y tú la implementas (ver `CLAUDE.md`).

---

## Fase 0 · Base del proyecto
```
Lee CLAUDE.md y docs/SPEC.md. Fase 0: base del proyecto. Muéstrame el plan antes de empezar.
- Next.js (App Router) + TypeScript estricto + pnpm + ESLint + Prettier + Husky/lint-staged.
- Tailwind + shadcn/ui con tipografía Inter o Geist Sans (sin monoespaciadas en la UI).
- docker-compose con PostgreSQL 17 (con la extensión btree_gist).
- Prisma conectado a la base local; variables en .env.example.
- Vitest (unitarios), Vitest + Testcontainers (integración) y Playwright (e2e), con un test de ejemplo cada uno.
- GitHub Actions: lint, typecheck, test, test:int, build.
- Estructura de carpetas de CLAUDE.md y un README mínimo.
Al final explícame qué hace cada herramienta en 1 línea.
```

## Fase 1 · Modelo de datos, multi-tenant y seed
```
Fase 1. Lee la sección 8 de docs/SPEC.md.
- Schema Prisma con todas las tablas de la sección 8 (montos Int, fechas DateTime en timestamptz).
- Migración SQL manual:
  - RLS por organization_id en todas las tablas de negocio, usando current_setting('app.org_id').
  - Restricción EXCLUDE en lessons y slot_holds.
  - Triggers: el ledger no permite UPDATE/DELETE y cada asiento debe sumar cero; payroll_runs aprobadas no se editan.
  - UNIQUE en webhook_events.
- Helper withOrg(orgId, fn) que abre una transacción y ejecuta SET LOCAL app.org_id.
- Script pnpm db:seed que carga prisma/seed/seed-demo.json (respetando sus UUID).
- Tests de integración:
  (1) un espacio no puede leer datos de otro, ni olvidando el WHERE;
  (2) dos clases del mismo profe que se solapan → la segunda falla;
  (3) un asiento que no suma cero → falla;
  (4) UPDATE sobre el ledger → falla.
Explícame RLS y las restricciones de exclusión con un ejemplo.
```

## Fase 2 · Identidad, roles y permisos
```
Fase 2. Secciones 2 y 10 de la SPEC.
- Better Auth: Google, email+contraseña, enlace mágico, 2FA TOTP obligatorio para owner/admin.
- Invitaciones por correo (token de un solo uso, vence en 7 días) y aceptación.
- Selector de espacio (una persona en varios espacios) y layouts por rol.
- Capa de permisos can(user, action, resource) que implementa la matriz de la SPEC, incluida la regla "el profe solo ve a sus alumnos".
- Matriz de tests: un test por cada fila × rol de la tabla de permisos.
- Registro de consentimiento del apoderado para menores.
- Página de login con botones "Entrar como..." solo si DEMO_MODE=true.
- auditLog(actor, action, entity, before, after, reason) reutilizable.
```

## Fase 3 · Agenda y clases
```
Fase 3. Sección 3 de la SPEC.
Tareas [TÚ] (escribe los tests y la firma; no las implementes):
- [TÚ] generateLessons(group, month, holidays): genera las clases de un grupo para un mes, en UTC, saltando feriados y respetando el horario de verano de Chile.
- [TÚ] cancellationOutcome(lessonStart, now, settings, cancelledBy): devuelve { lessonStatus, chargeStudent, payTeacher, makeup }.
- [TÚ] canMarkAttendance(lessonEnd, now, role, settings): devuelve si se puede marcar y por qué.
Lo que haces tú (Claude):
- Disponibilidad del profe (reglas + excepciones) y cálculo de horarios libres.
- Calendario por profe y general (FullCalendar), grupos e inscripciones.
- Reserva puntual con retención de 10 min (slot_holds) y expiración automática.
- Cancelar, reagendar y recuperaciones usando cancellationOutcome.
- Pantalla "Mis clases de hoy" del profe para marcar asistencia; corrección del admin con motivo (auditada).
- lesson_events con el historial de cada clase.
- Test de concurrencia: 2 reservas simultáneas del mismo horario → solo 1 gana.
```

## Fase 4 · Cobranza y Mercado Pago
```
Fase 4. Sección 5 de la SPEC.
Tareas [TÚ]:
- [TÚ] balanceOf(lines): saldo de una cuenta a partir de las líneas del ledger.
- [TÚ] agingStatus(charges, payments, today): al día / por vencer / vencido, con los días de atraso.
- [TÚ] prorate(price, lessonsInMonth, remainingLessons): cobro proporcional.
- [TÚ] applyDiscount(amount, percentBp): con redondeo hacia abajo.
Lo que haces tú (Claude):
- Servicio postJournalEntry(lines) que valida que el asiento sume cero.
- Tarea programada idempotente: cargo mensual el día 1 (clave única por inscripción + período).
- Paquetes (créditos en minutos) y clase suelta.
- Mercado Pago Checkout Pro (sandbox): preferencia, página de retorno y webhook con verificación de x-signature, guardado idempotente y consulta del pago.
- Transferencia informada por el apoderado → conciliación del admin.
- Reembolso solo por el dueño (asiento de reverso + API de MP).
- Estado de cuenta del apoderado, panel de morosidad y recordatorios.
- Bloqueo de reservas por deuda (configurable).
- Tests: webhook duplicado, pago parcial, reembolso, saldo después de un descuento.
```

## Fase 5 · Liquidaciones ⭐
```
Fase 5. Sección 4 (liquidaciones) y 5 de la SPEC.
Tareas [TÚ]:
- [TÚ] computePayroll(lessons, attendance, rates, settings, adjustments, withholdingBp): devuelve las líneas y el bruto/retención/líquido. Reglas: clase dictada → se paga; ausencia sin aviso del alumno → se paga si pay_teacher_on_no_show; cancelación tardía → según pay_teacher_on_late_cancel; cancelada por el profe → no se paga. Tarifa: excepción por tipo de clase o tarifa por defecto.
- [TÚ] withholdingFor(gross, year, rates): busca la tasa del año y redondea hacia abajo.
Lo que haces tú (Claude):
- Períodos mensuales y flujo de estados borrador → revisión → aprobada → pagada; solo el dueño aprueba; aprobada = inmutable.
- Ajustes con motivo y objeciones del profe (crear, responder, resolver).
- Asientos contables al aprobar y al pagar.
- PDF de liquidación (@react-pdf/renderer) y exportación CSV.
- Vista del profe: sus liquidaciones y su detalle clase por clase.
- Test: la liquidación de noviembre del seed coincide con los montos de payroll_runs.
```

## Fase 6 · Seguimiento
```
Fase 6. Sección 7 de la SPEC.
Tarea [TÚ]:
- [TÚ] studentProgress(attendance, submissions, notes, month): asistencia %, promedio (1,0–7,0), tareas entregadas y temas.
Lo que haces tú (Claude):
- Nota por clase (pública y privada).
- Tareas: entrega del alumno, calificación y comentario.
- Materiales en R2 con el SDK de S3 y URLs firmadas.
- Vista de progreso con gráfico (Recharts).
- Reporte mensual al apoderado: tarea programada del día 2, PDF + correo con React Email, guardado como registro.
```

## Fase 7 · Clases online y notificaciones
```
Fase 7. Sección 6 de la SPEC.
- Interfaz VideoProvider + GoogleMeetProvider (OAuth del profe, Calendar API con conferenceData) + FixedLinkProvider.
- Alerta de "clase sin enlace" 24 h antes.
- Recordatorios por correo 24 h y 1 h antes, con enlace o dirección.
- Campanita de notificaciones dentro de la app (lista, no leídas, marcar como leída).
- Alertas: asistencia sin marcar, 2 faltas seguidas, transferencias por conciliar, pagos vencidos.
```

## Fase 8 · Tiempo real, Google Sheets y Excel
```
Fase 8. Sección 8 (Google Sheets y tiempo real) de la SPEC.
Tarea [TÚ]:
- [TÚ] validateStudentRow(row): validación con Zod de una fila de la pestaña Alumnos; devuelve los datos limpios o una lista de errores en español.
Lo que haces tú (Claude):
- Procesador del outbox con Inngest (reintentos y backoff).
- Panel en vivo con SSE que usa Last-Event-ID y reconecta sin perder eventos.
- App → Sheets: pestañas de solo lectura protegidas, actualizadas en segundos.
- Sheets → App: apps-script/ con un onEdit instalable que envía la fila firmada con HMAC; endpoint que valida y escribe ✅/❌ en la columna Estado; anti-eco con row_version; conflictos auditados.
- Importar desde Excel con vista previa fila por fila y transacción todo-o-nada; exportar a .xlsx.
- README de cómo conectar una planilla propia.
```

## Fase 9 · Paneles, página pública y auditoría
```
Fase 9.
- Panel de la dueña: ingresos del mes, morosidad, inasistencias %, horas por profe, ocupación de grupos (en vivo).
- Panel del admin (operativo) y del profe (sus horas y clases).
- Página pública /[slug] con la oferta (grupos con cupos, profes) y reserva.
- Vista de auditoría filtrable para el dueño.
- Modo soporte de plataforma (solo lectura, auditado).
- Exportar y eliminar datos de un alumno a pedido (con anonimización en el ledger).
```

## Fase 10 · Calidad, despliegue y portafolio
```
Fase 10. Secciones 10 y 11 de la SPEC.
- Revisión de seguridad: cabeceras/CSP, rate limiting, cifrado de credenciales (AES-GCM), Dependabot.
- Accesibilidad: axe en Playwright y corrección de problemas.
- Los 6 recorridos e2e de la SPEC.
- Despliegue: Vercel + Neon (rama por PR en CI) + Sentry + pino.
- Demo: DEMO_MODE, banner, reinicio nocturno del seed (tarea programada).
- README completo, diagramas Mermaid, 5 ADR en docs/adr/, capturas y GIF.
```
