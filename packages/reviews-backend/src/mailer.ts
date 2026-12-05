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
 * Minimal fetch-based transactional email adapter (compatible with Resend or a translating relay
 * webhook; providers with different auth headers/payloads such as Postmark require a translating
 * relay) that sends only the one-time verification code and never logs the recipient address.
 */
export class HttpVerificationMailer implements VerificationMailer {
  private readonly endpointUrl: string;
  private readonly apiKey: string | undefined;
  private readonly fromAddress: string;
  private readonly fetchFn: typeof globalThis.fetch;

  constructor(options: HttpVerificationMailerOptions) {
    let parsed: URL;
    try {
      parsed = new URL(options.endpointUrl);
    } catch {
      throw new Error("Verification mailer endpointUrl must be a valid HTTPS URL.");
    }
    if (parsed.protocol !== "https:") {
      throw new Error("Verification mailer endpointUrl must use https:.");
    }
    this.endpointUrl = parsed.toString();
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
      redirect: "manual",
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
          "Coursewise does not store your email address after verification. Your email provider may keep delivery records under its own retention policy. If you did not request this code, you can safely ignore this message.",
          "",
          "Coursewise is an independent, open-source project and is not affiliated with your university.",
        ].join("\n"),
      }),
    });

    if (response.status >= 300 && response.status < 400) {
      throw new Error(`Email relay redirect (HTTP ${response.status}) is not permitted`);
    }

    if (!response.ok) {
      throw new Error(`Email relay returned HTTP ${response.status}`);
    }
  }
}
