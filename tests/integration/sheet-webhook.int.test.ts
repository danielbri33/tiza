import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { PrismaClient } from "@/generated/prisma/client";
import { hmacSha256Hex } from "@/lib/crypto";
import type { Email, EmailSender } from "@/lib/email";
import { realEmail } from "@/lib/no-email";
import { acceptInvitation } from "@/modules/identity/application/invitations";
import { loadMember } from "@/modules/identity/application/membership";
import { handleSheetWebhook } from "@/modules/integrations/application/sheet-webhook";
import {
  connectSheet,
  createScriptKey,
  type IntegrationsMember,
  sheetsHandlers,
} from "@/modules/integrations/application/sheets";
import { type CellValue, STUDENTS_TAB_HEADERS } from "@/modules/integrations/domain/sheets";
import { signSheetRequest } from "@/modules/integrations/domain/student-sync";
import type { SheetsClient } from "@/modules/integrations/infrastructure/google-sheets";

import { CUMBRE, IGNACIO, connectAndSeed, readDemoSeed } from "./helpers";

const seed = readDemoSeed();
const cumbre = seed.memberships.filter((m) => m.organization_id === CUMBRE);
const ownerId = cumbre.find((m) => m.role === "owner")!.user_id;
const adminOnlyId = cumbre.find(
  (m) => m.role === "admin" && cumbre.filter((x) => x.user_id === m.user_id).length === 1,
)!.user_id;

const NOW = new Date();
const SHEET = "1SheetsToAppAbCdEfGhIjKlMnOpQrStUvWx";
const KEY = randomBytes(32).toString("base64");
const newEmail = (who: string) => `${who}.${randomUUID().slice(0, 8)}@example.com`;

describe("Google Sheets → App", () => {
  let app: PrismaClient;
  let admin: PrismaClient;
  let owner: IntegrationsMember;
  let scriptKey: string;
  let sent: Email[] = [];
  const createdUsers = new Set<string>();
  const send: EmailSender = async (email) => void sent.push(email);

  type Row = Record<string, string | number | boolean | null>;
  type Overrides = {
    org?: string;
    key?: string;
    at?: Date;
    eventId?: string;
    spreadsheetId?: string;
    send?: EmailSender;
  };
  const post = (row: Row, o: Overrides = {}) => {
    const rawBody = JSON.stringify({
      eventId: o.eventId ?? randomUUID(),
      spreadsheetId: o.spreadsheetId ?? SHEET,
      row,
    });
    const timestamp = String((o.at ?? NOW).getTime());
    return handleSheetWebhook(
      o.org ?? CUMBRE,
      { timestamp, signature: signSheetRequest(o.key ?? scriptKey, timestamp, rawBody), rawBody },
      { client: app, now: NOW, send: o.send ?? send, key: KEY },
    );
  };
  const ok = async (row: Row, o?: Overrides) => {
    const result = await post(row, o);
    if (result.status !== 200) throw new Error(`HTTP ${result.status}`);
    return result.body;
  };
  const minorRow = (over: Row = {}): Row => ({
    ID: "",
    Nombre: `Menor ${randomUUID().slice(0, 8)}`,
    Correo: "",
    "Menor de edad": "Sí",
    "Correo apoderado": newEmail("apoderada"),
    Nivel: "1° medio",
    Colegio: "",
    ...over,
  });
  const adultRow = (over: Row = {}): Row => ({
    ID: "",
    Nombre: "Alumna Mayor",
    Correo: newEmail("mayor"),
    "Menor de edad": "No",
    "Correo apoderado": "",
    Nivel: "Egresada",
    Colegio: "Liceo 7",
    ...over,
  });
  const token = (email: Email) => /invitacion\/(\S+)/.exec(email.text)![1]!;
  const student = async (id: string) => {
    const found = await admin.student.findUniqueOrThrow({ where: { id }, include: { user: true } });
    createdUsers.add(found.userId);
    return found;
  };
  const link = (entityId: string) =>
    admin.sheetRowLink.findFirst({ where: { organizationId: CUMBRE, tab: "Alumnos", entityId } });

  const grid: (readonly CellValue[])[] = [];
  const sheets: SheetsClient = {
    serviceAccountEmail: "tiza@proyecto.iam.gserviceaccount.com",
    prepareTabs: async () => {},
    readRows: async () => grid.map((r) => [...r]),
    writeRows: async (_id, rows) => {
      for (const r of rows) if (r.tab === "Alumnos") grid[r.rowNumber - 2] = r.values;
    },
  };
  const handle = (type: string, payload: object) =>
    sheetsHandlers(() => sheets)[type]!(
      { id: 1n, organizationId: CUMBRE, type, payload, createdAt: NOW, attempts: 1 },
      { client: app, now: NOW },
    );

  beforeAll(async () => {
    ({ app, admin } = await connectAndSeed());
    owner = { organizationId: CUMBRE, actor: (await loadMember(ownerId, CUMBRE, app))!.actor };
    await connectSheet(owner, SHEET, { client: app, sheets: () => sheets });
    ({ scriptKey } = await createScriptKey(owner, { client: app, key: KEY }));
  });
  beforeEach(() => {
    sent = [];
  });
  afterAll(async () => {
    // Otros archivos cuentan los alumnos del seed: no dejar los de aquí.
    const userIds = [...createdUsers];
    await admin.student.deleteMany({ where: { userId: { in: userIds }, organizationId: CUMBRE } });
    await admin.sheetConnection.deleteMany({ where: { organizationId: CUMBRE } });
    await Promise.all([app.$disconnect(), admin.$disconnect()]);
  });

  it("la clave la crea la dueña y queda cifrada", async () => {
    const actor = (await loadMember(adminOnlyId, CUMBRE, app))!.actor;
    await expect(
      createScriptKey({ organizationId: CUMBRE, actor }, { client: app, key: KEY }),
    ).rejects.toMatchObject({ code: "forbidden" });
    const row = await admin.sheetConnection.findUniqueOrThrow({
      where: { organizationId: CUMBRE },
    });
    expect(row.scriptKeyEnc).toMatch(/^v1\./);
    expect(row.scriptKeyEnc).not.toContain(scriptKey);
    expect(row.scriptKeyById).toBe(ownerId);
  });

  it("sin firma válida no entra nada", async () => {
    const row = minorRow();
    expect((await post(row, { key: "otra" })).status).toBe(401);
    expect((await post(row, { at: new Date(NOW.getTime() - 6 * 60_000) })).status).toBe(401);
    // La clave de un espacio no sirve en otro, ni en uno que no existe.
    expect((await post(row, { org: IGNACIO })).status).toBe(401);
    expect((await post(row, { org: randomUUID() })).status).toBe(401);
    expect((await post(row, { org: "x" })).status).toBe(401);
    expect((await post(minorRow({ Nombre: "x".repeat(20_001) }))).status).toBe(413);
    expect((await post(row, { eventId: "no-es-uuid" })).status).toBe(400);
    expect(await ok(row, { spreadsheetId: "otra" })).toMatchObject({
      status: expect.stringMatching(/^❌/),
    });
    expect(await admin.user.count({ where: { name: String(row["Nombre"]) } })).toBe(0);
  });

  it("una fila incompleta responde todos los errores y no guarda", async () => {
    expect(await ok(minorRow({ Nombre: "", "Correo apoderado": "" }))).toEqual({
      status:
        "❌ Falta el nombre. Falta el correo del apoderado (es obligatorio para menores de edad).",
      id: null,
    });
    expect(sent).toHaveLength(0);
  });

  it("menor nuevo: crea la ficha sin correo e invita al apoderado; repetir no duplica", async () => {
    const row = minorRow();
    const eventId = randomUUID();
    const first = await ok(row, { eventId });
    expect(first.status).toBe("✅ Alumno creado. Invitación enviada al apoderado");
    const created = await student(first.id!);
    expect(created).toMatchObject({ isMinor: true, level: "1° medio", school: null });
    expect(realEmail(created.user.email)).toBeNull();
    expect(sent.map((e) => e.to)).toEqual([row["Correo apoderado"]]);

    // El script reintentó (misma petición) y después se editó sin alcanzar a tener el ID.
    expect(await ok(row, { eventId })).toEqual(first);
    expect(await ok(row)).toEqual({ status: "✅ Guardado", id: first.id });
    expect(sent).toHaveLength(1);
    expect(await admin.user.count({ where: { name: String(row["Nombre"]) } })).toBe(1);

    // El apoderado acepta y da el consentimiento, como siempre.
    const accepted = await acceptInvitation(
      {
        token: token(sent[0]!),
        sessionUser: null,
        newAccount: { name: "Apoderada" },
        consent: true,
      },
      { client: app },
    );
    expect(
      await admin.consent.count({
        where: { studentId: created.id, grantedByUserId: accepted.userId },
      }),
    ).toBe(1);
    expect(
      await ok({ ...row, ID: created.id, "Correo apoderado": newEmail("otro") }),
    ).toMatchObject({
      status: "❌ Este alumno ya tiene apoderado. Para sumar otro, invítalo desde Tiza.",
    });
  });

  it("dos envíos simultáneos de la misma fila nueva crean un solo alumno", async () => {
    const row = minorRow();
    const [a, b] = await Promise.all([ok(row), ok(row)]);
    expect(a.id).toBe(b.id);
    await student(a.id!);
    expect(sent).toHaveLength(1);
  });

  it("corregir el correo del apoderado anula la invitación anterior", async () => {
    const row = minorRow();
    const { id } = await ok(row);
    await student(id!);
    const fixed = newEmail("corregida");
    expect((await ok({ ...row, ID: id, "Correo apoderado": fixed })).status).toBe(
      "✅ Guardado. Invitación enviada al apoderado",
    );
    const pending = await admin.invitation.findMany({ where: { studentId: id! } });
    expect(pending.map((i) => i.email)).toEqual([fixed]);
  });

  it("editar un alumno: guarda, audita y sube la versión; la misma fila otra vez es un eco", async () => {
    const row = minorRow();
    const { id } = await ok(row);
    await student(id!);
    const edited = { ...row, ID: id, Nombre: "Nombre Editado", Colegio: "Liceo 7" };
    expect(await ok(edited)).toEqual({ status: "✅ Guardado", id });
    expect(await student(id!)).toMatchObject({
      school: "Liceo 7",
      user: { name: "Nombre Editado" },
    });
    expect(await link(id!)).toMatchObject({ rowVersion: 2, lastWrittenBy: "sheet" });

    expect((await ok(edited)).status).toBe("✅ Guardado");
    expect(await link(id!)).toMatchObject({ rowVersion: 2 });
    const audits = await admin.auditLog.findMany({
      where: { entityId: id! },
      orderBy: { at: "asc" },
    });
    expect(audits.map((a) => a.action)).toEqual(["student.create", "student.update"]);
    expect(
      await admin.outboxEvent.count({
        where: { type: "student.updated", payload: { path: ["studentId"], equals: id! } },
      }),
    ).toBe(1);
  });

  it("conflicto: si Tiza cambió entremedio, gana la planilla y queda en la auditoría", async () => {
    const row = minorRow();
    const { id } = await ok(row);
    await student(id!);
    await admin.student.update({ where: { id: id! }, data: { level: "2° medio" } });

    await ok({ ...row, ID: id, Colegio: "Liceo 1" });
    expect(await student(id!)).toMatchObject({ level: "1° medio", school: "Liceo 1" });
    const conflict = await admin.auditLog.findFirstOrThrow({
      where: { entityId: id!, action: "sheet.conflict" },
    });
    expect(conflict.before).toMatchObject({ level: "2° medio", school: null });
    expect(conflict.after).toMatchObject({ level: "1° medio", school: "Liceo 1" });
  });

  it("lo que no se cambia desde la planilla: correo, edad, cuentas ajenas, IDs de otro espacio", async () => {
    const row = minorRow();
    const { id } = await ok(row);
    await student(id!);
    const same = { ...row, ID: id };
    expect((await ok({ ...same, "Menor de edad": "No", Correo: newEmail("x") })).status).toContain(
      "no se cambia desde la planilla",
    );

    // Sin correo se puede completar, pero no con la cuenta de otra persona; y después es fijo.
    const ownerEmail = seed.users.find((u) => u.id === ownerId)!.email;
    expect((await ok({ ...same, Correo: ownerEmail })).status).toContain("no se puede usar");
    const email = newEmail("menor");
    expect((await ok({ ...same, Correo: email })).status).toBe("✅ Guardado");
    expect((await student(id!)).user.email).toBe(email);
    expect((await ok({ ...same, Correo: newEmail("y") })).status).toContain("es la cuenta");

    const foreign = seed.students.find((s) => s.organization_id === IGNACIO)!;
    expect((await ok(minorRow({ ID: foreign.id }))).status).toContain("Ese ID no existe");
  });

  it("no renombra una cuenta que también está en otro espacio", async () => {
    const row = minorRow();
    const { id } = await ok(row);
    const { userId } = await student(id!);
    const other = await admin.student.create({
      data: { organizationId: IGNACIO, userId, isMinor: true },
    });
    expect((await ok({ ...row, ID: id, Nombre: "Otro Nombre" })).status).toMatch(/^❌ El nombre/);
    expect((await student(id!)).user.name).toBe(row["Nombre"]);
    await admin.student.delete({ where: { id: other.id } });
  });

  it("mayor de edad: una sola invitación aunque siga editando; al aceptar, su fila pasa a tener su ID", async () => {
    const row = adultRow({ Nivel: "" });
    const invited = await ok(row);
    expect(invited.status).toBe("✅ Invitación enviada");
    // Termina de escribir la fila: no se manda otro correo.
    const full = { ...row, ID: invited.id, Nivel: "Egresada" };
    expect(await ok(full)).toEqual(invited);
    expect(sent).toHaveLength(1);

    grid.length = 0;
    grid.push(STUDENTS_TAB_HEADERS.map((h) => `${full[h as keyof typeof full] ?? ""}`));
    const accepted = await acceptInvitation(
      { token: token(sent[0]!), sessionUser: null, newAccount: { name: "Nombre Propio" } },
      { client: app },
    );
    const created = await admin.student.findFirstOrThrow({ where: { userId: accepted.userId } });
    expect(await student(created.id)).toMatchObject({ level: "Egresada", school: "Liceo 7" });

    const payload = { invitationId: invited.id, userId: accepted.userId, role: "student" };
    await handle("invitation.accepted", payload);
    await handle("invitation.accepted", payload); // el outbox puede repetir
    expect(grid).toEqual([
      [created.id, "Nombre Propio", row["Correo"], "No", "", "Egresada", "Liceo 7", "✅ Al día"],
    ]);
    expect(await link(created.id)).toMatchObject({ lastWrittenBy: "app", rowVersion: 1 });

    // Aunque la planilla siga con el ID de la invitación, se reconoce al alumno.
    expect(await ok({ ...full, Nombre: "Nombre Propio" })).toEqual({
      status: "✅ Guardado",
      id: created.id,
    });
  });

  it("corregir el correo de un mayor invitado anula el enlace anterior", async () => {
    const row = adultRow();
    const first = await ok(row);
    const second = await ok({ ...row, ID: first.id, Correo: newEmail("bien") });
    expect(second.id).not.toBe(first.id);
    expect(await admin.invitation.findUnique({ where: { id: first.id! } })).toBeNull();
    expect(sent).toHaveLength(2);
  });

  it("si el correo no sale, Estado lo dice (también en el reintento)", async () => {
    const eventId = randomUUID();
    const row = adultRow();
    const broken = await ok(row, {
      eventId,
      send: async () => {
        throw new Error("Resend caído");
      },
    });
    expect(broken.status).toContain("el correo no salió");
    expect(await ok(row, { eventId })).toEqual(broken);
  });

  it("la copia completa agrega a los alumnos que faltan, sin tocar lo escrito a mano", async () => {
    const [known] = await admin.student.findMany({ where: { organizationId: CUMBRE }, take: 1 });
    grid.length = 0;
    grid.push([known!.id, "Escrito a mano"], ["", "Fila a medias"]);
    await handle("sheet.connected", {});
    const total = await admin.student.count({ where: { organizationId: CUMBRE } });
    expect(grid[0]).toEqual([known!.id, "Escrito a mano"]);
    expect(grid[1]).toEqual(["", "Fila a medias"]);
    expect(grid).toHaveLength(total + 1);
    expect(grid.flat().join()).not.toContain(".invalid");
  });

  it("si quien creó la clave deja el espacio, la planilla deja de poder editar", async () => {
    const connection = { organizationId: CUMBRE };
    await admin.sheetConnection.update({ where: connection, data: { scriptKeyById: null } });
    expect((await ok(minorRow())).status).toContain("Crea una clave nueva");
    const teacherOnly = cumbre.find(
      (m) => m.role === "teacher" && cumbre.filter((x) => x.user_id === m.user_id).length === 1,
    )!.user_id;
    await admin.sheetConnection.update({ where: connection, data: { scriptKeyById: teacherOnly } });
    expect((await ok(minorRow())).status).toContain("No tienes permiso");
    await admin.sheetConnection.update({ where: connection, data: { scriptKeyById: ownerId } });
  });

  it("el Apps Script de verdad firma de forma que el webhook acepta, y escribe Estado e ID", async () => {
    const row = minorRow({ Nombre: "Ñandú Pérez" });
    const cells: unknown[][] = [
      [...STUDENTS_TAB_HEADERS],
      STUDENTS_TAB_HEADERS.map((h) => row[h] ?? ""),
    ];
    const range = (r: number, c: number, rows = 1, cols = 1) => ({
      getSheet: () => sheet,
      getRow: () => r,
      getLastRow: () => r + rows - 1,
      getColumn: () => c,
      getNumColumns: () => cols,
      getValues: () => cells.slice(r - 1, r - 1 + rows).map((v) => v.slice(c - 1, c - 1 + cols)),
      setValue: (v: unknown) => void (cells[r - 1]![c - 1] = v),
      clearContent: () => void (cells[r - 1]![c - 1] = ""),
    });
    const sheet = {
      getName: () => "Alumnos",
      getLastColumn: () => STUDENTS_TAB_HEADERS.length,
      getLastRow: () => cells.length,
      getRange: range,
    };
    const requests: { payload: string; headers: Record<string, string> }[] = [];
    const properties: Record<string, string> = { TIZA_URL: "https://tiza.test", TIZA_KEY: "k" };
    const context = vm.createContext({
      console,
      SpreadsheetApp: { getActive: () => ({ getId: () => SHEET }), flush: () => {} },
      LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
      PropertiesService: {
        getScriptProperties: () => ({ getProperty: (k: string) => properties[k] }),
      },
      Utilities: {
        Charset: { UTF_8: "utf8" },
        getUuid: () => randomUUID(),
        sleep: () => {},
        // Como Google: bytes con signo.
        computeHmacSha256Signature: (message: string, key: string) => [
          ...new Int8Array(Buffer.from(hmacSha256Hex(key, message), "hex")),
        ],
      },
      UrlFetchApp: {
        fetch: (_url: string, options: (typeof requests)[number]) => {
          requests.push(options);
          return {
            getResponseCode: () => 200,
            getContentText: () => JSON.stringify({ status: "✅ Prueba", id: "id-nuevo" }),
          };
        },
      },
    });
    vm.runInContext(readFileSync(join(process.cwd(), "apps-script/Code.gs"), "utf8"), context);
    properties["TIZA_KEY"] = scriptKey;
    (context as unknown as { onStudentEdit: (e: object) => void }).onStudentEdit({
      range: range(2, 2),
    });

    expect(cells[1]![7]).toBe("✅ Prueba");
    expect(cells[1]![0]).toBe("id-nuevo");
    expect(requests).toHaveLength(1);
    const { payload, headers } = requests[0]!;
    const result = await handleSheetWebhook(
      CUMBRE,
      {
        timestamp: headers["X-Tiza-Timestamp"]!,
        signature: headers["X-Tiza-Signature"]!,
        rawBody: payload,
      },
      { client: app, send, key: KEY },
    );
    expect(result).toMatchObject({
      status: 200,
      body: { status: "✅ Alumno creado. Invitación enviada al apoderado" },
    });
    if (result.status === 200) {
      expect((await student(result.body.id!)).user.name).toBe("Ñandú Pérez");
    }

    // Editar solo "Estado" no envía nada.
    (context as unknown as { onStudentEdit: (e: object) => void }).onStudentEdit({
      range: range(2, 8),
    });
    expect(requests).toHaveLength(1);
  });
});
