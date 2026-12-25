import { describe, expect, it } from "vitest";
import {
  bodyVariableCount,
  buildTemplateComponents,
  headerCompatibility,
  planTemplate,
  type TemplateComponent,
  type TemplateRecord,
} from "./whatsappDispatcher";
import type { WhatsAppDispatchInput } from "./types";

function dispatchInput(overrides: Partial<WhatsAppDispatchInput> = {}): WhatsAppDispatchInput {
  return {
    logId: "log-1",
    jobId: "job-1",
    to: "+573001234567",
    recipientType: "customer",
    messageKind: "image",
    purpose: "ticket_venta",
    templateParams: ["María", "V-0001", "$ 100.000"],
    ...overrides,
  };
}

function template(components: TemplateComponent[]): TemplateRecord {
  return {
    id: "template-1",
    waba_id: "waba-1",
    name: "ticket_venta",
    language: "es_CO",
    category: "UTILITY",
    status: "APPROVED",
    purpose: "ticket_venta",
    components_json: components,
  };
}

describe("Meta template plan", () => {
  it("counts the highest body variable", () => {
    expect(bodyVariableCount("Hola {{1}}, compra {{2}} por {{3}}")).toBe(3);
    expect(bodyVariableCount("Sin variables")).toBe(0);
    expect(bodyVariableCount("{{2}} y {{1}}")).toBe(2);
  });

  it("requires an IMAGE header for an image job and rejects unused headers", () => {
    const imageTemplate = [
      { type: "HEADER", format: "IMAGE" },
      { type: "BODY", text: "Hola {{1}}" },
    ] as TemplateComponent[];
    expect(headerCompatibility(imageTemplate, "image")).toMatchObject({
      ok: true,
      headerFormat: "IMAGE",
    });
    expect(headerCompatibility(imageTemplate, "text")).toMatchObject({ ok: false });
    expect(headerCompatibility([{ type: "BODY", text: "Hola" }], "image")).toMatchObject({
      ok: false,
    });
    expect(headerCompatibility([{ type: "BODY", text: "Hola" }], "text")).toMatchObject({
      ok: true,
    });
    expect(headerCompatibility([{ type: "HEADER", format: "DOCUMENT" }], "image")).toMatchObject({
      ok: false,
    });
  });

  it("rejects template header variables because dispatch only fills the body", () => {
    const action = headerCompatibility(
      [{ type: "HEADER", format: "TEXT", text: "Hola {{1}}" }],
      "text",
    );
    expect(action).toMatchObject({ ok: false });
  });

  it("throws when required body variables are missing", () => {
    const ticket = template([
      { type: "HEADER", format: "IMAGE" },
      { type: "BODY", text: "Hola {{1}}, compra {{2}} por {{3}}" },
    ]);
    expect(() =>
      planTemplate(ticket, dispatchInput({ templateParams: ["María"] })),
    ).toThrowError(/requiere 3 variable/);
  });

  it("throws when the template header does not match the message kind", () => {
    const ticket = template([{ type: "BODY", text: "Hola {{1}}" }]);
    expect(() => planTemplate(ticket, dispatchInput())).toThrowError(/cabecera de imagen/);
  });

  it("builds header media and body parameters in order", () => {
    const ticket = template([
      { type: "HEADER", format: "IMAGE" },
      { type: "BODY", text: "Hola {{1}}, compra {{2}} por {{3}}" },
    ]);
    const plan = planTemplate(ticket, dispatchInput());
    const components = buildTemplateComponents(
      plan,
      dispatchInput(),
      "media-abc",
    ) as Array<{ type: string; parameters?: Array<Record<string, unknown>> }>;
    expect(components).toEqual([
      {
        type: "header",
        parameters: [{ type: "image", image: { id: "media-abc" } }],
      },
      {
        type: "body",
        parameters: [
          { type: "text", text: "María" },
          { type: "text", text: "V-0001" },
          { type: "text", text: "$ 100.000" },
        ],
      },
    ]);
  });
});
