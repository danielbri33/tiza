"use server";

import { requireMember } from "@/lib/current-member";
import {
  commitStudentImport,
  type ImportCounts,
  ImportError,
  type ImportFile,
  type ImportPreview,
  previewStudentImport,
} from "@/modules/integrations/application/student-import";

export type ImportState =
  | { status: "idle" }
  | { status: "error"; message: string }
  /** jobId = null: cambió algo desde la vista previa; hay que subirlo de nuevo. */
  | { status: "preview"; preview: ImportPreview; jobId: string | null }
  | { status: "done"; counts: ImportCounts };

async function fileFrom(formData: FormData): Promise<ImportFile> {
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) throw new ImportError("Elige un archivo .xlsx.");
  return { name: file.name, bytes: Buffer.from(await file.arrayBuffer()) };
}

async function run(
  formData: FormData,
  fn: (
    member: Parameters<typeof previewStudentImport>[0],
    file: ImportFile,
  ) => Promise<ImportState>,
): Promise<ImportState> {
  const { organization, actor } = await requireMember(["owner", "admin"]);
  try {
    return await fn({ organizationId: organization.id, actor }, await fileFrom(formData));
  } catch (error) {
    if (error instanceof ImportError) return { status: "error", message: error.message };
    throw error;
  }
}

/** Paso 1: revisar el archivo, sin guardar alumnos. */
export async function previewImportAction(formData: FormData): Promise<ImportState> {
  return run(formData, async (member, file) => {
    const { jobId, ...preview } = await previewStudentImport(member, file);
    return { status: "preview", preview, jobId };
  });
}

/** Paso 2: guardar todo o nada. */
export async function commitImportAction(formData: FormData): Promise<ImportState> {
  return run(formData, async (member, file) => {
    const result = await commitStudentImport(member, String(formData.get("jobId")), file);
    return result.status === "committed"
      ? { status: "done", counts: result.counts }
      : { status: "preview", preview: result.preview, jobId: null };
  });
}
