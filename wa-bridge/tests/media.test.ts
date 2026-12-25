import assert from "node:assert/strict";
import test from "node:test";
import { decodeBase64Media } from "../src/utils/media.js";

test("decodes a data URL and keeps its mime type", () => {
  const decoded = decodeBase64Media("data:image/png;base64,iVBORw0KGgo=", 1024);
  assert.equal(decoded.mimeType, "image/png");
  assert.equal(decoded.buffer.subarray(0, 4).toString("hex"), "89504e47");
});

test("decodes raw base64 and enforces the byte cap", () => {
  const decoded = decodeBase64Media(Buffer.from("hello").toString("base64"), 1024);
  assert.equal(decoded.buffer.toString(), "hello");
  assert.throws(() => decodeBase64Media(Buffer.alloc(2048).toString("base64"), 1024), /máximo permitido/);
});

test("rejects empty media", () => {
  assert.throws(() => decodeBase64Media("", 1024));
});
