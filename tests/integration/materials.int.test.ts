import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PrismaClient } from "@/generated/prisma/client";
import { confirmUpload, fileDownloadUrl, requestUpload } from "@/modules/files/application/files";
import type { FileStorage } from "@/modules/files/infrastructure/storage";
import { loadMember } from "@/modules/identity/application/membership";
import type { TrackingMember } from "@/modules/tracking/application/common";
import {
  deleteMaterial,
  familyMaterials,
  groupMaterials,
  publishMaterial,
  teacherMaterials,
} from "@/modules/tracking/application/materials";

import { CUMBRE, connectAndSeed, expectPgError, readDemoSeed, testStorage } from "./helpers";

const seed = readDemoSeed();
const cumbre = seed.memberships.filter((m) => m.organization_id === CUMBRE);
const ownerId = cumbre.find((m) => m.role === "owner")!.user_id;
const adminId = cumbre.find(
  (m) => m.role === "admin" && cumbre.filter((x) => x.user_id === m.user_id).length === 1,
)!.user_id;
const diego = seed.teachers.find((t) => t.id.startsWith("1558db6b"))!;
const valentina = seed.teachers.find((t) => t.id.startsWith("5082ec35"))!;
const diegoGroup = seed.groups.find((g) => g.teacher_id === diego.id)!;

const enrolled = new Set(
  seed.enrollments
    .filter((e) => e.group_id === diegoGroup.id && e.status === "active")
    .map((e) => e.student_id),
);
const guardianUser = (guardianId: string) =>
  seed.guardians.find((g) => g.id === guardianId)!.user_id;
const studentsOf = (guardianId: string) =>
  seed.student_guardians.filter((sg) => sg.guardian_id === guardianId).map((sg) => sg.student_id);

// Dos alumnos del grupo de Diego con apoderados distintos, y un apoderado de fuera.
const inGroup = seed.student_guardians.filter((sg) => enrolled.has(sg.student_id));
const first = inGroup[0]!;
const second = inGroup.find(
  (sg) =>
    sg.guardian_id !== first.guardian_id &&
    sg.student_id !== first.student_id &&
    !studentsOf(first.guardian_id).includes(sg.student_id) &&
    !studentsOf(sg.guardian_id).includes(first.student_id),
)!;
const outsider = seed.student_guardians.find(
  (sg) =>
    seed.students.find((s) => s.id === sg.student_id)?.organization_id === CUMBRE &&
    studentsOf(sg.guardian_id).every((id) => !enrolled.has(id)),
)!;

const PDF = new TextEncoder().encode("%PDF-1.4 guía de ejercicios");

describe("Materiales", () => {
  let app: PrismaClient;
  let admin: PrismaClient;
  let storage: FileStorage;
  const as = async (userId: string): Promise<TrackingMember> => ({
    organizationId: CUMBRE,
    actor: (await loadMember(userId, CUMBRE, app))!.actor,
  });
  const opts = () => ({ client: app, storage });

  async function uploadAs(member: TrackingMember, filename = "guía.pdf") {
    const ticket = await requestUpload(
      member,
      { filename, contentType: "application/pdf", sizeBytes: PDF.byteLength },
      opts(),
    );
    await fetch(ticket.url, { method: "PUT", body: PDF, headers: ticket.headers });
    return confirmUpload(member, { key: ticket.key, filename }, opts());
  }

  const link = (target: "group" | "student", targetId: string, over: object = {}) => ({
    target,
    targetId,
    title: "Ensayo de práctica",
    kind: "link" as const,
    url: "https://example.com/ensayo",
    ...over,
  });

  const titlesFor = async (userId: string, studentId: string) => {
    const lists = await familyMaterials(await as(userId), opts());
    return lists.find((l) => l.studentId === studentId)?.materials.map((m) => m.title) ?? [];
  };

  beforeAll(async () => {
    ({ app, admin } = await connectAndSeed());
    storage = await testStorage();
    expect(second).toBeDefined();
    expect(outsider).toBeDefined();
  });

  afterAll(async () => {
    await Promise.all([app.$disconnect(), admin.$disconnect()]);
  });

  it("el profe publica un enlace para su grupo y lo ven las familias del grupo", async () => {
    const teacher = await as(diego.user_id);
    const { id } = await publishMaterial(
      teacher,
      link("group", diegoGroup.id, { title: "Enlace grupal" }),
      opts(),
    );

    expect(await titlesFor(guardianUser(first.guardian_id), first.student_id)).toContain(
      "Enlace grupal",
    );
    expect(await titlesFor(guardianUser(second.guardian_id), second.student_id)).toContain(
      "Enlace grupal",
    );
    const outside = await familyMaterials(await as(guardianUser(outsider.guardian_id)), opts());
    expect(outside.flatMap((l) => l.materials).map((m) => m.title)).not.toContain("Enlace grupal");

    const row = await admin.material.findUniqueOrThrow({ where: { id } });
    expect(row).toMatchObject({ groupId: diegoGroup.id, createdById: diego.user_id, kind: "link" });
    expect(
      await admin.outboxEvent.count({
        where: { type: "material.published", payload: { path: ["materialId"], equals: id } },
      }),
    ).toBe(1);
  });

  it("un material para un alumno solo lo ve su familia", async () => {
    const teacher = await as(diego.user_id);
    await publishMaterial(
      teacher,
      link("student", first.student_id, { title: "Solo para un alumno" }),
      opts(),
    );
    expect(await titlesFor(guardianUser(first.guardian_id), first.student_id)).toContain(
      "Solo para un alumno",
    );
    expect(await titlesFor(guardianUser(second.guardian_id), second.student_id)).not.toContain(
      "Solo para un alumno",
    );
  });

  it("el archivo lo descargan las familias del grupo, no otras ni otro profe", async () => {
    const teacher = await as(diego.user_id);
    const file = await uploadAs(teacher);
    await publishMaterial(
      teacher,
      { target: "group", targetId: diegoGroup.id, title: "Guía 1", kind: "file", fileId: file.id },
      opts(),
    );

    const url = await fileDownloadUrl(await as(guardianUser(first.guardian_id)), file.id, opts());
    expect((await fetch(url)).status).toBe(200);

    for (const userId of [guardianUser(outsider.guardian_id), valentina.user_id]) {
      await expect(fileDownloadUrl(await as(userId), file.id, opts())).rejects.toMatchObject({
        code: "not_found",
      });
    }
  });

  it("quién publica: no el admin, ni otro profe, ni una familia", async () => {
    await expect(
      publishMaterial(await as(adminId), link("group", diegoGroup.id), opts()),
    ).rejects.toMatchObject({ code: "forbidden" });
    await expect(
      publishMaterial(await as(valentina.user_id), link("group", diegoGroup.id), opts()),
    ).rejects.toMatchObject({ code: "not_found" });
    await expect(
      publishMaterial(
        await as(guardianUser(first.guardian_id)),
        link("group", diegoGroup.id),
        opts(),
      ),
    ).rejects.toMatchObject({ code: "forbidden" });
  });

  it("el profe no publica para un alumno que no le hace clases", async () => {
    const teacher = await as(diego.user_id);
    const taught = new Set(teacher.actor.teacherStudentIds ?? []);
    const stranger = seed.students.find((s) => s.organization_id === CUMBRE && !taught.has(s.id))!;
    await expect(
      publishMaterial(teacher, link("student", stranger.id), opts()),
    ).rejects.toMatchObject({ code: "not_found" });
  });

  it("valida título y enlace (solo http y https)", async () => {
    const teacher = await as(diego.user_id);
    for (const over of [
      { title: "a" },
      { url: "javascript:alert(1)" },
      { url: "ftp://example.com/x" },
      { url: "no es un enlace" },
    ]) {
      await expect(
        publishMaterial(teacher, link("group", diegoGroup.id, over), opts()),
      ).rejects.toMatchObject({ code: "invalid_material" });
    }
  });

  it("solo publica archivos propios y sin usar", async () => {
    const teacher = await as(diego.user_id);
    const owner = await as(ownerId);
    const ownersFile = await uploadAs(owner);
    const fileMaterial = (fileId: string) => ({
      target: "group" as const,
      targetId: diegoGroup.id,
      title: "Archivo",
      kind: "file" as const,
      fileId,
    });

    await expect(
      publishMaterial(teacher, fileMaterial(ownersFile.id), opts()),
    ).rejects.toMatchObject({ code: "file_unavailable" });

    const mine = await uploadAs(teacher);
    await publishMaterial(teacher, fileMaterial(mine.id), opts());
    await expect(publishMaterial(teacher, fileMaterial(mine.id), opts())).rejects.toMatchObject({
      code: "file_unavailable",
    });
  });

  it("la dueña publica y borra; el admin ve el grupo pero no publica ni borra", async () => {
    const owner = await as(ownerId);
    const { id } = await publishMaterial(
      owner,
      link("group", diegoGroup.id, { title: "De la dueña" }),
      opts(),
    );

    const forOwner = await groupMaterials(owner, diegoGroup.id, opts());
    expect(forOwner.canPublish).toBe(true);
    expect(forOwner.materials.find((m) => m.id === id)).toMatchObject({ canDelete: true });

    const adminMember = await as(adminId);
    const forAdmin = await groupMaterials(adminMember, diegoGroup.id, opts());
    expect(forAdmin.canPublish).toBe(false);
    expect(forAdmin.materials.find((m) => m.id === id)?.canDelete).toBe(false);
    await expect(deleteMaterial(adminMember, id, opts())).rejects.toMatchObject({
      code: "forbidden",
    });

    await deleteMaterial(owner, id, opts());
    expect(await admin.material.count({ where: { id } })).toBe(0);
  });

  it("al borrar un material de archivo se borra el archivo y su objeto", async () => {
    const teacher = await as(diego.user_id);
    const file = await uploadAs(teacher, "borrar.pdf");
    const { id } = await publishMaterial(
      teacher,
      { target: "group", targetId: diegoGroup.id, title: "Borrar", kind: "file", fileId: file.id },
      opts(),
    );
    const { storageKey } = await admin.file.findUniqueOrThrow({ where: { id: file.id } });

    await expect(deleteMaterial(await as(valentina.user_id), id, opts())).rejects.toMatchObject({
      code: "not_found",
    });
    await deleteMaterial(teacher, id, opts());

    expect(await admin.file.count({ where: { id: file.id } })).toBe(0);
    expect(await storage.head(storageKey)).toBeNull();
  });

  it("la página del profe trae sus grupos, sus alumnos y sus materiales", async () => {
    const page = await teacherMaterials(await as(diego.user_id), opts());
    expect(page.targets.groups.map((g) => g.id)).toContain(diegoGroup.id);
    expect(page.targets.students.map((s) => s.id)).toContain(first.student_id);
    expect(page.materials.map((m) => m.title)).toContain("Enlace grupal");

    await expect(teacherMaterials(await as(adminId), opts())).rejects.toMatchObject({
      code: "forbidden",
    });
  });

  it("la base exige grupo o alumno (uno solo) y archivo o enlace", async () => {
    const base = {
      organizationId: CUMBRE,
      title: "x",
      createdById: ownerId,
      kind: "link" as const,
      url: "https://example.com",
    };
    expect(
      await expectPgError(() =>
        admin.material.create({
          data: { ...base, groupId: diegoGroup.id, studentId: first.student_id },
        }),
      ),
    ).toBe("23514");
    expect(await expectPgError(() => admin.material.create({ data: base }))).toBe("23514");
    expect(
      await expectPgError(() =>
        admin.material.create({ data: { ...base, groupId: diegoGroup.id, url: null } }),
      ),
    ).toBe("23514");
  });

  it("los materiales de archivo del seed quedan con su fila en files", async () => {
    const demo = await admin.material.findMany({
      where: { organizationId: CUMBRE, kind: "file", title: { startsWith: "Apunte" } },
      select: { file: { select: { filename: true, sizeBytes: true, contentType: true } } },
    });
    expect(demo.length).toBeGreaterThan(0);
    for (const m of demo) {
      expect(m.file).toMatchObject({ contentType: "application/pdf" });
      expect(m.file!.sizeBytes).toBeGreaterThan(0);
    }
  });
});
