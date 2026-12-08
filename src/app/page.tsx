import { CalendarCheck, Receipt, Wallet } from "lucide-react";
import Link from "next/link";

import { Logo } from "@/components/layout/logo";
import { buttonVariants } from "@/components/ui/button";

const FEATURES = [
  {
    icon: CalendarCheck,
    title: "Agenda sin dobles reservas",
    text: "Grupos, clases puntuales, feriados y recuperaciones.",
  },
  {
    icon: Receipt,
    title: "Cobranza clara",
    text: "Estado de cuenta por alumno, Mercado Pago y transferencias.",
  },
  {
    icon: Wallet,
    title: "Liquidaciones a profes",
    text: "Horas dictadas, ajustes y aprobación antes de pagar.",
  },
];

export default function Home() {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="mx-auto flex w-full max-w-5xl items-center justify-between p-4">
        <Logo />
        <Link href="/ingresar" className={buttonVariants({ variant: "outline" })}>
          Entrar
        </Link>
      </header>
      <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col justify-center gap-12 p-4 py-16">
        <div className="flex max-w-2xl flex-col gap-5">
          <h1 className="text-4xl font-semibold tracking-tight text-balance md:text-5xl">
            La academia ordenada: clases, pagos y profes en un solo lugar.
          </h1>
          <p className="text-lg text-muted-foreground text-pretty">
            Tiza es para academias de reforzamiento y preuniversitarios PAES en Chile. Las familias
            reservan y pagan desde el celular; tú ves quién debe y cuánto pagarle a cada profe.
          </p>
          <div className="flex flex-wrap gap-3">
            <Link href="/ingresar" className={buttonVariants({ size: "lg" })}>
              Probar la demo
            </Link>
          </div>
        </div>
        <ul className="grid gap-4 md:grid-cols-3">
          {FEATURES.map(({ icon: Icon, title, text }) => (
            <li key={title} className="flex flex-col gap-2 rounded-lg border p-5">
              <Icon aria-hidden className="size-5 text-primary" />
              <h2 className="font-semibold">{title}</h2>
              <p className="text-sm text-muted-foreground">{text}</p>
            </li>
          ))}
        </ul>
      </main>
    </div>
  );
}
