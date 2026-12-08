import { demoSignInAction } from "@/app/(public)/ingresar/actions";
import { Button } from "@/components/ui/button";
import { DEMO_PERSONA_KEYS, DEMO_PERSONAS } from "@/lib/demo-personas";

/** Botones "Entrar como…" de la demo. Solo se muestran con DEMO_MODE=true. */
export function DemoButtons() {
  return (
    <section aria-labelledby="demo-title" className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h2 id="demo-title" className="text-sm font-semibold">
          Probar la demo
        </h2>
        <p className="text-sm text-muted-foreground">
          Academia ficticia con datos de ejemplo. Sin contraseña.
        </p>
      </div>
      <form action={demoSignInAction} className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {DEMO_PERSONA_KEYS.map((key) => (
          <Button key={key} type="submit" name="persona" value={key} variant="secondary">
            {DEMO_PERSONAS[key].label}
          </Button>
        ))}
      </form>
    </section>
  );
}
