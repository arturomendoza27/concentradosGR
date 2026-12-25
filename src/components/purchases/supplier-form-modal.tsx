"use client";

import { useState } from "react";
import { Truck } from "lucide-react";
import { createSupplier } from "@/lib/domain/meta";
import { errorMessage } from "@/lib/domain/errors";
import { useActor } from "@/lib/auth/use-actor";
import { Button } from "@/components/ui/button";
import { Field, Input, Textarea } from "@/components/ui/form";
import { Modal } from "@/components/ui/modal";
import { toast } from "@/components/ui/toast";

export function SupplierFormModal({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated?: (supplier: { id: string; name: string }) => void;
}) {
  const actor = useActor();
  const [name, setName] = useState("");
  const [contactName, setContactName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [address, setAddress] = useState("");
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSave = async () => {
    if (!actor || saving) return;
    if (!name.trim()) {
      setError("El nombre del proveedor es obligatorio.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const supplier = await createSupplier(
        {
          name: name.trim(),
          contactName: contactName.trim() || undefined,
          phone: phone.trim() || undefined,
          email: email.trim() || undefined,
          address: address.trim() || undefined,
          notes: notes.trim() || undefined,
        },
        actor,
      );
      toast.success("Proveedor guardado.");
      onCreated?.(supplier);
      onClose();
    } catch (caught) {
      const message = errorMessage(caught);
      setError(message);
      toast.error(message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title="Nuevo proveedor"
      description="Con el WhatsApp bien escrito podrás compartirle pedidos con un toque."
      size="md"
      footer={
        <div className="flex gap-2">
          <Button variant="secondary" className="flex-1" onClick={onClose} disabled={saving}>
            Cancelar
          </Button>
          <Button
            variant="primary"
            className="flex-[1.3]"
            loading={saving}
            leftIcon={<Truck className="h-4 w-4" aria-hidden />}
            onClick={() => void handleSave()}
          >
            Guardar proveedor
          </Button>
        </div>
      }
    >
      <div className="space-y-4">
        {error ? <p className="rounded-2xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700">{error}</p> : null}
        <Field label="Nombre o razón social" required>
          <Input value={name} onChange={(event) => setName(event.target.value)} placeholder="Ej. Distribuidora AgroAndina S.A.S." autoFocus />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Persona de contacto">
            <Input value={contactName} onChange={(event) => setContactName(event.target.value)} placeholder="Marta Ríos" />
          </Field>
          <Field label="WhatsApp" hint="Incluye el indicativo del país si puedes.">
            <Input value={phone} onChange={(event) => setPhone(event.target.value)} placeholder="573001234567" inputMode="tel" />
          </Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Correo">
            <Input value={email} onChange={(event) => setEmail(event.target.value)} placeholder="ventas@proveedor.co" inputMode="email" />
          </Field>
          <Field label="Dirección">
            <Input value={address} onChange={(event) => setAddress(event.target.value)} placeholder="Bodega o punto de entrega" />
          </Field>
        </div>
        <Field label="Notas">
          <Textarea value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Condiciones de pago, horarios de entrega…" />
        </Field>
      </div>
    </Modal>
  );
}
