/**
 * Una fila de la pestaña **Alumnos** de Google Sheets (y del Excel de
 * importación), que la academia edita a mano. Sección 8 de la SPEC.
 *
 * Columnas (en este orden en la planilla; "Estado" la escribe Tiza):
 *
 * | Columna          | Obligatoria                  | Ejemplo                    |
 * |------------------|------------------------------|----------------------------|
 * | ID               | no (vacía = alumno nuevo)    | lo pone Tiza, no se edita  |
 * | Nombre           | sí                           | Tomás Rojas Pérez          |
 * | Correo           | sí, si es mayor de edad      | tomas@correo.cl            |
 * | Menor de edad    | sí (Sí / No)                 | Sí                         |
 * | Correo apoderado | sí, si es menor de edad      | carolina@correo.cl         |
 * | Nivel            | no                           | 4° medio                   |
 * | Colegio          | no                           | Liceo 7 de Providencia     |
 */
export const STUDENT_COLUMNS = [
  "ID",
  "Nombre",
  "Correo",
  "Menor de edad",
  "Correo apoderado",
  "Nivel",
  "Colegio",
] as const;

export type StudentColumn = (typeof STUDENT_COLUMNS)[number];

/** Largos máximos (caracteres, después de limpiar espacios). */
export const STUDENT_ROW_LIMITS = { name: 120, level: 60, school: 120 } as const;

/**
 * La fila tal como llega: encabezado → valor de la celda. Sheets y Excel
 * mandan texto, números, booleanos (casillas) o nada.
 */
export type RawStudentRow = Readonly<Record<string, string | number | boolean | null | undefined>>;

/** La fila limpia, lista para guardar. */
export type CleanStudentRow = {
  /** Id del alumno en Tiza; null = fila nueva. */
  id: string | null;
  name: string;
  /** En minúsculas y sin espacios. null solo si es menor y no tiene. */
  email: string | null;
  isMinor: boolean;
  /** En minúsculas y sin espacios. Obligatorio si es menor. */
  guardianEmail: string | null;
  level: string | null;
  school: string | null;
};

export type StudentRowError = { column: StudentColumn; message: string };

export type StudentRowResult =
  { ok: true; data: CleanStudentRow } | { ok: false; errors: StudentRowError[] };

/**
 * Valida y limpia una fila de la pestaña Alumnos.
 *
 * Devuelve los datos limpios, o TODOS los errores de la fila (no solo el
 * primero), en el orden de las columnas, con mensajes en español de Chile
 * para la columna "Estado". Los textos exactos están en los tests.
 *
 * Reglas:
 * - Celdas: un número se toma como texto ("4" → "4"); vacío, null, undefined
 *   o solo espacios = vacía. Se quitan los espacios de los extremos y los
 *   repetidos en medio ("  Ana   María " → "Ana María").
 * - ID: vacía → null. Si trae algo, debe ser un UUID.
 * - Nombre: obligatorio, máximo 120 caracteres.
 * - Menor de edad: "Sí", "Si", "No" (sin importar mayúsculas) o una casilla
 *   (true/false). Cualquier otra cosa, o vacía, es error.
 * - Correo: válido; se guarda en minúsculas. Obligatorio si es mayor de edad.
 * - Correo apoderado: válido; en minúsculas. Obligatorio si es menor. Si viene,
 *   no puede ser igual al del alumno.
 * - Nivel (máx. 60) y Colegio (máx. 120): opcionales; vacías → null.
 * - Las columnas que no están en STUDENT_COLUMNS (como "Estado") se ignoran.
 */
export function validateStudentRow(row: RawStudentRow): StudentRowResult {
  // TODO(tú): implementar con Zod. Lo que debe hacer:
  //  1. Una función `cell(value)` que convierta la celda a texto limpio o null
  //     (número → String, trim, espacios repetidos → uno solo, "" → null).
  //  2. Un esquema de Zod para la fila (z.object) con un campo por columna.
  //     Usa los nombres de columna como claves: row["Menor de edad"], etc.
  //  3. Las reglas que dependen de otra columna (correo obligatorio según
  //     "Menor de edad", correos distintos) van en un .superRefine(), que
  //     agrega errores con ctx.addIssue({ code: "custom", path: [...], message }).
  //  4. Usa schema.safeParse(row). Si falla, convierte result.error.issues en
  //     { column, message }: la columna es issue.path[0].
  //  5. Ordena los errores según STUDENT_COLUMNS (pista: indexOf).
  //  Pistas de Zod 4: z.email() valida correos y z.uuid() los UUID;
  //  .transform() cambia el valor después de validarlo.
  void row;
  throw new Error("validateStudentRow: pendiente de implementar");
}
