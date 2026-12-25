import Link from "next/link";
import { LogoMark } from "@/components/ui/misc";

export default function NotFound() {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-cream px-6 py-12">
      <div className="w-full max-w-md text-center">
        <div className="mb-6 flex justify-center">
          <LogoMark size="xl" />
        </div>
        <p className="text-xs font-bold uppercase tracking-[0.2em] text-forest-700/60">Error 404</p>
        <h1 className="mt-2 font-display text-3xl font-semibold tracking-tight text-ink">Esta página no existe</h1>
        <p className="mt-3 text-sm leading-relaxed text-ink/55">
          Puede que el enlace esté incompleto o que el producto o pedido se haya archivado. Vuelve al inicio para seguir
          trabajando.
        </p>
        <Link
          href="/"
          className="mt-6 inline-flex h-12 items-center justify-center rounded-2xl bg-forest-700 px-5 text-sm font-semibold text-white transition hover:bg-forest-800"
        >
          Ir al inicio
        </Link>
      </div>
    </main>
  );
}
