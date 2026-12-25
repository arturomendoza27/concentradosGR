export type WhatsAppServerProvider = "baileys" | "meta";

export class WhatsAppServerError extends Error {
  readonly statusCode: number;
  readonly code: string;
  provider?: WhatsAppServerProvider;

  constructor(
    statusCode: number,
    code: string,
    message: string,
    provider?: WhatsAppServerProvider,
  ) {
    super(message);
    this.name = "WhatsAppServerError";
    this.statusCode = statusCode;
    this.code = code;
    this.provider = provider;
  }
}

export interface MetaGraphErrorDetails {
  graphCode?: number;
  graphSubcode?: number;
  graphType?: string;
  fbtraceId?: string;
  errorUserMessage?: string;
  details?: unknown;
}

export class MetaGraphError extends WhatsAppServerError {
  readonly graphCode?: number;
  readonly graphSubcode?: number;
  readonly graphType?: string;
  readonly fbtraceId?: string;
  readonly errorUserMessage?: string;
  readonly details?: unknown;

  constructor(
    statusCode: number,
    code: string,
    message: string,
    details: MetaGraphErrorDetails = {},
  ) {
    super(statusCode, code, message);
    this.name = "MetaGraphError";
    this.graphCode = details.graphCode;
    this.graphSubcode = details.graphSubcode;
    this.graphType = details.graphType;
    this.fbtraceId = details.fbtraceId;
    this.errorUserMessage = details.errorUserMessage;
    this.details = details.details;
  }
}

export function isMetaGraphAuthError(error: unknown): boolean {
  return (
    error instanceof MetaGraphError &&
    (error.statusCode === 401 || error.graphCode === 190 || error.graphSubcode === 467)
  );
}

export function isMetaTemplateApprovalError(error: unknown): boolean {
  return (
    error instanceof MetaGraphError &&
    (error.graphCode === 132001 ||
      error.graphCode === 132000 ||
      error.graphCode === 132005 ||
      error.graphSubcode === 2494280)
  );
}
