/**
 * Reglas de los archivos subidos (tareas, entregas y materiales).
 * Funciones puras: sin red ni base de datos.
 */

/** 20 MB: alcanza para un PDF escaneado o una foto del cuaderno. */
export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

/** Tipos permitidos y sus extensiones. Lo demás se rechaza. */
export const ALLOWED_TYPES: Readonly<Record<string, readonly string[]>> = {
  "application/pdf": ["pdf"],
  "image/jpeg": ["jpg", "jpeg"],
  "image/png": ["png"],
  "image/webp": ["webp"],
  "image/heic": ["heic"],
  "text/plain": ["txt"],
  "application/msword": ["doc"],
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ["docx"],
  "application/vnd.ms-excel": ["xls"],
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": ["xlsx"],
  "application/vnd.ms-powerpoint": ["ppt"],
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": ["pptx"],
};

/** Para el atributo `accept` del input de archivo. */
export const ACCEPT_ATTRIBUTE = Object.values(ALLOWED_TYPES)
  .flat()
  .map((ext) => `.${ext}`)
  .join(",");

const MAX_NAME_LENGTH = 120;

export type UploadProblem = "invalid_name" | "empty" | "too_large" | "type_not_allowed";

export type UploadCheck =
  { ok: true; filename: string; extension: string } | { ok: false; problem: UploadProblem };

/** Extensión en minúsculas, sin el punto ("" si no tiene). */
export function extensionOf(filename: string): string {
  const dot = filename.lastIndexOf(".");
  return dot > 0 ? filename.slice(dot + 1).toLowerCase() : "";
}

/**
 * Limpia el nombre que manda el navegador: quita la ruta, los caracteres de
 * control y los espacios sobrantes, y lo acorta conservando la extensión.
 * Devuelve "" si no queda nada usable.
 */
export function safeFilename(raw: string): string {
  const base = raw.split(/[\\/]/).pop() ?? "";
  const clean = base
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (clean === "" || /^\.+$/.test(clean)) return "";
  if (clean.length <= MAX_NAME_LENGTH) return clean;
  const ext = extensionOf(clean);
  const suffix = ext && ext.length < 10 ? `.${ext}` : "";
  return clean.slice(0, MAX_NAME_LENGTH - suffix.length).trimEnd() + suffix;
}

/**
 * ¿Se puede subir? Revisa nombre, tamaño (1 byte a 20 MB), tipo permitido y
 * que la extensión corresponda al tipo (un .exe renombrado a "image/png" no pasa).
 */
export function checkUpload(input: {
  filename: string;
  contentType: string;
  sizeBytes: number;
}): UploadCheck {
  const filename = safeFilename(input.filename);
  if (filename === "") return { ok: false, problem: "invalid_name" };
  if (!Number.isInteger(input.sizeBytes) || input.sizeBytes <= 0) {
    return { ok: false, problem: "empty" };
  }
  if (input.sizeBytes > MAX_UPLOAD_BYTES) return { ok: false, problem: "too_large" };

  const contentType = input.contentType.split(";")[0]?.trim().toLowerCase() ?? "";
  const extension = extensionOf(filename);
  const allowed = ALLOWED_TYPES[contentType];
  if (!allowed?.includes(extension)) return { ok: false, problem: "type_not_allowed" };

  return { ok: true, filename, extension };
}

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
const KEY_PATTERN = new RegExp(`^orgs/(${UUID})/users/(${UUID})/(${UUID})\\.([a-z0-9]{1,10})$`);

export type StorageKeyParts = {
  organizationId: string;
  userId: string;
  fileId: string;
  extension: string;
};

/**
 * Clave del objeto en el bucket. Solo ASCII y sin el nombre original
 * (que puede traer datos personales); el nombre queda en la tabla `files`.
 */
export function storageKeyFor(parts: StorageKeyParts): string {
  return `orgs/${parts.organizationId}/users/${parts.userId}/${parts.fileId}.${parts.extension}`;
}

/** Lee una clave hecha con storageKeyFor; null si no tiene esa forma. */
export function parseStorageKey(key: string): StorageKeyParts | null {
  const match = KEY_PATTERN.exec(key);
  if (!match) return null;
  const [, organizationId, userId, fileId, extension] = match;
  if (!organizationId || !userId || !fileId || !extension) return null;
  return { organizationId, userId, fileId, extension };
}

/**
 * Cabecera Content-Disposition para descargar con el nombre original:
 * `filename` en ASCII (para navegadores antiguos) y `filename*` en UTF-8 (RFC 6266).
 */
export function contentDisposition(filename: string): string {
  const ascii = filename
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\x20-\x7e]/g, "_")
    .replace(/["\\]/g, "_");
  const encoded = encodeURIComponent(filename).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

const sizeFormat = new Intl.NumberFormat("es-CL", { maximumFractionDigits: 1 });

/** Tamaño para mostrar: "850 KB", "3,2 MB". */
export function formatFileSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${sizeFormat.format(Math.max(1, bytes / 1024))} KB`;
  return `${sizeFormat.format(bytes / (1024 * 1024))} MB`;
}
