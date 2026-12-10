# Tiza

Agenda, cobranza y liquidación de profesores para academias de reforzamiento y PAES en Chile.

> En construcción · Listas las fases 0 a 8 de 10 ([plan](docs/PROMPT-FASES.md)). Especificación: [`docs/SPEC.md`](docs/SPEC.md).

## Requisitos

- Node 26 y pnpm 12
- Docker (para Postgres local y los tests de integración)

## Cómo correrlo

```bash
pnpm install
cp .env.example .env
docker compose up -d     # Postgres 17 (puerto 5433) y S3 local (SeaweedFS, 8333)
pnpm db:migrate         # tablas, RLS, restricciones y triggers
pnpm db:seed            # datos de demo (Academia Cumbre)
pnpm storage:init       # crea el bucket de archivos
pnpm dev                 # http://localhost:3000
```

Con `DEMO_MODE="true"`, la página de ingreso tiene botones para entrar con cada rol.

Los recordatorios, los correos automáticos y Google Sheets salen de tareas programadas. Para que corran en local, abre otra terminal con `pnpm dlx inngest-cli@latest dev`.

Todo lo externo es opcional: sin Resend, los correos se imprimen en la terminal; sin Google, no está el botón de ingreso y la pantalla de Integraciones avisa qué falta. `.env.example` explica cada variable.

## Comandos

| Comando                                               | Qué hace                                                                 |
| ----------------------------------------------------- | ------------------------------------------------------------------------ |
| `pnpm dev`                                            | Servidor de desarrollo                                                   |
| `pnpm build`                                          | Compila para producción                                                  |
| `pnpm lint` · `pnpm typecheck` · `pnpm format`        | ESLint, TypeScript y Prettier                                            |
| `pnpm test`                                           | Tests unitarios (Vitest)                                                 |
| `pnpm test:int`                                       | Tests de integración con Postgres real (Testcontainers, requiere Docker) |
| `pnpm test:e2e`                                       | Tests end-to-end (Playwright)                                            |
| `pnpm db:migrate` · `pnpm db:seed` · `pnpm db:studio` | Migraciones, datos de demo y explorador de Prisma                        |

## Base de datos

- **Multi-tenant con RLS:** cada tabla de negocio tiene `organization_id` y una política de Row-Level Security. La app se conecta como `tiza_app` (`DATABASE_URL`), que no es dueño de las tablas, y cada transacción fija el espacio con `withOrg(orgId, fn)` (`src/lib/db.ts`).
- **Migraciones y seed** corren como dueño (`MIGRATION_DATABASE_URL`).
- **Garantías en la base:** sin dobles reservas por profe (`EXCLUDE` con btree_gist), ledger que suma cero y no se edita, liquidaciones aprobadas inmutables. Ver `prisma/migrations/`.

## Google Sheets y Excel

- **Google Sheets:** Tiza escribe Clases, Asistencia, Pagos y Liquidaciones en la planilla de la academia, y la pestaña Alumnos se edita desde ahí, con la respuesta en la columna "Estado". Paso a paso: [Conectar una planilla](docs/google-sheets.md).
- **Excel:** en Administración → Excel se importan alumnos (con vista previa, todo o nada) y se exportan los alumnos o un mes completo.

## Decisiones técnicas

- [ADR 0001 · Google Sheets sin sincronización libre en ambos sentidos](docs/adr/0001-sheets-sin-sincronizacion-libre.md)

## Estructura

```
src/app/            rutas Next.js (por rol: (owner) (admin) (teacher) (family) (public))
src/modules/<m>/    domain/ · application/ · infrastructure/
src/lib/            auth, db, permisos, utilidades
prisma/             schema, migraciones, seed/
apps-script/        script de Google Sheets
docs/               SPEC.md, PROMPT-FASES.md, google-sheets.md, adr/
tests/              integration/ · e2e/
```

## Stack

Next.js (App Router) · TypeScript estricto · Tailwind + shadcn/ui · PostgreSQL 17 + Prisma · Inngest · ExcelJS · Vitest · Testcontainers · Playwright · GitHub Actions.
