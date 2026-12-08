const SHORT = ["lun", "mar", "mié", "jue", "vie", "sáb", "dom"];

/** "lun y mié · 17:00" (o "lun 17:00, sáb 10:00" si las horas difieren). */
export function scheduleText(slots: readonly { weekday: number; startLocal: string }[]): string {
  if (slots.length === 0) return "Sin horario";
  const sorted = [...slots].sort((a, b) => a.weekday - b.weekday);
  const times = new Set(sorted.map((s) => s.startLocal));
  if (times.size === 1) {
    const days = sorted.map((s) => SHORT[s.weekday]);
    const list = days.length > 1 ? `${days.slice(0, -1).join(", ")} y ${days.at(-1)}` : days[0];
    return `${list} · ${sorted[0]!.startLocal}`;
  }
  return sorted.map((s) => `${SHORT[s.weekday]} ${s.startLocal}`).join(", ");
}
