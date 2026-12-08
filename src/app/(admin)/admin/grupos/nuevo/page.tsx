import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";

import { requireMember } from "@/lib/current-member";
import { localDateKey } from "@/lib/format";
import { groupFormOptions } from "@/modules/scheduling/application/groups";

import { GroupForm } from "./group-form";

export const metadata: Metadata = { title: "Nuevo grupo · Tiza" };

export default function NewGroupPage() {
  return (
    <section className="flex flex-col gap-6">
      <div className="flex flex-col gap-2">
        <Link
          href="/admin/grupos"
          className="text-sm text-muted-foreground underline-offset-4 hover:underline"
        >
          ← Grupos
        </Link>
        <h1 className="text-2xl font-semibold">Nuevo grupo</h1>
      </div>
      <Suspense fallback={<p className="text-muted-foreground">Cargando…</p>}>
        <Content />
      </Suspense>
    </section>
  );
}

async function Content() {
  const { organization, actor } = await requireMember(["owner", "admin"]);
  await connection();
  const options = await groupFormOptions({ organizationId: organization.id, actor });
  return (
    <GroupForm
      teachers={options.teachers.map((t) => ({ id: t.id, name: t.displayName }))}
      subjects={options.subjects}
      today={localDateKey(new Date())}
    />
  );
}
