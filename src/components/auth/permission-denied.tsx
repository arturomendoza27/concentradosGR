import Link from "next/link";
import { ShieldAlert } from "lucide-react";

export function PermissionDenied({
  title = "No tienes permiso para esta sección",
  description = "Tu rol actual no incluye esta función. Si necesitas acceso, pide al dueño que lo habilite.",
}: {
  title?: string;
  description?: string;
}) {
  return (
    <div className="mx-auto flex max-w-lg flex-col items-center rounded-3xl border border-ink/[0.06] bg-white px-6 py-14 text-center shadow-card">
      <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-50 text-amber-700">
        <ShieldAlert className="h-6 w-6" aria-hidden />
      </span>
      <h1 className="mt-5 font-display text-2xl font-semibold text-ink">{title}</h1>
      <p className="mt-2 text-sm leading-relaxed text-ink/55">{description}</p>
      <Link
        href="/"
        className="mt-5 inline-flex h-12 items-center rounded-2xl bg-forest-700 px-5 text-sm font-semibold text-white transition hover:bg-forest-800"
      >
        Volver al inicio
      </Link>
    </div>
  );
}
