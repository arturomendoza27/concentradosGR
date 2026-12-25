import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { decryptSecret, encryptSecret } from "./crypto";
import { WhatsAppServerError } from "./errors";

const TEST_KEY = Buffer.alloc(32, 7).toString("base64");

describe("Meta secret encryption", () => {
  const originalKey = process.env.ENCRYPTION_KEY;

  beforeEach(() => {
    process.env.ENCRYPTION_KEY = TEST_KEY;
  });

  afterEach(() => {
    if (originalKey === undefined) delete process.env.ENCRYPTION_KEY;
    else process.env.ENCRYPTION_KEY = originalKey;
  });

  it("round-trips a secret with AES-256-GCM", () => {
    const plain = "EAAGm0PX4ZCpsBA-secret-token";
    const encrypted = encryptSecret(plain);
    expect(encrypted).toMatch(/^v1:/);
    expect(encrypted).not.toContain(plain);
    expect(decryptSecret(encrypted)).toBe(plain);
  });

  it("uses a random IV for every encryption", () => {
    const first = encryptSecret("same-value");
    const second = encryptSecret("same-value");
    expect(first).not.toBe(second);
    expect(decryptSecret(first)).toBe("same-value");
    expect(decryptSecret(second)).toBe("same-value");
  });

  it("rejects tampered ciphertext", () => {
    const encrypted = encryptSecret("secret");
    const parts = encrypted.split(":");
    parts[3] = `${parts[3]?.slice(0, -4)}AAAA`;
    expect(() => decryptSecret(parts.join(":"))).toThrow(WhatsAppServerError);
  });

  it("fails with a clear error when ENCRYPTION_KEY is missing", () => {
    delete process.env.ENCRYPTION_KEY;
    try {
      encryptSecret("secret");
      expect.unreachable("encryption should fail without a key");
    } catch (error) {
      expect(error).toBeInstanceOf(WhatsAppServerError);
      expect((error as WhatsAppServerError).code).toBe("ENCRYPTION_KEY_MISSING");
    }
  });

  it("fails when ENCRYPTION_KEY is not 32 bytes", () => {
    process.env.ENCRYPTION_KEY = "not-a-valid-key";
    try {
      encryptSecret("secret");
      expect.unreachable("encryption should fail with an invalid key");
    } catch (error) {
      expect(error).toBeInstanceOf(WhatsAppServerError);
      expect((error as WhatsAppServerError).code).toBe("ENCRYPTION_KEY_INVALID");
    }
  });
});
