import { describe, expect, it } from "vitest";
import { isTemplateCategory, isWhatsAppPurpose, mapTemplateRow } from "./templates";

describe("Meta template mapping", () => {
  it("validates purposes and categories", () => {
    expect(isWhatsAppPurpose("ticket_venta")).toBe(true);
    expect(isWhatsAppPurpose("cualquiera")).toBe(false);
    expect(isTemplateCategory("UTILITY")).toBe(true);
    expect(isTemplateCategory("SERVICE")).toBe(false);
  });

  it("maps a database row to the client shape", () => {
    const template = mapTemplateRow({
      id: "1",
      waba_id: "2",
      name: "ticket_venta",
      language: "es_CO",
      category: "UTILITY",
      status: "APPROVED",
      purpose: "ticket_venta",
      components_json: [{ type: "BODY", text: "Hola {{1}}" }],
      rejected_reason: null,
      created_at: "2026-01-01T00:00:00.000Z",
      updated_at: "2026-01-02T00:00:00.000Z",
    });
    expect(template).toMatchObject({
      id: "1",
      name: "ticket_venta",
      language: "es_CO",
      category: "UTILITY",
      status: "APPROVED",
      purpose: "ticket_venta",
      components: [{ type: "BODY", text: "Hola {{1}}" }],
    });
  });

  it("falls back to a valid category and hides an unknown purpose", () => {
    const template = mapTemplateRow({
      id: "1",
      waba_id: "2",
      name: "other",
      language: "es",
      category: "SERVICE",
      status: "PENDING",
      purpose: "unknown-purpose",
      components_json: [],
      rejected_reason: null,
      created_at: "2026-01-01T00:00:00.000Z",
      updated_at: "2026-01-02T00:00:00.000Z",
    });
    expect(template.category).toBe("UTILITY");
    expect(template.purpose).toBeNull();
  });
});
