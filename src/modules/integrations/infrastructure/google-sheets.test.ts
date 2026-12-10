import { createVerify, generateKeyPairSync } from "node:crypto";

import { describe, expect, it } from "vitest";

import {
  a1,
  googleSheetsClient,
  PROTECTION_DESCRIPTION,
  serviceAccountAssertion,
  SheetsError,
} from "./google-sheets";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const account = {
  email: "tiza@proyecto.iam.gserviceaccount.com",
  privateKey: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
};
const NOW = new Date("2027-01-01T12:00:00Z");
const ID = "1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789";

type Call = { url: string; method: string; body: unknown; auth: string | null };

/** fetch falso: responde el token y luego lo que diga `respond` para Sheets. */
function fakeFetch(respond: (call: Call) => { status?: number; json?: unknown }) {
  const calls: Call[] = [];
  const fetch = async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const headers = new Headers(init?.headers);
    const call: Call = {
      url,
      method: init?.method ?? "GET",
      body:
        typeof init?.body === "string"
          ? JSON.parse(init.body)
          : init?.body instanceof URLSearchParams
            ? Object.fromEntries(init.body)
            : undefined,
      auth: headers.get("authorization"),
    };
    calls.push(call);
    if (url.startsWith("https://oauth2.googleapis.com/token")) {
      return Response.json({ access_token: "tok-1", expires_in: 3600 });
    }
    const { status = 200, json = {} } = respond(call);
    return Response.json(json, { status });
  };
  return { fetch: fetch as typeof globalThis.fetch, calls };
}

describe("serviceAccountAssertion", () => {
  it("es un JWT RS256 firmado con la clave de la cuenta de servicio", () => {
    const jwt = serviceAccountAssertion(account, NOW);
    const [header, claims, signature] = jwt.split(".");
    expect(JSON.parse(Buffer.from(header!, "base64url").toString())).toEqual({
      alg: "RS256",
      typ: "JWT",
    });
    const payload = JSON.parse(Buffer.from(claims!, "base64url").toString());
    expect(payload).toMatchObject({
      iss: account.email,
      scope: "https://www.googleapis.com/auth/spreadsheets",
      aud: "https://oauth2.googleapis.com/token",
      iat: NOW.getTime() / 1000,
      exp: NOW.getTime() / 1000 + 3600,
    });
    const ok = createVerify("RSA-SHA256")
      .update(`${header}.${claims}`)
      .verify(publicKey, Buffer.from(signature!, "base64url"));
    expect(ok).toBe(true);
  });
});

describe("a1", () => {
  it("cita el nombre de la pestaña", () => {
    expect(a1("Clases", 2)).toBe("'Clases'!A2");
    expect(a1("Lo d'Ana", 10)).toBe("'Lo d''Ana'!A10");
  });
});

describe("googleSheetsClient", () => {
  it("writeRows: un batchUpdate con todas las filas, con el token de la cuenta de servicio", async () => {
    const { fetch, calls } = fakeFetch(() => ({ json: {} }));
    const client = googleSheetsClient(account, { fetch, now: () => NOW });
    await client.writeRows(ID, [
      { tab: "Pagos", rowNumber: 2, values: ["p1", 45000] },
      { tab: "Pagos", rowNumber: 3, values: ["p2", 1000] },
    ]);
    await client.writeRows(ID, [{ tab: "Clases", rowNumber: 2, values: ["c1"] }]);

    expect(calls.filter((c) => c.url.includes("oauth2"))).toHaveLength(1); // token en caché
    const writes = calls.filter((c) => c.url.includes("values:batchUpdate"));
    expect(writes).toHaveLength(2);
    expect(writes[0]!.auth).toBe("Bearer tok-1");
    expect(writes[0]!.body).toEqual({
      valueInputOption: "RAW",
      data: [
        { range: "'Pagos'!A2", values: [["p1", 45000]] },
        { range: "'Pagos'!A3", values: [["p2", 1000]] },
      ],
    });
    const token = calls[0]!.body as Record<string, string>;
    expect(token.grant_type).toBe("urn:ietf:params:oauth:grant-type:jwt-bearer");
  });

  it("writeRows: si la fila pasa el final de la hoja, la agranda y reintenta", async () => {
    let grown = false;
    const { fetch, calls } = fakeFetch((call) => {
      if (call.method === "GET") {
        const properties = (sheetId: number, title: string) => ({
          properties: { sheetId, title, gridProperties: { rowCount: 1000 } },
        });
        return { json: { sheets: [properties(1, "Clases"), properties(2, "Asistencia")] } };
      }
      if (call.url.endsWith("/values:batchUpdate")) return grown ? { json: {} } : { status: 400 };
      grown = true;
      return { json: {} };
    });
    await googleSheetsClient(account, { fetch, now: () => NOW }).writeRows(ID, [
      { tab: "Clases", rowNumber: 5, values: ["c"] },
      { tab: "Asistencia", rowNumber: 1003, values: ["a"] },
    ]);
    const grow = calls.find((c) => c.url.endsWith(`${ID}:batchUpdate`));
    expect(grow!.body).toEqual({
      requests: [{ appendDimension: { sheetId: 2, dimension: "ROWS", length: 1003 } }],
    });
    expect(calls.filter((c) => c.url.endsWith("/values:batchUpdate"))).toHaveLength(2);
  });

  it("writeRows: un 400 por otra causa no se reintenta", async () => {
    const { fetch, calls } = fakeFetch((call) =>
      call.method === "GET" ? { json: { sheets: [] } } : { status: 400 },
    );
    await expect(
      googleSheetsClient(account, { fetch }).writeRows(ID, [
        { tab: "Pagos", rowNumber: 2, values: ["x"] },
      ]),
    ).rejects.toMatchObject({ code: "api", httpStatus: 400 });
    expect(calls.filter((c) => c.url.endsWith("/values:batchUpdate"))).toHaveLength(1);
  });

  it("readRows: lee desde la fila 2; una pestaña vacía no trae filas", async () => {
    const { fetch, calls } = fakeFetch(() => ({ json: { values: [["id", "Ana"], [], ["x", 4]] } }));
    const client = googleSheetsClient(account, { fetch, now: () => NOW });
    expect(await client.readRows(ID, "Alumnos")).toEqual([["id", "Ana"], [], ["x", 4]]);
    expect(decodeURIComponent(calls.at(-1)!.url)).toContain(
      "/values/'Alumnos'!A2:Z?valueRenderOption=UNFORMATTED_VALUE",
    );
    const empty = fakeFetch(() => ({ json: { range: "'Alumnos'!A2:Z1000" } }));
    expect(
      await googleSheetsClient(account, { fetch: empty.fetch }).readRows(ID, "Alumnos"),
    ).toEqual([]);
  });

  it("writeRows sin filas no llama a Google", async () => {
    const { fetch, calls } = fakeFetch(() => ({}));
    await googleSheetsClient(account, { fetch }).writeRows(ID, []);
    expect(calls).toHaveLength(0);
  });

  it("prepareTabs: crea las que faltan, protege una sola vez y escribe encabezados", async () => {
    const { fetch, calls } = fakeFetch((call) => {
      if (call.method === "GET") {
        return {
          json: {
            sheets: [
              { properties: { sheetId: 0, title: "Hoja 1" } },
              {
                properties: { sheetId: 7, title: "Clases" },
                protectedRanges: [{ description: PROTECTION_DESCRIPTION }],
              },
            ],
          },
        };
      }
      if (call.url.endsWith(":batchUpdate") && JSON.stringify(call.body).includes("addSheet")) {
        return { json: { replies: [{ addSheet: { properties: { sheetId: 42 } } }] } };
      }
      return { json: {} };
    });
    await googleSheetsClient(account, { fetch, now: () => NOW }).prepareTabs(ID, [
      { title: "Clases", headers: ["ID"], protect: true },
      { title: "Pagos", headers: ["ID", "Monto"], protect: true },
    ]);

    const sheets = calls.filter((c) => !c.url.includes("oauth2"));
    expect(sheets.map((c) => c.method)).toEqual(["GET", "POST", "POST", "POST"]);
    expect(sheets[1]!.body).toEqual({
      requests: [
        { addSheet: { properties: { title: "Pagos", gridProperties: { frozenRowCount: 1 } } } },
      ],
    });
    // Solo Pagos (Clases ya tenía la protección de Tiza).
    expect(sheets[2]!.body).toEqual({
      requests: [
        {
          addProtectedRange: {
            protectedRange: {
              range: { sheetId: 42 },
              description: PROTECTION_DESCRIPTION,
              warningOnly: false,
              editors: { users: [account.email] },
            },
          },
        },
      ],
    });
    expect(sheets[3]!.body).toEqual({
      valueInputOption: "RAW",
      data: [
        { range: "'Clases'!A1", values: [["ID"]] },
        { range: "'Pagos'!A1", values: [["ID", "Monto"]] },
      ],
    });
  });

  it.each([
    [403, "not_shared"],
    [404, "not_found"],
    [500, "api"],
    [429, "api"],
  ])("HTTP %i → SheetsError %s", async (status, code) => {
    const { fetch } = fakeFetch(() => ({ status }));
    const error = await googleSheetsClient(account, { fetch })
      .writeRows(ID, [{ tab: "Pagos", rowNumber: 2, values: ["x"] }])
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SheetsError);
    expect((error as SheetsError).code).toBe(code);
  });

  it("si Google rechaza la cuenta de servicio, es un error de autenticación", async () => {
    const fetch = (async () =>
      new Response("{}", { status: 400 })) as unknown as typeof globalThis.fetch;
    await expect(
      googleSheetsClient(account, { fetch }).writeRows(ID, [
        { tab: "A", rowNumber: 2, values: [] },
      ]),
    ).rejects.toMatchObject({ code: "auth" });
  });
});
