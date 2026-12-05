import { termLabel } from "@coursewise/core";
import type { VerificationEmailParams, VerificationMailer } from "./types.ts";

/** In-memory mailer for unit and integration tests. Never use in production. */
export class MemoryVerificationMailer implements VerificationMailer {
  readonly sent: VerificationEmailParams[] = [];

  async sendVerificationToken(params: VerificationEmailParams): Promise<void> {
    this.sent.push({ ...params, term: { ...params.term } });
  }
}

export interface HttpVerificationMailerOptions {
  endpointUrl: string;
  apiKey?: string;
  fromAddress: string;
  fetch?: typeof globalThis.fetch;
}

/**
 * Minimal fetch-based transactional email adapter (compatible with Resend/Postmark/relay webhooks)
 * that sends only the one-time verification code and never logs the recipient address.
 */
export class HttpVerificationMailer implements VerificationMailer {
  private readonly endpointUrl: string;
  private readonly apiKey: string | undefined;
  private readonly fromAddress: string;
  private readonly fetchFn: typeof globalThis.fetch;

  constructor(options: HttpVerificationMailerOptions) {
    this.endpointUrl = options.endpointUrl;
    this.apiKey = options.apiKey;
    this.fromAddress = options.fromAddress;
    this.fetchFn = options.fetch ?? globalThis.fetch;
  }

  async sendVerificationToken(params: VerificationEmailParams): Promise<void> {
    const label = termLabel(params.term);
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (this.apiKey) {
      headers.Authorization = `Bearer ${this.apiKey}`;
    }

    const response = await this.fetchFn(this.endpointUrl, {
      method: "POST",
      headers,
      body: JSON.stringify({
        from: this.fromAddress,
        to: params.to,
        subject: `Coursewise verification code for ${params.courseCode} (${label})`,
        text: [
          `Your one-time Coursewise verification code for ${params.courseCode} (${label}) is:`,
          "",
          params.token,
          "",
          `This code expires in ${params.expiresInMinutes} minutes and can only be used once.`,
          "Your email address is not stored after verification. If you did not request this code, you can safely ignore this message.",
          "",
          "Coursewise is an independent, open-source project and is not affiliated with your university.",
        ].join("\n"),
      }),
    });

    if (!response.ok) {
      throw new Error(`Email relay returned HTTP ${response.status}`);
    }
  }
}
