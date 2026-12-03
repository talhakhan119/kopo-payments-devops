import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { InMemoryPaymentStore } from "../src/store.js";

describe("Payments API", () => {
  let server;
  let baseUrl;
  let store;

  before(async () => {
    store = new InMemoryPaymentStore();
    const config = loadConfig({
      NODE_ENV: "test",
      PORT: "3000",
      APP_SECRET: "test-secret"
    });
    const app = createApp({ store, config });
    await new Promise((resolve) => {
      server = app.listen(0, "127.0.0.1", () => {
        const { port } = server.address();
        baseUrl = `http://127.0.0.1:${port}`;
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise((resolve) => server.close(resolve));
  });

  it("GET /health returns 200 OK", async () => {
    const res = await fetch(`${baseUrl}/health`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.status, "ok");
    assert.equal(body.secretLoaded, true);
  });

  it("POST /payments creates a payment and replays the first answer for same Idempotency-Key + body", async () => {
    const payload = { amountMinor: 50000, currency: "NGN" };
    const key = "idem-test-001";

    const first = await fetch(`${baseUrl}/payments`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": key
      },
      body: JSON.stringify(payload)
    });

    assert.equal(first.status, 201);
    const firstBody = await first.json();
    assert.match(firstBody.paymentId, /^pay_/);
    assert.equal(firstBody.amountMinor, 50000);
    assert.equal(firstBody.currency, "NGN");
    assert.equal(firstBody.status, "ACCEPTED");

    const second = await fetch(`${baseUrl}/payments`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": key
      },
      body: JSON.stringify(payload)
    });

    assert.equal(second.status, 200);
    assert.equal(second.headers.get("idempotency-replayed"), "true");
    const secondBody = await second.json();
    assert.deepEqual(secondBody, firstBody);
  });

  it("POST /payments returns 409 when same Idempotency-Key is reused with a different body", async () => {
    const key = "idem-conflict-001";

    const first = await fetch(`${baseUrl}/payments`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": key
      },
      body: JSON.stringify({ amountMinor: 1000, currency: "USD" })
    });
    assert.equal(first.status, 201);

    const conflict = await fetch(`${baseUrl}/payments`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Idempotency-Key": key
      },
      body: JSON.stringify({ amountMinor: 2000, currency: "USD" })
    });
    assert.equal(conflict.status, 409);
  });

  it("POST /payments rejects missing Idempotency-Key", async () => {
    const res = await fetch(`${baseUrl}/payments`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ amountMinor: 1000, currency: "NGN" })
    });
    assert.equal(res.status, 400);
  });

  it("POST /payments rejects non-integer, zero, and negative minor amounts", async () => {
    for (const amountMinor of [10.5, 0, -100, "1000", null]) {
      const res = await fetch(`${baseUrl}/payments`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": `invalid-amt-${String(amountMinor)}`
        },
        body: JSON.stringify({ amountMinor, currency: "NGN" })
      });
      assert.equal(res.status, 400, `Expected 400 for amountMinor=${String(amountMinor)}`);
    }
  });

  it("POST /payments rejects invalid currency codes", async () => {
    for (const currency of ["ngn", "US", "NGNA", 123, ""]) {
      const res = await fetch(`${baseUrl}/payments`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": `invalid-cur-${String(currency)}`
        },
        body: JSON.stringify({ amountMinor: 100, currency })
      });
      assert.equal(res.status, 400, `Expected 400 for currency=${String(currency)}`);
    }
  });

  it("loadConfig requires APP_SECRET in staging and production", () => {
    assert.throws(() => loadConfig({ NODE_ENV: "production" }), /APP_SECRET/);
    assert.throws(() => loadConfig({ NODE_ENV: "staging" }), /APP_SECRET/);
    assert.doesNotThrow(() =>
      loadConfig({ NODE_ENV: "production", APP_SECRET: "from-secrets-manager" })
    );
  });
});
