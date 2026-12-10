import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PrismaClient } from "@/generated/prisma/client";
import { loadMember } from "@/modules/identity/application/membership";
import {
  connectSheet,
  disconnectSheet,
  type IntegrationsMember,
  sheetSettings,
  sheetsHandlers,
} from "@/modules/integrations/application/sheets";
import { attendanceEntityId, type CellValue } from "@/modules/integrations/domain/sheets";
import {
  type SheetsClient,
  SheetsError,
  type SheetTabSpec,
} from "@/modules/integrations/infrastructure/google-sheets";
import type { OutboxEvent } from "@/modules/notifications/application/outbox";

import { CUMBRE, connectAndSeed, readDemoSeed } from "./helpers";

const seed = readDemoSeed();
const cumbre = seed.memberships.filter((m) => m.organization_id === CUMBRE);
const ownerId = cumbre.find((m) => m.role === "owner")!.user_id;
const adminOnlyId = cumbre.find(
  (m) => m.role === "admin" && cumbre.filter((x) => x.user_id === m.user_id).length === 1,
)!.user_id;
const teacher = seed.teachers.find((t) => t.organization_id === CUMBRE)!;
const subject = seed.subjects.find((s) => s.organization_id === CUMBRE)!;
const students = seed.students.filter((s) => s.organization_id === CUMBRE).slice(0, 2);

// Diciembre de 2029: ningún otro archivo usa ese mes.
const NOW = new Date("2029-12-15T15:00:00Z");
const SHEET = "1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789";
const OTHER_SHEET = "1ZyXwVuTsRqPoNmLkJiHgFeDcBa9876543210";

/** Doble de Google Sheets: una grilla en memoria por planilla. */
function fakeSheets(options: { fail?: () => Error | null } = {}) {
  const grids = new Map<string, Map<string, Map<number, readonly CellValue[]>>>();
  const prepared: SheetTabSpec[][] = [];
  const grid = (id: string, tab: string) => {
    const sheet = grids.get(id) ?? new Map();
    grids.set(id, sheet);
    const rows = sheet.get(tab) ?? new Map();
    sheet.set(tab, rows);
    return rows as Map<number, readonly CellValue[]>;
  };
  const client: SheetsClient = {
    serviceAccountEmail: "tiza@proyecto.iam.gserviceaccount.com",
    async prepareTabs(id, tabs) {
      const error = options.fail?.();
      if (error) throw error;
      prepared.push([...tabs]);
      for (const t of tabs) grid(id, t.title).set(1, t.headers);
    },
    async readRows(id, tab) {
      const rows = grid(id, tab);
      const last = Math.max(1, ...rows.keys());
      return Array.from({ length: last - 1 }, (_, i) => [...(rows.get(i + 2) ?? [])]);
    },
    async writeRows(id, rows) {
      const error = options.fail?.();
      if (error) throw error;
      for (const r of rows) grid(id, r.tab).set(r.rowNumber, r.values);
    },
  };
  return { client, grid, prepared };
}

describe("Google Sheets: App → Sheets", () => {
  let app: PrismaClient;
  let admin: PrismaClient;
  let owner: IntegrationsMember;
  let adminOnly: IntegrationsMember;

  const member = async (userId: string) => ({
    organizationId: CUMBRE,
    actor: (await loadMember(userId, CUMBRE, app))!.actor,
  });
  const event = (type: string, payload: object): OutboxEvent => ({
    id: 1n,
    organizationId: CUMBRE,
    type,
    payload,
    createdAt: NOW,
    attempts: 1,
  });
  const run = (sheets: SheetsClient | null, e: OutboxEvent) =>
    sheetsHandlers(() => sheets)[e.type]!(e, { client: app, now: NOW });
  const connection = () => admin.sheetConnection.findUnique({ where: { organizationId: CUMBRE } });
  const links = async (tab: string, entityId: string) =>
    admin.sheetRowLink.findFirst({ where: { organizationId: CUMBRE, tab, entityId } });

  let day = 3;
  const newLesson = (status: "scheduled" | "cancelled_by_teacher" = "scheduled") => {
    const startsAt = new Date(`2029-12-${String(day++).padStart(2, "0")}T20:00:00Z`);
    return admin.lesson.create({
      data: {
        organizationId: CUMBRE,
        teacherId: teacher.id,
        subjectId: subject.id,
        startsAt,
        endsAt: new Date(startsAt.getTime() + 3_600_000),
        modality: "in_person",
        status,
        source: "booking",
        attendees: {
          create: students.map((s) => ({ organizationId: CUMBRE, studentId: s.id })),
        },
      },
    });
  };

  beforeAll(async () => {
    ({ app, admin } = await connectAndSeed());
    owner = await member(ownerId);
    adminOnly = await member(adminOnlyId);
  });

  afterAll(async () => {
    await admin.sheetConnection.deleteMany({ where: { organizationId: CUMBRE } });
    await Promise.all([app.$disconnect(), admin.$disconnect()]);
  });

  it("solo la dueña conecta; el enlace debe ser de Google Sheets y el servidor debe tener la cuenta", async () => {
    const { client } = fakeSheets();
    await expect(
      connectSheet(adminOnly, SHEET, { client: app, sheets: () => client }),
    ).rejects.toMatchObject({ code: "forbidden" });
    await expect(
      connectSheet(owner, "https://example.com/hoja", { client: app, sheets: () => client }),
    ).rejects.toMatchObject({ code: "invalid_url" });
    await expect(
      connectSheet(owner, SHEET, { client: app, sheets: () => null }),
    ).rejects.toMatchObject({ code: "not_configured" });

    // El admin ve el estado, pero no puede editar.
    const view = await sheetSettings(adminOnly, { client: app, sheets: () => client });
    expect(view).toMatchObject({
      configured: true,
      canEdit: false,
      connection: null,
      serviceAccountEmail: "tiza@proyecto.iam.gserviceaccount.com",
    });
  });

  it("conectar deja la conexión copiando, con evento y auditoría; la copia completa llena las pestañas", async () => {
    const lesson = await newLesson();
    const payment = await admin.payment.create({
      data: {
        organizationId: CUMBRE,
        studentId: students[0]!.id,
        amount: 45_000,
        method: "transfer",
        status: "pending_reconciliation",
        transferReference: "OP-77",
        createdAt: new Date("2029-12-01T15:00:00Z"),
      },
    });
    const sheets = fakeSheets();

    await connectSheet(owner, `https://docs.google.com/spreadsheets/d/${SHEET}/edit#gid=0`, {
      client: app,
      sheets: () => sheets.client,
    });
    expect(await connection()).toMatchObject({ spreadsheetId: SHEET, status: "syncing" });
    const audit = await admin.auditLog.findFirst({
      where: { organizationId: CUMBRE, action: "sheet.connect" },
      orderBy: { at: "desc" },
    });
    expect(audit?.after).toEqual({ spreadsheetId: SHEET });
    expect(
      await admin.outboxEvent.count({ where: { organizationId: CUMBRE, type: "sheet.connected" } }),
    ).toBeGreaterThan(0);

    await run(sheets.client, event("sheet.connected", {}));

    expect(sheets.prepared[0]!.map((t) => [t.title, t.protect])).toEqual([
      ["Clases", true],
      ["Asistencia", true],
      ["Pagos", true],
      ["Liquidaciones", true],
      ["Alumnos", false],
    ]);
    const clases = sheets.grid(SHEET, "Clases");
    expect(clases.get(1)![0]).toBe("ID");
    const lessonLink = await links("Clases", lesson.id);
    expect(clases.get(lessonLink!.rowNumber!)).toEqual(
      expect.arrayContaining([lesson.id, "2029-12-03", "17:00", "Programada", 2]),
    );
    const attendance = await links("Asistencia", attendanceEntityId(lesson.id, students[0]!.id));
    expect(sheets.grid(SHEET, "Asistencia").get(attendance!.rowNumber!)?.[6]).toBe("Sin marcar");
    const paymentLink = await links("Pagos", payment.id);
    expect(sheets.grid(SHEET, "Pagos").get(paymentLink!.rowNumber!)).toEqual([
      payment.id,
      "2029-12-01",
      expect.any(String),
      45_000,
      "Transferencia",
      "Por conciliar",
      "OP-77",
    ]);
    expect(await connection()).toMatchObject({
      status: "active",
      lastError: null,
      lastSyncedAt: NOW,
    });

    // Filas sin huecos ni repetidas: 2, 3, 4…
    const numbers = (
      await admin.sheetRowLink.findMany({
        where: { organizationId: CUMBRE, tab: "Clases" },
        select: { rowNumber: true },
      })
    ).map((l) => l.rowNumber!);
    expect(numbers.sort((a, b) => a - b)).toEqual(numbers.map((_, i) => i + 2));
  });

  it("un cambio reescribe la misma fila; una clase nueva va al final", async () => {
    const sheets = fakeSheets();
    const lesson = await newLesson();
    await run(sheets.client, event("lesson.booked", { lessonId: lesson.id }));
    const first = await links("Clases", lesson.id);
    const lastBefore = await admin.sheetRowLink.aggregate({
      where: { organizationId: CUMBRE, tab: "Clases" },
      _max: { rowNumber: true },
    });
    expect(first!.rowNumber).toBe(lastBefore._max.rowNumber);

    await admin.lesson.update({
      where: { id: lesson.id },
      data: { status: "cancelled_by_teacher" },
    });
    await run(sheets.client, event("lesson.cancelled", { lessonId: lesson.id }));

    const second = await links("Clases", lesson.id);
    expect(second).toMatchObject({
      rowNumber: first!.rowNumber,
      rowVersion: 2,
      lastWrittenBy: "app",
    });
    expect(sheets.grid(SHEET, "Clases").get(first!.rowNumber!)?.[8]).toBe("Cancelada por el profe");
    const att = await links("Asistencia", attendanceEntityId(lesson.id, students[1]!.id));
    expect(sheets.grid(SHEET, "Asistencia").get(att!.rowNumber!)?.[6]).toBe("Clase cancelada");
  });

  it("si la planilla dejó de estar compartida, la conexión queda con error y no se reintenta", async () => {
    const lesson = await newLesson();
    const notShared = fakeSheets({
      fail: () =>
        new SheetsError("not_shared", "La planilla no está compartida con tiza@… como Editor."),
    });
    await expect(
      run(notShared.client, event("lesson.booked", { lessonId: lesson.id })),
    ).resolves.toBeUndefined();
    expect(await connection()).toMatchObject({
      status: "error",
      lastError: "La planilla no está compartida con tiza@… como Editor.",
    });

    // Un error pasajero sí se lanza (el outbox reintenta).
    const flaky = fakeSheets({
      fail: () => new SheetsError("api", "Google Sheets respondió 503."),
    });
    await expect(
      run(flaky.client, event("lesson.booked", { lessonId: lesson.id })),
    ).rejects.toThrow("503");

    // Cuando vuelve a funcionar, la conexión se recupera.
    await run(fakeSheets().client, event("lesson.booked", { lessonId: lesson.id }));
    expect(await connection()).toMatchObject({ status: "active", lastError: null });
  });

  it("sin Sheets configurado, la copia completa deja el error a la vista", async () => {
    await run(null, event("sheet.connected", {}));
    expect(await connection()).toMatchObject({
      status: "error",
      lastError: "La cuenta de servicio de Google no está configurada en el servidor.",
    });
  });

  it("cambiar de planilla vuelve a numerar; desconectar borra la conexión y deja de escribir", async () => {
    const sheets = fakeSheets();
    await connectSheet(owner, OTHER_SHEET, { client: app, sheets: () => sheets.client });
    expect(await admin.sheetRowLink.count({ where: { organizationId: CUMBRE } })).toBe(0);
    await run(sheets.client, event("sheet.connected", {}));
    expect(sheets.grid(OTHER_SHEET, "Clases").get(2)).toBeDefined();

    await expect(disconnectSheet(adminOnly, { client: app })).rejects.toMatchObject({
      code: "forbidden",
    });
    await disconnectSheet(owner, { client: app });
    expect(await connection()).toBeNull();
    expect(await admin.sheetRowLink.count({ where: { organizationId: CUMBRE } })).toBe(0);

    const after = fakeSheets();
    const lesson = await newLesson();
    await run(after.client, event("lesson.booked", { lessonId: lesson.id }));
    expect(after.grid(OTHER_SHEET, "Clases").size).toBe(0);
    await expect(disconnectSheet(owner, { client: app })).rejects.toMatchObject({
      code: "not_connected",
    });
  });
});
