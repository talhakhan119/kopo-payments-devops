import crypto from "node:crypto";
import express from "express";
import { log } from "./logger.js";

const CURRENCY_REGEX = /^[A-Z]{3}$/;
const MAX_IDEMPOTENCY_KEY_LEN = 128;

function hashPayload(amountMinor, currency) {
  return crypto
    .createHash("sha256")
    .update(JSON.stringify({ amountMinor, currency }))
    .digest("hex");
}

function validatePaymentBody(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return "Request body must be a JSON object";
  }

  const { amountMinor, currency } = body;

  if (
    typeof amountMinor !== "number" ||
    !Number.isInteger(amountMinor) ||
    !Number.isSafeInteger(amountMinor) ||
    amountMinor <= 0
  ) {
    return "amountMinor must be a positive whole integer in minor units";
  }

  if (typeof currency !== "string" || !CURRENCY_REGEX.test(currency)) {
    return "currency must be a 3-letter uppercase ISO 4217 code (e.g. NGN, USD)";
  }

  return null;
}

export function createApp({ store, config }) {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "16kb" }));

  app.get("/health", (_req, res) => {
    res.status(200).json({
      status: "ok",
      environment: config.nodeEnv,
      secretLoaded: config.hasAppSecret,
      timestamp: new Date().toISOString()
    });
  });

  app.post("/payments", async (req, res) => {
    const rawKey = req.get("Idempotency-Key");
    const idempotencyKey = typeof rawKey === "string" ? rawKey.trim() : "";

    if (!idempotencyKey || idempotencyKey.length > MAX_IDEMPOTENCY_KEY_LEN) {
      return res.status(400).json({
        error: "Missing or invalid Idempotency-Key header (1-128 characters required)"
      });
    }

    const validationError = validatePaymentBody(req.body);
    if (validationError) {
      return res.status(400).json({ error: validationError });
    }

    const { amountMinor, currency } = req.body;
    const requestHash = hashPayload(amountMinor, currency);

    const newRecord = {
      idempotencyKey,
      paymentId: `pay_${crypto.randomUUID()}`,
      amountMinor,
      currency,
      status: "ACCEPTED",
      requestHash,
      createdAt: new Date().toISOString()
    };

    try {
      const { created, record } = await store.createIfAbsent(newRecord);

      if (!record) {
        log("error", "Idempotent record lookup returned null after conflict", { idempotencyKey });
        return res.status(500).json({ error: "Internal server error" });
      }

      if (!created) {
        if (record.requestHash !== requestHash) {
          log("warn", "Idempotency key reused with different payload", { idempotencyKey });
          return res.status(409).json({
            error: "Idempotency-Key was already used with a different request payload"
          });
        }

        res.set("Idempotency-Replayed", "true");
        return res.status(200).json({
          paymentId: record.paymentId,
          amountMinor: record.amountMinor,
          currency: record.currency,
          status: record.status,
          createdAt: record.createdAt
        });
      }

      log("info", "Payment created", {
        paymentId: record.paymentId,
        amountMinor: record.amountMinor,
        currency: record.currency
      });

      return res.status(201).json({
        paymentId: record.paymentId,
        amountMinor: record.amountMinor,
        currency: record.currency,
        status: record.status,
        createdAt: record.createdAt
      });
    } catch (err) {
      log("error", "Failed to process payment", { error: err.message });
      return res.status(500).json({ error: "Internal server error" });
    }
  });

  app.use((err, _req, res, _next) => {
    if (err?.type === "entity.parse.failed") {
      return res.status(400).json({ error: "Invalid JSON payload" });
    }
    log("error", "Unhandled request error", { error: err?.message });
    return res.status(500).json({ error: "Internal server error" });
  });

  return app;
}
