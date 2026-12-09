import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PrismaClient } from "@/generated/prisma/client";
import { confirmUpload, fileDownloadUrl, requestUpload } from "@/modules/files/application/files";
import type { FileStorage } from "@/modules/files/infrastructure/storage";
import { loadMember } from "@/modules/identity/application/membership";
import {
  assignmentDetail,
  createAssignment,
  familyAssignments,
  gradeSubmission,
  runMissingSubmissionsJob,
  submitAssignment,
} from "@/modules/tracking/application/assignments";
import type { TrackingMember } from "@/modules/tracking/application/common";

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
    .filter((e) => e.group_id === diegoGroup.id && e.status !== "ended")
    .map((e) => e.student_id),
);
const studentUsers = new Set(cumbre.filter((m) => m.role === "student").map((m) => m.user_id));
const guardianOf = (studentId: string) => {
  const link = seed.student_guardians.find((sg) => sg.student_id === studentId);
  return link && seed.guardians.find((g) => g.id === link.guardian_id)!.user_id;
};
// Un alumno del grupo con cuenta propia y apoderado, y otro alumno del grupo con otro apoderado.
const alumno = seed.students.find(
  (s) => enrolled.has(s.id) && studentUsers.has(s.user_id) && guardianOf(s.id),
)!;
const alumnoGuardian = guardianOf(alumno.id)!;
const otro = seed.students.find(
  (s) =>
    enrolled.has(s.id) &&
    s.id !== alumno.id &&
    guardianOf(s.id) &&
    guardianOf(s.id) !== alumnoGuardian,
)!;
const otroGuardian = guardianOf(otro.id)!;
const outsiderStudent = seed.students.find(
  (s) => s.organization_id === CUMBRE && !enrolled.has(s.id) && studentUsers.has(s.user_id),
)!;

// Noviembre de 2028: ningún otro archivo usa ese mes.
const NOW = new Date("2028-11-10T15:00:00Z");
const after = (days: number) => new Date(NOW.getTime() + days * 86_400_000);
const PDF = new TextEncoder().encode("%PDF-1.4 entrega");

describe("Tareas y entregas", () => {
  let app: PrismaClient;
  let admin: PrismaClient;
  let storage: FileStorage;
  const as = async (userId: string): Promise<TrackingMember> => ({
    organizationId: CUMBRE,
    actor: (await loadMember(userId, CUMBRE, app))!.actor,
  });
  const opts = (now = NOW) => ({ client: app, storage, now });

  async function uploadAs(member: TrackingMember, filename = "entrega.pdf") {
    const ticket = await requestUpload(
      member,
      { filename, contentType: "application/pdf", sizeBytes: PDF.byteLength },
      { client: app, storage },
    );
    await fetch(ticket.url, { method: "PUT", body: PDF, headers: ticket.headers });
    return confirmUpload(member, { key: ticket.key, filename }, { client: app, storage });
  }

  const groupTask = (over: object = {}) => ({
    target: "group" as const,
    targetId: diegoGroup.id,
    title: "Guía de inferencias",
    instructions: "Responde las preguntas 1 a 10.",
    dueOn: "2028-11-15",
    ...over,
  });

  beforeAll(async () => {
    ({ app, admin } = await connectAndSeed());
    storage = await testStorage();
    expect(alumno && otro && outsiderStudent).toBeTruthy();
  });

  afterAll(async () => {
    await Promise.all([app.$disconnect(), admin.$disconnect()]);
  });

  it("el profe crea una tarea para su grupo con una entrega pendiente por alumno", async () => {
    const teacher = await as(diego.user_id);
    const attachment = await uploadAs(teacher, "guia.pdf");
    const { id } = await createAssignment(
      teacher,
      groupTask({ attachmentFileId: attachment.id }),
      opts(),
    );

    const row = await admin.assignment.findUniqueOrThrow({
      where: { id },
      include: { submissions: true },
    });
    expect(row).toMatchObject({ teacherId: diego.id, attachmentFileId: attachment.id });
    expect(new Set(row.submissions.map((s) => s.studentId))).toEqual(enrolled);
    expect(row.submissions.every((s) => s.status === "pending")).toBe(true);
    expect(
      await admin.outboxEvent.count({
        where: { type: "assignment.created", payload: { path: ["assignmentId"], equals: id } },
      }),
    ).toBe(1);

    // El adjunto lo descargan las familias del grupo, no otro profe.
    const url = await fileDownloadUrl(await as(alumnoGuardian), attachment.id, {
      client: app,
      storage,
    });
    expect((await fetch(url)).status).toBe(200);
    await expect(
      fileDownloadUrl(await as(valentina.user_id), attachment.id, { client: app, storage }),
    ).rejects.toMatchObject({ code: "not_found" });
  });

  it("quién crea: la dueña sí (a nombre del profe del grupo); admin, otro profe o familia no", async () => {
    const { id } = await createAssignment(await as(ownerId), groupTask(), opts());
    expect((await admin.assignment.findUniqueOrThrow({ where: { id } })).teacherId).toBe(diego.id);

    await expect(createAssignment(await as(adminId), groupTask(), opts())).rejects.toMatchObject({
      code: "forbidden",
    });
    await expect(
      createAssignment(await as(valentina.user_id), groupTask(), opts()),
    ).rejects.toMatchObject({ code: "not_found" });
    await expect(
      createAssignment(await as(alumnoGuardian), groupTask(), opts()),
    ).rejects.toMatchObject({ code: "not_found" });
  });

  it("valida título y que la entrega sea desde hoy", async () => {
    const teacher = await as(diego.user_id);
    for (const over of [{ title: "a" }, { dueOn: "2028-11-09" }, { dueOn: "2028-02-30" }]) {
      await expect(createAssignment(teacher, groupTask(over), opts())).rejects.toMatchObject({
        code: "invalid_assignment",
      });
    }
    await expect(
      createAssignment(teacher, groupTask({ dueOn: "2028-11-10" }), opts()),
    ).resolves.toBeDefined();
  });

  it("una tarea para un alumno la recibe solo él", async () => {
    const { id } = await createAssignment(
      await as(diego.user_id),
      groupTask({ target: "student", targetId: alumno.id, title: "Refuerzo personal" }),
      opts(),
    );
    const subs = await admin.submission.findMany({ where: { assignmentId: id } });
    expect(subs.map((s) => s.studentId)).toEqual([alumno.id]);

    const otherFamily = await familyAssignments(await as(otroGuardian), opts());
    expect(otherFamily.flatMap((f) => f.assignments).map((a) => a.id)).not.toContain(id);
  });

  it("el alumno entrega (también atrasado) y puede reemplazar su entrega", async () => {
    const { id } = await createAssignment(
      await as(diego.user_id),
      groupTask({ title: "Entrega atrasada" }),
      opts(),
    );
    const student = await as(alumno.user_id);
    const first = await uploadAs(student, "v1.pdf");
    const late = after(6); // vence el 15; entrega el 16
    await submitAssignment(student, { assignmentId: id, fileId: first.id }, opts(late));

    const second = await uploadAs(student, "v2.pdf");
    const { storageKey: firstKey } = await admin.file.findUniqueOrThrow({
      where: { id: first.id },
    });
    await submitAssignment(student, { assignmentId: id, fileId: second.id }, opts(late));

    const sub = await admin.submission.findUniqueOrThrow({
      where: { assignmentId_studentId: { assignmentId: id, studentId: alumno.id } },
    });
    expect(sub).toMatchObject({ status: "submitted", fileId: second.id, submittedAt: late });
    expect(await admin.file.count({ where: { id: first.id } })).toBe(0);
    expect(await storage.head(firstKey)).toBeNull();

    const detail = await assignmentDetail(await as(diego.user_id), id, opts(late));
    const row = detail.submissions.find((s) => s.studentId === alumno.id)!;
    expect(row).toMatchObject({ status: "submitted", late: true });
    expect(detail.submissions.find((s) => s.studentId === otro.id)?.status).toBe("missing");
  });

  it("solo entrega el propio alumno: el apoderado no, y otro alumno no la ve", async () => {
    const { id } = await createAssignment(await as(diego.user_id), groupTask(), opts());
    const guardian = await as(alumnoGuardian);
    const file = await uploadAs(guardian);
    await expect(
      submitAssignment(guardian, { assignmentId: id, fileId: file.id }, opts()),
    ).rejects.toMatchObject({ code: "forbidden" });

    const outsider = await as(outsiderStudent.user_id);
    const theirs = await uploadAs(outsider);
    await expect(
      submitAssignment(outsider, { assignmentId: id, fileId: theirs.id }, opts()),
    ).rejects.toMatchObject({ code: "not_found" });

    const student = await as(alumno.user_id);
    await expect(
      submitAssignment(student, { assignmentId: id, fileId: theirs.id }, opts()),
    ).rejects.toMatchObject({ code: "file_unavailable" });
  });

  it("el profe califica con nota y comentario; después ya no se cambia la entrega", async () => {
    const { id } = await createAssignment(await as(diego.user_id), groupTask(), opts());
    const student = await as(alumno.user_id);
    const file = await uploadAs(student);
    await submitAssignment(student, { assignmentId: id, fileId: file.id }, opts());

    const teacher = await as(diego.user_id);
    await gradeSubmission(
      teacher,
      { assignmentId: id, studentId: alumno.id, grade: "5,5", feedback: "Bien, revisa la 4." },
      opts(),
    );
    const sub = await admin.submission.findUniqueOrThrow({
      where: { assignmentId_studentId: { assignmentId: id, studentId: alumno.id } },
    });
    expect(sub).toMatchObject({
      status: "graded",
      scoreTenths: 55,
      feedback: "Bien, revisa la 4.",
      gradedById: diego.user_id,
    });

    const again = await uploadAs(student);
    await expect(
      submitAssignment(student, { assignmentId: id, fileId: again.id }, opts()),
    ).rejects.toMatchObject({ code: "already_graded" });

    // La entrega la descargan el profe, el alumno y su apoderado; otro apoderado no.
    for (const userId of [diego.user_id, alumno.user_id, alumnoGuardian]) {
      await expect(
        fileDownloadUrl(await as(userId), file.id, { client: app, storage }),
      ).resolves.toContain("X-Amz-Expires=600");
    }
    await expect(
      fileDownloadUrl(await as(otroGuardian), file.id, { client: app, storage }),
    ).rejects.toMatchObject({ code: "not_found" });
  });

  it("califica también sin entrega (ej. 1,0) y corrige; valida la nota y quién califica", async () => {
    const { id } = await createAssignment(await as(diego.user_id), groupTask(), opts());
    const grade = (userId: string, g: string) =>
      as(userId).then((m) =>
        gradeSubmission(m, { assignmentId: id, studentId: otro.id, grade: g }, opts()),
      );

    await grade(diego.user_id, "1,0");
    await grade(ownerId, "2");
    expect(
      (
        await admin.submission.findUniqueOrThrow({
          where: { assignmentId_studentId: { assignmentId: id, studentId: otro.id } },
        })
      ).scoreTenths,
    ).toBe(20);

    await expect(grade(diego.user_id, "7,5")).rejects.toMatchObject({ code: "invalid_grade" });
    await expect(grade(diego.user_id, "5,55")).rejects.toMatchObject({ code: "invalid_grade" });
    await expect(grade(adminId, "5")).rejects.toMatchObject({ code: "forbidden" });
    await expect(grade(valentina.user_id, "5")).rejects.toMatchObject({ code: "not_found" });
    await expect(
      gradeSubmission(
        await as(diego.user_id),
        { assignmentId: id, studentId: outsiderStudent.id, grade: "5" },
        opts(),
      ),
    ).rejects.toMatchObject({ code: "not_found" });
  });

  it("la familia ve sus tareas: el alumno puede entregar, el apoderado solo mira", async () => {
    const { id } = await createAssignment(
      await as(diego.user_id),
      groupTask({ title: "Para la familia" }),
      opts(),
    );
    const fromStudent = (await familyAssignments(await as(alumno.user_id), opts()))
      .flatMap((f) => f.assignments)
      .find((a) => a.id === id)!;
    expect(fromStudent).toMatchObject({ canSubmit: true, submission: { status: "pending" } });

    const fromGuardian = (await familyAssignments(await as(alumnoGuardian), opts()))
      .find((f) => f.studentId === alumno.id)!
      .assignments.find((a) => a.id === id)!;
    expect(fromGuardian.canSubmit).toBe(false);

    const later = (await familyAssignments(await as(alumno.user_id), opts(after(10))))
      .flatMap((f) => f.assignments)
      .find((a) => a.id === id)!;
    expect(later.submission.status).toBe("missing");
  });

  it("la tarea diaria marca no entregadas las pendientes vencidas, una sola vez", async () => {
    const { id } = await createAssignment(
      await as(diego.user_id),
      groupTask({ title: "Vence", dueOn: "2028-11-12" }),
      opts(),
    );
    const student = await as(alumno.user_id);
    const file = await uploadAs(student);
    await submitAssignment(student, { assignmentId: id, fileId: file.id }, opts());

    // El mismo día de entrega todavía no se marca.
    await runMissingSubmissionsJob(app, new Date("2028-11-12T23:00:00Z"));
    const statuses = async () =>
      new Map(
        (await admin.submission.findMany({ where: { assignmentId: id } })).map((s) => [
          s.studentId,
          s.status,
        ]),
      );
    expect((await statuses()).get(otro.id)).toBe("pending");

    await runMissingSubmissionsJob(app, new Date("2028-11-13T12:00:00Z"));
    const after1 = await statuses();
    expect(after1.get(otro.id)).toBe("missing");
    expect(after1.get(alumno.id)).toBe("submitted");
    const events = () =>
      admin.outboxEvent.count({
        where: { type: "submission.missing", payload: { path: ["assignmentId"], equals: id } },
      });
    const count = await events();
    expect(count).toBe(enrolled.size - 1);

    await runMissingSubmissionsJob(app, new Date("2028-11-14T12:00:00Z"));
    expect(await events()).toBe(count);
  });

  it("la base exige grupo o alumno, y nota si y solo si está calificada", async () => {
    expect(
      await expectPgError(() =>
        admin.assignment.create({
          data: {
            organizationId: CUMBRE,
            teacherId: diego.id,
            title: "x",
            dueOn: new Date("2028-11-20T00:00:00Z"),
          },
        }),
      ),
    ).toBe("23514");

    const { id } = await createAssignment(await as(diego.user_id), groupTask(), opts());
    const where = { assignmentId_studentId: { assignmentId: id, studentId: otro.id } };
    expect(
      await expectPgError(() => admin.submission.update({ where, data: { status: "graded" } })),
    ).toBe("23514");
    expect(
      await expectPgError(() => admin.submission.update({ where, data: { status: "submitted" } })),
    ).toBe("23514");
  });
});
