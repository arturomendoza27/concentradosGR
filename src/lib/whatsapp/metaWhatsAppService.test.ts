import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createMetaTemplate,
  getMetaPhoneNumberInfo,
  listMetaTemplates,
  sendMetaImage,
  sendMetaTemplate,
  sendMetaText,
} from "./metaWhatsAppService";
import { MetaGraphError } from "./meta/errors";

const CONFIG = {
  phoneNumberId: "123456789012345",
  wabaId: "987654321098765",
  accessToken: "EAAG-test-token",
  graphVersion: "v27.0",
  graphBaseUrl: "https://graph.facebook.com",
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("Meta Graph API service", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("sends free-form text with the configured phone number ID", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ messages: [{ id: "wamid.text" }] }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await sendMetaText(CONFIG, "+57 300 123 4567", "Hola");
    expect(result.messageId).toBe("wamid.text");
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://graph.facebook.com/v27.0/123456789012345/messages");
    expect(init.method).toBe("POST");
    const headers = init.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer EAAG-test-token");
    const body = JSON.parse(String(init.body));
    expect(body).toMatchObject({
      messaging_product: "whatsapp",
      to: "573001234567",
      type: "text",
      text: { body: "Hola" },
    });
  });

  it("uploads an image and sends its media id", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ id: "media-1" }))
      .mockResolvedValueOnce(jsonResponse({ messages: [{ id: "wamid.image" }] }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await sendMetaImage(CONFIG, "+573001234567", "aGVsbG8=", "image/png", "Ticket");
    expect(result.messageId).toBe("wamid.image");
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const first = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(first[0]).toBe("https://graph.facebook.com/v27.0/123456789012345/media");
    expect(first[1].body).toBeInstanceOf(FormData);
    const second = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
    const body = JSON.parse(String(second[1].body));
    expect(body.image).toEqual({ id: "media-1", caption: "Ticket" });
  });

  it("sends an approved template with header and body parameters", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ messages: [{ id: "wamid.template" }] }));
    vi.stubGlobal("fetch", fetchMock);
    const components = [
      { type: "header", parameters: [{ type: "image", image: { id: "media-1" } }] },
      { type: "body", parameters: [{ type: "text", text: "María" }] },
    ];
    const result = await sendMetaTemplate(CONFIG, "+573001234567", "ticket_venta", "es_CO", components);
    expect(result.messageId).toBe("wamid.template");
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(String(init.body));
    expect(body).toMatchObject({
      messaging_product: "whatsapp",
      to: "573001234567",
      type: "template",
      template: {
        name: "ticket_venta",
        language: { code: "es_CO" },
        components,
      },
    });
  });

  it("maps a Graph OAuth error (190) to an auth error with status 401", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse(
          {
            error: {
              message: "Invalid OAuth access token.",
              code: 190,
              error_subcode: 463,
              fbtrace_id: "trace",
            },
          },
          400,
        ),
      ),
    );
    await expect(sendMetaText(CONFIG, "+573001234567", "Hola")).rejects.toMatchObject({
      name: "MetaGraphError",
      statusCode: 401,
      code: "META_190",
      graphCode: 190,
    });
  });

  it("throws MetaGraphError when Meta does not return a message id", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse({ messages: [] })));
    await expect(sendMetaText(CONFIG, "+573001234567", "Hola")).rejects.toBeInstanceOf(
      MetaGraphError,
    );
  });

  it("reads phone info and validates the phone id", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        jsonResponse({
          id: CONFIG.phoneNumberId,
          display_phone_number: "+57 300 123 4567",
          verified_name: "ConcentradosGR",
        }),
      ),
    );
    const info = await getMetaPhoneNumberInfo(CONFIG);
    expect(info).toMatchObject({
      id: CONFIG.phoneNumberId,
      displayPhoneNumber: "+57 300 123 4567",
      verifiedName: "ConcentradosGR",
    });
  });

  it("lists templates using the WABA id and follows safe next URLs", async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes("after=cursor-1")) {
        return jsonResponse({
          data: [{ name: "recordatorio_pago", language: "es_CO", category: "UTILITY", status: "APPROVED" }],
        });
      }
      return jsonResponse({
        data: [{ name: "ticket_venta", language: "es_CO", category: "UTILITY", status: "APPROVED" }],
        paging: {
          next:
            "https://graph.facebook.com/v27.0/987654321098765/message_templates?fields=name&limit=100&after=cursor-1",
        },
      });
    });
    vi.stubGlobal("fetch", fetchMock);
    const templates = await listMetaTemplates(CONFIG);
    expect(templates.map((template) => template.name)).toEqual(["ticket_venta", "recordatorio_pago"]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("creates a template and sends category and components", async () => {
    const fetchMock = vi.fn(async () => jsonResponse({ id: "template-1", status: "PENDING" }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await createMetaTemplate(CONFIG, {
      name: "ticket_venta",
      language: "es_CO",
      category: "UTILITY",
      components: [{ type: "BODY", text: "Hola {{1}}" }],
    });
    expect(result.id).toBe("template-1");
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(String(init.body));
    expect(body).toMatchObject({
      name: "ticket_venta",
      language: "es_CO",
      category: "UTILITY",
      components: [{ type: "BODY", text: "Hola {{1}}" }],
    });
  });
});
