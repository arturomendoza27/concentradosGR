export interface OcrExtractionItem {
  description: string;
  quantity: number | null;
  unit: string | null;
  unitPriceCents: number | null;
  lineTotalCents: number | null;
}

export interface OcrExtraction {
  supplierName: string | null;
  invoiceNumber: string | null;
  /** yyyy-mm-dd */
  invoiceDate: string | null;
  /** yyyy-mm-dd */
  dueDate: string | null;
  totalCents: number | null;
  items: OcrExtractionItem[];
}
