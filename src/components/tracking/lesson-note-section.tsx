import { formatDateTimeCL } from "@/lib/format";
import { TrackingError, type TrackingMember } from "@/modules/tracking/application/common";
import { type LessonNoteView, lessonNoteFor } from "@/modules/tracking/application/notes";

import { NoteForm } from "./note-form";

async function load(member: TrackingMember, lessonId: string) {
  try {
    return await lessonNoteFor(member, lessonId);
  } catch (error) {
    if (error instanceof TrackingError) return null;
    throw error;
  }
}

/** Sección "Nota de la clase" del detalle: formulario para quien escribe, lectura para el resto. */
export async function LessonNoteSection({
  member,
  lessonId,
}: {
  member: TrackingMember;
  lessonId: string;
}) {
  const result = await load(member, lessonId);
  if (!result || (!result.note && !result.canEdit)) return null;
  return (
    <section aria-labelledby="note-title" className="flex flex-col gap-3">
      <h2 id="note-title" className="text-lg font-semibold">
        Nota de la clase
      </h2>
      {result.canEdit ? (
        <NoteForm lessonId={lessonId} note={result.note} />
      ) : (
        result.note && <NoteText note={result.note} />
      )}
    </section>
  );
}

function NoteText({ note }: { note: LessonNoteView }) {
  return (
    <div className="flex flex-col gap-2 rounded-lg border p-4 text-sm">
      <p className="font-medium">{note.topic}</p>
      <p>{note.summary}</p>
      {note.publicNotes && <p className="text-muted-foreground">{note.publicNotes}</p>}
      {note.privateNotes && (
        <p className="border-l-2 pl-3 text-muted-foreground">
          <span className="font-medium">Privado: </span>
          {note.privateNotes}
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        {note.authorName} · {formatDateTimeCL(note.updatedAt)}
        {!note.visibleToFamily && " · solo el equipo"}
      </p>
    </div>
  );
}
