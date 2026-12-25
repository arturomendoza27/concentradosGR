import { ImageResponse } from "next/og";

export interface WhatsAppPreviewItem {
  name: string;
  detail?: string;
  amount: string;
}

export interface WhatsAppPreviewInput {
  kind: "ticket" | "order";
  businessName: string;
  businessSubtitle?: string;
  title: string;
  subtitle?: string;
  meta?: string;
  items: WhatsAppPreviewItem[];
  totalLabel: string;
  totalValue: string;
  footer?: string;
}

/**
 * Optional server-side image generator using next/og (Satori). The PWA's live
 * flows use renderTicketImage/renderOrderImage on a Canvas so the image exists
 * BEFORE an offline message is queued; this route is a functional example for
 * online/server-side previews and for future URL-based sending.
 */
export function renderWhatsAppPreview(input: WhatsAppPreviewInput): ImageResponse {
  const kindLabel = input.kind === "ticket" ? "TICKET" : "PEDIDO";
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          flexDirection: "column",
          backgroundColor: "#F7F3EA",
          color: "#1F2A24",
          padding: "64px",
          fontFamily: "Arial, sans-serif",
        }}
      >
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 22 }}>
            <div
              style={{
                width: 88,
                height: 88,
                borderRadius: 28,
                backgroundColor: "#0F5C4A",
                color: "#F6D58E",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: 36,
                fontWeight: 700,
              }}
            >
              GR
            </div>
            <div style={{ display: "flex", flexDirection: "column" }}>
              <div style={{ fontSize: 31, fontWeight: 700, color: "#1F2A24" }}>{input.businessName}</div>
              {input.businessSubtitle ? (
                <div style={{ fontSize: 18, color: "#6C746E", marginTop: 6 }}>{input.businessSubtitle}</div>
              ) : null}
            </div>
          </div>
          <div
            style={{
              display: "flex",
              borderRadius: 999,
              backgroundColor: "#FFF1D8",
              color: "#935A12",
              padding: "12px 24px",
              fontSize: 19,
              fontWeight: 700,
              letterSpacing: 1,
            }}
          >
            {kindLabel}
          </div>
        </div>

        <div style={{ height: 2, backgroundColor: "#E6DED1", marginTop: 40, marginBottom: 38 }} />

        <div style={{ display: "flex", flexDirection: "column" }}>
          <div style={{ fontSize: 52, fontWeight: 700, color: "#1F2A24", lineHeight: 1.1 }}>{input.title}</div>
          {input.subtitle ? (
            <div style={{ fontSize: 23, color: "#59625C", marginTop: 14 }}>{input.subtitle}</div>
          ) : null}
          {input.meta ? (
            <div style={{ fontSize: 18, color: "#8A908B", marginTop: 12 }}>{input.meta}</div>
          ) : null}
        </div>

        <div style={{ display: "flex", flexDirection: "column", marginTop: 44, flex: 1 }}>
          <div
            style={{
              display: "flex",
              fontSize: 16,
              fontWeight: 700,
              color: "#7A817C",
              letterSpacing: 2,
              paddingBottom: 14,
              borderBottom: "2px solid #DED5C8",
            }}
          >
            <div style={{ flex: 1 }}>DETALLE</div>
            <div style={{ width: 180, textAlign: "right" }}>VALOR</div>
          </div>
          {input.items.map((item, index) => (
            <div
              key={`${item.name}-${index}`}
              style={{
                display: "flex",
                alignItems: "flex-start",
                padding: "18px 0",
                borderBottom: "1px solid #EAE2D7",
              }}
            >
              <div style={{ display: "flex", flexDirection: "column", flex: 1, paddingRight: 24 }}>
                <div style={{ fontSize: 22, fontWeight: 600, color: "#26352D" }}>{item.name}</div>
                {item.detail ? (
                  <div style={{ fontSize: 16, color: "#858C87", marginTop: 4 }}>{item.detail}</div>
                ) : null}
              </div>
              <div style={{ width: 180, textAlign: "right", fontSize: 21, fontWeight: 600, color: "#26352D" }}>
                {item.amount}
              </div>
            </div>
          ))}
        </div>

        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "flex-end",
            marginTop: 34,
            paddingTop: 26,
            borderTop: "4px solid #0F5C4A",
          }}
        >
          <div style={{ display: "flex", flexDirection: "column", maxWidth: 480 }}>
            <div style={{ fontSize: 20, fontWeight: 700, color: "#59625C" }}>{input.totalLabel}</div>
            {input.footer ? (
              <div style={{ fontSize: 17, color: "#858C87", marginTop: 10, lineHeight: 1.45 }}>{input.footer}</div>
            ) : null}
          </div>
          <div style={{ fontSize: 62, fontWeight: 700, color: "#0F5C4A", lineHeight: 1 }}>{input.totalValue}</div>
        </div>

        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            marginTop: 36,
            paddingTop: 18,
            borderTop: "1px solid #E6DED1",
            fontSize: 16,
            color: "#9A9F9B",
          }}
        >
          <div>Generado con ConcentradosGR</div>
          <div>WhatsApp vinculado</div>
        </div>
      </div>
    ),
    {
      width: 900,
      height: 1200,
      headers: { "Cache-Control": "no-store" },
    },
  );
}
