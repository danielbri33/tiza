import { z } from "zod";

import type { PrismaClient } from "@/generated/prisma/client";
import { decryptSecret } from "@/lib/crypto";
import { type Tx, withOrg } from "@/lib/db";
import { type EmailSender, sendEmail } from "@/lib/email";
import { credentialsKey } from "@/lib/env";
import { sendInvitationEmail } from "@/modules/identity/application/invitation-email";
import { InvitationError } from "@/modules/identity/application/invitations";
import { loadMember } from "@/modules/identity/application/membership";

import { STUDENTS_TAB } from "../domain/sheets";
import { type CleanStudentRow, validateStudentRow } from "../domain/student-row";
import {
  errorStatus,
  MAX_BODY_LENGTH,
  sheetRequestSchema,
  studentFingerprint,
  verifySheetRequest,
} from "../domain/student-sync";
import { type AppliedRow, applyStudentRow, StudentRowRejected } from "./student-rows";

/** Contexto del cifrado de la clave: no se puede copiar a otro espacio. */
export const scriptKeyContext = (organizationId: string) => `${organizationId}:sheet_script_key`;

const PROVIDER = "google_sheets";
const answerSchema = z.object({ status: z.string(), id: z.string().nullable() });
/** Lo que el Apps Script escribe en "Estado" y en "ID" (null = no tocar el ID). */
export type SheetAnswer = z.infer<typeof answerSchema>;

export type SheetWebhookResult =
  { status: 200; body: SheetAnswer } | { status: 400 | 401 | 413; body: { error: string } };

export type SheetWebhookRequest = {
  timestamp: string | null;
  signature: string | null;
  rawBody: string;
};

type Options = { client?: PrismaClient; now?: Date; send?: EmailSender; key?: string };

/**
 * Recibe una fila de la pestaña Alumnos, enviada y firmada por el Apps Script.
 * Siempre responde qué poner en "Estado"; los errores HTTP son solo para
 * peticiones que no vienen de nuestro script.
 */
export async function handleSheetWebhook(
  organizationId: string,
  request: SheetWebhookRequest,
  { client, now = new Date(), send = sendEmail, key }: Options = {},
): Promise<SheetWebhookResult> {
  const unauthorized = { status: 401, body: { error: "Firma no válida." } } as const;
  if (!z.uuid().safeParse(organizationId).success) return unauthorized;
  if (request.rawBody.length > MAX_BODY_LENGTH) {
    return { status: 413, body: { error: "Fila demasiado grande." } };
  }
  const connection = await withOrg(
    organizationId,
    (tx) => tx.sheetConnection.findUnique({ where: { organizationId } }),
    { client },
  );
  if (!connection?.scriptKeyEnc) return unauthorized;
  const secret = decryptSecret(
    connection.scriptKeyEnc,
    scriptKeyContext(organizationId),
    key ?? credentialsKey(),
  );
  const { timestamp, signature, rawBody } = request;
  if (!verifySheetRequest({ secret, timestamp, signature, body: rawBody, now })) {
    return unauthorized;
  }

  const parsed = sheetRequestSchema.safeParse(parseJson(rawBody));
  if (!parsed.success) return { status: 400, body: { error: "Petición no válida." } };
  const answer = (status: string, id: string | null = null): SheetWebhookResult => ({
    status: 200,
    body: { status, id },
  });
  if (parsed.data.spreadsheetId !== connection.spreadsheetId) {
    return answer("❌ Esta planilla no es la que está conectada en Tiza.");
  }

  const validated = validateStudentRow(parsed.data.row);
  if (!validated.ok) return answer(errorStatus(validated.errors));

  // Los permisos son los de quien creó la clave, y se revisan cada vez.
  const member =
    connection.scriptKeyById &&
    (await loadMember(connection.scriptKeyById, organizationId, client));
  if (!member) {
    return answer("❌ Quien conectó la planilla ya no está en Tiza. Crea una clave nueva.");
  }
  const inviter = { organizationId, actor: member.actor };
  const externalEventId = `${organizationId}:${parsed.data.eventId}`;

  let result: { applied: AppliedRow; inviterName: string } | { repeated: SheetAnswer };
  try {
    result = await withOrg(
      organizationId,
      async (tx) => {
        // De a una fila por espacio: dos ediciones seguidas no crean dos alumnos.
        await tx.$queryRaw`SELECT id FROM sheet_connections WHERE id = ${connection.id}::uuid FOR UPDATE`;
        const seen = await tx.webhookEvent.findUnique({
          where: { provider_externalEventId: { provider: PROVIDER, externalEventId } },
          select: { payload: true },
        });
        if (seen) return { repeated: answerSchema.parse(seen.payload) };

        const applied = await applyStudentRow(tx, validated.data, {
          inviter,
          now,
          syncedHash: async (entityId) =>
            (await tx.sheetRowLink.findUnique({ where: linkKey(connection.id, entityId) }))
              ?.contentHash ?? null,
        });
        if (applied.student) {
          await linkStudent(tx, {
            organizationId,
            connectionId: connection.id,
            student: applied.student,
            writtenBy: "sheet",
          });
        }
        // Se guarda la respuesta, no la fila (minimización de datos).
        await tx.webhookEvent.create({
          data: {
            organizationId,
            provider: PROVIDER,
            externalEventId,
            payload: { status: okStatus(applied, validated.data), id: applied.id },
            status: "processed",
            receivedAt: now,
            processedAt: now,
          },
        });
        const { name } = await tx.user.findUniqueOrThrow({
          where: { id: inviter.actor.userId },
          select: { name: true },
        });
        return { applied, inviterName: name };
      },
      { client, userId: inviter.actor.userId },
    );
  } catch (error) {
    if (error instanceof StudentRowRejected) return answer(errorStatus(error.errors));
    if (error instanceof InvitationError) return answer(`❌ ${error.message}`);
    throw error;
  }
  if ("repeated" in result) return { status: 200, body: result.repeated };

  const { applied, inviterName } = result;
  try {
    for (const invitation of applied.invitations) {
      await sendInvitationEmail(
        invitation,
        { organizationName: member.organization.name, inviterName },
        send,
      );
    }
  } catch (error) {
    console.error("No se pudo enviar la invitación creada desde la planilla", error);
    const status = "❌ Se guardó, pero el correo no salió. Reenvía la invitación desde Tiza.";
    await withOrg(
      organizationId,
      (tx) =>
        tx.webhookEvent.update({
          where: { provider_externalEventId: { provider: PROVIDER, externalEventId } },
          data: { payload: { status, id: applied.id } },
        }),
      { client },
    );
    return answer(status, applied.id);
  }
  return answer(okStatus(applied, validated.data), applied.id);
}

function okStatus({ outcome, invitations }: AppliedRow, row: CleanStudentRow): string {
  if (outcome === "invited" || outcome === "invitation_pending") {
    // La ficha de un mayor de edad nace cuando acepta: antes no hay a quién vincular.
    return row.guardianEmail
      ? "✅ Invitación enviada. Al apoderado lo puedes invitar cuando el alumno acepte"
      : "✅ Invitación enviada";
  }
  const saved = outcome === "created" ? "✅ Alumno creado" : "✅ Guardado";
  return invitations.length > 0 ? `${saved}. Invitación enviada al apoderado` : saved;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

// ── Vínculo fila ↔ alumno ───────────────────────────────────────────

const linkKey = (connectionId: string, entityId: string) => ({
  connectionId_tab_entityId: { connectionId, tab: STUDENTS_TAB, entityId },
});

/**
 * Anota que la planilla y la app quedaron iguales para ese alumno. La versión
 * sube solo si algo cambió. Sin número de fila: las personas ordenan la pestaña.
 */
export async function linkStudent(
  tx: Tx,
  input: {
    organizationId: string;
    connectionId: string;
    student: NonNullable<AppliedRow["student"]>;
    writtenBy: "app" | "sheet";
  },
): Promise<void> {
  const { organizationId, connectionId, student, writtenBy } = input;
  const contentHash = studentFingerprint(student);
  const where = linkKey(connectionId, student.id);
  const link = await tx.sheetRowLink.findUnique({ where, select: { contentHash: true } });
  if (link?.contentHash === contentHash) return;
  await tx.sheetRowLink.upsert({
    where,
    create: {
      organizationId,
      connectionId,
      tab: STUDENTS_TAB,
      entityId: student.id,
      lastWrittenBy: writtenBy,
      contentHash,
    },
    update: { rowVersion: { increment: 1 }, lastWrittenBy: writtenBy, contentHash },
  });
}
