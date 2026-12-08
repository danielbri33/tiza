import type { Metadata } from "next";
import { Suspense } from "react";

import { BookingFlow } from "@/components/scheduling/booking-flow";
import { requireMember } from "@/lib/current-member";
import { BOOKING_DURATIONS, bookingOptions } from "@/modules/scheduling/application/booking";

export const metadata: Metadata = { title: "Reservar clase · Tiza" };

export default function BookingPage() {
  return (
    <section className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-semibold">Reservar clase</h1>
        <p className="text-muted-foreground">
          Clase individual con un profe. El horario queda retenido 10 minutos mientras confirmas.
        </p>
      </div>
      <Suspense fallback={<p className="text-muted-foreground">Cargando…</p>}>
        <Content />
      </Suspense>
    </section>
  );
}

async function Content() {
  const { organization, actor } = await requireMember(["guardian", "student"]);
  const options = await bookingOptions({ organizationId: organization.id, actor });
  return <BookingFlow {...options} durations={BOOKING_DURATIONS} />;
}
