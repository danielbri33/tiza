import { describe, expect, it } from "vitest";

import { type RawStudentRow, validateStudentRow } from "./student-row";

const ID = "6f1c2b9e-3d4a-4f5b-8c7d-0e1f2a3b4c5d";

/** Una fila válida de un alumno mayor de edad; cada test cambia lo que necesita. */
const adult: RawStudentRow = {
  ID: "",
  Nombre: "Tomás Rojas Pérez",
  Correo: "tomas@correo.cl",
  "Menor de edad": "No",
  "Correo apoderado": "",
  Nivel: "4° medio",
  Colegio: "Liceo 7 de Providencia",
};

const minor: RawStudentRow = {
  ...adult,
  Nombre: "Sofía Muñoz",
  Correo: "",
  "Menor de edad": "Sí",
  "Correo apoderado": "carolina@correo.cl",
};

const errorsOf = (row: RawStudentRow) => {
  const result = validateStudentRow(row);
  if (result.ok) throw new Error("se esperaban errores");
  return result.errors;
};
const dataOf = (row: RawStudentRow) => {
  const result = validateStudentRow(row);
  if (!result.ok) throw new Error(`errores inesperados: ${JSON.stringify(result.errors)}`);
  return result.data;
};

describe("validateStudentRow · filas válidas", () => {
  it("un alumno mayor de edad, nuevo", () => {
    expect(validateStudentRow(adult)).toEqual({
      ok: true,
      data: {
        id: null,
        name: "Tomás Rojas Pérez",
        email: "tomas@correo.cl",
        isMinor: false,
        guardianEmail: null,
        level: "4° medio",
        school: "Liceo 7 de Providencia",
      },
    });
  });

  it("un menor con correo del apoderado y sin correo propio", () => {
    expect(dataOf(minor)).toMatchObject({
      email: null,
      isMinor: true,
      guardianEmail: "carolina@correo.cl",
    });
  });

  it("un menor también puede tener correo propio", () => {
    expect(dataOf({ ...minor, Correo: "sofia@correo.cl" }).email).toBe("sofia@correo.cl");
  });

  it("un mayor de edad puede traer correo de apoderado (se guarda)", () => {
    expect(dataOf({ ...adult, "Correo apoderado": "mama@correo.cl" }).guardianEmail).toBe(
      "mama@correo.cl",
    );
  });

  it("con ID de Tiza (fila que ya existe)", () => {
    expect(dataOf({ ...adult, ID }).id).toBe(ID);
    expect(dataOf({ ...adult, ID: ` ${ID.toUpperCase()} ` }).id).toBe(ID.toUpperCase());
  });
});

describe("validateStudentRow · limpieza de celdas", () => {
  it("quita espacios de los extremos y los repetidos en medio", () => {
    const data = dataOf({
      ...adult,
      Nombre: "  Ana   María  Soto ",
      Nivel: " 3°   medio ",
      Colegio: "\tColegio  Alemán\n",
    });
    expect(data.name).toBe("Ana María Soto");
    expect(data.level).toBe("3° medio");
    expect(data.school).toBe("Colegio Alemán");
  });

  it("correos en minúsculas y sin espacios", () => {
    const data = dataOf({
      ...minor,
      Correo: "  Sofia.Munoz@Correo.CL ",
      "Correo apoderado": " CAROLINA@correo.cl",
    });
    expect(data.email).toBe("sofia.munoz@correo.cl");
    expect(data.guardianEmail).toBe("carolina@correo.cl");
  });

  it("un número en la celda se toma como texto", () => {
    expect(dataOf({ ...adult, Nivel: 4 }).level).toBe("4");
    expect(dataOf({ ...adult, Colegio: 0 }).school).toBe("0");
  });

  it("vacía, solo espacios, null o undefined → null en los opcionales", () => {
    for (const empty of ["", "   ", null, undefined]) {
      const data = dataOf({ ...adult, ID: empty, Nivel: empty, Colegio: empty });
      expect(data).toMatchObject({ id: null, level: null, school: null });
    }
  });

  it("falta la columna entera: es como si estuviera vacía", () => {
    const rest = Object.fromEntries(
      Object.entries(adult).filter(([column]) => column !== "Nivel" && column !== "Colegio"),
    );
    expect(dataOf(rest)).toMatchObject({ level: null, school: null });
  });

  it("ignora columnas que no son de alumnos (como Estado)", () => {
    expect(validateStudentRow({ ...adult, Estado: "❌ algo", Extra: 99 }).ok).toBe(true);
  });
});

describe("validateStudentRow · Menor de edad", () => {
  it.each([
    ["Sí", true],
    ["si", true],
    ["SI", true],
    [" sí ", true],
    ["No", false],
    ["NO", false],
    ["no", false],
  ])("%j → %s", (value, expected) => {
    const row = expected
      ? { ...minor, "Menor de edad": value }
      : { ...adult, "Menor de edad": value };
    expect(dataOf(row).isMinor).toBe(expected);
  });

  it("acepta una casilla de verificación (true / false)", () => {
    expect(dataOf({ ...minor, "Menor de edad": true }).isMinor).toBe(true);
    expect(dataOf({ ...adult, "Menor de edad": false }).isMinor).toBe(false);
  });

  it.each(["", "  ", null, "quizás", "S", "1", 1, "yes"])("%j es un error", (value) => {
    expect(errorsOf({ ...adult, "Menor de edad": value })).toEqual([
      { column: "Menor de edad", message: "Escribe Sí o No." },
    ]);
  });

  it("si no se sabe si es menor, no se exige ningún correo (solo ese error)", () => {
    expect(errorsOf({ ...adult, Correo: "", "Menor de edad": "?" })).toEqual([
      { column: "Menor de edad", message: "Escribe Sí o No." },
    ]);
  });
});

describe("validateStudentRow · errores", () => {
  it("falta el nombre", () => {
    for (const Nombre of ["", "   ", null]) {
      expect(errorsOf({ ...adult, Nombre })).toEqual([
        { column: "Nombre", message: "Falta el nombre." },
      ]);
    }
  });

  it("nombre de 120 caracteres pasa; de 121, no", () => {
    expect(dataOf({ ...adult, Nombre: "a".repeat(120) }).name).toHaveLength(120);
    expect(errorsOf({ ...adult, Nombre: "a".repeat(121) })).toEqual([
      { column: "Nombre", message: "El nombre es muy largo (máximo 120 caracteres)." },
    ]);
  });

  it("el largo se cuenta después de limpiar espacios", () => {
    expect(dataOf({ ...adult, Nombre: `  ${"a".repeat(120)}  ` }).name).toHaveLength(120);
  });

  it("nivel y colegio muy largos", () => {
    expect(dataOf({ ...adult, Nivel: "n".repeat(60) }).level).toHaveLength(60);
    expect(errorsOf({ ...adult, Nivel: "n".repeat(61), Colegio: "c".repeat(121) })).toEqual([
      { column: "Nivel", message: "El nivel es muy largo (máximo 60 caracteres)." },
      { column: "Colegio", message: "El colegio es muy largo (máximo 120 caracteres)." },
    ]);
  });

  it("mayor de edad sin correo", () => {
    expect(errorsOf({ ...adult, Correo: " " })).toEqual([
      { column: "Correo", message: "Falta el correo (es obligatorio para mayores de edad)." },
    ]);
  });

  it.each(["tomas", "tomas@", "@correo.cl", "tomas@correo", "to mas@correo.cl"])(
    "correo inválido: %j",
    (Correo) => {
      expect(errorsOf({ ...adult, Correo })).toEqual([
        { column: "Correo", message: "El correo no es válido." },
      ]);
    },
  );

  it("menor sin correo del apoderado", () => {
    expect(errorsOf({ ...minor, "Correo apoderado": "" })).toEqual([
      {
        column: "Correo apoderado",
        message: "Falta el correo del apoderado (es obligatorio para menores de edad).",
      },
    ]);
  });

  it("correo del apoderado inválido (también si es mayor de edad)", () => {
    for (const row of [minor, adult]) {
      expect(errorsOf({ ...row, "Correo apoderado": "carolina@" })).toEqual([
        { column: "Correo apoderado", message: "El correo del apoderado no es válido." },
      ]);
    }
  });

  it("el correo del apoderado no puede ser el mismo del alumno (sin importar mayúsculas)", () => {
    expect(
      errorsOf({ ...minor, Correo: "familia@correo.cl", "Correo apoderado": " FAMILIA@correo.cl" }),
    ).toEqual([
      {
        column: "Correo apoderado",
        message: "El correo del apoderado debe ser distinto al del alumno.",
      },
    ]);
  });

  it("ID que no es un UUID", () => {
    for (const bad of ["123", "abc", `${ID}x`]) {
      expect(errorsOf({ ...adult, ID: bad })).toEqual([
        { column: "ID", message: "El ID no es válido. No edites esta columna: la llena Tiza." },
      ]);
    }
  });

  it("junta todos los errores de la fila, en el orden de las columnas", () => {
    expect(
      errorsOf({
        ID: "x",
        Nombre: "",
        Correo: "malo",
        "Menor de edad": "Sí",
        "Correo apoderado": "",
        Nivel: "n".repeat(61),
        Colegio: "Liceo",
      }),
    ).toEqual([
      { column: "ID", message: "El ID no es válido. No edites esta columna: la llena Tiza." },
      { column: "Nombre", message: "Falta el nombre." },
      { column: "Correo", message: "El correo no es válido." },
      {
        column: "Correo apoderado",
        message: "Falta el correo del apoderado (es obligatorio para menores de edad).",
      },
      { column: "Nivel", message: "El nivel es muy largo (máximo 60 caracteres)." },
    ]);
  });

  it("una fila completamente vacía", () => {
    expect(errorsOf({}).map((e) => e.column)).toEqual(["Nombre", "Menor de edad"]);
  });
});
