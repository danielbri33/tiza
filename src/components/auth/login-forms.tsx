"use client";

import { useRouter } from "next/navigation";
import { type FormEvent, useState } from "react";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { authClient } from "@/lib/auth-client";

type Props = {
  googleEnabled: boolean;
  /** A dónde volver después de entrar (solo rutas internas). */
  redirectTo: string;
};

type Tab = "personal" | "familias";

export function LoginForms({
  googleEnabled,
  redirectTo,
  defaultTab = "personal",
}: Props & { defaultTab?: Tab }) {
  return (
    <Tabs defaultValue={defaultTab}>
      <TabsList className="w-full">
        <TabsTrigger value="personal">Personal</TabsTrigger>
        <TabsTrigger value="familias">Familias</TabsTrigger>
      </TabsList>
      <TabsContent value="personal" className="pt-4">
        <StaffLogin googleEnabled={googleEnabled} redirectTo={redirectTo} />
      </TabsContent>
      <TabsContent value="familias" className="pt-4">
        <FamilyLogin redirectTo={redirectTo} />
      </TabsContent>
    </Tabs>
  );
}

function StaffLogin({ googleEnabled, redirectTo }: Props) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setPending(true);
    setError(null);

    const { data, error } = await authClient.signIn.email({
      email: String(form.get("email")),
      password: String(form.get("password")),
    });
    setPending(false);

    if (error) {
      setError(
        error.status === 429
          ? "Demasiados intentos. Espera un minuto y vuelve a probar."
          : "Correo o contraseña incorrectos.",
      );
      return;
    }
    // Si la cuenta tiene 2FA, falta el código.
    if (data && "twoFactorRedirect" in data && data.twoFactorRedirect) {
      router.push(`/ingresar/2fa?desde=${encodeURIComponent(redirectTo)}`);
      return;
    }
    router.push(redirectTo);
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-4">
      <form onSubmit={onSubmit} className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <Label htmlFor="email">Correo</Label>
          <Input id="email" name="email" type="email" autoComplete="email" required />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="password">Contraseña</Label>
          <Input
            id="password"
            name="password"
            type="password"
            autoComplete="current-password"
            required
          />
        </div>
        {error && (
          <Alert variant="destructive" role="alert">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <Button type="submit" disabled={pending}>
          {pending ? "Entrando…" : "Entrar"}
        </Button>
      </form>

      {googleEnabled && (
        <>
          <Separator />
          <Button
            variant="outline"
            onClick={() =>
              authClient.signIn.social({ provider: "google", callbackURL: redirectTo })
            }
          >
            Entrar con Google
          </Button>
        </>
      )}
    </div>
  );
}

function FamilyLogin({ redirectTo }: { redirectTo: string }) {
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = String(new FormData(event.currentTarget).get("email"));
    setPending(true);
    setError(null);

    const { error } = await authClient.signIn.magicLink({ email, callbackURL: redirectTo });
    setPending(false);

    if (error?.status === 429) {
      setError("Ya te enviamos varios enlaces. Espera un minuto.");
      return;
    }
    // Por privacidad, el mensaje es el mismo exista o no la cuenta.
    setSentTo(email);
  }

  if (sentTo) {
    return (
      <Alert role="status">
        <AlertDescription>
          Si {sentTo} está registrado, te enviamos un enlace para entrar. Revisa tu correo: vence en
          15 minutos.
        </AlertDescription>
      </Alert>
    );
  }

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">
        Apoderados y alumnos entran con un enlace que llega al correo. Sin contraseñas.
      </p>
      <div className="flex flex-col gap-2">
        <Label htmlFor="family-email">Correo</Label>
        <Input id="family-email" name="email" type="email" autoComplete="email" required />
      </div>
      {error && (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      <Button type="submit" disabled={pending}>
        {pending ? "Enviando…" : "Enviarme el enlace"}
      </Button>
    </form>
  );
}
