import { randomUUID } from "node:crypto";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { PrismaClient } from "@/generated/prisma/client";
import { withDbContext, withOrg, withUser } from "@/lib/db";
import {
  acceptInvitation,
  createInvitation,
  getInvitationByToken,
  grantConsent,
  hashInvitationToken,
  type InviterMember,
  pendingConsents,
} from "@/modules/identity/application/invitations";
import { listMyOrganizations, loadMember } from "@/modules/identity/application/membership";
import { CONSENT_POLICY_VERSION } from "@/modules/identity/domain/consent";

import { CUMBRE, IGNACIO, connectAndSeed, readDemoSeed } from "./helpers";

const seed = readDemoSeed();
const ownerOf = (orgId: string) =>
  seed.memberships.find((m) => m.organization_id === orgId && m.role === "owner")?.user_id ?? "";
const adminOf = (orgId: string) =>
  seed.memberships.find((m) => m.organization_id === orgId && m.role === "admin")?.user_id ?? "";
const cumbreMinor = seed.students.find((s) => s.organization_id === CUMBRE && s.is_minor);
const ignacioStudent = seed.students.find((s) => s.organization_id === IGNACIO);

/** Profe que solo está en Ignacio (para invitarlo a Cumbre). */
const cumbreUsers = new Set(
  seed.memberships.filter((m) => m.organization_id === CUMBRE).map((m) => m.user_id),
);
const ignacioOnlyTeacherId =
  seed.memberships.find(
    (m) => m.organization_id === IGNACIO && m.role === "teacher" && !cumbreUsers.has(m.user_id),
  )?.user_id ?? "";
const ignacioOnlyTeacher = seed.users.find((u) => u.id === ignacioOnlyTeacherId);

const newEmail = () => `invitada.${randomUUID().slice(0, 8)}@example.com`;
const LATER = (days: number) => new Date(Date.now() + days * 24 * 60 * 60 * 1000);

describe("Invitaciones", () => {
  let app: PrismaClient;
  let admin: PrismaClient;
  let owner: InviterMember;
  let cumbreAdmin: InviterMember;

  beforeAll(async () => {
    ({ app, admin } = await connectAndSeed());
    const asMember = async (userId: string, orgId: string): Promise<InviterMember> => {
      const member = await loadMember(userId, orgId, app);
      if (!member) throw new Error("miembro de prueba no encontrado");
      return { organizationId: orgId, actor: member.actor };
    };
    owner = await asMember(ownerOf(CUMBRE), CUMBRE);
    cumbreAdmin = await asMember(adminOf(CUMBRE), CUMBRE);
  });

  afterAll(async () => {
    await Promise.all([app.$disconnect(), admin.$disconnect()]);
  });

  it("un profe nuevo acepta: cuenta, membresía, fila de profe, auditoría y eventos", async () => {
    const email = newEmail();
    const created = await createInvitation(
      owner,
      { email: `  ${email.toUpperCase()} `, role: "teacher" },
      { client: app },
    );
    expect(created.email).toBe(email);

    const preview = await getInvitationByToken(created.token, { client: app });
    expect(preview).toMatchObject({
      email,
      role: "teacher",
      organizationName: "Academia Cumbre",
      status: "pending",
      hasAccount: false,
    });

    const accepted = await acceptInvitation(
      {
        token: created.token,
        sessionUser: null,
        newAccount: { name: "Profe Nueva", passwordHash: "hash-de-prueba" },
      },
      { client: app },
    );
    expect(accepted).toMatchObject({ email, organizationId: CUMBRE, role: "teacher" });

    const user = await admin.user.findUniqueOrThrow({
      where: { email },
      include: { accounts: true, teachers: true, memberships: true },
    });
    expect(user.emailVerified).toBe(true);
    expect(user.accounts).toEqual([
      expect.objectContaining({ providerId: "credential", password: "hash-de-prueba" }),
    ]);
    expect(user.memberships.map((m) => m.role)).toEqual(["teacher"]);
    expect(user.teachers[0]).toMatchObject({ displayName: "Profe Nueva", defaultHourlyRate: 0 });

    const audit = await admin.auditLog.findMany({ where: { entityId: created.id } });
    expect(audit.map((a) => a.action).sort()).toEqual(["invitation.accept", "invitation.create"]);
    const events = await admin.outboxEvent.findMany({
      where: { payload: { path: ["invitationId"], equals: created.id } },
    });
    expect(events.map((e) => e.type).sort()).toEqual(["invitation.accepted", "invitation.created"]);
  });

  it("el enlace sirve una sola vez", async () => {
    const { token } = await createInvitation(
      owner,
      { email: newEmail(), role: "student" },
      { client: app },
    );
    const input = { token, sessionUser: null, newAccount: { name: "Alumna Mayor" } };
    await acceptInvitation(input, { client: app });
    await expect(acceptInvitation(input, { client: app })).rejects.toMatchObject({
      code: "accepted",
    });
    expect((await getInvitationByToken(token, { client: app }))?.status).toBe("accepted");
  });

  it("dos aceptaciones simultáneas: solo una gana", async () => {
    const { token } = await createInvitation(
      owner,
      { email: newEmail(), role: "student" },
      { client: app },
    );
    const input = { token, sessionUser: null, newAccount: { name: "Carrera" } };
    const results = await Promise.allSettled([
      acceptInvitation(input, { client: app }),
      acceptInvitation(input, { client: app }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  });

  it("vencida a los 7 días", async () => {
    const { token } = await createInvitation(
      owner,
      { email: newEmail(), role: "student" },
      { client: app },
    );
    await expect(
      acceptInvitation(
        { token, sessionUser: null, newAccount: { name: "Tarde" } },
        { client: app, now: LATER(7) },
      ),
    ).rejects.toMatchObject({ code: "expired" });
    expect((await getInvitationByToken(token, { client: app, now: LATER(7) }))?.status).toBe(
      "expired",
    );
  });

  it("el token no se guarda y uno inventado no encuentra nada", async () => {
    const { id, token } = await createInvitation(
      owner,
      { email: newEmail(), role: "teacher" },
      { client: app },
    );
    const row = await admin.invitation.findUniqueOrThrow({ where: { id } });
    expect(row.tokenHash).toBe(hashInvitationToken(token));
    expect(row.tokenHash).not.toContain(token);
    expect(await getInvitationByToken("token-inventado", { client: app })).toBeNull();
  });

  it("el personal necesita contraseña; todos necesitan nombre", async () => {
    const staff = await createInvitation(
      owner,
      { email: newEmail(), role: "teacher" },
      { client: app },
    );
    await expect(
      acceptInvitation(
        { token: staff.token, sessionUser: null, newAccount: { name: "Sin Clave" } },
        { client: app },
      ),
    ).rejects.toMatchObject({ code: "password_required" });
    await expect(
      acceptInvitation(
        { token: staff.token, sessionUser: null, newAccount: { name: "  ", passwordHash: "x" } },
        { client: app },
      ),
    ).rejects.toMatchObject({ code: "name_required" });
    // Los errores no dejaron la invitación usada.
    expect((await getInvitationByToken(staff.token, { client: app }))?.status).toBe("pending");
  });

  describe("permisos al invitar", () => {
    it("el admin invita profes, pero no admins", async () => {
      await expect(
        createInvitation(cumbreAdmin, { email: newEmail(), role: "teacher" }, { client: app }),
      ).resolves.toBeDefined();
      await expect(
        createInvitation(cumbreAdmin, { email: newEmail(), role: "admin" }, { client: app }),
      ).rejects.toMatchObject({ code: "forbidden" });
    });

    it("el apoderado se invita con un pupilo del mismo espacio", async () => {
      await expect(
        createInvitation(owner, { email: newEmail(), role: "guardian" }, { client: app }),
      ).rejects.toMatchObject({ code: "student_required" });
      await expect(
        createInvitation(
          owner,
          { email: newEmail(), role: "guardian", studentId: ignacioStudent?.id },
          { client: app },
        ),
      ).rejects.toMatchObject({ code: "student_not_found" });
    });

    it("no invita a quien ya tiene ese rol", async () => {
      const ownerEmail = seed.users.find((u) => u.id === ownerOf(CUMBRE))?.email ?? "";
      await expect(
        createInvitation(owner, { email: ownerEmail, role: "owner" }, { client: app }),
      ).rejects.toMatchObject({ code: "already_member" });
    });

    it("reinvitar reemplaza el enlace anterior", async () => {
      const email = newEmail();
      const first = await createInvitation(owner, { email, role: "teacher" }, { client: app });
      await createInvitation(owner, { email, role: "teacher" }, { client: app });
      expect(await getInvitationByToken(first.token, { client: app })).toBeNull();
    });
  });

  describe("apoderado de un menor", () => {
    it("sin consentimiento no se acepta; con él queda registrado y vinculado", async () => {
      const studentId = cumbreMinor?.id ?? "";
      const email = newEmail();
      const { token } = await createInvitation(
        owner,
        { email, role: "guardian", studentId },
        { client: app },
      );
      const preview = await getInvitationByToken(token, { client: app });
      expect(preview?.minorStudentName).toBeTruthy();

      const base = { token, sessionUser: null, newAccount: { name: "Apoderada Nueva" } };
      await expect(acceptInvitation(base, { client: app })).rejects.toMatchObject({
        code: "consent_required",
      });
      // Se deshizo todo: no quedó la cuenta a medio crear.
      expect(await admin.user.findUnique({ where: { email } })).toBeNull();

      const { userId } = await acceptInvitation({ ...base, consent: true }, { client: app });
      const consent = await admin.consent.findFirst({
        where: { studentId, grantedByUserId: userId },
      });
      expect(consent?.policyVersion).toBe(CONSENT_POLICY_VERSION);
      expect(
        await admin.auditLog.count({ where: { action: "consent.grant", actorId: userId } }),
      ).toBe(1);

      const member = await loadMember(userId, CUMBRE, app);
      expect(member?.actor.guardianStudentIds).toEqual([studentId]);
    });

    it("hermanos: una invitación por pupilo, y la segunda solo lo vincula", async () => {
      const [first, second] = seed.students.filter(
        (s) => s.organization_id === CUMBRE && s.is_minor,
      );
      const email = newEmail();
      const invite = (studentId: string) =>
        createInvitation(owner, { email, role: "guardian", studentId }, { client: app });
      const a = await invite(first!.id);
      const b = await invite(second!.id);
      // La segunda no anuló a la primera.
      const { userId } = await acceptInvitation(
        { token: a.token, sessionUser: null, newAccount: { name: "Mamá de Dos" }, consent: true },
        { client: app },
      );
      await acceptInvitation(
        { token: b.token, sessionUser: { id: userId, email }, consent: true },
        { client: app },
      );
      const member = await loadMember(userId, CUMBRE, app);
      expect([...(member?.actor.guardianStudentIds ?? [])].sort()).toEqual(
        [first!.id, second!.id].sort(),
      );
      expect(
        await admin.membership.count({
          where: { organizationId: CUMBRE, userId, role: "guardian" },
        }),
      ).toBe(1);
      expect(await admin.consent.count({ where: { grantedByUserId: userId } })).toBe(2);
      await expect(invite(first!.id)).rejects.toMatchObject({ code: "already_member" });
    });

    it("un apoderado ya vinculado da el consentimiento que falta", async () => {
      const studentId = cumbreMinor?.id ?? "";
      const { token } = await createInvitation(
        owner,
        { email: newEmail(), role: "guardian", studentId },
        { client: app },
      );
      const { userId } = await acceptInvitation(
        { token, sessionUser: null, newAccount: { name: "Otra" }, consent: true },
        { client: app },
      );
      const member = {
        organizationId: CUMBRE,
        actor: (await loadMember(userId, CUMBRE, app))!.actor,
      };
      // Simula un cambio de versión del texto: borra su consentimiento.
      await admin.consent.deleteMany({ where: { grantedByUserId: userId } });
      await admin.consent.deleteMany({ where: { studentId } });
      expect(await pendingConsents(member, { client: app })).toHaveLength(1);

      await grantConsent(member, studentId, { client: app });
      await grantConsent(member, studentId, { client: app }); // idempotente
      expect(await admin.consent.count({ where: { studentId } })).toBe(1);
      expect(await pendingConsents(member, { client: app })).toHaveLength(0);

      await expect(
        grantConsent(member, ignacioStudent?.id ?? "", { client: app }),
      ).rejects.toMatchObject({
        code: "forbidden",
      });
    });
  });

  describe("persona que ya tiene cuenta (en otro espacio)", () => {
    it("debe ingresar con esa cuenta, y sus roles no se mezclan entre espacios", async () => {
      const email = ignacioOnlyTeacher?.email ?? "";
      const { token } = await createInvitation(owner, { email, role: "student" }, { client: app });
      expect((await getInvitationByToken(token, { client: app }))?.hasAccount).toBe(true);

      await expect(
        acceptInvitation({ token, sessionUser: null }, { client: app }),
      ).rejects.toMatchObject({ code: "login_required" });
      await expect(
        acceptInvitation(
          { token, sessionUser: { id: ownerOf(CUMBRE), email: "otra@example.com" } },
          { client: app },
        ),
      ).rejects.toMatchObject({ code: "wrong_account" });

      await acceptInvitation(
        { token, sessionUser: { id: ignacioOnlyTeacherId, email } },
        { client: app },
      );

      const orgs = await listMyOrganizations(ignacioOnlyTeacherId, app);
      expect(orgs.map((o) => o.id).sort()).toEqual([CUMBRE, IGNACIO].sort());

      // Regresión: loadMember filtra por espacio aunque own_memberships vea todo.
      expect((await loadMember(ignacioOnlyTeacherId, CUMBRE, app))?.actor.roles).toEqual([
        "student",
      ]);
      const ignacioRoles = seed.memberships
        .filter((m) => m.organization_id === IGNACIO && m.user_id === ignacioOnlyTeacherId)
        .map((m) => m.role);
      const rolesInIgnacio = (await loadMember(ignacioOnlyTeacherId, IGNACIO, app))?.actor.roles;
      expect([...(rolesInIgnacio ?? [])].sort()).toEqual([...ignacioRoles].sort());
      expect(rolesInIgnacio).not.toContain("student");
    });
  });

  describe("políticas previas al espacio", () => {
    it("sin token no se ve ninguna invitación; con usuario solo sus membresías", async () => {
      const invisible = await withDbContext({}, (tx) => tx.invitation.findMany(), app);
      expect(invisible).toHaveLength(0);

      const userId = ownerOf(CUMBRE);
      const mine = await withUser(userId, (tx) => tx.membership.findMany(), app);
      expect(mine.length).toBeGreaterThan(0);
      expect(mine.every((m) => m.userId === userId)).toBe(true);

      const orgs = await withUser(userId, (tx) => tx.organization.findMany(), app);
      expect(orgs.map((o) => o.id)).toContain(CUMBRE);
      const all = await admin.organization.count();
      expect(orgs.length).toBeLessThanOrEqual(all);
    });

    it("dentro de un espacio no se ven invitaciones de otro", async () => {
      const rows = await withOrg(IGNACIO, (tx) => tx.invitation.findMany(), { client: app });
      expect(rows.every((r) => r.organizationId === IGNACIO)).toBe(true);
    });
  });
});
