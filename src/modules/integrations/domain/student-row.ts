import { z } from "zod";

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

/** Texto limpio de una celda, o null si está vacía (una casilla no es texto). */
function cell(value: RawStudentRow[string]): string | null {
  if (value === null || value === undefined || typeof value === "boolean") return null;
  return String(value).replace(/\s+/g, " ").trim() || null;
}

const emailCell = (value: RawStudentRow[string]) => cell(value)?.toLowerCase() ?? null;

/** "Sí" / "Si" / "No" o una casilla → booleano; cualquier otra cosa → null. */
function yesNo(value: RawStudentRow[string]): boolean | null {
  if (typeof value === "boolean") return value;
  const text = cell(value)?.toLowerCase();
  if (text === "sí" || text === "si") return true;
  return text === "no" ? false : null;
}

/** Limpia las celdas, sin validar todavía. */
const cleanCells = (row: RawStudentRow) => ({
  ID: cell(row["ID"]),
  Nombre: cell(row["Nombre"]),
  Correo: emailCell(row["Correo"]),
  "Menor de edad": yesNo(row["Menor de edad"]),
  "Correo apoderado": emailCell(row["Correo apoderado"]),
  Nivel: cell(row["Nivel"]),
  Colegio: cell(row["Colegio"]),
});

type Cells = ReturnType<typeof cleanCells>;

const tooLong = (what: string, max: number) => ({
  error: `El ${what} es muy largo (máximo ${max} caracteres).`,
});

/** Reglas de cada columna por sí sola. */
const columnsSchema = z.object({
  ID: z.uuid({ error: "El ID no es válido. No edites esta columna: la llena Tiza." }).nullable(),
  Nombre: z
    .string({ error: "Falta el nombre." })
    .max(STUDENT_ROW_LIMITS.name, tooLong("nombre", STUDENT_ROW_LIMITS.name)),
  Correo: z.email({ error: "El correo no es válido." }).nullable(),
  "Menor de edad": z.boolean({ error: "Escribe Sí o No." }),
  "Correo apoderado": z.email({ error: "El correo del apoderado no es válido." }).nullable(),
  Nivel: z
    .string()
    .max(STUDENT_ROW_LIMITS.level, tooLong("nivel", STUDENT_ROW_LIMITS.level))
    .nullable(),
  Colegio: z
    .string()
    .max(STUDENT_ROW_LIMITS.school, tooLong("colegio", STUDENT_ROW_LIMITS.school))
    .nullable(),
} satisfies Record<StudentColumn, z.ZodType>);

/**
 * Reglas que dependen de otra columna. Van fuera del esquema porque Zod se
 * salta el superRefine cuando un campo falla por tipo (p. ej. sin nombre), y
 * la academia debe ver todos los errores de una vez.
 */
function crossColumnErrors(cells: Cells): StudentRowError[] {
  const errors: StudentRowError[] = [];
  const isMinor = cells["Menor de edad"]; // null = no se sabe: no se exige ningún correo
  const guardianEmail = cells["Correo apoderado"];
  if (isMinor === false && cells.Correo === null) {
    errors.push({
      column: "Correo",
      message: "Falta el correo (es obligatorio para mayores de edad).",
    });
  }
  if (isMinor === true && guardianEmail === null) {
    errors.push({
      column: "Correo apoderado",
      message: "Falta el correo del apoderado (es obligatorio para menores de edad).",
    });
  }
  if (guardianEmail !== null && guardianEmail === cells.Correo) {
    errors.push({
      column: "Correo apoderado",
      message: "El correo del apoderado debe ser distinto al del alumno.",
    });
  }
  return errors;
}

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
  const cells = cleanCells(row);
  const parsed = columnsSchema.safeParse(cells);
  const found = [
    ...(parsed.error?.issues ?? []).map((i) => ({ column: i.path[0], message: i.message })),
    ...crossColumnErrors(cells),
  ];
  // Recorrer las columnas deja los errores en orden y uno por columna (el primero).
  const errors = STUDENT_COLUMNS.flatMap((column) => {
    const error = found.find((e) => e.column === column);
    return error ? [{ column, message: error.message }] : [];
  });
  if (!parsed.success || errors.length > 0) return { ok: false, errors };

  const { data } = parsed;
  return {
    ok: true,
    data: {
      id: data.ID,
      name: data.Nombre,
      email: data.Correo,
      isMinor: data["Menor de edad"],
      guardianEmail: data["Correo apoderado"],
      level: data.Nivel,
      school: data.Colegio,
    },
  };
}
