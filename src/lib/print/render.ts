"use client";

import QRCode from "qrcode";
import { formatDate, formatDateTime, formatMoney, formatQty, waPhone } from "@/lib/format";
import { PAYMENT_LABELS } from "@/lib/domain/labels";
import type {
  BusinessSettings,
  PaymentMethod,
  PurchaseOrder,
  PurchaseOrderItem,
  Sale,
  SaleItem,
  SalePayment,
  Supplier,
} from "@/lib/domain/types";

export interface RenderedImage {
  blob: Blob;
  dataUrl: string;
  filename: string;
}

const C = {
  forest: "#0F5C4A",
  forestDeep: "#0B3A30",
  forestDark: "#082920",
  amber: "#EFA935",
  amberSoft: "#F8C65F",
  amberPale: "#FFF3D9",
  cream: "#F7F4EC",
  ink: "#16251F",
  muted: "#65706A",
  mutedLight: "#98A29C",
  line: "#EAE4D8",
  white: "#FFFFFF",
  soft: "#FBF9F4",
  danger: "#BE3B2B",
};

type Ctx = CanvasRenderingContext2D;

function sansFamily(): string {
  if (typeof window === "undefined") return '"Segoe UI", Arial, sans-serif';
  return getComputedStyle(document.body).fontFamily || '"Segoe UI", Arial, sans-serif';
}

const displayFamily = 'Fraunces, Georgia, "Times New Roman", serif';
const displayStack = `${displayFamily}`;

function setFont(ctx: Ctx, size: number, weight: number | string = 500, family: "sans" | "display" = "sans"): void {
  ctx.font = `${weight} ${size}px ${family === "display" ? displayStack : sansFamily()}`;
}

function fitFont(
  ctx: Ctx,
  text: string,
  maxWidth: number,
  maxSize: number,
  minSize: number,
  weight: number | string = 600,
  family: "sans" | "display" = "sans",
): number {
  let size = maxSize;
  while (size > minSize) {
    setFont(ctx, size, weight, family);
    if (ctx.measureText(text).width <= maxWidth) break;
    size -= 1;
  }
  return size;
}

function roundRectPath(ctx: Ctx, x: number, y: number, w: number, h: number, r: number): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function fillRoundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number, fill: string | CanvasGradient): void {
  roundRectPath(ctx, x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
}

function strokeRoundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number, stroke: string, lineWidth = 1): void {
  roundRectPath(ctx, x, y, w, h, r);
  ctx.strokeStyle = stroke;
  ctx.lineWidth = lineWidth;
  ctx.stroke();
}

function wrapLines(ctx: Ctx, value: string, maxWidth: number): string[] {
  const paragraphs = String(value).split(/\n/);
  const lines: string[] = [];
  for (const paragraph of paragraphs) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push("");
      continue;
    }
    let current = words[0];
    for (let i = 1; i < words.length; i += 1) {
      const candidate = `${current} ${words[i]}`;
      if (ctx.measureText(candidate).width <= maxWidth) {
        current = candidate;
      } else {
        lines.push(current);
        current = words[i];
      }
    }
    lines.push(current);
  }
  return lines;
}

async function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = src;
  });
}

async function makeQr(value: string): Promise<{ dataUrl: string; image: HTMLImageElement | null } | null> {
  try {
    const dataUrl = await QRCode.toDataURL(value, {
      errorCorrectionLevel: "M",
      margin: 1,
      width: 360,
      color: { dark: C.forest, light: C.white },
    });
    return { dataUrl, image: await loadImage(dataUrl) };
  } catch {
    return null;
  }
}

async function canvasToImage(canvas: HTMLCanvasElement, filename: string): Promise<RenderedImage> {
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((result) => {
      if (result) resolve(result);
      else reject(new Error("No se pudo generar la imagen."));
    }, "image/png");
  });
  return { blob, dataUrl: canvas.toDataURL("image/png"), filename };
}

function drawBrand(ctx: Ctx, x: number, y: number, size: number, logo: HTMLImageElement | null, light = true): void {
  if (logo) {
    ctx.save();
    fillRoundRect(ctx, x, y, size, size, size * 0.26, C.white);
    ctx.clip();
    const padding = size * 0.1;
    const maxW = size - padding * 2;
    const maxH = size - padding * 2;
    const ratio = Math.min(maxW / logo.width, maxH / logo.height);
    const w = logo.width * ratio;
    const h = logo.height * ratio;
    ctx.drawImage(logo, x + (size - w) / 2, y + (size - h) / 2, w, h);
    ctx.restore();
    return;
  }
  ctx.save();
  const gradient = ctx.createLinearGradient(x, y, x + size, y + size);
  gradient.addColorStop(0, C.amber);
  gradient.addColorStop(1, C.amberSoft);
  fillRoundRect(ctx, x, y, size, size, size * 0.26, gradient);
  // Abstract grain mark.
  ctx.strokeStyle = C.forestDeep;
  ctx.lineWidth = Math.max(2.5, size * 0.055);
  ctx.lineCap = "round";
  const cx = x + size / 2;
  const cy = y + size / 2;
  ctx.beginPath();
  ctx.moveTo(cx, y + size * 0.24);
  ctx.lineTo(cx, y + size * 0.78);
  for (const side of [-1, 1]) {
    for (let i = 0; i < 3; i += 1) {
      ctx.beginPath();
      ctx.ellipse(
        cx + side * size * 0.16,
        cy - size * 0.1 + i * size * 0.16,
        size * 0.11,
        size * 0.055,
        side * 0.75,
        0,
        Math.PI * 2,
      );
      ctx.stroke();
    }
  }
  void light;
  ctx.restore();
}

function drawHeaderBackground(ctx: Ctx, width: number, height: number): void {
  const gradient = ctx.createLinearGradient(0, 0, width, height);
  gradient.addColorStop(0, C.forestDeep);
  gradient.addColorStop(0.65, C.forest);
  gradient.addColorStop(1, "#14674F");
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, width, height);
  ctx.save();
  ctx.globalAlpha = 0.08;
  ctx.fillStyle = C.white;
  ctx.beginPath();
  ctx.arc(width * 0.87, height * 0.08, height * 0.85, 0, Math.PI * 2);
  ctx.fill();
  ctx.globalAlpha = 0.16;
  ctx.strokeStyle = C.amber;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(width * 0.93, height * 0.9, height * 0.62, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
  ctx.fillStyle = C.amber;
  ctx.fillRect(0, height - 6, width, 6);
}

function pageBackground(ctx: Ctx, width: number, height: number): void {
  ctx.fillStyle = C.cream;
  ctx.fillRect(0, 0, width, height);
  ctx.save();
  ctx.globalAlpha = 0.5;
  ctx.fillStyle = C.amberPale;
  ctx.beginPath();
  ctx.arc(width * 0.88, height * 0.08, 190, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "rgba(15, 92, 74, 0.045)";
  ctx.beginPath();
  ctx.arc(width * 0.06, height * 0.32, 240, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawText(
  ctx: Ctx,
  value: string,
  x: number,
  y: number,
  options: {
    size?: number;
    weight?: number | string;
    color?: string;
    family?: "sans" | "display";
    align?: CanvasTextAlign;
    maxWidth?: number;
  } = {},
): void {
  const { size = 18, weight = 500, color = C.ink, family = "sans", align = "left", maxWidth } = options;
  setFont(ctx, size, weight, family);
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = "top";
  if (maxWidth) ctx.fillText(value, x, y, maxWidth);
  else ctx.fillText(value, x, y);
}

function unitLabel(unit: string): string {
  if (unit === "kg") return "kg";
  if (unit === "lb") return "lb";
  return unit || "unidad";
}

// ---------------------------------------------------------------------------
// Purchase order image (factura elegante para compartir por WhatsApp)
// ---------------------------------------------------------------------------

export interface OrderImageInput {
  order: PurchaseOrder;
  items: PurchaseOrderItem[];
  supplier: Supplier;
  business: BusinessSettings;
  productUnits?: Record<string, string>;
}

export function orderShareText(input: OrderImageInput): string {
  const { order, supplier, business } = input;
  const greeting = supplier.contactName ? `Hola ${supplier.contactName}` : `Hola ${supplier.name}`;
  return `${greeting}, te comparto el pedido ${order.number} de ${business.name}. Total estimado: ${formatMoney(order.totalCents, { currency: business.currency })}. Quedo atento a la confirmación y al peso real de entrega.`;
}

export async function renderOrderImage(input: OrderImageInput): Promise<RenderedImage> {
  const { order, items, supplier, business, productUnits = {} } = input;
  const W = 1080;
  const M = 56;
  const headerH = 252;
  const cardTop = 214;
  const cardX = M;
  const cardW = W - M * 2;
  const contentX = cardX + 40;
  const contentW = cardW - 80;

  if (typeof document !== "undefined" && document.fonts?.ready) await document.fonts.ready;
  const measuring = document.createElement("canvas").getContext("2d");
  if (!measuring) throw new Error("El navegador no permite dibujar la imagen.");

  const logo = business.logoDataUrl ? await loadImage(business.logoDataUrl) : null;
  const qrText = supplier.phone
    ? `${orderShareText(input)}`
    : `Pedido ${order.number} · ${business.name}`;
  const qrLink = supplier.phone
    ? `https://wa.me/${waPhone(supplier.phone)}?text=${encodeURIComponent(qrText)}`
    : `https://wa.me/?text=${encodeURIComponent(qrText)}`;
  const qr = await makeQr(qrLink);

  // Measure supplier block.
  setFont(measuring, 25, 700);
  const supplierNameLines = wrapLines(measuring, supplier.name, 470);
  const contact = supplier.contactName ? `Contacto: ${supplier.contactName}` : "";
  const supplierPhone = supplier.phone ? `WhatsApp: ${supplier.phone}` : "";
  const supplierLines = [contact, supplierPhone].filter(Boolean);
  const supplierBlockH = 28 + supplierNameLines.length * 32 + supplierLines.length * 25 + 8;

  // Prepare rows.
  const columns = { index: 34, description: 376, quantity: 200, unit: 148, subtotal: 130 };
  setFont(measuring, 23, 600);
  const itemLayouts = items.map((item) => {
    const unit = unitLabel(productUnits[item.productId] ?? "kg");
    const nameLines = wrapLines(measuring, item.productName, columns.description - 18);
    const presentation = item.sackPresentationName ?? (item.bulkBase > 0 ? "Granel" : "");
    const qtyLines: string[] = [];
    if (item.sacks > 0) qtyLines.push(`${item.sacks} bulto${item.sacks === 1 ? "" : "s"}`);
    if (item.sacks > 0 && item.sackFactor) {
      qtyLines.push(`${formatQty(item.sacks * item.sackFactor)} ${unit}`);
    }
    if (item.bulkBase > 0) qtyLines.push(`${formatQty(item.bulkBase)} ${unit} granel`);
    if (qtyLines.length === 0) qtyLines.push("—");
    const lines = Math.max(nameLines.length + (presentation ? 1 : 0), qtyLines.length, 2);
    return {
      item,
      unit,
      nameLines,
      presentation,
      qtyLines,
      height: lines * 27 + 28,
    };
  });

  setFont(measuring, 17, 500);
  const defaultNote =
    "Pedido sujeto a confirmación de disponibilidad y al peso real de cada bulto en la entrega.";
  const noteLines = wrapLines(measuring, order.notes?.trim() || defaultNote, contentW - 430);
  const notesHeight = 20 + 17 + noteLines.length * 24;
  const totalsH = 112;
  const notesRowH = Math.max(totalsH, notesHeight);
  const rowsH = itemLayouts.reduce((sum, layout) => sum + layout.height, 0);
  const tableHeaderH = 48;
  const qrBlockH = qr ? 158 : 30;

  let cursor = cardTop + 36;
  cursor += supplierBlockH + 22;
  cursor += tableHeaderH + rowsH + 18;
  cursor += notesRowH + 26;
  cursor += qrBlockH + 26;
  const cardH = cursor - cardTop;
  const totalH = Math.ceil(cardTop + cardH + 76);

  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = totalH;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("El navegador no permite dibujar la imagen.");

  pageBackground(ctx, W, totalH);
  drawHeaderBackground(ctx, W, headerH);

  // Header.
  drawBrand(ctx, M, 48, 86, logo);
  const nameSize = fitFont(ctx, business.name, 560, 37, 25, 600, "display");
  drawText(ctx, business.name, M + 106, 58, { size: nameSize, weight: 600, family: "display", color: C.white });
  drawText(ctx, business.slogan || "Tienda agropecuaria", M + 106, 104, { size: 17, color: "rgba(255,255,255,0.65)" });
  const contactLine = [business.phone, business.city].filter(Boolean).join(" · ");
  drawText(ctx, contactLine, M + 106, 131, { size: 15, color: "rgba(255,255,255,0.48)" });

  drawText(ctx, "PEDIDO DE COMPRA", W - M, 64, { size: 16, weight: 700, color: C.amberSoft, align: "right" });
  drawText(ctx, order.number, W - M, 91, { size: 42, weight: 600, family: "display", color: C.white, align: "right" });
  drawText(ctx, `Emitido el ${formatDate(order.createdAt)}`, W - M, 146, {
    size: 16,
    color: "rgba(255,255,255,0.62)",
    align: "right",
  });

  // White content card overlapping the hero.
  ctx.save();
  ctx.shadowColor = "rgba(11, 58, 48, 0.18)";
  ctx.shadowBlur = 45;
  ctx.shadowOffsetY = 20;
  fillRoundRect(ctx, cardX, cardTop, cardW, cardH, 34, C.white);
  ctx.restore();

  // Supplier block.
  let y = cardTop + 36;
  drawText(ctx, "PROVEEDOR", contentX, y, { size: 13, weight: 700, color: C.forest, family: "sans" });
  let sy = y + 24;
  for (const line of supplierNameLines) {
    drawText(ctx, line, contentX, sy, { size: 25, weight: 700, color: C.ink });
    sy += 32;
  }
  for (const line of supplierLines) {
    drawText(ctx, line, contentX, sy, { size: 16, color: C.muted });
    sy += 25;
  }

  const detailX = contentX + contentW - 312;
  drawText(ctx, "ENTREGA ESTIMADA", detailX, y, { size: 12, weight: 700, color: C.mutedLight });
  drawText(ctx, order.expectedDate ? formatDate(order.expectedDate) : "Por confirmar", detailX, y + 19, {
    size: 18,
    weight: 600,
    color: C.ink,
  });
  drawText(ctx, "ELABORADO POR", detailX, y + 54, { size: 12, weight: 700, color: C.mutedLight });
  drawText(ctx, order.createdByName, detailX, y + 73, { size: 18, weight: 600, color: C.ink });

  y += supplierBlockH + 22;

  // Table header.
  fillRoundRect(ctx, contentX, y, contentW, tableHeaderH, 14, C.amberPale);
  const headerY = y + 16;
  let colX = contentX;
  drawText(ctx, "#", colX + 12, headerY, { size: 12, weight: 700, color: C.forest });
  colX += columns.index;
  drawText(ctx, "PRODUCTO", colX + 8, headerY, { size: 12, weight: 700, color: C.forest });
  colX += columns.description;
  drawText(ctx, "CANTIDAD", colX + 6, headerY, { size: 12, weight: 700, color: C.forest });
  colX += columns.quantity;
  drawText(ctx, "COSTO / UNIDAD", colX + 6, headerY, { size: 12, weight: 700, color: C.forest, align: "right" });
  colX += columns.unit;
  drawText(ctx, "SUBTOTAL", colX + columns.subtotal - 10, headerY, { size: 12, weight: 700, color: C.forest, align: "right" });
  y += tableHeaderH;

  // Rows.
  itemLayouts.forEach((layout, index) => {
    if (index % 2 === 1) {
      ctx.fillStyle = C.soft;
      ctx.fillRect(contentX, y, contentW, layout.height);
    }
    const top = y + 14;
    let x = contentX;
    drawText(ctx, String(index + 1).padStart(2, "0"), x + 12, top, { size: 16, weight: 600, color: C.mutedLight });
    x += columns.index;
    setFont(ctx, 23, 600);
    const nameColor = C.ink;
    let lineY = top;
    for (const line of layout.nameLines) {
      drawText(ctx, line, x + 8, lineY, { size: 23, weight: 600, color: nameColor, maxWidth: columns.description - 18 });
      lineY += 27;
    }
    if (layout.presentation) {
      drawText(ctx, layout.presentation, x + 8, lineY, { size: 14, weight: 500, color: C.muted });
    }
    x += columns.description;
    layout.qtyLines.forEach((line, lineIndex) => {
      drawText(ctx, line, x + 6, top + lineIndex * 27, { size: 17, weight: lineIndex === 0 ? 600 : 500, color: lineIndex === 0 ? C.ink : C.muted });
    });
    x += columns.quantity;
    drawText(ctx, formatMoney(layout.item.unitCostBaseCents, { currency: business.currency, decimals: 2 }), x + columns.unit - 6, top, {
      size: 18,
      weight: 600,
      color: C.ink,
      align: "right",
    });
    drawText(ctx, `/ ${layout.unit}`, x + columns.unit - 6, top + 24, { size: 13, color: C.mutedLight, align: "right" });
    x += columns.unit;
    drawText(ctx, formatMoney(layout.item.totalCents, { currency: business.currency }), x + columns.subtotal - 10, top, {
      size: 20,
      weight: 700,
      color: C.forest,
      align: "right",
    });
    ctx.fillStyle = C.line;
    ctx.fillRect(contentX, y + layout.height - 1, contentW, 1);
    y += layout.height;
  });

  y += 18;

  // Notes + total panel.
  const notesTop = y;
  drawText(ctx, "NOTAS", contentX, notesTop, { size: 12, weight: 700, color: C.mutedLight });
  setFont(ctx, 16, 500);
  noteLines.slice(0, 5).forEach((line, index) => {
    drawText(ctx, line, contentX, notesTop + 22 + index * 23, { size: 16, color: C.muted, maxWidth: contentW - 430 });
  });

  const totalX = contentX + contentW - 390;
  const totalY = y;
  fillRoundRect(ctx, totalX, totalY, 390, totalsH, 24, C.forest);
  drawText(ctx, "TOTAL ESTIMADO", totalX + 26, totalY + 23, { size: 12, weight: 700, color: C.amberSoft });
  drawText(ctx, formatMoney(order.totalCents, { currency: business.currency }), totalX + 26, totalY + 48, {
    size: 36,
    weight: 600,
    family: "display",
    color: C.white,
    maxWidth: 338,
  });
  y += notesRowH + 26;

  // QR / contact block.
  if (qr?.image) {
    const qrSize = 132;
    const qrX = contentX + contentW - qrSize;
    ctx.drawImage(qr.image, qrX, y, qrSize, qrSize);
    drawText(ctx, "Pedir por WhatsApp", qrX + qrSize / 2, y + qrSize + 7, {
      size: 12,
      weight: 600,
      color: C.mutedLight,
      align: "center",
    });
  }
  drawText(ctx, "Gracias por tu preferencia.", contentX, y + 5, {
    size: 25,
    weight: 600,
    family: "display",
    color: C.forest,
  });
  drawText(ctx, `${business.name} · ${business.whatsapp}`, contentX, y + 42, {
    size: 15,
    color: C.muted,
    maxWidth: contentW - 190,
  });
  drawText(ctx, `${business.address} · ${business.city}`, contentX, y + 66, {
    size: 14,
    color: C.mutedLight,
    maxWidth: contentW - 190,
  });
  y += qrBlockH;

  // Page footer.
  drawText(ctx, `${business.name} · ${business.taxId} · Documento generado el ${formatDateTime(new Date())}`, W / 2, cardTop + cardH + 32, {
    size: 14,
    color: C.mutedLight,
    align: "center",
  });
  drawText(ctx, "ConcentradosGR · Inventario, bultos y granel", W / 2, cardTop + cardH + 52, {
    size: 13,
    color: "#B5BDB8",
    align: "center",
  });

  return canvasToImage(canvas, `Pedido-${order.number}.png`);
}

// ---------------------------------------------------------------------------
// POS ticket image
// ---------------------------------------------------------------------------

export interface TicketImageInput {
  sale: Sale;
  items: SaleItem[];
  payments: SalePayment[];
  business: BusinessSettings;
}

export function ticketShareText(input: TicketImageInput): string {
  const { sale, business } = input;
  const greeting = sale.customerName ? `Hola ${sale.customerName}` : "Hola";
  return `${greeting}, gracias por tu compra en ${business.name}. Tu comprobante es ${sale.number} por ${formatMoney(sale.totalCents, { currency: business.currency })}. Cualquier novedad, escríbenos.`;
}

export async function renderTicketImage(input: TicketImageInput): Promise<RenderedImage> {
  const { sale, items, payments, business } = input;
  const W = 900;
  const M = 44;
  const headerH = 222;
  const cardTop = 184;
  const cardX = M;
  const cardW = W - M * 2;
  const contentX = cardX + 36;
  const contentW = cardW - 72;

  if (typeof document !== "undefined" && document.fonts?.ready) await document.fonts.ready;
  const measuring = document.createElement("canvas").getContext("2d");
  if (!measuring) throw new Error("El navegador no permite dibujar la imagen.");

  const logo = business.logoDataUrl ? await loadImage(business.logoDataUrl) : null;
  const qrLink = business.whatsapp
    ? `https://wa.me/${waPhone(business.whatsapp)}?text=${encodeURIComponent(`Hola, escribo por mi compra ${sale.number} en ${business.name}.`)}`
    : `https://wa.me/?text=${encodeURIComponent(`Hola, escribo por mi compra ${sale.number} en ${business.name}.`)}`;
  const qr = await makeQr(qrLink);

  setFont(measuring, 22, 600);
  const itemLayouts = items.map((item) => {
    const nameLines = wrapLines(measuring, item.productName, contentW - 170);
    return {
      item,
      nameLines,
      height: nameLines.length * 27 + 2 * 21 + 16,
    };
  });

  const customerBlockH = sale.customerName ? 66 : 18;
  const itemsH = itemLayouts.reduce((sum, layout) => sum + layout.height, 0);
  const paymentsList = payments.filter((payment) => payment.amountCents > 0);
  const paymentsH = paymentsList.length * 27 + 16;
  const qrH = qr?.image ? 114 : 0;
  const infoH = customerBlockH + 18 + itemsH + 22 + 118 + paymentsH + 20;
  const cardH = infoH + (sale.notes ? 52 : 0) + (qrH ? qrH + 50 : 20) + 42;
  const totalH = Math.ceil(cardTop + cardH + 68);

  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = totalH;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("El navegador no permite dibujar la imagen.");

  pageBackground(ctx, W, totalH);
  drawHeaderBackground(ctx, W, headerH);
  drawBrand(ctx, M, 42, 76, logo);
  const nameSize = fitFont(ctx, business.name, 380, 31, 22, 600, "display");
  drawText(ctx, business.name, M + 92, 48, { size: nameSize, weight: 600, family: "display", color: C.white });
  drawText(ctx, business.slogan || "Tienda agropecuaria", M + 92, 88, { size: 14, color: "rgba(255,255,255,0.6)" });
  drawText(ctx, [business.phone, business.whatsapp].filter(Boolean).join(" · "), M + 92, 111, {
    size: 13,
    color: "rgba(255,255,255,0.45)",
  });
  drawText(ctx, "COMPROBANTE", W - M, 50, { size: 14, weight: 700, color: C.amberSoft, align: "right" });
  drawText(ctx, sale.number, W - M, 72, { size: 34, weight: 600, family: "display", color: C.white, align: "right" });
  drawText(ctx, formatDateTime(sale.createdAt), W - M, 118, { size: 13, color: "rgba(255,255,255,0.55)", align: "right" });

  ctx.save();
  ctx.shadowColor = "rgba(11, 58, 48, 0.16)";
  ctx.shadowBlur = 38;
  ctx.shadowOffsetY = 16;
  fillRoundRect(ctx, cardX, cardTop, cardW, cardH, 30, C.white);
  ctx.restore();

  let y = cardTop + 34;
  drawText(ctx, "Detalle de venta", contentX, y, { size: 26, weight: 600, family: "display", color: C.ink });
  y += 38;

  if (sale.customerName) {
    drawText(ctx, "CLIENTE", contentX, y, { size: 11, weight: 700, color: C.mutedLight });
    drawText(ctx, sale.customerName, contentX, y + 16, { size: 18, weight: 600, color: C.ink, maxWidth: contentW - 160 });
    if (sale.customerPhone) {
      drawText(ctx, sale.customerPhone, contentX + contentW, y + 17, { size: 14, color: C.muted, align: "right" });
    }
    y += 54;
  } else {
    y += 2;
  }

  itemLayouts.forEach((layout) => {
    const item = layout.item;
    const top = y;
    setFont(ctx, 21, 600);
    let nameY = top;
    for (const line of layout.nameLines) {
      drawText(ctx, line, contentX, nameY, { size: 21, weight: 600, color: C.ink, maxWidth: contentW - 170 });
      nameY += 27;
    }
    drawText(ctx, item.presentationName, contentX, nameY, { size: 13, color: C.muted });
    nameY += 20;
    drawText(
      ctx,
      `${formatQty(item.quantity, 3)} × ${formatMoney(item.unitPriceCents, { currency: business.currency })}`,
      contentX,
      nameY,
      { size: 13, color: C.mutedLight },
    );
    drawText(ctx, formatMoney(item.netCents, { currency: business.currency }), contentX + contentW, top, {
      size: 20,
      weight: 700,
      color: C.forest,
      align: "right",
    });
    if (item.discountCents > 0) {
      drawText(ctx, `Dto. ${formatMoney(item.discountCents, { currency: business.currency })}`, contentX + contentW, top + 25, {
        size: 12,
        color: C.danger,
        align: "right",
      });
    }
    ctx.fillStyle = C.line;
    ctx.fillRect(contentX, y + layout.height - 1, contentW, 1);
    y += layout.height;
  });

  y += 18;
  const totalX = contentX + contentW - 300;
  drawText(ctx, "Subtotal", totalX, y, { size: 16, color: C.muted });
  drawText(ctx, formatMoney(sale.subtotalCents, { currency: business.currency }), contentX + contentW, y, {
    size: 16,
    weight: 600,
    color: C.ink,
    align: "right",
  });
  y += 26;
  if (sale.discountCents > 0) {
    drawText(ctx, "Descuento", totalX, y, { size: 16, color: C.muted });
    drawText(ctx, `− ${formatMoney(sale.discountCents, { currency: business.currency })}`, contentX + contentW, y, {
      size: 16,
      weight: 600,
      color: C.danger,
      align: "right",
    });
    y += 26;
  }
  fillRoundRect(ctx, contentX, y + 8, contentW, 78, 20, C.forest);
  drawText(ctx, "TOTAL PAGADO", contentX + 22, y + 24, { size: 11, weight: 700, color: C.amberSoft });
  drawText(ctx, formatMoney(sale.totalCents, { currency: business.currency }), contentX + contentW - 22, y + 22, {
    size: 32,
    weight: 600,
    family: "display",
    color: C.white,
    align: "right",
  });
  y += 106;

  paymentsList.forEach((payment) => {
    const label = PAYMENT_LABELS[payment.method as PaymentMethod] ?? payment.method;
    drawText(ctx, label, contentX, y, { size: 15, color: C.muted });
    drawText(ctx, formatMoney(payment.amountCents, { currency: business.currency }), contentX + contentW, y, {
      size: 15,
      weight: 600,
      color: C.ink,
      align: "right",
    });
    y += 27;
  });
  if (sale.changeCents > 0) {
    drawText(ctx, "Cambio", contentX, y, { size: 15, color: C.muted });
    drawText(ctx, formatMoney(sale.changeCents, { currency: business.currency }), contentX + contentW, y, {
      size: 15,
      weight: 600,
      color: C.ink,
      align: "right",
    });
    y += 27;
  }
  if (sale.creditCents > 0) {
    drawText(ctx, "Saldo a crédito", contentX, y, { size: 15, color: C.danger });
    drawText(ctx, formatMoney(sale.creditCents, { currency: business.currency }), contentX + contentW, y, {
      size: 15,
      weight: 700,
      color: C.danger,
      align: "right",
    });
    y += 27;
  }
  y += 8;

  if (sale.notes) {
    ctx.fillStyle = C.soft;
    fillRoundRect(ctx, contentX, y, contentW, 46, 12, C.soft);
    setFont(ctx, 13, 500);
    drawText(ctx, sale.notes, contentX + 14, y + 14, { size: 13, color: C.muted, maxWidth: contentW - 28 });
    y += 58;
  }

  if (qr?.image) {
    ctx.fillStyle = C.line;
    ctx.fillRect(contentX, y, contentW, 1);
    y += 18;
    ctx.drawImage(qr.image, contentX, y, 102, 102);
    drawText(ctx, "Escríbenos por WhatsApp", contentX + 118, y + 6, {
      size: 18,
      weight: 600,
      family: "display",
      color: C.forest,
    });
    drawText(ctx, business.ticketFooter, contentX + 118, y + 38, {
      size: 14,
      color: C.muted,
      maxWidth: contentW - 130,
    });
    drawText(ctx, business.whatsapp, contentX + 118, y + 66, { size: 13, weight: 600, color: C.mutedLight, maxWidth: contentW - 130 });
    y += 114;
  } else {
    drawText(ctx, business.ticketFooter, contentX, y + 8, {
      size: 15,
      color: C.muted,
      align: "center",
      maxWidth: contentW,
    });
    y += 28;
  }

  drawText(ctx, `${business.name} · ${business.taxId}`, W / 2, cardTop + cardH + 28, {
    size: 13,
    color: C.mutedLight,
    align: "center",
  });
  drawText(ctx, "Generado con ConcentradosGR · Sistema offline-first", W / 2, cardTop + cardH + 47, {
    size: 12,
    color: "#B5BDB8",
    align: "center",
  });

  return canvasToImage(canvas, `Ticket-${sale.number}.png`);
}
