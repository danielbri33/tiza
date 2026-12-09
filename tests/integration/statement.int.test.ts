import { randomBytes } from "node:crypto";

import { beforeAll, describe, expect, it } from "vitest";

import type { PrismaClient } from "@/generated/prisma/client";
import { withOrg } from "@/lib/db";
import { saveMercadoPagoCredentials } from "@/modules/billing/application/payment-settings";
import { familyBilling } from "@/modules/billing/application/statement";
import { loadMember } from "@/modules/identity/application/membership";

import { CUMBRE, IGNACIO, connectAndSeed, readDemoSeed } from "./helpers";

const seed = readDemoSeed();
const inOrg = <T extends { organization_id: string }>(org: string, rows: T[]) =>
  rows.filter((r) => r.organization_id === org);
const cumbreStudents = inOrg(CUMBRE, seed.students);
const ownerId = inOrg(CUMBRE, seed.memberships).find((m) => m.role === "owner")!.user_id;

/** Una apoderada de Cumbre y sus pupilos. */
const guardian = seed.guardians.find((g) =>
  seed.student_guardians.some(
    (sg) => sg.guardian_id === g.id && cumbreStudents.some((s) => s.id === sg.student_id),
  ),
)!;
const pupilIds = seed.student_guardians
  .filter((sg) => sg.guardian_id === guardian.id)
  .map((sg) => sg.student_id)
  .filter((id) => cumbreStudents.some((s) => s.id === id));
const minorStudent = cumbreStudents.find((s) => s.is_minor && s.user_id)!;
const ignacioStudent = inOrg(IGNACIO, seed.students)[0]!;

describe("Estado de cuenta de la familia", () => {
  let app: PrismaClient;
  const as = async (userId: string) => ({
    organizationId: CUMBRE,
    actor: (await loadMember(userId, CUMBRE, app))!.actor,
  });
  /** Saldo calculado directo en SQL (no depende de balanceOf). */
  const rawBalance = (studentId: string) =>
    withOrg(
      CUMBRE,
      async (tx) => {
        const lines = await tx.journalLine.findMany({
          where: { account: `receivable:${studentId}` },
        });
        return lines.reduce((s, l) => s + l.debit - l.credit, 0);
      },
      { client: app },
    );

  beforeAll(async () => {
    ({ app } = await connectAndSeed());
  });

  it("la apoderada ve solo a sus pupilos, con su saldo y sus cargos", async () => {
    const member = await as(guardian.user_id);
    const result = await familyBilling(member, { client: app });

    // Sus pupilos del seed (y los que otros tests le agregan), nunca uno ajeno.
    const ids = result.accounts.map((a) => a.studentId);
    expect(ids).toEqual(expect.arrayContaining(pupilIds));
    expect([...ids].sort()).toEqual([...(member.actor.guardianStudentIds ?? [])].sort());
    for (const account of result.accounts) {
      expect(account.balance).toBe(await rawBalance(account.studentId));
      expect(account.canPay).toBe(true);
      expect(account.charges.length).toBeLessThanOrEqual(12);
      const dues = account.charges.map((c) => c.dueOn);
      expect(dues).toEqual([...dues].sort().reverse());
      for (const c of account.charges) expect(c.dueOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it("avisa si la academia ya activó los pagos en línea", async () => {
    await saveMercadoPagoCredentials(
      await as(ownerId),
      { accessToken: "TEST-token-estado-de-cuenta", webhookSecret: "secreto", liveMode: false },
      { client: app, key: randomBytes(32).toString("base64") },
    );
    const result = await familyBilling(await as(guardian.user_id), { client: app });
    expect(result.onlinePayments).toBe(true);
  });

  it("un alumno menor no ve cobros", async () => {
    const result = await familyBilling(await as(minorStudent.user_id!), { client: app });
    expect(result.accounts).toEqual([]);
  });

  it("el personal sin pupilos no tiene cuentas de familia", async () => {
    const result = await familyBilling(await as(ownerId), { client: app });
    expect(result.accounts).toEqual([]);
  });

  it("un alumno de otro espacio no aparece aunque el actor lo diga (RLS)", async () => {
    const member = await as(guardian.user_id);
    const forged = {
      ...member,
      actor: {
        ...member.actor,
        guardianStudentIds: [...(member.actor.guardianStudentIds ?? []), ignacioStudent.id],
      },
    };
    const result = await familyBilling(forged, { client: app });
    expect(result.accounts.map((a) => a.studentId)).not.toContain(ignacioStudent.id);
  });
});
