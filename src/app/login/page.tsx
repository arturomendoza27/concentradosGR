"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, LockKeyhole, Mail, MessageCircle, Package, ScanBarcode, ShieldCheck, WifiOff } from "lucide-react";
import { useAuthStore } from "@/lib/auth/auth-store";
import { isSupabaseConfigured } from "@/lib/supabase/client";
import type { Role } from "@/lib/domain/types";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/form";
import { LoadingScreen, Logo, LogoMark } from "@/components/ui/misc";
import { toast } from "@/components/ui/toast";

const ROLE_OPTIONS: Array<{ role: Role; title: string; description: string; icon: typeof ShieldCheck }> = [
  {
    role: "ADMIN",
    title: "Dueño / Administrador",
    description: "Todo el sistema: precios, compras, caja, reportes y ajustes.",
    icon: ShieldCheck,
  },
  {
    role: "CASHIER",
    title: "Cajero",
    description: "Punto de venta, cobros, turnos de caja y reportes.",
    icon: ScanBarcode,
  },
  {
    role: "WAREHOUSE",
    title: "Bodega",
    description: "Inventario, pedidos, recepción CMR y facturas OCR.",
    icon: Package,
  },
];

const HIGHLIGHTS = [
  { icon: WifiOff, text: "Vende y recibe mercancía aunque se caiga el internet." },
  { icon: ScanBarcode, text: "Bulto completo o granel por kilos, con kardex real." },
  { icon: MessageCircle, text: "Pedidos, tickets y recordatorios listos para WhatsApp." },
];

export default function LoginPage() {
  const user = useAuthStore((state) => state.user);
  const loginDemo = useAuthStore((state) => state.loginDemo);
  const loginSupabase = useAuthStore((state) => state.loginSupabase);
  const router = useRouter();
  const [mounted, setMounted] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const configured = isSupabaseConfigured();
  const demoAvailable = !configured || process.env.NEXT_PUBLIC_DEMO_DATA === "true";

  useEffect(() => setMounted(true), []);
  useEffect(() => {
    if (mounted && user) router.replace("/");
  }, [mounted, user, router]);

  if (!mounted) return <LoadingScreen label="Abriendo el inicio de sesión…" />;

  const enterDemo = (role: Role) => {
    loginDemo(role);
    router.replace("/");
  };

  const submitSupabase = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setLoading(true);
    const result = await loginSupabase(email.trim(), password);
    setLoading(false);
    if (!result.ok) {
      setError(result.error ?? "No se pudo iniciar sesión.");
      return;
    }
    router.replace("/");
  };

  return (
    <div className="grid min-h-dvh lg:grid-cols-[1.08fr_0.92fr]">
      <section className="brand-panel brand-grid relative hidden overflow-hidden px-12 py-12 text-white lg:flex lg:flex-col lg:justify-between xl:px-16">
        <div className="relative z-10">
          <Logo light />
        </div>
        <div className="relative z-10 max-w-xl">
          <p className="mb-4 inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/5 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-[0.18em] text-amber-200">
            <span className="h-1.5 w-1.5 rounded-full bg-amber-300" />
            Inventario dual · bulto + granel
          </p>
          <h1 className="font-display text-[3.4rem] font-semibold leading-[0.98] tracking-tight xl:text-[4.2rem]">
            Tu tienda en orden,
            <br />
            <span className="text-amber-300">incluso sin internet.</span>
          </h1>
          <p className="mt-5 max-w-md text-[15px] leading-relaxed text-white/65">
            Un punto de venta pensado para tiendas agropecuarias que venden por bulto y a granel, con kardex,
            costo promedio y caja que sí cuadran.
          </p>
          <div className="mt-9 space-y-3.5">
            {HIGHLIGHTS.map((item) => {
              const Icon = item.icon;
              return (
                <div key={item.text} className="flex items-start gap-3">
                  <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-white/[0.06] text-amber-200">
                    <Icon className="h-4 w-4" aria-hidden />
                  </span>
                  <p className="text-sm leading-relaxed text-white/75">{item.text}</p>
                </div>
              );
            })}
          </div>
        </div>
        <div className="relative z-10 flex flex-wrap items-center gap-x-6 gap-y-2 text-[11px] font-medium text-white/35">
          <span>Offline-first real</span>
          <span className="h-1 w-1 rounded-full bg-white/20" />
          <span>Kardex auditable</span>
          <span className="h-1 w-1 rounded-full bg-white/20" />
          <span>Hecho para Latinoamérica</span>
        </div>
        <div className="pointer-events-none absolute -bottom-36 -right-28 h-[28rem] w-[28rem] rounded-full border border-white/10 bg-white/[0.02]" />
        <div className="pointer-events-none absolute -bottom-24 -right-16 h-[20rem] w-[20rem] rounded-full border border-amber-300/15" />
      </section>

      <section className="flex flex-col justify-center px-5 py-10 sm:px-10 lg:px-14 xl:px-20">
        <div className="mx-auto w-full max-w-md">
          <div className="mb-8 flex items-center gap-3 lg:hidden">
            <LogoMark size="lg" />
            <div>
              <p className="font-display text-2xl font-semibold tracking-tight text-ink">
                Concentrados<span className="text-amber-500">GR</span>
              </p>
              <p className="text-xs font-medium text-ink/45">POS e inventario para tu tienda</p>
            </div>
          </div>

          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-forest-700/70">
              {configured ? "Acceso seguro" : "Modo demostración"}
            </p>
            <h2 className="mt-2 font-display text-[2.1rem] font-semibold leading-tight tracking-tight text-ink">
              {configured ? "Bienvenido de nuevo" : "Entra y prueba la tienda"}
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-ink/55">
              {configured
                ? "Ingresa con tu cuenta de la tienda. La sesión y los permisos se validan contra Supabase."
                : "Elige un perfil para recorrer el POS, el inventario y la caja con datos de ejemplo. Todo funciona en este dispositivo."}
            </p>
          </div>

          {configured ? (
            <form onSubmit={submitSupabase} className="mt-7 space-y-4">
              <Field label="Correo electrónico" required>
                <div className="relative">
                  <Mail className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink/30" aria-hidden />
                  <Input
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    placeholder="dueno@mitienda.co"
                    className="pl-10"
                    required
                  />
                </div>
              </Field>
              <Field label="Contraseña" required>
                <div className="relative">
                  <LockKeyhole className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink/30" aria-hidden />
                  <Input
                    type="password"
                    autoComplete="current-password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    placeholder="••••••••"
                    className="pl-10"
                    required
                  />
                </div>
              </Field>
              {error ? (
                <p className="rounded-2xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm leading-relaxed text-red-700">{error}</p>
              ) : null}
              <Button type="submit" size="lg" fullWidth loading={loading} rightIcon={<ArrowRight className="h-4 w-4" aria-hidden />}>
                Iniciar sesión
              </Button>
              {demoAvailable ? (
                <button
                  type="button"
                  onClick={() => enterDemo("ADMIN")}
                  className="mx-auto block text-xs font-semibold text-ink/40 underline-offset-4 transition hover:text-forest-700 hover:underline"
                >
                  Probar primero en modo demo local
                </button>
              ) : null}
            </form>
          ) : (
            <div className="mt-7 space-y-3">
              {ROLE_OPTIONS.map((option) => {
                const Icon = option.icon;
                return (
                  <button
                    key={option.role}
                    type="button"
                    onClick={() => enterDemo(option.role)}
                    className="group flex w-full items-center gap-4 rounded-3xl border border-ink/[0.07] bg-white p-4 text-left shadow-card transition hover:-translate-y-0.5 hover:border-forest-700/20 hover:shadow-soft"
                  >
                    <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-forest-50 text-forest-700 transition group-hover:bg-forest-700 group-hover:text-amber-200">
                      <Icon className="h-5 w-5" aria-hidden />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-bold text-ink">{option.title}</span>
                      <span className="mt-0.5 block text-xs leading-relaxed text-ink/50">{option.description}</span>
                    </span>
                    <ArrowRight className="h-4 w-4 shrink-0 text-ink/20 transition group-hover:translate-x-0.5 group-hover:text-forest-700" aria-hidden />
                  </button>
                );
              })}
              <p className="pt-2 text-center text-[11px] leading-relaxed text-ink/35">
                Los datos de demostración se guardan solo en este navegador. Puedes cambiarlos o reiniciarlos en Ajustes.
              </p>
            </div>
          )}

          <div className="mt-8 border-t border-ink/[0.07] pt-5 text-[11px] leading-relaxed text-ink/35">
            <p>
              Tus ventas se guardan primero en el dispositivo y se sincronizan cuando hay conexión. Si el negocio
              usa Supabase, los permisos por rol se aplican también en la base de datos.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
