import assert from "node:assert/strict";
import test from "node:test";
import { SlidingWindowRateLimiter } from "../src/utils/rate-limit.js";

test("limits each actor independently inside the window", () => {
  const limiter = new SlidingWindowRateLimiter(2, 60_000);
  const first = limiter.check("actor-a");
  const second = limiter.check("actor-a");
  const third = limiter.check("actor-a");
  const other = limiter.check("actor-b");

  assert.equal(first.allowed, true);
  assert.equal(second.allowed, true);
  assert.equal(third.allowed, false);
  assert.ok(third.retryAfterMs > 0);
  assert.equal(other.allowed, true);
  assert.equal(first.remaining, 1);
  assert.equal(second.remaining, 0);
});

test("allows traffic again after the window", async () => {
  const limiter = new SlidingWindowRateLimiter(1, 40);
  assert.equal(limiter.check("actor").allowed, true);
  assert.equal(limiter.check("actor").allowed, false);
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.equal(limiter.check("actor").allowed, true);
});
