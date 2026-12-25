import { AuthGate } from "@/components/auth/auth-gate";
import { AppShell } from "@/components/layout/app-shell";
import { WhatsAppQueueRunner } from "@/components/whatsapp/whatsapp-queue-runner";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <AuthGate>
      <AppShell>{children}</AppShell>
      <WhatsAppQueueRunner />
    </AuthGate>
  );
}
