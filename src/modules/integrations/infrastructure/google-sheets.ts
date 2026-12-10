import { createSign } from "node:crypto";

import { z } from "zod";

import type { CellValue } from "../domain/sheets";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const API = "https://sheets.googleapis.com/v4/spreadsheets";
const SCOPE = "https://www.googleapis.com/auth/spreadsheets";
/** Marca las protecciones que pone Tiza (para no duplicarlas). */
export const PROTECTION_DESCRIPTION = "Tiza: solo lectura (la escribe la app)";

/** Filas de sobra al agrandar una pestaña (para no agrandarla en cada escritura). */
const SPARE_ROWS = 1000;

type Fetch = typeof globalThis.fetch;

export type SheetsErrorCode = "not_shared" | "not_found" | "auth" | "api";

/** Error de Google Sheets. `not_shared`/`not_found` no se arreglan reintentando. */
export class SheetsError extends Error {
  constructor(
    readonly code: SheetsErrorCode,
    message: string,
    /** Código HTTP, si la respuesta vino de la API. */
    readonly httpStatus?: number,
  ) {
    super(message);
    this.name = "SheetsError";
  }
}

export type SheetTabSpec = { title: string; headers: readonly string[]; protect: boolean };
export type CellContent = string | number | boolean;
export type SheetWrite = { tab: string; rowNumber: number; values: readonly CellValue[] };

/** Lo que Tiza necesita de Google Sheets (en los tests se usa un doble). */
export interface SheetsClient {
  /** Correo de la cuenta de servicio: la academia comparte la planilla con él. */
  readonly serviceAccountEmail: string;
  /** Crea las pestañas que falten, escribe los encabezados y protege las de solo lectura. */
  prepareTabs(spreadsheetId: string, tabs: readonly SheetTabSpec[]): Promise<void>;
  /** Filas con datos (desde la 2) de una pestaña; las vacías del final no vienen. */
  readRows(spreadsheetId: string, tab: string): Promise<CellContent[][]>;
  /** Escribe filas completas (una petición por lote). */
  writeRows(spreadsheetId: string, rows: readonly SheetWrite[]): Promise<void>;
}

export type ServiceAccount = { email: string; privateKey: string };

/**
 * La cuenta de servicio de Google para Sheets, o null si no está configurada.
 * La clave privada suele venir en una línea con "\n" escritos: se convierten.
 */
export function googleServiceAccount(): ServiceAccount | null {
  const email = process.env.GOOGLE_SHEETS_SERVICE_ACCOUNT_EMAIL;
  const key = process.env.GOOGLE_SHEETS_PRIVATE_KEY;
  if (!email || !key) return null;
  return { email, privateKey: key.replace(/\\n/g, "\n") };
}

const base64url = (data: string | Buffer) => Buffer.from(data).toString("base64url");

/** JWT firmado (RS256) con el que la cuenta de servicio pide un token. */
export function serviceAccountAssertion(account: ServiceAccount, now: Date): string {
  const iat = Math.floor(now.getTime() / 1000);
  const header = base64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = base64url(
    JSON.stringify({ iss: account.email, scope: SCOPE, aud: TOKEN_URL, iat, exp: iat + 3600 }),
  );
  const signature = createSign("RSA-SHA256").update(`${header}.${claims}`).sign(account.privateKey);
  return `${header}.${claims}.${base64url(signature)}`;
}

const tokenSchema = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().int().positive(),
});

const metadataSchema = z.object({
  sheets: z
    .array(
      z.object({
        properties: z.object({
          sheetId: z.number().int(),
          title: z.string(),
          gridProperties: z.object({ rowCount: z.number().int().optional() }).optional(),
        }),
        protectedRanges: z.array(z.object({ description: z.string().optional() })).optional(),
      }),
    )
    .default([]),
});

const valuesSchema = z.object({
  values: z.array(z.array(z.union([z.string(), z.number(), z.boolean()]))).default([]),
});

const addSheetReplySchema = z.object({
  replies: z.array(
    z.object({ addSheet: z.object({ properties: z.object({ sheetId: z.number().int() }) }) }),
  ),
});

/** 'Mi pestaña'!A2 — las comillas simples del nombre se duplican. */
export const a1 = (tab: string, row: number) => `'${tab.replace(/'/g, "''")}'!A${row}`;

/** Cliente real de Google Sheets con la cuenta de servicio (API REST con fetch). */
export function googleSheetsClient(
  account: ServiceAccount,
  { fetch = globalThis.fetch, now = () => new Date() }: { fetch?: Fetch; now?: () => Date } = {},
): SheetsClient {
  let token: { value: string; expiresAt: number } | null = null;

  async function accessToken(): Promise<string> {
    const at = now().getTime();
    if (token && token.expiresAt - 60_000 > at) return token.value;
    const response = await fetch(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion: serviceAccountAssertion(account, now()),
      }),
    });
    if (!response.ok) {
      throw new SheetsError("auth", `Google rechazó la cuenta de servicio (${response.status}).`);
    }
    const parsed = tokenSchema.parse(await response.json());
    token = { value: parsed.access_token, expiresAt: at + parsed.expires_in * 1000 };
    return token.value;
  }

  async function call(url: string, init: { method: string; body?: unknown }): Promise<unknown> {
    const response = await fetch(url, {
      method: init.method,
      headers: {
        Authorization: `Bearer ${await accessToken()}`,
        ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
    if (response.status === 403) {
      throw new SheetsError(
        "not_shared",
        `La planilla no está compartida con ${account.email} como Editor.`,
      );
    }
    if (response.status === 404) {
      throw new SheetsError("not_found", "No existe una planilla con ese enlace.");
    }
    if (!response.ok) {
      throw new SheetsError("api", `Google Sheets respondió ${response.status}.`, response.status);
    }
    return response.json();
  }

  const sheetUrl = (id: string) => `${API}/${encodeURIComponent(id)}`;

  /**
   * Una hoja nueva trae 1.000 filas y Google rechaza (400) escribir más abajo.
   * Agranda las pestañas que se queden cortas; devuelve si agrandó alguna.
   */
  async function growTabs(spreadsheetId: string, rows: readonly SheetWrite[]): Promise<boolean> {
    const fields = "sheets(properties(sheetId,title,gridProperties(rowCount)))";
    const meta = metadataSchema.parse(
      await call(`${sheetUrl(spreadsheetId)}?fields=${encodeURIComponent(fields)}`, {
        method: "GET",
      }),
    );
    const requests = meta.sheets.flatMap(({ properties: p }) => {
      const needed = Math.max(0, ...rows.filter((r) => r.tab === p.title).map((r) => r.rowNumber));
      const missing = needed - (p.gridProperties?.rowCount ?? needed);
      return missing > 0
        ? [
            {
              appendDimension: {
                sheetId: p.sheetId,
                dimension: "ROWS",
                length: missing + SPARE_ROWS,
              },
            },
          ]
        : [];
    });
    if (requests.length === 0) return false;
    await call(`${sheetUrl(spreadsheetId)}:batchUpdate`, { method: "POST", body: { requests } });
    return true;
  }

  return {
    serviceAccountEmail: account.email,

    async prepareTabs(spreadsheetId, tabs) {
      const fields = "sheets(properties(sheetId,title),protectedRanges(description))";
      const meta = metadataSchema.parse(
        await call(`${sheetUrl(spreadsheetId)}?fields=${encodeURIComponent(fields)}`, {
          method: "GET",
        }),
      );
      const ids = new Map(meta.sheets.map((s) => [s.properties.title, s.properties.sheetId]));
      const missing = tabs.filter((t) => !ids.has(t.title));
      if (missing.length > 0) {
        const reply = addSheetReplySchema.parse(
          await call(`${sheetUrl(spreadsheetId)}:batchUpdate`, {
            method: "POST",
            body: {
              requests: missing.map((t) => ({
                addSheet: { properties: { title: t.title, gridProperties: { frozenRowCount: 1 } } },
              })),
            },
          }),
        );
        missing.forEach((t, i) => ids.set(t.title, reply.replies[i]!.addSheet.properties.sheetId));
      }

      const protectedTitles = new Set(
        meta.sheets
          .filter((s) =>
            (s.protectedRanges ?? []).some((p) => p.description === PROTECTION_DESCRIPTION),
          )
          .map((s) => s.properties.title),
      );
      const protect = tabs.filter((t) => t.protect && !protectedTitles.has(t.title));
      if (protect.length > 0) {
        await call(`${sheetUrl(spreadsheetId)}:batchUpdate`, {
          method: "POST",
          body: {
            requests: protect.map((t) => ({
              addProtectedRange: {
                protectedRange: {
                  range: { sheetId: ids.get(t.title) },
                  description: PROTECTION_DESCRIPTION,
                  warningOnly: false,
                  editors: { users: [account.email] },
                },
              },
            })),
          },
        });
      }

      await call(`${sheetUrl(spreadsheetId)}/values:batchUpdate`, {
        method: "POST",
        body: {
          valueInputOption: "RAW",
          data: tabs.map((t) => ({ range: a1(t.title, 1), values: [t.headers] })),
        },
      });
    },

    async readRows(spreadsheetId, tab) {
      const range = encodeURIComponent(`${a1(tab, 2)}:Z`);
      const reply = await call(
        `${sheetUrl(spreadsheetId)}/values/${range}?valueRenderOption=UNFORMATTED_VALUE`,
        { method: "GET" },
      );
      return valuesSchema.parse(reply).values;
    },

    async writeRows(spreadsheetId, rows) {
      if (rows.length === 0) return;
      const write = () =>
        call(`${sheetUrl(spreadsheetId)}/values:batchUpdate`, {
          method: "POST",
          body: {
            valueInputOption: "RAW",
            data: rows.map((r) => ({ range: a1(r.tab, r.rowNumber), values: [r.values] })),
          },
        });
      try {
        await write();
      } catch (error) {
        const outOfGrid = error instanceof SheetsError && error.httpStatus === 400;
        if (!outOfGrid || !(await growTabs(spreadsheetId, rows))) throw error;
        await write();
      }
    },
  };
}

/** El cliente de Sheets si la cuenta de servicio está configurada; si no, null. */
export function defaultSheetsClient(): SheetsClient | null {
  const account = googleServiceAccount();
  return account ? googleSheetsClient(account) : null;
}
