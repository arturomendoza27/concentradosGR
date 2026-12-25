import Link from "next/link";
import type { Metadata } from "next";
import { WifiOff } from "lucide-react";
import { LogoMark } from "@/components/ui/misc";

export const metadata: Metadata = {
  title: "Sin conexión",
};

export default function OfflinePage() {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-cream px-6 py-12">
      <div className="w-full max-w-md text-center">
        <div className="mb-6 flex justify-center">
          <LogoMark size="xl" />
        </div>
        <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-100 text-amber-800">
          <WifiOff className="h-5 w-5" aria-hidden />
        </span>
        <h1 className="mt-4 font-display text-3xl font-semibold tracking-tight text-ink">Estás sin conexión</h1>
        <p className="mt-2 text-sm leading-relaxed text-ink/55">
          Esta pantalla no estaba guardada en tu dispositivo. Tu tienda sigue funcionando: vuelve al inicio e intenta abrir
          una sección que ya hayas visitado. Tus ventas, inventario y caja están seguros en este dispositivo.
        </p>
        <a
          href="/"
          className="mt-6 inline-flex h-12 items-center justify-center rounded-2xl bg-forest-700 px-5 text-sm font-semibold text-white transition hover:bg-forest-800"
        >
          Volver al inicio
        </a>
        <p className="mt-4 text-xs text-ink/35">
          Cuando vuelva el internet se reintentará la sincronización automáticamente.
        </p>
        <Link href="/pos" className="sr-only">
          Punto de venta
        </Link>
      </div>
    </main>
  );
}
