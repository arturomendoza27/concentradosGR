import assert from "node:assert/strict";
import test from "node:test";
import { normalizePhoneE164, toWhatsAppJid } from "../src/utils/phone.js";

test("normalizes a formatted Colombian mobile number", () => {
  assert.equal(normalizePhoneE164("+57 300 123 4567"), "573001234567");
  assert.equal(normalizePhoneE164("0057-300-123-4567"), "573001234567");
});

test("accepts already-normalized digits and builds a WhatsApp JID", () => {
  assert.equal(normalizePhoneE164("573001234567"), "573001234567");
  assert.equal(toWhatsAppJid("+57 300 123 4567"), "573001234567@s.whatsapp.net");
});

test("rejects numbers without a plausible country code or with a leading zero", () => {
  assert.throws(() => normalizePhoneE164("123"));
  assert.throws(() => normalizePhoneE164("+03001234567"));
  assert.throws(() => normalizePhoneE164(""));
});
