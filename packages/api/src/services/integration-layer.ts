import { createHmac } from "node:crypto";
import {
  WebhookOutboundTestResultSchema,
  clientSafeWebsiteEmbedConfig,
  integrationPayloadHash,
  redactIntegrationConnection,
  type IntegrationConnectionRecord,
  type IntegrationConfig,
  type PublicIntegrationConnection,
  type WebhookOutboundTestResult,
  type WebsiteEmbedConfig,
  type ClientSafeWebsiteEmbedConfig,
} from "@omnitwin/types";

export function publicIntegrationConnection(record: IntegrationConnectionRecord): PublicIntegrationConnection {
  return redactIntegrationConnection(record);
}

export function safeEmbedConfig(record: WebsiteEmbedConfig): ClientSafeWebsiteEmbedConfig {
  return clientSafeWebsiteEmbedConfig(record);
}

export function createWebhookSignatureStub(input: {
  readonly eventType: string;
  readonly payload: IntegrationConfig;
  readonly signingSecretRef: string | null;
}): WebhookOutboundTestResult {
  const payloadHash = integrationPayloadHash(input.payload);
  const secretMaterial = input.signingSecretRef ?? "venviewer-webhook-stub-secret-reference";
  const signature = createHmac("sha256", secretMaterial)
    .update(`${input.eventType}.${payloadHash}`)
    .digest("hex");
  return WebhookOutboundTestResultSchema.parse({
    sent: false,
    status: "stubbed",
    eventType: input.eventType,
    payloadHash,
    signatureHeader: `t=0,v1=${signature},mode=stub`,
    deliveryMode: "stub_only",
    disclosure: "Webhook test was signed locally and not delivered.",
  });
}
