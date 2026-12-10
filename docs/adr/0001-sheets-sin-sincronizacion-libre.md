# ADR 0001 · Google Sheets sin sincronización libre en ambos sentidos

- **Estado:** aceptada
- **Fecha:** 2026-12-09

## Contexto

Las academias ya trabajan con planillas y no quieren dejarlas. Lo que piden suena simple: "que la planilla y la app sean lo mismo". Pero una planilla no tiene permisos por fila, transacciones, tipos ni historial de por qué cambió un dato, y Tiza maneja dinero y datos de menores.

## Decisión

Cada dato tiene un solo lado que manda:

- **Clases, Asistencia, Pagos y Liquidaciones:** las escribe Tiza y están protegidas en la planilla.
- **Alumnos:** se edita en la planilla, pero cada fila pasa por la misma validación y los mismos permisos que la app. Solo se cambian nombre, nivel y colegio, y se agregan alumnos nuevos.

Para la pestaña Alumnos:

- **Identidad:** la columna ID dice quién es quién. El número de fila no sirve, porque las personas ordenan y borran filas.
- **Anti-eco:** `sheet_row_links` guarda la versión, quién escribió último y una huella del contenido. Una fila igual a lo que ya está en Tiza no genera cambios.
- **Conflictos:** si Tiza cambió algo que la planilla no alcanzó a ver, gana la planilla (la última versión válida) y la auditoría guarda el antes y el después.

## Alternativas

- **Sincronizar todo en ambos sentidos.** Borrar una celda podría borrar un pago, y el ledger es inmutable: habría que rechazar casi todo lo que se edite.
- **Solo exportar.** Es lo más simple, pero la academia tendría que volver a escribir en Tiza los alumnos que ya anota en su planilla.
- **Leer la planilla cada cierto tiempo, sin Apps Script.** Evita instalar el script, pero la respuesta en "Estado" tardaría y cada lectura gasta cuota de la API aunque no haya cambios.

## Consecuencias

- El dinero nunca se modifica desde una planilla.
- La academia ve al instante si su fila se guardó, en el mismo lugar donde escribe.
- Hay que instalar un script y pegar una clave: es el paso más difícil de la configuración.
- Quien edita la planilla actúa con los permisos de quien creó la clave. La auditoría registra a esa persona, no a quien escribió la celda.
- En un conflicto gana la fila completa: un dato antiguo en la planilla puede reemplazar a uno más nuevo de Tiza. Se puede recuperar desde la auditoría.
