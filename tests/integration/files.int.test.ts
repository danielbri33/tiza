import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PrismaClient } from "@/generated/prisma/client";
import {
  confirmUpload,
  FileError,
  fileDownloadUrl,
  requestUpload,
  type FilesMember,
} from "@/modules/files/application/files";
import { MAX_UPLOAD_BYTES } from "@/modules/files/domain/upload";
import type { FileStorage } from "@/modules/files/infrastructure/storage";
import { loadMember } from "@/modules/identity/application/membership";

import { CUMBRE, IGNACIO, connectAndSeed, readDemoSeed, testStorage } from "./helpers";

const seed = readDemoSeed();
const cumbre = seed.memberships.filter((m) => m.organization_id === CUMBRE);
const ownerId = cumbre.find((m) => m.role === "owner")!.user_id;
const adminId = cumbre.find(
  (m) => m.role === "admin" && cumbre.filter((x) => x.user_id === m.user_id).length === 1,
)!.user_id;
const diegoUserId = seed.teachers.find((t) => t.id.startsWith("1558db6b"))!.user_id;
const guardianIds = [...new Set(cumbre.filter((m) => m.role === "guardian").map((m) => m.user_id))];
const [guardianId, otherGuardianId] = guardianIds as [string, string];
const ignacioOwnerId = seed.memberships.find(
  (m) => m.organization_id === IGNACIO && m.role === "owner",
)!.user_id;

const PDF_BYTES = new TextEncoder().encode("%PDF-1.4 tarea de prueba");

async function expectFileError(promise: Promise<unknown>, code: string): Promise<void> {
  await expect(promise).rejects.toBeInstanceOf(FileError);
  await expect(promise).rejects.toMatchObject({ code });
}

describe("Archivos (S3 con URL firmada)", () => {
  let app: PrismaClient;
  let admin: PrismaClient;
  let storage: FileStorage;
  const as = async (userId: string, org = CUMBRE): Promise<FilesMember> => ({
    organizationId: org,
    actor: (await loadMember(userId, org, app))!.actor,
  });
  const opts = () => ({ client: app, storage });

  /** Sube como lo haría el navegador: pide la URL, hace PUT y confirma. */
  async function upload(member: FilesMember, filename = "guía 3.pdf", bytes = PDF_BYTES) {
    const ticket = await requestUpload(
      member,
      { filename, contentType: "application/pdf", sizeBytes: bytes.byteLength },
      opts(),
    );
    const put = await fetch(ticket.url, { method: "PUT", body: bytes, headers: ticket.headers });
    expect(put.status).toBe(200);
    return { ticket, file: await confirmUpload(member, { key: ticket.key, filename }, opts()) };
  }

  beforeAll(async () => {
    ({ app, admin } = await connectAndSeed());
    storage = await testStorage();
  });

  afterAll(async () => {
    await Promise.all([app.$disconnect(), admin.$disconnect()]);
  });

  it("sube un archivo y lo registra con quien lo subió y un evento en el outbox", async () => {
    const guardian = await as(guardianId);
    const { ticket, file } = await upload(guardian);

    expect(ticket.key).toMatch(new RegExp(`^orgs/${CUMBRE}/users/${guardianId}/[0-9a-f-]+\\.pdf$`));
    expect(ticket.url).toContain("X-Amz-Expires=600");
    expect(file).toMatchObject({
      filename: "guía 3.pdf",
      contentType: "application/pdf",
      sizeBytes: PDF_BYTES.byteLength,
    });

    const row = await admin.file.findUniqueOrThrow({ where: { id: file.id } });
    expect(row).toMatchObject({ organizationId: CUMBRE, uploadedById: guardianId });
    const events = await admin.outboxEvent.findMany({
      where: { type: "file.uploaded", payload: { path: ["fileId"], equals: file.id } },
    });
    expect(events).toHaveLength(1);
  });

  it("confirmar dos veces devuelve el mismo archivo (idempotente)", async () => {
    const guardian = await as(guardianId);
    const { ticket, file } = await upload(guardian, "repetido.pdf");
    const again = await confirmUpload(guardian, { key: ticket.key, filename: "otro.pdf" }, opts());
    expect(again).toEqual(file);
    expect(await admin.file.count({ where: { storageKey: ticket.key } })).toBe(1);
  });

  it("rechaza antes de firmar: muy grande, tipo no permitido o extensión que no calza", async () => {
    const guardian = await as(guardianId);
    const ask = (filename: string, contentType: string, sizeBytes: number) =>
      requestUpload(guardian, { filename, contentType, sizeBytes }, opts());

    await expectFileError(ask("a.pdf", "application/pdf", MAX_UPLOAD_BYTES + 1), "too_large");
    await expectFileError(ask("a.exe", "application/x-msdownload", 10), "type_not_allowed");
    await expectFileError(ask("a.exe", "application/pdf", 10), "type_not_allowed");
    await expectFileError(ask("a.pdf", "application/pdf", 0), "empty");
  });

  it("la URL firmada no acepta otro tamaño ni otro tipo", async () => {
    const guardian = await as(guardianId);
    const ticket = await requestUpload(
      guardian,
      { filename: "a.pdf", contentType: "application/pdf", sizeBytes: PDF_BYTES.byteLength },
      opts(),
    );
    const bigger = await fetch(ticket.url, {
      method: "PUT",
      body: new Uint8Array(PDF_BYTES.byteLength + 100),
      headers: ticket.headers,
    });
    expect(bigger.ok).toBe(false);
    const html = await fetch(ticket.url, {
      method: "PUT",
      body: PDF_BYTES,
      headers: { "content-type": "text/html" },
    });
    expect(html.ok).toBe(false);
    expect(await storage.head(ticket.key)).toBeNull();
  });

  it("no confirma claves ajenas ni objetos que no se subieron", async () => {
    const guardian = await as(guardianId);
    const other = await as(otherGuardianId);
    const ticket = await requestUpload(
      guardian,
      { filename: "a.pdf", contentType: "application/pdf", sizeBytes: PDF_BYTES.byteLength },
      opts(),
    );

    await expectFileError(
      confirmUpload(guardian, { key: ticket.key, filename: "a.pdf" }, opts()),
      "upload_missing",
    );
    await fetch(ticket.url, { method: "PUT", body: PDF_BYTES, headers: ticket.headers });
    await expectFileError(
      confirmUpload(other, { key: ticket.key, filename: "a.pdf" }, opts()),
      "not_found",
    );
    await expectFileError(
      confirmUpload(guardian, { key: "orgs/x/users/y/z.pdf", filename: "a.pdf" }, opts()),
      "not_found",
    );
  });

  it("si el objeto real no es lo permitido, lo borra y no lo registra", async () => {
    const guardian = await as(guardianId);
    const ticket = await requestUpload(
      guardian,
      { filename: "a.pdf", contentType: "application/pdf", sizeBytes: 10 },
      opts(),
    );
    // Alguien con acceso al bucket deja otro contenido en esa clave.
    await storage.put(ticket.key, new TextEncoder().encode("<script>"), "text/html");

    await expectFileError(
      confirmUpload(guardian, { key: ticket.key, filename: "a.pdf" }, opts()),
      "type_not_allowed",
    );
    expect(await storage.head(ticket.key)).toBeNull();
    expect(await admin.file.count({ where: { storageKey: ticket.key } })).toBe(0);
  });

  it("quien lo subió, la dueña y el admin lo descargan con su nombre original", async () => {
    const { file } = await upload(await as(guardianId), "guía ñandú.pdf");

    for (const userId of [guardianId, ownerId, adminId]) {
      const url = await fileDownloadUrl(await as(userId), file.id, opts());
      expect(url).toContain("X-Amz-Expires=600");
      const res = await fetch(url);
      expect(res.status).toBe(200);
      expect(new Uint8Array(await res.arrayBuffer())).toEqual(PDF_BYTES);
      expect(res.headers.get("content-disposition")).toContain(
        "filename*=UTF-8''gu%C3%ADa%20%C3%B1and%C3%BA.pdf",
      );
    }
  });

  it("otros no lo ven: otro apoderado, un profe, otro espacio o un id inválido", async () => {
    const { file } = await upload(await as(guardianId), "privado.pdf");

    await expectFileError(fileDownloadUrl(await as(otherGuardianId), file.id, opts()), "not_found");
    await expectFileError(fileDownloadUrl(await as(diegoUserId), file.id, opts()), "not_found");
    await expectFileError(
      fileDownloadUrl(await as(ignacioOwnerId, IGNACIO), file.id, opts()),
      "not_found",
    );
    await expectFileError(fileDownloadUrl(await as(ownerId), "no-es-uuid", opts()), "not_found");
  });

  it("sin URL firmada el bucket no entrega nada", async () => {
    const { ticket } = await upload(await as(guardianId), "anonimo.pdf");
    const endpoint = (
      await fileDownloadUrl(
        await as(ownerId),
        (await admin.file.findUniqueOrThrow({ where: { storageKey: ticket.key } })).id,
        opts(),
      )
    ).split("?")[0]!;
    expect((await fetch(endpoint)).status).toBe(403);
  });
});
