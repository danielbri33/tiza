import { createHash } from "node:crypto";

import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { type Tx, withOrg } from "@/lib/db";
import { parseSpreadsheetId } from "@/modules/integrations/domain/sheets";

import { demoFilename, demoPdf } from "./demo-files";
import type { DemoSeed } from "./demo-schema";

/**
 * Carga los datos de demo respetando sus UUID.
 *
 * - Tablas globales (users, holidays, withholding_rates): INSERT que ignora
 *   duplicados.
 * - Cada espacio se carga entero en una transacción con withOrg, así RLS
 *   también protege el seed. Si el espacio ya existe, se salta: correr el
 *   seed dos veces deja la base igual.
 *
 * Devuelve los slugs cargados y los que ya estaban.
 */
export async function loadDemoSeed(
  client: PrismaClient,
  data: DemoSeed,
): Promise<{ loaded: string[]; skipped: string[] }> {
  await client.user.createMany({
    data: data.users.map((u) => ({
      id: u.id,
      name: u.name,
      email: u.email,
      phone: u.phone,
      birthDate: u.birth_date ? day(u.birth_date) : null,
      rut: u.rut,
    })),
    skipDuplicates: true,
  });
  await client.holiday.createMany({
    data: data.holidays.map((h) => ({ date: day(h.date), name: h.name })),
    skipDuplicates: true,
  });
  await client.withholdingRate.createMany({
    data: data.withholding_rates.map((w) => ({ year: w.year, rateBp: w.rate_bp })),
    skipDuplicates: true,
  });

  const loaded: string[] = [];
  const skipped: string[] = [];

  for (const org of data.organizations) {
    const wasLoaded = await withOrg(
      org.id,
      async (tx) => {
        // Con RLS, el espacio solo se ve a sí mismo: si existe, ya se cargó.
        const existing = await tx.organization.findUnique({ where: { id: org.id } });
        if (existing) return false;
        await loadOrganization(tx, data, org.id);
        return true;
      },
      { client },
    );
    (wasLoaded ? loaded : skipped).push(org.slug);
  }

  return { loaded, skipped };
}

/** "2026-11-01" → Date a medianoche UTC (columnas `date`). */
function day(value: string): Date {
  return new Date(`${value}T00:00:00Z`);
}

/** "15:00" → Date para una columna `time` (Prisma usa 1970-01-01 en UTC). */
function localTime(value: string): Date {
  return new Date(`1970-01-01T${value}:00Z`);
}

function instant(value: string): Date {
  return new Date(value);
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

/** UUID estable a partir de un texto (para filas derivadas del seed). */
function stableUuid(value: string): string {
  const h = createHash("sha256").update(value).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** Busca la organización de una fila a partir de su padre. */
function orgOf<T extends { id: string; organization_id: string }>(
  rows: T[],
  id: string,
): string | undefined {
  return rows.find((r) => r.id === id)?.organization_id;
}

async function loadOrganization(tx: Tx, data: DemoSeed, orgId: string): Promise<void> {
  const mine = <T extends { organization_id: string }>(rows: T[]): T[] =>
    rows.filter((r) => r.organization_id === orgId);
  // Filas sin organization_id en el JSON: se ubican por su padre.
  const byParent = <T>(rows: T[], parentOrg: (row: T) => string | undefined): T[] =>
    rows.filter((r) => parentOrg(r) === orgId);

  const org = data.organizations.find((o) => o.id === orgId);
  if (!org) throw new Error(`Espacio ${orgId} no está en el seed`);
  const s = org.settings;

  // ── Identidad ──
  await tx.organization.create({
    data: {
      id: org.id,
      slug: org.slug,
      name: org.name,
      kind: org.kind,
      address: org.address,
      timezone: org.timezone,
      settings: {
        create: {
          cancellationWindowHours: s.cancellation_window_hours,
          makeupValidityDays: s.makeup_validity_days,
          slotHoldMinutes: s.slot_hold_minutes,
          attendanceEditWindowHours: s.attendance_edit_window_hours,
          monthlyChargeDay: s.monthly_charge_day,
          monthlyDueDay: s.monthly_due_day,
          consecutiveAbsencesAlert: s.consecutive_absences_alert,
          blockBookingOverdueDays: s.block_booking_overdue_days,
          payTeacherOnNoShow: s.pay_teacher_on_no_show,
          payTeacherOnLateCancel: s.pay_teacher_on_late_cancel,
          transferInstructions: s.transfer_instructions,
        },
      },
    },
  });

  await tx.membership.createMany({
    data: mine(data.memberships).map((m) => ({
      id: m.id,
      organizationId: orgId,
      userId: m.user_id,
      role: m.role,
    })),
  });

  await tx.invitation.createMany({
    data: mine(data.invitations).map((i) => ({
      id: i.id,
      organizationId: orgId,
      email: i.email,
      role: i.role,
      // El seed no trae token: se usa un hash determinista del id.
      tokenHash: sha256(`demo-invitation:${i.id}`),
      expiresAt: instant(i.expires_at),
      acceptedAt: i.accepted_at ? instant(i.accepted_at) : null,
      invitedById: i.invited_by,
    })),
  });

  // ── Personas ──
  await tx.teacher.createMany({
    data: mine(data.teachers).map((t) => ({
      id: t.id,
      organizationId: orgId,
      userId: t.user_id,
      displayName: t.display_name,
      bio: t.bio,
      defaultHourlyRate: t.default_hourly_rate,
      googleMeetConnected: t.google_meet_connected,
      fixedMeetingUrl: t.fixed_meeting_url,
    })),
  });

  await tx.availabilityRule.createMany({
    data: mine(data.availability_rules).map((r) => ({
      id: r.id,
      organizationId: r.organization_id,
      teacherId: r.teacher_id,
      weekday: r.weekday,
      startLocal: localTime(r.start_local),
      endLocal: localTime(r.end_local),
    })),
  });
  await tx.student.createMany({
    data: mine(data.students).map((st) => ({
      id: st.id,
      organizationId: orgId,
      userId: st.user_id,
      level: st.level,
      isMinor: st.is_minor,
      school: st.school,
    })),
  });

  await tx.guardian.createMany({
    data: mine(data.guardians).map((g) => ({ id: g.id, organizationId: orgId, userId: g.user_id })),
  });

  await tx.studentGuardian.createMany({
    data: byParent(data.student_guardians, (sg) => orgOf(data.students, sg.student_id)).map(
      (sg) => ({
        organizationId: orgId,
        studentId: sg.student_id,
        guardianId: sg.guardian_id,
        relationship: sg.relationship,
        isPayer: sg.is_payer,
      }),
    ),
  });

  await tx.consent.createMany({
    data: mine(data.consents).map((c) => ({
      id: c.id,
      organizationId: orgId,
      studentId: c.student_id,
      grantedByUserId: c.granted_by_user_id,
      policyVersion: c.policy_version,
      grantedAt: instant(c.granted_at),
    })),
  });

  // ── Catálogo ──
  await tx.subject.createMany({
    data: mine(data.subjects).map((x) => ({ id: x.id, organizationId: orgId, name: x.name })),
  });

  await tx.group.createMany({
    data: mine(data.groups).map((g) => ({
      id: g.id,
      organizationId: orgId,
      name: g.name,
      teacherId: g.teacher_id,
      subjectId: g.subject_id,
      capacity: g.capacity,
      durationMinutes: g.duration_minutes,
      modality: g.modality,
      weeklySlots: g.weekly_slots,
      validFrom: day(g.valid_from),
      validUntil: g.valid_until ? day(g.valid_until) : null,
    })),
  });

  await tx.plan.createMany({
    data: mine(data.plans).map((p) => ({
      id: p.id,
      organizationId: orgId,
      name: p.name,
      kind: p.kind,
      price: p.price,
      lessonsPerWeek: p.lessons_per_week ?? null,
      creditsMinutes: p.credits_minutes ?? null,
      validityDays: p.validity_days ?? null,
    })),
  });

  await tx.discount.createMany({
    data: mine(data.discounts).map((d) => ({
      id: d.id,
      organizationId: orgId,
      name: d.name,
      percentBp: d.percent_bp,
    })),
  });

  await tx.studentDiscount.createMany({
    data: byParent(data.student_discounts, (sd) => orgOf(data.students, sd.student_id)).map(
      (sd) => ({ organizationId: orgId, studentId: sd.student_id, discountId: sd.discount_id }),
    ),
  });

  // ── Agenda ──
  await tx.enrollment.createMany({
    data: mine(data.enrollments).map((e) => ({
      id: e.id,
      organizationId: orgId,
      studentId: e.student_id,
      groupId: e.group_id,
      planId: e.plan_id,
      startsOn: day(e.starts_on),
      status: e.status,
    })),
  });

  await tx.package.createMany({
    data: mine(data.packages).map((p) => ({
      id: p.id,
      organizationId: orgId,
      studentId: p.student_id,
      planId: p.plan_id,
      teacherId: p.teacher_id,
      purchasedOn: day(p.purchased_on),
      creditsMinutesTotal: p.credits_minutes_total,
      expiresOn: day(p.expires_on),
    })),
  });

  await tx.lesson.createMany({
    data: mine(data.lessons).map((l) => ({
      id: l.id,
      organizationId: orgId,
      teacherId: l.teacher_id,
      subjectId: l.subject_id,
      groupId: l.group_id,
      packageId: l.package_id ?? null,
      startsAt: instant(l.starts_at),
      endsAt: instant(l.ends_at),
      modality: l.modality,
      meetingUrl: l.meeting_url,
      meetingProvider: l.meeting_url ? "fixed_link" : null,
      location: l.location,
      status: l.status,
      cancellationReason: l.cancellation_reason,
      source: l.source,
    })),
  });

  await tx.lessonAttendee.createMany({
    data: byParent(data.attendance, (a) => orgOf(data.lessons, a.lesson_id)).map((a) => ({
      organizationId: orgId,
      lessonId: a.lesson_id,
      studentId: a.student_id,
      attendance: a.status,
      markedById: a.marked_by ?? null,
      markedAt: a.marked_at ? instant(a.marked_at) : null,
    })),
  });

  await tx.makeup.createMany({
    data: mine(data.makeups).map((m) => ({
      id: m.id,
      organizationId: orgId,
      studentId: m.student_id,
      originLessonId: m.origin_lesson_id,
      reason: m.reason,
      expiresOn: day(m.expires_on),
      usedLessonId: m.used_lesson_id,
    })),
  });

  await tx.slotHold.createMany({
    data: mine(data.slot_holds).map((h) => ({
      id: h.id,
      organizationId: orgId,
      teacherId: h.teacher_id,
      studentId: h.student_id,
      startsAt: instant(h.starts_at),
      endsAt: instant(h.ends_at),
      expiresAt: instant(h.expires_at),
      status: h.status,
    })),
  });

  // ── Dinero ──
  const entries = mine(data.journal_entries);

  await tx.journalEntry.createMany({
    data: entries.map((e) => ({
      id: e.id,
      organizationId: orgId,
      occurredAt: instant(e.occurred_at),
      description: e.description,
      studentId: e.student_id,
      reference: e.reference,
    })),
  });

  // El trigger diferido revisa al COMMIT que cada asiento sume cero.
  await tx.journalLine.createMany({
    data: entries.flatMap((e) =>
      e.lines.map((line, index) => ({
        organizationId: orgId,
        entryId: e.id,
        lineNo: index + 1,
        account: line.account,
        debit: line.debit,
        credit: line.credit,
      })),
    ),
  });

  // Cargos con vencimiento: el seed no los trae, se derivan de los asientos.
  await tx.charge.createMany({
    data: entries.flatMap((e): Prisma.ChargeCreateManyInput[] => {
      const ref = e.reference;
      if (!e.student_id || (ref.type !== "monthly_charge" && ref.type !== "package")) return [];
      const receivable = `receivable:${e.student_id}`;
      const amount = e.lines
        .filter((l) => l.account === receivable)
        .reduce((sum, l) => sum + l.debit - l.credit, 0);
      if (amount <= 0) return [];

      if (ref.type === "monthly_charge") {
        const dueDay = String(s.monthly_due_day).padStart(2, "0");
        return [
          {
            organizationId: orgId,
            studentId: e.student_id,
            kind: "monthly",
            description: e.description,
            amount,
            dueOn: day(`${ref.period}-${dueDay}`),
            period: ref.period,
            enrollmentId: ref.enrollment_id,
            journalEntryId: e.id,
          },
        ];
      }
      // Paquete: se paga antes de usarlo, vence el mismo día de la compra.
      return [
        {
          organizationId: orgId,
          studentId: e.student_id,
          kind: "package",
          description: e.description,
          amount,
          dueOn: day(e.occurred_at.slice(0, 10)),
          packageId: ref.package_id,
          journalEntryId: e.id,
        },
      ];
    }),
  });

  const paymentEntry = new Map(
    entries.flatMap((e) =>
      e.reference.type === "payment" ? [[e.reference.payment_id, e.id]] : [],
    ),
  );

  await tx.payment.createMany({
    data: mine(data.payments).map((p) => ({
      id: p.id,
      organizationId: orgId,
      studentId: p.student_id,
      payerGuardianId: p.payer_guardian_id,
      amount: p.amount,
      method: p.method,
      status: p.status,
      externalId: p.external_id,
      transferReference: p.transfer_reference,
      reconciledById: p.reconciled_by,
      reconciledAt: p.reconciled_by ? instant(p.created_at) : null,
      journalEntryId: paymentEntry.get(p.id) ?? null,
      createdAt: instant(p.created_at),
    })),
  });

  // Un webhook repetido (mismo provider + external_event_id) no se guarda:
  // es justo lo que garantiza el UNIQUE de webhook_events.
  await tx.webhookEvent.createMany({
    data: byParent(data.webhook_events, (w) => orgOf(data.payments, w.payment_id))
      .filter((w) => w.status !== "ignored_duplicate")
      .map((w) => ({
        id: w.id,
        organizationId: orgId,
        provider: w.provider,
        externalEventId: w.external_event_id,
        status: w.status === "failed" ? ("failed" as const) : ("processed" as const),
        paymentId: w.payment_id,
        receivedAt: instant(w.received_at),
        processedAt: w.processed_at ? instant(w.processed_at) : null,
      })),
  });

  // Reembolsos: se derivan de los asientos de tipo "refund".
  await tx.refund.createMany({
    data: entries.flatMap((e): Prisma.RefundCreateManyInput[] => {
      const ref = e.reference;
      if (ref.type !== "refund") return [];
      // Lo devuelto es lo que sale de caja (haber en cuentas cash:*).
      const amount = e.lines
        .filter((l) => l.account.startsWith("cash:"))
        .reduce((sum, l) => sum + l.credit - l.debit, 0);
      return [
        {
          organizationId: orgId,
          paymentId: ref.payment_id,
          amount,
          reason: e.description,
          status: "completed",
          requestedById: ref.approved_by,
          approvedById: ref.approved_by,
          approvedAt: instant(e.occurred_at),
          journalEntryId: e.id,
          createdAt: instant(e.occurred_at),
        },
      ];
    }),
  });

  // ── Liquidaciones ──
  const periods = mine(data.payroll_periods);
  await tx.payrollPeriod.createMany({
    data: periods.map((p) => ({
      id: p.id,
      organizationId: orgId,
      period: p.period,
      status: p.status,
    })),
  });

  const runs = byParent(data.payroll_runs, (r) => orgOf(data.payroll_periods, r.period_id));
  const runOrg = (runId: string) => (runs.some((r) => r.id === runId) ? orgId : undefined);

  // Las liquidaciones aprobadas no aceptan líneas nuevas (trigger). Por eso
  // se crean en borrador, se agregan líneas y ajustes, y al final se les
  // pone su estado real (desde borrador sí se puede).
  await tx.payrollRun.createMany({
    data: runs.map((r) => ({
      id: r.id,
      organizationId: orgId,
      periodId: r.period_id,
      teacherId: r.teacher_id,
      status: "draft" as const,
      withholdingRateBp: r.withholding_rate_bp,
    })),
  });

  await tx.payrollLine.createMany({
    data: byParent(data.payroll_lines, (l) => runOrg(l.run_id)).map((l) => ({
      id: l.id,
      organizationId: orgId,
      runId: l.run_id,
      lessonId: l.lesson_id,
      minutes: l.minutes,
      hourlyRate: l.hourly_rate,
      amount: l.amount,
      rule: l.rule,
    })),
  });

  await tx.payrollAdjustment.createMany({
    data: byParent(data.payroll_adjustments, (a) => runOrg(a.run_id)).map((a) => ({
      id: a.id,
      organizationId: orgId,
      runId: a.run_id,
      amount: a.amount,
      reason: a.reason,
      createdById: a.created_by,
    })),
  });

  for (const r of runs) {
    await tx.payrollRun.update({
      where: { id: r.id },
      data: {
        status: r.status,
        gross: r.gross,
        withholding: r.withholding,
        net: r.net,
        preparedById: r.prepared_by,
        approvedById: r.approved_by,
        approvedAt: r.approved_at ? instant(r.approved_at) : null,
        paidAt: r.paid_at ? instant(r.paid_at) : null,
      },
    });
  }

  await tx.payrollObjection.createMany({
    data: byParent(data.payroll_objections, (o) => runOrg(o.run_id)).map((o) => ({
      id: o.id,
      organizationId: orgId,
      runId: o.run_id,
      teacherId: o.teacher_id,
      message: o.message,
      status: o.status,
      resolution: o.resolution,
      createdAt: instant(o.created_at),
      resolvedAt: o.resolved_at ? instant(o.resolved_at) : null,
    })),
  });

  // ── Seguimiento ──
  await tx.lessonNote.createMany({
    data: byParent(data.lesson_notes, (n) => orgOf(data.lessons, n.lesson_id)).map((n) => ({
      id: n.id,
      organizationId: orgId,
      lessonId: n.lesson_id,
      authorId: n.author_id,
      topic: n.topic,
      summary: n.summary,
      visibility: n.visibility,
    })),
  });

  await tx.assignment.createMany({
    data: mine(data.assignments).map((a) => ({
      id: a.id,
      organizationId: orgId,
      groupId: a.group_id,
      teacherId: a.teacher_id,
      title: a.title,
      dueOn: day(a.due_on),
    })),
  });

  await tx.submission.createMany({
    data: byParent(data.submissions, (sub) => orgOf(data.assignments, sub.assignment_id)).map(
      (sub) => ({
        organizationId: orgId,
        assignmentId: sub.assignment_id,
        studentId: sub.student_id,
        status: sub.status,
        // 4.8 → 48 (décimas, sin float en la base).
        scoreTenths: sub.score === null ? null : Math.round(sub.score * 10),
        feedback: sub.feedback,
      }),
    ),
  });

  // Materiales de archivo: cada uno con su fila en `files` y un PDF de ejemplo
  // (lo sube `pnpm storage:init`). El autor es el usuario del profe.
  const teacherUser = new Map(data.teachers.map((t) => [t.id, t.user_id]));
  const materials = mine(data.materials).map((m) => ({
    ...m,
    authorId: teacherUser.get(m.uploaded_by) ?? m.uploaded_by,
    fileId: m.kind === "file" && m.storage_key ? stableUuid(`file:${m.id}`) : null,
  }));
  await tx.file.createMany({
    data: materials.flatMap((m) =>
      m.fileId && m.storage_key
        ? [
            {
              id: m.fileId,
              organizationId: orgId,
              storageKey: m.storage_key,
              filename: demoFilename(m.storage_key),
              contentType: "application/pdf",
              sizeBytes: demoPdf(m.title).byteLength,
              uploadedById: m.authorId,
            },
          ]
        : [],
    ),
  });
  await tx.material.createMany({
    data: materials.map((m) => ({
      id: m.id,
      organizationId: orgId,
      groupId: m.group_id,
      title: m.title,
      kind: m.kind,
      fileId: m.fileId,
      url: m.kind === "link" ? (m.url ?? null) : null,
      createdById: m.authorId,
    })),
  });

  await tx.monthlyReport.createMany({
    data: mine(data.monthly_reports).map((r) => ({
      id: r.id,
      organizationId: orgId,
      studentId: r.student_id,
      period: r.period,
      status: r.status,
      generatedById: null, // "system"
      sentAt: r.sent_at ? instant(r.sent_at) : null,
    })),
  });

  // ── Plataforma ──
  // Las notificaciones no traen espacio: se usa el de la membresía del usuario.
  await tx.notification.createMany({
    data: byParent(
      data.notifications,
      (n) => data.memberships.find((m) => m.user_id === n.user_id)?.organization_id,
    ).map((n) => ({
      id: n.id,
      organizationId: orgId,
      userId: n.user_id,
      kind: n.kind,
      title: n.title,
      body: n.body,
      readAt: n.read_at ? instant(n.read_at) : null,
      createdAt: instant(n.created_at),
    })),
  });

  await tx.auditLog.createMany({
    data: mine(data.audit_log).map((a) => ({
      id: a.id,
      organizationId: orgId,
      actorId: a.actor_id,
      action: a.action,
      entity: a.entity,
      entityId: a.entity_id,
      reason: a.reason,
      before: a.before,
      after: a.after,
      at: instant(a.at),
    })),
  });

  // El seed trae una conexión de ejemplo sin planilla real ("CONFIGURAR_EN_.env"):
  // solo se carga si apunta a una planilla de verdad. La conexión real se hace
  // desde /admin/integraciones.
  const sheet = data.sheets_connection;
  if (sheet.organization_id === orgId && parseSpreadsheetId(sheet.spreadsheet_id)) {
    await tx.sheetConnection.create({
      data: {
        id: sheet.id,
        organizationId: orgId,
        spreadsheetId: sheet.spreadsheet_id,
        tabs: sheet.tabs,
        status: "syncing",
      },
    });
  }
}
