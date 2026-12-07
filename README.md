# Tiza

Agenda, cobranza y liquidación de profesores para academias de reforzamiento y PAES en Chile.

> En construcción · Fase 0 (base del proyecto). Especificación: [`docs/SPEC.md`](docs/SPEC.md).

## Requisitos

- Node 26 y pnpm 12
- Docker (para Postgres local y los tests de integración)

## Cómo correrlo

```bash
pnpm install
cp .env.example .env
docker compose up -d     # Postgres 17 en el puerto 5433
pnpm db:migrate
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
