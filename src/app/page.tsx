import { Button } from "@/components/ui/button";

export default function Home() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-xl flex-col justify-center gap-4 p-6">
      <h1 className="text-3xl font-semibold tracking-tight">Tiza</h1>
      <p className="text-muted-foreground">
        Agenda, cobranza y liquidaciones para academias de reforzamiento y PAES.
      </p>
      <div>
        <Button>Empezar</Button>
      </div>
    </main>
  );
}
