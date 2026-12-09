import {
  Body,
  Button,
  Container,
  Head,
  Heading,
  Html,
  Link,
  Preview,
  Text,
} from "@react-email/components";
import { render } from "@react-email/render";

import type { Email } from "@/lib/email";
import { formatTimeCL, formatWeekdayCL } from "@/lib/format";

import type { ReminderKind } from "../domain/reminders";

export type LessonReminder = {
  kind: ReminderKind;
  organizationName: string;
  recipientName: string;
  /** Para apoderados: sus pupilos en la clase. */
  studentNames: string[];
  title: string;
  teacherName: string;
  startsAt: Date;
  endsAt: Date;
  modality: "in_person" | "online";
  meetingUrl: string | null;
  location: string | null;
  /** Página de la clase en Tiza. */
  lessonUrl: string;
};

const font = "Inter, 'Segoe UI', Helvetica, Arial, sans-serif";

const when = (r: LessonReminder) =>
  `${formatWeekdayCL(r.startsAt)}, ${formatTimeCL(r.startsAt)}–${formatTimeCL(r.endsAt)}`;

export const reminderSubject = (r: LessonReminder) =>
  r.kind === "1h"
    ? `En 1 hora: ${r.title} a las ${formatTimeCL(r.startsAt)}`
    : `Recordatorio: ${r.title}, ${formatWeekdayCL(r.startsAt)} a las ${formatTimeCL(r.startsAt)}`;

/** Recordatorio de clase 24 h o 1 h antes, con el enlace (online) o la dirección. */
export function LessonReminderEmail({ reminder: r }: { reminder: LessonReminder }) {
  const who = r.studentNames.length > 0 ? ` de ${r.studentNames.join(" y ")}` : "";
  return (
    <Html lang="es">
      <Head />
      <Preview>{reminderSubject(r)}</Preview>
      <Body style={{ backgroundColor: "#f6f7f6", fontFamily: font, color: "#111" }}>
        <Container style={{ backgroundColor: "#fff", padding: 24, borderRadius: 8, maxWidth: 520 }}>
          <Text style={{ color: "#555", margin: 0 }}>{r.organizationName}</Text>
          <Heading as="h1" style={{ fontSize: 20, margin: "4px 0 16px" }}>
            {r.kind === "1h" ? "Tu clase empieza en 1 hora" : "Recordatorio de clase"}
          </Heading>
          <Text>Hola, {r.recipientName}:</Text>
          <Text>
            La clase{who} <strong>{r.title}</strong> con {r.teacherName} es el{" "}
            <strong>{when(r)}</strong>.
          </Text>
          {r.modality === "online" ? (
            r.meetingUrl ? (
              <>
                <Text>Es online. Entra con este enlace:</Text>
                <Button
                  href={r.meetingUrl}
                  style={{
                    backgroundColor: "#0f5c4d",
                    color: "#fff",
                    padding: "10px 16px",
                    borderRadius: 6,
                    fontWeight: 600,
                  }}
                >
                  Entrar a la clase
                </Button>
                <Text style={{ fontSize: 13, color: "#555" }}>{r.meetingUrl}</Text>
              </>
            ) : (
              <Text>Es online. El enlace aparecerá en Tiza antes de la clase.</Text>
            )
          ) : (
            <Text>
              Es presencial
              {r.location ? (
                <>
                  , en <strong>{r.location}</strong>
                </>
              ) : (
                ""
              )}
              .
            </Text>
          )}
          <Text>
            Detalle de la clase: <Link href={r.lessonUrl}>{r.lessonUrl}</Link>
          </Text>
        </Container>
      </Body>
    </Html>
  );
}

export async function lessonReminderEmail(to: string, reminder: LessonReminder): Promise<Email> {
  const element = <LessonReminderEmail reminder={reminder} />;
  const [html, text] = await Promise.all([render(element), render(element, { plainText: true })]);
  return { to, subject: reminderSubject(reminder), html, text };
}
