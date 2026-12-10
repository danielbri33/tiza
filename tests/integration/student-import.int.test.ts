import { randomBytes, randomUUID } from "node:crypto";

import ExcelJS from "exceljs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import type { PrismaClient } from "@/generated/prisma/client";
import type { Email } from "@/lib/email";
import { realEmail } from "@/lib/no-email";
import { sendDeferredInvitationEmail } from "@/modules/identity/application/invitation-email";
import { getInvitationByToken } from "@/modules/identity/application/invitations";
import { loadMember } from "@/modules/identity/application/membership";
import { exportMonth, exportStudents } from "@/modules/integrations/application/exports";
import type { IntegrationsMember } from "@/modules/integrations/application/sheets";
import { connectSheet, sheetsHandlers } from "@/modules/integrations/application/sheets";
import {
  commitStudentImport,
  previewStudentImport,
} from "@/modules/integrations/application/student-import";
import type { CellValue } from "@/modules/integrations/domain/sheets";
import { STUDENT_COLUMNS } from "@/modules/integrations/domain/student-row";
import type { SheetsClient } from "@/modules/integrations/infrastructure/google-sheets";

import { CUMBRE, IGNACIO, connectAndSeed, readDemoSeed } from "./helpers";

const seed = readDemoSeed();
const cumbre = seed.memberships.filter((m) => m.organization_id === CUMBRE);
const only = (role: string) =>
  cumbre.find((m) => m.role === role && cumbre.filter((x) => x.user_id === m.user_id).length === 1)!
    .user_id;

const NOW = new Date();
const unique = () => randomUUID().slice(0, 8);
type Row = (string | number | null)[];
const minor = (name = `Importado ${unique()}`, guardian = `apo.${unique()}@example.com`): Row => [
  null,
  name,
  null,
  "Sí",
  guardian,
  "1° medio",
  null,
];
const adult = (email = `mayor.${unique()}@example.com`): Row => [
  null,
  "Alumna Mayor",
  email,
  "No",
  null,
  "Egresada",
  null,
];

async function xlsx(rows: Row[]) {
  const workbook = new ExcelJS.Workbook();
  workbook.addWorksheet("Alumnos").addRows([[...STUDENT_COLUMNS], ...rows]);
  return { name: "alumnos.xlsx", bytes: Buffer.from(await workbook.xlsx.writeBuffer()) };
}
async function open(bytes: Uint8Array<ArrayBuffer>) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(bytes.buffer as unknown as ExcelJS.Buffer);
  return workbook;
}

describe("Excel: importar y exportar", () => {
  let app: PrismaClient;
  let admin: PrismaClient;
  let member: IntegrationsMember;
  const as = async (userId: string, organizationId = CUMBRE) => ({
    organizationId,
    actor: (await loadMember(userId, organizationId, app))!.actor,
  });
  const preview = async (rows: Row[]) => {
    const file = await xlsx(rows);
    return { file, ...(await previewStudentImport(member, file, { client: app, now: NOW })) };
  };
  const commit = (p: Awaited<ReturnType<typeof preview>>) =>
    commitStudentImport(member, p.jobId, p.file, { client: app, now: NOW });
  const totals = async () => ({
    users: await admin.user.count(),
    students: await admin.student.count(),
    invitations: await admin.invitation.count(),
    events: await admin.outboxEvent.count(),
    audits: await admin.auditLog.count(),
  });

  beforeAll(async () => {
    vi.stubEnv("CREDENTIALS_KEY", randomBytes(32).toString("base64"));
    ({ app, admin } = await connectAndSeed());
    member = await as(only("admin"));
  });
  afterAll(async () => {
    // Otros archivos cuentan los alumnos del seed: no dejar los de aquí.
    const seeded = seed.students.map((s) => s.id);
    await admin.student.deleteMany({
      where: { id: { notIn: seeded }, user: { name: { startsWith: "Importado" } } },
    });
    await admin.sheetConnection.deleteMany({ where: { organizationId: CUMBRE } });
    vi.unstubAllEnvs();
    await Promise.all([app.$disconnect(), admin.$disconnect()]);
  });

  it("la vista previa dice qué pasará con cada fila y no guarda nada más que el trabajo", async () => {
    const before = await totals();
    const result = await preview([minor("Importado Uno"), adult()]);
    expect(result.rows.map((r) => [r.rowNumber, r.name, r.outcome])).toEqual([
      [2, "Importado Uno", "created"],
      [3, "Alumna Mayor", "invited"],
    ]);
    expect(result.rows.every((r) => r.invites.length === 1)).toBe(true);
    expect(result.counts).toMatchObject({ total: 2, created: 1, invited: 1, errors: 0, emails: 2 });
    expect(await totals()).toEqual(before);

    const job = await admin.importJob.findUniqueOrThrow({ where: { id: result.jobId } });
    expect(job).toMatchObject({ status: "previewed", filename: "alumnos.xlsx", kind: "students" });
    expect(JSON.stringify(job.summary)).not.toContain("Importado");
  });

  it("junta los errores de todas las filas, también los que dependen de la base o de otra fila", async () => {
    const twin = minor();
    const foreign = seed.students.find((s) => s.organization_id === IGNACIO)!;
    const result = await preview([
      [null, "", null, "Sí", null, null, null],
      twin,
      [foreign.id, ...minor().slice(1)],
      twin,
      minor(),
    ]);
    expect(result.rows.map((r) => [r.rowNumber, r.errors])).toEqual([
      [
        2,
        [
          "Falta el nombre.",
          "Falta el correo del apoderado (es obligatorio para menores de edad).",
        ],
      ],
      [3, []],
      [4, [expect.stringContaining("Ese ID no existe")]],
      [5, ["Repite al alumno de la fila 3."]],
      [6, []],
    ]);
    expect(result.counts.errors).toBe(3);
    await expect(commit(result)).rejects.toThrow("tiene errores");
  });

  it("confirmar guarda todo, una sola vez, y deja los correos al outbox", async () => {
    const guardian = `mama.${unique()}@example.com`;
    const names = [`Importado ${unique()}`, `Importado ${unique()}`];
    const rows = [minor(names[0], guardian), minor(names[1], guardian), adult()]; // hermanos
    const result = await preview(rows);
    const [first, second] = await Promise.all([commit(result), commit(result)]);
    expect(first).toEqual(second);
    expect(first).toMatchObject({ status: "committed", counts: { created: 2, invited: 1 } });

    const created = await admin.student.findMany({
      where: { user: { name: { in: names } } },
      include: { user: true, invitations: true },
    });
    expect(created).toHaveLength(2);
    expect(created.every((s) => realEmail(s.user.email) === null)).toBe(true);
    expect(created.flatMap((s) => s.invitations.map((i) => i.email))).toEqual([guardian, guardian]);
    expect(await admin.importJob.findUnique({ where: { id: result.jobId } })).toMatchObject({
      status: "committed",
    });
    expect(
      await admin.auditLog.count({ where: { action: "student.import", entityId: result.jobId } }),
    ).toBe(1);

    // El outbox manda el correo; el enlace sirve, y un reintento no lo repite.
    const invitationId = created[0]!.invitations[0]!.id;
    const payload = { path: ["invitationId"], equals: invitationId };
    const event = await admin.outboxEvent.findFirstOrThrow({
      where: { type: "invitation.email_requested", payload },
    });
    const sent: Email[] = [];
    const deliver = () =>
      sendDeferredInvitationEmail(event, {
        client: app,
        now: NOW,
        send: async (e) => void sent.push(e),
      });
    await deliver();
    await deliver();
    expect(sent.map((e) => e.to)).toEqual([guardian]);
    const token = /invitacion\/(\S+)/.exec(sent[0]!.text)![1]!;
    expect(await getInvitationByToken(token, { client: app })).toMatchObject({
      email: guardian,
      status: "pending",
    });

    // Volver a subir el mismo archivo no duplica nada.
    const again = await preview(rows);
    expect(again.counts).toMatchObject({ created: 0, invited: 0, unchanged: 3, emails: 0 });
  });

  it("todo o nada: si algo cambió desde la vista previa, no queda ninguna fila", async () => {
    const email = `ocupado.${unique()}@example.com`;
    const good = minor();
    const bad = minor();
    bad[2] = email;
    const result = await preview([good, bad]);
    expect(result.counts.errors).toBe(0);
    const taken = await admin.user.create({ data: { name: "Otra persona", email } });

    const before = await totals();
    const outcome = await commit(result);
    expect(outcome).toMatchObject({ status: "rejected", preview: { counts: { errors: 1 } } });
    expect(await totals()).toEqual(before);
    await admin.user.delete({ where: { id: taken.id } });
  });

  it("no confirma otro archivo, el trabajo de otra persona ni sin permiso", async () => {
    const result = await preview([minor()]);
    const other = await xlsx([minor()]);
    const opts = { client: app, now: NOW };
    await expect(commitStudentImport(member, result.jobId, other, opts)).rejects.toThrow(
      "no es el de la vista previa",
    );
    const owner = await as(cumbre.find((m) => m.role === "owner")!.user_id);
    await expect(commitStudentImport(owner, result.jobId, result.file, opts)).rejects.toThrow(
      "no existe",
    );
    const teacher = await as(only("teacher"));
    await expect(previewStudentImport(teacher, result.file, opts)).rejects.toThrow("permiso");
    await expect(exportStudents(teacher, { client: app })).rejects.toMatchObject({
      code: "forbidden",
    });
    await expect(exportMonth(teacher, "2026-11", { client: app })).rejects.toMatchObject({
      code: "forbidden",
    });
  });

  it("ida y vuelta: exportar, cambiar un nivel e importar muestra solo ese cambio", async () => {
    const workbook = await open(await exportStudents(member, { client: app }));
    const sheet = workbook.getWorksheet("Alumnos")!;
    const total = await admin.student.count({ where: { organizationId: CUMBRE } });
    expect(sheet.rowCount).toBeGreaterThanOrEqual(total + 1);

    const id = String(sheet.getCell("A2").value);
    const original = await admin.student.findUniqueOrThrow({ where: { id } });
    sheet.getCell("F2").value = "Nivel nuevo";
    const file = { name: "ida.xlsx", bytes: Buffer.from(await workbook.xlsx.writeBuffer()) };
    const result = await previewStudentImport(member, file, { client: app, now: NOW });
    expect(result.rows.filter((r) => r.outcome === "error")).toEqual([]);
    expect(result.counts).toMatchObject({ total, updated: 1, unchanged: total - 1, emails: 0 });
    expect(result.rows.find((r) => r.outcome === "updated")!.changes).toEqual([
      { field: "Nivel", before: original.level, after: "Nivel nuevo" },
    ]);

    // Con una planilla de Google conectada, el cambio llega también allá.
    const grid: (readonly CellValue[])[] = [[id, "Texto viejo"]];
    const sheets: SheetsClient = {
      serviceAccountEmail: "tiza@proyecto.iam.gserviceaccount.com",
      prepareTabs: async () => {},
      readRows: async () => grid.map((r) => [...r]),
      writeRows: async (_id, rows) => rows.forEach((r) => (grid[r.rowNumber - 2] = r.values)),
    };
    const owner = await as(cumbre.find((m) => m.role === "owner")!.user_id);
    await connectSheet(owner, "1ExcelAbCdEfGhIjKlMnOpQrStUvWxYz01", {
      client: app,
      sheets: () => sheets,
    });
    await commitStudentImport(member, result.jobId, file, { client: app, now: NOW });
    const event = await admin.outboxEvent.findFirstOrThrow({
      where: { type: "students.imported", payload: { path: ["jobId"], equals: result.jobId } },
    });
    await sheetsHandlers(() => sheets)["students.imported"]!(event, { client: app, now: NOW });
    expect(grid).toHaveLength(1);
    expect(grid[0]![5]).toBe("Nivel nuevo");
    await admin.student.update({ where: { id }, data: { level: original.level } });
  });

  it("500 filas caben en una importación", async () => {
    const result = await preview(Array.from({ length: 500 }, () => minor()));
    expect(result.counts).toMatchObject({ total: 500, created: 500, errors: 0 });
  }, 60_000);

  it("exportar un mes trae las cuatro hojas, solo de ese mes y de ese espacio", async () => {
    const lesson = await admin.lesson.findFirstOrThrow({
      where: { organizationId: CUMBRE },
      orderBy: { startsAt: "asc" },
    });
    const month = lesson.startsAt.toISOString().slice(0, 7);
    const workbook = await open(await exportMonth(member, month, { client: app }));
    expect(workbook.worksheets.map((s) => s.name)).toEqual([
      "Clases",
      "Asistencia",
      "Pagos",
      "Liquidaciones",
    ]);
    const clases = workbook.getWorksheet("Clases")!;
    const ids: string[] = [];
    clases.eachRow((r, n) => {
      if (n === 1) return;
      ids.push(String(r.getCell(1).value));
      expect(String(r.getCell(2).value).slice(0, 7)).toBe(month);
    });
    expect(ids.length).toBeGreaterThan(0);
    expect(await admin.lesson.count({ where: { id: { in: ids }, organizationId: CUMBRE } })).toBe(
      ids.length,
    );
  });
});
