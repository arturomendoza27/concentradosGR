import { describe, expect, it } from "vitest";
import {
  safeEqualString,
  signMetaWebhookBody,
  verifyMetaWebhookSignature,
} from "./signature";

const SECRET = "meta-app-secret-for-tests";
const BODY = JSON.stringify({
  object: "whatsapp_business_account",
  entry: [{ id: "waba", changes: [] }],
});

describe("Meta webhook signatures", () => {
  it("accepts a valid X-Hub-Signature-256 header", () => {
    const header = signMetaWebhookBody(BODY, SECRET);
    expect(header).toMatch(/^sha256=[0-9a-f]{64}$/);
    expect(verifyMetaWebhookSignature(BODY, SECRET, header)).toBe(true);
  });

  it("rejects another secret, tampered body, or malformed header", () => {
    const header = signMetaWebhookBody(BODY, SECRET);
    expect(verifyMetaWebhookSignature(BODY, "other-secret", header)).toBe(false);
    expect(verifyMetaWebhookSignature(`${BODY} `, SECRET, header)).toBe(false);
    expect(verifyMetaWebhookSignature(BODY, SECRET, "sha256=not-hex")).toBe(false);
    expect(verifyMetaWebhookSignature(BODY, SECRET, "sha1=abc")).toBe(false);
  });

  it("compares strings without exposing a length-dependent implementation", () => {
    expect(safeEqualString("abc", "abc")).toBe(true);
    expect(safeEqualString("abc", "abd")).toBe(false);
    expect(safeEqualString("abc", "abcd")).toBe(false);
  });
});
