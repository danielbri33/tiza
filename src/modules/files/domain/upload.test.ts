import { describe, expect, it } from "vitest";

import {
  checkUpload,
  contentDisposition,
  extensionOf,
  formatFileSize,
  MAX_UPLOAD_BYTES,
  parseStorageKey,
  safeFilename,
  storageKeyFor,
} from "./upload";

const PDF = "application/pdf";

describe("safeFilename", () => {
  it("quita la ruta que mandan algunos navegadores", () => {
    expect(safeFilename("C:\\fakepath\\guía 3.pdf")).toBe("guía 3.pdf");
    expect(safeFilename("../../etc/passwd")).toBe("passwd");
  });

  it("quita caracteres de control y espacios de más", () => {
    expect(safeFilename("  tarea\u0000   final\n.pdf ")).toBe("tarea final.pdf");
  });

  it("devuelve vacío si no queda un nombre usable", () => {
    expect(safeFilename("")).toBe("");
    expect(safeFilename("   ")).toBe("");
    expect(safeFilename("..")).toBe("");
    expect(safeFilename("carpeta/")).toBe("");
  });

  it("acorta nombres largos conservando la extensión", () => {
    const name = safeFilename(`${"a".repeat(300)}.docx`);
    expect(name).toHaveLength(120);
    expect(name.endsWith(".docx")).toBe(true);
  });
});

describe("extensionOf", () => {
  it("toma la última extensión en minúsculas", () => {
    expect(extensionOf("Ensayo.FINAL.PDF")).toBe("pdf");
    expect(extensionOf("sin-extension")).toBe("");
    expect(extensionOf(".env")).toBe("");
  });
});

describe("checkUpload", () => {
  it("acepta un PDF normal y devuelve el nombre limpio", () => {
    expect(checkUpload({ filename: " guía.pdf", contentType: PDF, sizeBytes: 1000 })).toEqual({
      ok: true,
      filename: "guía.pdf",
      extension: "pdf",
    });
  });

  it("acepta fotos del celular y documentos de Office", () => {
    for (const [filename, contentType] of [
      ["foto.JPG", "image/jpeg"],
      ["foto.jpeg", "image/jpeg"],
      ["IMG_001.heic", "image/heic"],
      ["ensayo.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
    ] as const) {
      expect(checkUpload({ filename, contentType, sizeBytes: 10 }).ok).toBe(true);
    }
  });

  it("ignora parámetros del tipo (charset)", () => {
    expect(
      checkUpload({ filename: "a.txt", contentType: "text/plain; charset=utf-8", sizeBytes: 3 }).ok,
    ).toBe(true);
  });

  it("acepta justo 20 MB y rechaza un byte más", () => {
    expect(
      checkUpload({ filename: "a.pdf", contentType: PDF, sizeBytes: MAX_UPLOAD_BYTES }).ok,
    ).toBe(true);
    expect(
      checkUpload({ filename: "a.pdf", contentType: PDF, sizeBytes: MAX_UPLOAD_BYTES + 1 }),
    ).toEqual({ ok: false, problem: "too_large" });
  });

  it("rechaza archivos vacíos o tamaños raros", () => {
    for (const sizeBytes of [0, -1, 1.5, Number.NaN]) {
      expect(checkUpload({ filename: "a.pdf", contentType: PDF, sizeBytes })).toEqual({
        ok: false,
        problem: "empty",
      });
    }
  });

  it("rechaza tipos no permitidos", () => {
    expect(
      checkUpload({ filename: "virus.exe", contentType: "application/x-msdownload", sizeBytes: 9 }),
    ).toEqual({ ok: false, problem: "type_not_allowed" });
    expect(
      checkUpload({ filename: "pagina.html", contentType: "text/html", sizeBytes: 9 }),
    ).toEqual({ ok: false, problem: "type_not_allowed" });
  });

  it("rechaza si la extensión no calza con el tipo", () => {
    expect(checkUpload({ filename: "virus.exe", contentType: PDF, sizeBytes: 9 })).toEqual({
      ok: false,
      problem: "type_not_allowed",
    });
    expect(checkUpload({ filename: "sin-extension", contentType: PDF, sizeBytes: 9 })).toEqual({
      ok: false,
      problem: "type_not_allowed",
    });
  });

  it("rechaza nombres vacíos", () => {
    expect(checkUpload({ filename: "  ", contentType: PDF, sizeBytes: 9 })).toEqual({
      ok: false,
      problem: "invalid_name",
    });
  });
});

describe("storageKeyFor / parseStorageKey", () => {
  const parts = {
    organizationId: "d304444f-f351-5bae-96e0-bac28e1cb8c6",
    userId: "00e4fb40-994e-5f0d-8785-e79c290b9f5b",
    fileId: "6f1c2b9e-3d4a-4f5b-8c6d-7e8f9a0b1c2d",
    extension: "pdf",
  };

  it("arma una clave por espacio y persona, sin el nombre original", () => {
    expect(storageKeyFor(parts)).toBe(
      "orgs/d304444f-f351-5bae-96e0-bac28e1cb8c6/users/00e4fb40-994e-5f0d-8785-e79c290b9f5b/6f1c2b9e-3d4a-4f5b-8c6d-7e8f9a0b1c2d.pdf",
    );
  });

  it("lee de vuelta lo que armó", () => {
    expect(parseStorageKey(storageKeyFor(parts))).toEqual(parts);
  });

  it("rechaza claves con otra forma", () => {
    expect(parseStorageKey("orgs/x/users/y/z.pdf")).toBeNull();
    expect(parseStorageKey(`${storageKeyFor(parts)}/../otro`)).toBeNull();
    expect(parseStorageKey(`../${storageKeyFor(parts)}`)).toBeNull();
    expect(parseStorageKey("")).toBeNull();
  });
});

describe("contentDisposition", () => {
  it("usa el nombre tal cual si es ASCII", () => {
    expect(contentDisposition("guia 3.pdf")).toBe(
      `attachment; filename="guia 3.pdf"; filename*=UTF-8''guia%203.pdf`,
    );
  });

  it("quita tildes en filename y las codifica en filename*", () => {
    expect(contentDisposition("guía ñandú.pdf")).toBe(
      `attachment; filename="guia nandu.pdf"; filename*=UTF-8''gu%C3%ADa%20%C3%B1and%C3%BA.pdf`,
    );
  });

  it("no deja comillas que rompan la cabecera", () => {
    expect(contentDisposition(`a"b'c.pdf`)).toBe(
      `attachment; filename="a_b'c.pdf"; filename*=UTF-8''a%22b%27c.pdf`,
    );
  });
});

describe("formatFileSize", () => {
  it("muestra KB bajo 1 MB (mínimo 1) y MB con un decimal", () => {
    expect(formatFileSize(10)).toBe("1 KB");
    expect(formatFileSize(850 * 1024)).toBe("850 KB");
    expect(formatFileSize(3.25 * 1024 * 1024)).toBe("3,3 MB");
    expect(formatFileSize(20 * 1024 * 1024)).toBe("20 MB");
  });
});
