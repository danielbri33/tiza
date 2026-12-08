import { z } from "zod";

/**
 * Forma de prisma/seed/seed-demo.json. Se valida con Zod antes de cargar:
 * si el archivo cambia y no calza, el seed falla con un error claro.
 * Solo se declaran los campos que el seed usa.
 */

const uuid = z.uuid();
const date = z.iso.date(); // "2026-11-01"
const instant = z.iso.datetime(); // "2026-11-02T20:00:00Z"
const clp = z.int();
const period = z.string().regex(/^\d{4}-\d{2}$/);

const orgScoped = { id: uuid, organization_id: uuid };

export const demoSeedSchema = z.object({
  holidays: z.array(z.object({ date, name: z.string() })),
  withholding_rates: z.array(z.object({ year: z.int(), rate_bp: z.int() })),
  organizations: z.array(
    z.object({
      id: uuid,
      slug: z.string(),
      name: z.string(),
      kind: z.enum(["academy", "independent"]),
      address: z.string().nullable(),
      timezone: z.string(),
      settings: z.object({
        cancellation_window_hours: z.int(),
        makeup_validity_days: z.int(),
        slot_hold_minutes: z.int(),
        attendance_edit_window_hours: z.int(),
        monthly_charge_day: z.int(),
        monthly_due_day: z.int(),
        consecutive_absences_alert: z.int(),
        block_booking_overdue_days: z.int().nullable(),
        pay_teacher_on_no_show: z.boolean(),
        pay_teacher_on_late_cancel: z.boolean(),
        transfer_instructions: z.string().nullable(),
      }),
    }),
  ),
  users: z.array(
    z.object({
      id: uuid,
      name: z.string(),
      email: z.email(),
      phone: z.string().nullable(),
      birth_date: date.nullable(),
      rut: z.string().nullable(),
    }),
  ),
  memberships: z.array(
    z.object({
      ...orgScoped,
      user_id: uuid,
      role: z.enum(["owner", "admin", "teacher", "guardian", "student"]),
    }),
  ),
  consents: z.array(
    z.object({
      ...orgScoped,
      student_id: uuid,
      granted_by_user_id: uuid,
      policy_version: z.string(),
      granted_at: instant,
    }),
  ),
  invitations: z.array(
    z.object({
      ...orgScoped,
      email: z.email(),
      role: z.enum(["owner", "admin", "teacher", "guardian", "student"]),
      expires_at: instant,
      accepted_at: instant.nullable(),
      invited_by: uuid,
    }),
  ),
  teachers: z.array(
    z.object({
      ...orgScoped,
      user_id: uuid,
      display_name: z.string(),
      bio: z.string().nullable(),
      default_hourly_rate: clp,
      google_meet_connected: z.boolean(),
      fixed_meeting_url: z.string().nullable(),
    }),
  ),
  /** Horario semanal de los profes (0 = lunes). Opcional en seeds antiguos. */
  availability_rules: z
    .array(
      z.object({
        ...orgScoped,
        teacher_id: uuid,
        weekday: z.int().min(0).max(6),
        start_local: z.string().regex(/^\d{2}:\d{2}$/),
        end_local: z.string().regex(/^\d{2}:\d{2}$/),
      }),
    )
    .default([]),
  subjects: z.array(z.object({ ...orgScoped, name: z.string() })),
  groups: z.array(
    z.object({
      ...orgScoped,
      name: z.string(),
      teacher_id: uuid,
      subject_id: uuid,
      capacity: z.int(),
      duration_minutes: z.int(),
      modality: z.enum(["in_person", "online"]),
      weekly_slots: z.array(z.object({ weekday: z.int().min(0).max(6), start_local: z.string() })),
      valid_from: date,
      valid_until: date.nullable(),
    }),
  ),
  plans: z.array(
    z.object({
      ...orgScoped,
      name: z.string(),
      kind: z.enum(["monthly", "package", "single"]),
      price: clp,
      lessons_per_week: z.int().optional(),
      credits_minutes: z.int().optional(),
      validity_days: z.int().optional(),
    }),
  ),
  discounts: z.array(z.object({ ...orgScoped, name: z.string(), percent_bp: z.int() })),
  students: z.array(
    z.object({
      ...orgScoped,
      user_id: uuid,
      level: z.string().nullable(),
      is_minor: z.boolean(),
      school: z.string().nullable(),
    }),
  ),
  guardians: z.array(z.object({ ...orgScoped, user_id: uuid })),
  student_guardians: z.array(
    z.object({
      student_id: uuid,
      guardian_id: uuid,
      relationship: z.string(),
      is_payer: z.boolean(),
    }),
  ),
  student_discounts: z.array(z.object({ student_id: uuid, discount_id: uuid })),
  enrollments: z.array(
    z.object({
      ...orgScoped,
      student_id: uuid,
      group_id: uuid,
      plan_id: uuid,
      starts_on: date,
      status: z.enum(["active", "paused", "ended"]),
    }),
  ),
  packages: z.array(
    z.object({
      ...orgScoped,
      student_id: uuid,
      plan_id: uuid,
      teacher_id: uuid.nullable(),
      purchased_on: date,
      credits_minutes_total: z.int(),
      expires_on: date,
    }),
  ),
  lessons: z.array(
    z.object({
      ...orgScoped,
      teacher_id: uuid,
      subject_id: uuid,
      group_id: uuid.nullable(),
      package_id: uuid.optional(),
      starts_at: instant,
      ends_at: instant,
      modality: z.enum(["in_person", "online"]),
      meeting_url: z.string().nullable(),
      location: z.string().nullable(),
      status: z.enum([
        "scheduled",
        "completed",
        "cancelled_in_time",
        "cancelled_late",
        "cancelled_by_teacher",
      ]),
      cancellation_reason: z.string().nullable(),
      source: z.enum(["recurring", "booking", "makeup"]),
    }),
  ),
  attendance: z.array(
    z.object({
      lesson_id: uuid,
      student_id: uuid,
      status: z.enum(["pending", "present", "absent_notice", "absent_no_notice"]),
      marked_by: uuid.optional(),
      marked_at: instant.optional(),
    }),
  ),
  makeups: z.array(
    z.object({
      ...orgScoped,
      student_id: uuid,
      origin_lesson_id: uuid,
      reason: z.enum(["teacher_cancelled", "cancelled_in_time"]),
      expires_on: date,
      used_lesson_id: uuid.nullable(),
    }),
  ),
  slot_holds: z.array(
    z.object({
      ...orgScoped,
      teacher_id: uuid,
      student_id: uuid,
      starts_at: instant,
      ends_at: instant,
      expires_at: instant,
      status: z.enum(["active", "confirmed", "expired", "released"]),
    }),
  ),
  journal_entries: z.array(
    z.object({
      ...orgScoped,
      occurred_at: instant,
      description: z.string(),
      student_id: uuid.nullable(),
      reference: z.discriminatedUnion("type", [
        z.object({ type: z.literal("monthly_charge"), enrollment_id: uuid, period }),
        z.object({ type: z.literal("package"), package_id: uuid }),
        z.object({ type: z.literal("payment"), payment_id: uuid }),
        z.object({ type: z.literal("refund"), payment_id: uuid, approved_by: uuid }),
      ]),
      lines: z.array(z.object({ account: z.string(), debit: clp, credit: clp })),
    }),
  ),
  payments: z.array(
    z.object({
      ...orgScoped,
      student_id: uuid,
      payer_guardian_id: uuid.nullable(),
      amount: clp,
      method: z.enum(["mercadopago", "transfer"]),
      status: z.enum([
        "pending",
        "pending_reconciliation",
        "approved",
        "rejected",
        "refunded",
        "cancelled",
      ]),
      created_at: instant,
      external_id: z.string().nullable(),
      transfer_reference: z.string().nullable(),
      reconciled_by: uuid.nullable(),
    }),
  ),
  webhook_events: z.array(
    z.object({
      id: uuid,
      provider: z.string(),
      external_event_id: z.string(),
      received_at: instant,
      processed_at: instant.nullable(),
      payment_id: uuid,
      status: z.enum(["processed", "ignored_duplicate", "failed"]),
    }),
  ),
  payroll_periods: z.array(z.object({ ...orgScoped, period, status: z.enum(["open", "closed"]) })),
  payroll_runs: z.array(
    z.object({
      id: uuid,
      period_id: uuid,
      teacher_id: uuid,
      status: z.enum(["draft", "in_review", "approved", "paid"]),
      gross: clp.nullable(),
      withholding_rate_bp: z.int(),
      withholding: clp.nullable(),
      net: clp.nullable(),
      prepared_by: uuid.nullable(),
      approved_by: uuid.nullable(),
      approved_at: instant.nullable(),
      paid_at: instant.nullable(),
    }),
  ),
  payroll_lines: z.array(
    z.object({
      id: uuid,
      run_id: uuid,
      lesson_id: uuid,
      minutes: z.int(),
      hourly_rate: clp,
      amount: clp,
      rule: z.enum(["lesson_completed", "student_no_show", "late_cancellation"]),
    }),
  ),
  payroll_adjustments: z.array(
    z.object({ id: uuid, run_id: uuid, amount: clp, reason: z.string(), created_by: uuid }),
  ),
  payroll_objections: z.array(
    z.object({
      id: uuid,
      run_id: uuid,
      teacher_id: uuid,
      message: z.string(),
      status: z.enum(["open", "answered", "resolved"]),
      resolution: z.string().nullable(),
      created_at: instant,
      resolved_at: instant.nullable(),
    }),
  ),
  lesson_notes: z.array(
    z.object({
      id: uuid,
      lesson_id: uuid,
      author_id: uuid,
      topic: z.string(),
      summary: z.string(),
      visibility: z.enum(["staff_only", "guardians_and_students"]),
    }),
  ),
  assignments: z.array(
    z.object({
      ...orgScoped,
      group_id: uuid.nullable(),
      teacher_id: uuid,
      title: z.string(),
      due_on: date,
    }),
  ),
  submissions: z.array(
    z.object({
      assignment_id: uuid,
      student_id: uuid,
      status: z.enum(["pending", "submitted", "graded", "missing"]),
      score: z.number().min(1).max(7).nullable(),
      feedback: z.string().nullable(),
    }),
  ),
  materials: z.array(
    z.object({
      ...orgScoped,
      group_id: uuid.nullable(),
      title: z.string(),
      kind: z.enum(["file", "link"]),
      storage_key: z.string().optional(),
      url: z.string().optional(),
      uploaded_by: uuid,
    }),
  ),
  monthly_reports: z.array(
    z.object({
      ...orgScoped,
      student_id: uuid,
      period,
      status: z.enum(["generated", "sent", "failed"]),
      sent_at: instant.nullable(),
      generated_by: z.literal("system"),
    }),
  ),
  notifications: z.array(
    z.object({
      id: uuid,
      user_id: uuid,
      kind: z.string(),
      title: z.string(),
      body: z.string(),
      read_at: instant.nullable(),
      created_at: instant,
    }),
  ),
  audit_log: z.array(
    z.object({
      ...orgScoped,
      actor_id: uuid.nullable(),
      action: z.string(),
      entity: z.string(),
      entity_id: uuid,
      at: instant,
      reason: z.string().nullable(),
      before: z.record(z.string(), z.json()).optional(),
      after: z.record(z.string(), z.json()).optional(),
    }),
  ),
  sheets_connection: z.object({
    ...orgScoped,
    spreadsheet_id: z.string(),
    tabs: z.record(z.string(), z.enum(["bidirectional", "read_only"])),
    status: z.string(),
  }),
});

export type DemoSeed = z.infer<typeof demoSeedSchema>;
