import { describe, expect, it } from "vitest";
import { contactIdFor, normalizePhoneE164, tryNormalizePhoneE164, whatsappDigits } from "./phone";

describe("WhatsApp phone normalization", () => {
  it("adds the default country code to a local Colombian mobile number", () => {
    expect(normalizePhoneE164("300 123 4567")).toBe("+573001234567");
    expect(normalizePhoneE164("+57 300-123-4567")).toBe("+573001234567");
    expect(normalizePhoneE164("0057 300 123 4567")).toBe("+573001234567");
  });

  it("accepts a different default country and already-international numbers", () => {
    expect(normalizePhoneE164("55 1234 5678", "52")).toBe("+525512345678");
    expect(normalizePhoneE164("+1 415 555 2671")).toBe("+14155552671");
  });

  it("rejects empty, short, alphabetic and country-code-less-leading-zero numbers", () => {
    expect(tryNormalizePhoneE164("")).toBeNull();
    expect(tryNormalizePhoneE164("123")).toBeNull();
    expect(tryNormalizePhoneE164("300ABC4567")).toBeNull();
    expect(tryNormalizePhoneE164("+03001234567")).toBeNull();
  });

  it("builds deterministic contact ids and strips the plus for digiting", () => {
    expect(whatsappDigits("+573001234567")).toBe("573001234567");
    expect(contactIdFor("+573001234567", "customer")).toBe("contact_customer_573001234567");
    expect(contactIdFor("+573001234567", "supplier")).toBe("contact_supplier_573001234567");
  });
});
