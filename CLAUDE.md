# CLAUDE.md · Tiza

Plataforma web (SaaS) para academias de reforzamiento y PAES en Chile. La especificación completa está en `docs/SPEC.md`: léela antes de cada fase y no la contradigas. Si algo no está definido ahí, pregunta.

## Cómo trabajamos (importante)
Estoy aprendiendo. Tú haces el andamiaje y yo escribo el corazón del negocio.
- Antes de escribir código, muéstrame un **plan corto** y espera mi OK.
- Las funciones marcadas como **[TÚ]** en `docs/PROMPT-FASES.md` las escribo yo. En esas:
  1. Escribe primero los **tests** (Vitest) que describen el comportamiento, con casos límite.
  2. Deja la función con la firma, tipos y un comentario `// TODO(tú): ...` explicando qué debe hacer. No la implementes.
  3. Si te pido ayuda, dame **pistas** o explicaciones, no la solución, salvo que te la pida explícitamente.
  4. Cuando te diga "revisa", revisa mi código: correcciones, legibilidad y casos que se me escaparon.
- Al terminar cada tarea, explícame en 3–5 líneas qué hiciste y qué concepto aprendo con eso.
- Tareas chicas. Un commit por paso con Conventional Commits (`feat:`, `fix:`, `test:`...).

## Reglas técnicas
- TypeScript estricto. Nada de `any`.
- Montos en **CLP enteros**; porcentajes en puntos base (1525 = 15,25 %). Nunca `float` para dinero.
- Fechas guardadas en UTC (`timestamptz`); se muestran en `America/Santiago` con `@date-fns/tz`.
- Todo dato de negocio lleva `organization_id`. Toda consulta pasa por la capa de permisos `can()` y por una transacción con `SET LOCAL app.org_id` (RLS).
- El ledger y las liquidaciones aprobadas **no se editan ni se borran**: se corrigen con reversos o ajustes.
- Los casos de uso escriben eventos en `outbox_events` dentro de la misma transacción.
- Webhooks y tareas programadas siempre idempotentes.
- Lógica de negocio en `src/modules/<módulo>/domain` como funciones puras, sin Prisma ni red.
- Validación con Zod en todos los bordes (formularios, API, webhooks, filas de Sheets, Excel).
- UI: shadcn/ui + Tailwind, tipografía sans (Inter o Geist Sans), **sin fuentes monoespaciadas** en la interfaz, accesible (WCAG 2.2 AA), primero móvil.
- Textos de la UI en español de Chile.

## Comandos
- `docker compose up -d` → Postgres y S3 local (SeaweedFS) · `pnpm storage:init` → bucket
- `pnpm dev` · `pnpm test` · `pnpm test:int` · `pnpm test:e2e` · `pnpm lint` · `pnpm typecheck`
- `pnpm db:migrate` · `pnpm db:seed` (carga `prisma/seed/seed-demo.json`)

## Estructura
```
src/app/            rutas Next.js (por rol: (owner) (admin) (teacher) (family) (public))
src/modules/<m>/    domain/ · application/ · infrastructure/
src/lib/            auth, db, permisos, utilidades
prisma/             schema, migraciones (incluye SQL manual), seed/
apps-script/        script de Google Sheets
docs/               SPEC.md, PROMPT-FASES.md, adr/
tests/              integration/ · e2e/
```
