const clp = new Intl.NumberFormat("es-CL", {
  style: "currency",
  currency: "CLP",
  maximumFractionDigits: 0,
});

/**
 * Formatea un monto en pesos chilenos enteros: 15000 → "$15.000".
 * Rechaza decimales porque los montos siempre se guardan como enteros.
 */
export function formatCLP(amount: number): string {
  if (!Number.isSafeInteger(amount)) {
    throw new RangeError(`El monto debe ser un entero en CLP (recibido: ${amount}).`);
  }
  return clp.format(amount);
}
