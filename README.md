# Tiza

Agenda, cobranza y liquidación de profesores para academias de reforzamiento y PAES en Chile.

> En construcción · Fase 1 (modelo de datos, multi-tenant y seed). Especificación: [`docs/SPEC.md`](docs/SPEC.md).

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

## Estructura

```
src/app/            rutas Next.js (por rol: (owner) (admin) (teacher) (family) (public))
src/modules/<m>/    domain/ · application/ · infrastructure/
src/lib/            auth, db, permisos, utilidades
prisma/             schema, migraciones, seed/
apps-script/        script de Google Sheets
docs/               SPEC.md, PROMPT-FASES.md, adr/
tests/              integration/ · e2e/
```

## Stack

Next.js (App Router) · TypeScript estricto · Tailwind + shadcn/ui · PostgreSQL 17 + Prisma · Vitest · Testcontainers · Playwright · GitHub Actions.
