import { randomBytes } from "node:crypto";

import { z } from "zod";

import type { PrismaClient } from "@/generated/prisma/client";
import { auditLog } from "@/lib/audit";
import { encryptSecret } from "@/lib/crypto";
import { type Tx, withOrg } from "@/lib/db";
import { appUrl, credentialsKey } from "@/lib/env";
import { localDateKey } from "@/lib/format";
import { realEmail } from "@/lib/no-email";
import { emitEvent } from "@/lib/outbox";
import { type Actor, can } from "@/modules/identity/domain/permissions";
import type { OutboxHandler, OutboxHandlers } from "@/modules/notifications/application/outbox";

import {
  allocateRows,
  attendanceRows,
  type CellValue,
  CONNECTION_TABS,
  FIRST_DATA_ROW,
  type LessonForSheet,
  lessonRow,
  parseSpreadsheetId,
  paymentRow,
  payrollRow,
  READ_ONLY_TAB_NAMES,
  READ_ONLY_TABS,
  type ReadOnlyTab,
  SHEET_EVENT_TYPES,
  type SheetTarget,
  sheetTargetsForEvent,
  spreadsheetUrl,
  STUDENTS_TAB,
  STUDENTS_TAB_HEADERS,
} from "../domain/sheets";
import { findStudentRow, type StudentForSheet, studentRow } from "../domain/student-sync";
import {
  defaultSheetsClient,
  type SheetsClient,
  SheetsError,
  type SheetWrite,
} from "../infrastructure/google-sheets";
import { linkStudent, scriptKeyContext } from "./sheet-webhook";

export type IntegrationsMember = { organizationId: string; actor: Actor };
/** Cómo obtener el cliente de Sheets (null = no configurado). Los tests pasan un doble. */
export type SheetsFactory = () => SheetsClient | null;

type Options = { client?: PrismaClient; now?: Date; sheets?: SheetsFactory };

export class IntegrationError extends Error {
  constructor(readonly code: "forbidden" | "invalid_url" | "not_configured" | "not_connected") {
    super(code);
    this.name = "IntegrationError";
  }
}

const DAY = 24 * 3_600_000;
/** Lo que se copia al conectar: clases ±60 días, pagos y liquidaciones del último año. */
const FULL_SYNC_DAYS = { lessonsBack: 60, lessonsAhead: 60, moneyBack: 365 } as const;
/** Filas por petición a Google. */
const WRITE_CHUNK = 500;

// ── Conexión (pantalla de integraciones) ───────────────────────────

export type SheetSettings = {
  configured: boolean;
  serviceAccountEmail: string | null;
  canEdit: boolean;
  connection: {
    spreadsheetId: string;
    url: string;
    status: "syncing" | "active" | "error";
    lastSyncedAt: Date | null;
    lastError: string | null;
    /** ¿Ya se creó la clave para el Apps Script? */
    hasScriptKey: boolean;
  } | null;
};

export async function sheetSettings(
  member: IntegrationsMember,
  { client, sheets = defaultSheetsClient }: Options = {},
): Promise<SheetSettings> {
  if (!can(member.actor, "org.view")) throw new IntegrationError("forbidden");
  const sheetsClient = sheets();
  const connection = await withOrg(
    member.organizationId,
    (tx) => tx.sheetConnection.findUnique({ where: { organizationId: member.organizationId } }),
    { client, userId: member.actor.userId },
  );
  return {
    configured: sheetsClient !== null,
    serviceAccountEmail: sheetsClient?.serviceAccountEmail ?? null,
    canEdit: can(member.actor, "org.edit"),
    connection: connection && {
      spreadsheetId: connection.spreadsheetId,
      url: spreadsheetUrl(connection.spreadsheetId),
      status: connection.status as "syncing" | "active" | "error",
      lastSyncedAt: connection.lastSyncedAt,
      lastError: connection.lastError,
      hasScriptKey: connection.scriptKeyEnc !== null,
    },
  };
}

/**
 * Conecta (o cambia) la planilla del espacio. La primera copia la hace el
 * procesador del outbox (evento sheet.connected), fuera de la petición.
 */
export async function connectSheet(
  member: IntegrationsMember,
  input: string,
  { client, sheets = defaultSheetsClient }: Options = {},
): Promise<{ spreadsheetId: string }> {
  if (!can(member.actor, "org.edit")) throw new IntegrationError("forbidden");
  if (!sheets()) throw new IntegrationError("not_configured");
  const spreadsheetId = parseSpreadsheetId(input);
  if (!spreadsheetId) throw new IntegrationError("invalid_url");
  const orgId = member.organizationId;

  return withOrg(
    orgId,
    async (tx) => {
      const before = await tx.sheetConnection.findUnique({ where: { organizationId: orgId } });
      if (before && before.spreadsheetId !== spreadsheetId) {
        // Otra planilla: las filas se vuelven a numerar desde cero.
        await tx.sheetRowLink.deleteMany({ where: { connectionId: before.id } });
      }
      const connection = await tx.sheetConnection.upsert({
        where: { organizationId: orgId },
        create: { organizationId: orgId, spreadsheetId, tabs: CONNECTION_TABS, status: "syncing" },
        update: { spreadsheetId, tabs: CONNECTION_TABS, status: "syncing", lastError: null },
      });
      await auditLog(tx, {
        organizationId: orgId,
        actorId: member.actor.userId,
        action: "sheet.connect",
        entity: "sheet_connection",
        entityId: connection.id,
        before: before ? { spreadsheetId: before.spreadsheetId } : undefined,
        after: { spreadsheetId },
      });
      await emitEvent(tx, orgId, "sheet.connected", { connection_id: connection.id });
      return { spreadsheetId };
    },
    { client, userId: member.actor.userId },
  );
}

/**
 * Crea la clave con la que el Apps Script firma lo que envía (la anterior deja
 * de servir). Se muestra una vez: en la base queda cifrada.
 */
export async function createScriptKey(
  member: IntegrationsMember,
  { client, key }: { client?: PrismaClient; key?: string } = {},
): Promise<{ scriptKey: string; webhookUrl: string }> {
  if (!can(member.actor, "org.edit")) throw new IntegrationError("forbidden");
  const orgId = member.organizationId;
  const scriptKey = randomBytes(32).toString("base64url");
  const scriptKeyEnc = encryptSecret(scriptKey, scriptKeyContext(orgId), key ?? credentialsKey());
  await withOrg(
    orgId,
    async (tx) => {
      const connection = await tx.sheetConnection.findUnique({ where: { organizationId: orgId } });
      if (!connection) throw new IntegrationError("not_connected");
      await tx.sheetConnection.update({
        where: { id: connection.id },
        data: { scriptKeyEnc, scriptKeyById: member.actor.userId },
      });
      await auditLog(tx, {
        organizationId: orgId,
        actorId: member.actor.userId,
        action: "sheet.key",
        entity: "sheet_connection",
        entityId: connection.id,
      });
    },
    { client, userId: member.actor.userId },
  );
  return { scriptKey, webhookUrl: `${appUrl()}/api/webhooks/sheets/${orgId}` };
}

/** Desconecta la planilla (la planilla queda como está; Tiza deja de escribir). */
export async function disconnectSheet(
  member: IntegrationsMember,
  { client }: Options = {},
): Promise<void> {
  if (!can(member.actor, "org.edit")) throw new IntegrationError("forbidden");
  const orgId = member.organizationId;
  await withOrg(
    orgId,
    async (tx) => {
      const connection = await tx.sheetConnection.findUnique({ where: { organizationId: orgId } });
      if (!connection) throw new IntegrationError("not_connected");
      await tx.sheetConnection.delete({ where: { id: connection.id } });
      await auditLog(tx, {
        organizationId: orgId,
        actorId: member.actor.userId,
        action: "sheet.disconnect",
        entity: "sheet_connection",
        entityId: connection.id,
        before: { spreadsheetId: connection.spreadsheetId },
      });
      await emitEvent(tx, orgId, "sheet.disconnected", { connection_id: connection.id });
    },
    { client, userId: member.actor.userId },
  );
}

// ── Filas desde la base ────────────────────────────────────────────

type SheetRow = { tab: ReadOnlyTab; entityId: string; values: CellValue[] };

const lessonSelect = {
  id: true,
  startsAt: true,
  endsAt: true,
  modality: true,
  status: true,
  group: { select: { name: true } },
  subject: { select: { name: true } },
  teacher: { select: { displayName: true } },
  attendees: {
    select: {
      studentId: true,
      attendance: true,
      student: { select: { user: { select: { name: true } } } },
    },
  },
} as const;

async function lessonRows(tx: Tx, where: object): Promise<SheetRow[]> {
  const lessons = await tx.lesson.findMany({
    where,
    select: lessonSelect,
    orderBy: { startsAt: "asc" },
  });
  return lessons.flatMap((l) => {
    const lesson: LessonForSheet = {
      id: l.id,
      startsAt: l.startsAt,
      endsAt: l.endsAt,
      title: l.group?.name ?? l.subject.name,
      subject: l.subject.name,
      teacher: l.teacher.displayName,
      modality: l.modality,
      status: l.status,
      attendees: l.attendees
        .map((a) => ({
          studentId: a.studentId,
          name: a.student.user.name,
          attendance: a.attendance,
        }))
        .sort((a, b) => a.name.localeCompare(b.name, "es")),
    };
    return [
      { tab: "Clases" as const, entityId: l.id, values: lessonRow(lesson) },
      ...attendanceRows(lesson).map((r) => ({ tab: "Asistencia" as const, ...r })),
    ];
  });
}

async function paymentRows(tx: Tx, where: object): Promise<SheetRow[]> {
  const payments = await tx.payment.findMany({
    where,
    select: {
      id: true,
      createdAt: true,
      amount: true,
      method: true,
      status: true,
      transferReference: true,
      externalId: true,
      student: { select: { user: { select: { name: true } } } },
    },
    orderBy: { createdAt: "asc" },
  });
  return payments.map((p) => ({
    tab: "Pagos" as const,
    entityId: p.id,
    values: paymentRow({
      id: p.id,
      createdAt: p.createdAt,
      student: p.student.user.name,
      amount: p.amount,
      method: p.method,
      status: p.status,
      reference: p.transferReference ?? p.externalId,
    }),
  }));
}

async function payrollRows(tx: Tx, where: object): Promise<SheetRow[]> {
  const runs = await tx.payrollRun.findMany({
    where,
    select: {
      id: true,
      status: true,
      gross: true,
      withholding: true,
      net: true,
      period: { select: { period: true } },
      teacher: { select: { displayName: true } },
    },
    orderBy: [{ period: { period: "asc" } }, { teacher: { displayName: "asc" } }],
  });
  return runs.map((r) => ({
    tab: "Liquidaciones" as const,
    entityId: r.id,
    values: payrollRow({
      id: r.id,
      period: r.period.period,
      teacher: r.teacher.displayName,
      gross: r.gross,
      withholding: r.withholding,
      net: r.net,
      status: r.status,
    }),
  }));
}

function rowsForTarget(tx: Tx, target: SheetTarget, now: Date): Promise<SheetRow[]> {
  switch (target.kind) {
    case "lesson":
      return lessonRows(tx, { id: target.id });
    case "group_upcoming":
      return lessonRows(tx, { groupId: target.groupId, startsAt: { gte: now } });
    case "group_month": {
      // Rango amplio en UTC y después el filtro exacto por día de Chile.
      const start = new Date(`${target.month}-01T00:00:00Z`);
      const from = new Date(start.getTime() - DAY);
      const to = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 2));
      return lessonRows(tx, { groupId: target.groupId, startsAt: { gte: from, lt: to } }).then(
        (rows) =>
          rows.filter(
            (r) => typeof r.values[1] === "string" && r.values[1].startsWith(target.month),
          ),
      );
    }
    case "payment":
      return paymentRows(tx, { id: target.id });
    case "payroll_run":
      return payrollRows(tx, { id: target.id });
  }
}

// ── Escribir ────────────────────────────────────────────────────────

/**
 * Le da número de fila a cada entidad (las nuevas al final de su pestaña) y
 * guarda el vínculo, en una transacción que bloquea la conexión para que dos
 * procesos no asignen la misma fila. Devuelve lo que hay que escribir, o null
 * si el espacio no tiene planilla conectada.
 */
async function placeRows(
  tx: Tx,
  organizationId: string,
  rows: readonly SheetRow[],
): Promise<{ spreadsheetId: string; connectionId: string; writes: SheetWrite[] } | null> {
  const [connection] = await tx.$queryRaw<{ id: string; spreadsheet_id: string }[]>`
    SELECT id, spreadsheet_id FROM sheet_connections FOR UPDATE`;
  if (!connection) return null;
  const writes: SheetWrite[] = [];

  for (const tab of READ_ONLY_TAB_NAMES) {
    const own = rows.filter((r) => r.tab === tab);
    if (own.length === 0) continue;
    const ids = [...new Set(own.map((r) => r.entityId))];
    const links = await tx.sheetRowLink.findMany({
      where: { connectionId: connection.id, tab, entityId: { in: ids } },
      select: { entityId: true, rowNumber: true },
    });
    const existing = new Map(
      links.flatMap((l) => (l.rowNumber === null ? [] : [[l.entityId, l.rowNumber] as const])),
    );
    const last = await tx.sheetRowLink.aggregate({
      where: { connectionId: connection.id, tab },
      _max: { rowNumber: true },
    });
    const placed = allocateRows(existing, ids, last._max.rowNumber);

    const fresh = ids.filter((id) => !existing.has(id));
    if (fresh.length > 0) {
      await tx.sheetRowLink.createMany({
        data: fresh.map((entityId) => ({
          organizationId,
          connectionId: connection.id,
          tab,
          entityId,
          rowNumber: placed.get(entityId)!,
          lastWrittenBy: "app" as const,
        })),
      });
    }
    if (existing.size > 0) {
      await tx.sheetRowLink.updateMany({
        where: { connectionId: connection.id, tab, entityId: { in: [...existing.keys()] } },
        data: { rowVersion: { increment: 1 }, lastWrittenBy: "app" },
      });
    }
    // Si una entidad aparece dos veces en el lote, gana la última versión.
    const latest = new Map(own.map((r) => [r.entityId, r.values]));
    for (const [entityId, values] of latest) {
      writes.push({ tab, rowNumber: placed.get(entityId)!, values });
    }
  }
  return { spreadsheetId: connection.spreadsheet_id, connectionId: connection.id, writes };
}

const PERMANENT = new Set(["not_shared", "not_found", "auth"]);

async function setConnectionState(
  client: PrismaClient,
  organizationId: string,
  connectionId: string,
  data: { status: "active" | "error"; lastError: string | null; lastSyncedAt?: Date },
) {
  await withOrg(
    organizationId,
    (tx) => tx.sheetConnection.updateMany({ where: { id: connectionId }, data }),
    { client },
  );
}

/**
 * Escribe esas filas en la planilla del espacio. Si Google dice que la
 * planilla no está compartida o no existe, la conexión queda con error (se ve
 * en la pantalla) y no se reintenta; un error pasajero se lanza para que el
 * outbox reintente.
 */
async function writeToSheet(
  organizationId: string,
  rows: readonly SheetRow[],
  { client, now, sheets }: { client: PrismaClient; now: Date; sheets: SheetsClient },
): Promise<number> {
  const placed = await withOrg(organizationId, (tx) => placeRows(tx, organizationId, rows), {
    client,
  });
  if (!placed) return 0;
  try {
    for (let i = 0; i < placed.writes.length; i += WRITE_CHUNK) {
      await sheets.writeRows(placed.spreadsheetId, placed.writes.slice(i, i + WRITE_CHUNK));
    }
  } catch (error) {
    if (error instanceof SheetsError && PERMANENT.has(error.code)) {
      await setConnectionState(client, organizationId, placed.connectionId, {
        status: "error",
        lastError: error.message,
      });
      return 0;
    }
    throw error;
  }
  await setConnectionState(client, organizationId, placed.connectionId, {
    status: "active",
    lastError: null,
    lastSyncedAt: now,
  });
  return placed.writes.length;
}

// ── Pestaña Alumnos ─────────────────────────────────────────────────

async function studentsForSheet(tx: Tx, where: object): Promise<StudentForSheet[]> {
  const email = { select: { email: true } } as const;
  const students = await tx.student.findMany({
    where,
    select: {
      id: true,
      level: true,
      school: true,
      isMinor: true,
      user: { select: { name: true, email: true } },
      guardians: {
        select: { guardian: { select: { user: email } } },
        orderBy: { isPayer: "desc" },
        take: 1,
      },
      invitations: {
        where: { role: "guardian", acceptedAt: null },
        select: { email: true },
        orderBy: { createdAt: "desc" },
        take: 1,
      },
    },
    orderBy: { user: { name: "asc" } },
  });
  return students.map((s) => ({
    id: s.id,
    name: s.user.name,
    email: realEmail(s.user.email),
    isMinor: s.isMinor,
    guardianEmail: s.guardians[0]?.guardian.user.email ?? s.invitations[0]?.email ?? null,
    level: s.level,
    school: s.school,
  }));
}

/**
 * Agrega a la pestaña Alumnos los que faltan, y pone el ID del alumno donde
 * estaba el de su invitación. Las filas que ya tienen su ID no se tocan: ahí
 * manda lo que escribió la academia.
 */
async function addStudentsToSheet(
  organizationId: string,
  where: object,
  invitationIds: readonly string[],
  { client, sheets }: { client: PrismaClient; sheets: SheetsClient },
): Promise<void> {
  const found = await withOrg(
    organizationId,
    async (tx) => {
      const connection = await tx.sheetConnection.findUnique({ where: { organizationId } });
      return connection && { connection, students: await studentsForSheet(tx, where) };
    },
    { client },
  );
  if (!found || found.students.length === 0) return;
  const { connection, students } = found;

  try {
    const rows = await sheets.readRows(connection.spreadsheetId, STUDENTS_TAB);
    let next = rows.length + FIRST_DATA_ROW;
    const missing = students.filter((s) => findStudentRow(rows, [s.id]) === null);
    const writes = missing.map((s) => ({
      tab: STUDENTS_TAB,
      rowNumber: findStudentRow(rows, invitationIds, s.email) ?? next++,
      values: studentRow(s),
    }));
    for (let i = 0; i < writes.length; i += WRITE_CHUNK) {
      await sheets.writeRows(connection.spreadsheetId, writes.slice(i, i + WRITE_CHUNK));
    }
    await withOrg(
      organizationId,
      async (tx) => {
        for (const student of missing) {
          await linkStudent(tx, {
            organizationId,
            connectionId: connection.id,
            student,
            writtenBy: "app",
          });
        }
      },
      { client },
    );
  } catch (error) {
    if (!(error instanceof SheetsError && PERMANENT.has(error.code))) throw error;
    await setConnectionState(client, organizationId, connection.id, {
      status: "error",
      lastError: error.message,
    });
  }
}

/** Copia completa al conectar: prepara las pestañas y escribe todo lo reciente. */
export async function fullSheetSync(
  organizationId: string,
  { client, now, sheets }: { client: PrismaClient; now: Date; sheets: SheetsClient | null },
): Promise<number> {
  const connection = await withOrg(
    organizationId,
    (tx) => tx.sheetConnection.findUnique({ where: { organizationId } }),
    { client },
  );
  if (!connection) return 0;
  if (!sheets) {
    await setConnectionState(client, organizationId, connection.id, {
      status: "error",
      lastError: "La cuenta de servicio de Google no está configurada en el servidor.",
    });
    return 0;
  }
  try {
    await sheets.prepareTabs(connection.spreadsheetId, [
      ...READ_ONLY_TAB_NAMES.map((title) => ({
        title,
        headers: READ_ONLY_TABS[title],
        protect: true,
      })),
      { title: STUDENTS_TAB, headers: STUDENTS_TAB_HEADERS, protect: false },
    ]);
  } catch (error) {
    if (error instanceof SheetsError && PERMANENT.has(error.code)) {
      await setConnectionState(client, organizationId, connection.id, {
        status: "error",
        lastError: error.message,
      });
      return 0;
    }
    throw error;
  }

  const since = new Date(now.getTime() - FULL_SYNC_DAYS.moneyBack * DAY);
  const rows = await withOrg(
    organizationId,
    async (tx) => [
      ...(await lessonRows(tx, {
        startsAt: {
          gte: new Date(now.getTime() - FULL_SYNC_DAYS.lessonsBack * DAY),
          lte: new Date(now.getTime() + FULL_SYNC_DAYS.lessonsAhead * DAY),
        },
      })),
      ...(await paymentRows(tx, { createdAt: { gte: since } })),
      ...(await payrollRows(tx, { period: { period: { gte: localDateKey(since).slice(0, 7) } } })),
    ],
    { client },
  );
  // Primero Alumnos: si falla, el estado "Conectada" no aparece antes de tiempo.
  await addStudentsToSheet(organizationId, {}, [], { client, sheets });
  return writeToSheet(organizationId, rows, { client, now, sheets });
}

const acceptedSchema = z.object({
  invitationId: z.uuid(),
  userId: z.uuid(),
  role: z.string(),
});

/** Manejadores del outbox para Google Sheets. */
export function sheetsHandlers(factory: SheetsFactory = defaultSheetsClient): OutboxHandlers {
  const incremental: OutboxHandler = async (event, { client, now }) => {
    const targets = sheetTargetsForEvent(event.type, event.payload);
    if (targets.length === 0) return;
    const sheets = factory();
    if (!sheets) return; // Sheets no configurado: no hay nada que escribir.
    const rows = await withOrg(
      event.organizationId,
      async (tx) => {
        const hasConnection = await tx.sheetConnection.count();
        if (hasConnection === 0) return [];
        const all: SheetRow[] = [];
        for (const target of targets) all.push(...(await rowsForTarget(tx, target, now)));
        return all;
      },
      { client },
    );
    if (rows.length > 0) await writeToSheet(event.organizationId, rows, { client, now, sheets });
  };
  return {
    ...Object.fromEntries(SHEET_EVENT_TYPES.map((type) => [type, incremental])),
    // Un alumno aceptó su invitación: ya tiene ficha, y su fila pasa a tener su ID.
    "invitation.accepted": async (event, { client }) => {
      const parsed = acceptedSchema.safeParse(event.payload);
      const sheets = factory();
      if (!sheets || !parsed.success || parsed.data.role !== "student") return;
      await addStudentsToSheet(
        event.organizationId,
        { userId: parsed.data.userId },
        [parsed.data.invitationId],
        { client, sheets },
      );
    },
    "sheet.connected": async (event, { client, now }) => {
      await fullSheetSync(event.organizationId, { client, now, sheets: factory() });
    },
  };
}
