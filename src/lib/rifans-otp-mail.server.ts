// Email OTP uses the project-linked Gmail account first, with verified Resend as backup.
// The alternate sender is restricted to verified domains owned by Rifanis.
const GATEWAY = "https://connector-gateway.lovable.dev/resend";
const DIRECT = "https://api.resend.com";
const BRAND_DOMAINS = ["rifans.net", "rifanss.com"];

type DeliveryFailure = "gmail_scope" | "gmail_reauthorize" | "gmail_gateway_connection" | "gmail_endpoint_denied" | "gmail_auth_401" | "gmail_auth_403" | "gmail_auth" | "gmail_rejected" | "gmail_not_configured" | "not_configured" | "sender_unverified" | "sender_unverified_no_verified_alternative" | "sender_unverified_domain_lookup_denied" | "provider_auth" | "rate_limited" | "provider_rejected" | "network_error";
type DeliveryResult = { sent: true; providerId?: string } | { sent: false; reason: DeliveryFailure };
type Transport = { base: string; auth: Record<string, string> };

export function classifyDelivery(status: number, body: unknown): DeliveryFailure {
  const detail = typeof body === "string" ? body : JSON.stringify(body ?? {});
  if (/domain.*(?:not verified|unverified|verify)|(?:not verified|verify).*domain|testing (?:email|domain)|only send testing/i.test(detail)) return "sender_unverified";
  if (status === 401 || status === 402 || status === 403) return "provider_auth";
  if (status === 429) return "rate_limited";
  return "provider_rejected";
}


// Gmail is an app-connected account; no credentials or mailbox access reach the browser.
async function sendWithGmail(opts: { to: string; subject: string; html: string; text: string }, messageId: string, gatewayKey: string, connectionKey: string): Promise<DeliveryResult> {
  // A single bare mailbox only, preventing injection of extra recipients or MIME headers.
  if (!/^[a-z0-9.!#$%&'*+/=?^_\x60{|}~-]+@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,63}$/i.test(opts.to)) {
    return { sent: false, reason: "provider_rejected" };
  }
  const encode = (value: string): string => {
    const bytes = new TextEncoder().encode(value);
    let binary = "";
    for (const byte of bytes) binary += String.fromCharCode(byte);
    return btoa(binary);
  };
  const wrap = (value: string) => encode(value).match(/.{1,76}/g)?.join("\r\n") || "";
  const boundary = "rifans-" + messageId.replace(/[^a-zA-Z0-9-]/g, "");
  // Gmail sets the From address to the authenticated connector mailbox.
  const mime = [
    "To: " + opts.to,
    "Subject: =?UTF-8?B?" + encode(opts.subject) + "?=",
    "MIME-Version: 1.0",
    'Content-Type: multipart/alternative; boundary="' + boundary + '"',
    "",
    "--" + boundary,
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    wrap(opts.text),
    "--" + boundary,
    'Content-Type: text/html; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    wrap(opts.html),
    "--" + boundary + "--",
    "",
  ].join("\r\n");
  const raw = encode(mime).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  try {
    const response = await fetch("https://connector-gateway.lovable.dev/google_mail/gmail/v1/users/me/messages/send", {
      method: "POST",
      headers: {
        Authorization: "Bearer " + gatewayKey,
        "X-Connection-Api-Key": connectionKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ raw }),
    });
    const result = await response.json().catch(() => null) as { id?: string } | null;
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) {
        const details = JSON.stringify(result ?? {});
        if (/insufficient.?permission|insufficient.?scope|access_token_scope_insufficient|insufficient authentication scope/i.test(details)) return { sent: false, reason: "gmail_scope" };
        if (/invalid_grant|revoked|expired|invalid.?token|invalid credentials|unauthenticated/i.test(details)) return { sent: false, reason: "gmail_reauthorize" };
        if (/connection.*(?:not found|not linked|not authorized|not allowed|invalid)|(?:not found|not linked|not authorized|not allowed|invalid).*connection|project.*(?:forbidden|not authorized|not found)|api.?key.*(?:invalid|missing|not valid)/i.test(details)) return { sent: false, reason: "gmail_gateway_connection" };
        if (/endpoint|path is not allowed|method is not allowed|domain restriction/i.test(details)) return { sent: false, reason: "gmail_endpoint_denied" };
        return { sent: false, reason: response.status === 401 ? "gmail_auth_401" : "gmail_auth_403" };
      }
      if (response.status === 429) return { sent: false, reason: "rate_limited" };
      return { sent: false, reason: "gmail_rejected" };
    }
    if (!result?.id) return { sent: false, reason: "gmail_rejected" };
    return { sent: true, providerId: result.id };
  } catch {
    return { sent: false, reason: "network_error" };
  }
}

export async function sendOtpEmail(opts: { to: string; subject: string; html: string; text: string }, messageId: string): Promise<DeliveryResult> {
  const gatewayKey = process.env.LOVABLE_API_KEY?.trim();
  const gmailKey = process.env.GOOGLE_MAIL_API_KEY?.trim();
  if (gmailKey && gatewayKey) return sendWithGmail(opts, messageId, gatewayKey, gmailKey);
  const key = process.env.RESEND_API_KEY?.trim();
  if (!key) return { sent: false, reason: "gmail_not_configured" };
  const from = process.env.RIFANS_OTP_FROM?.trim() || "ريفانس المالية <no-reply@mail.rifanss.com>";
  const currentDomain = from.match(/@([a-z0-9.-]+)>?$/i)?.[1]?.toLowerCase();
  const transports: Transport[] = [];
  if (key.startsWith("re_")) transports.push({ base: DIRECT, auth: { Authorization: "Bearer " + key } });
  if (gatewayKey) transports.push({ base: GATEWAY, auth: { Authorization: "Bearer " + gatewayKey, "X-Connection-Api-Key": key } });
  if (!transports.length) return { sent: false, reason: "not_configured" };

  async function post(transport: Transport, sender: string, idempotencyKey: string): Promise<DeliveryResult> {
    try {
      const resp = await fetch(transport.base + "/emails", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey, ...transport.auth },
        body: JSON.stringify({ from: sender, to: [opts.to], subject: opts.subject, html: opts.html, text: opts.text }),
      });
      const raw = await resp.text();
      let result: any;
      try { result = JSON.parse(raw); } catch { result = null; }
      if (!resp.ok) return { sent: false, reason: classifyDelivery(resp.status, raw) };
      if (typeof result?.id !== "string" || !result.id) return { sent: false, reason: "provider_rejected" };
      return { sent: true, providerId: result.id };
    } catch { return { sent: false, reason: "network_error" }; }
  }

  async function findAlternate(transport: Transport): Promise<{ domain: string | null; denied: boolean }> {
    try {
      const response = await fetch(transport.base + "/domains", { headers: transport.auth });
      if (!response.ok) return { domain: null, denied: true };
      const result = await response.json() as { data?: { name?: string; status?: string; capabilities?: { sending?: string } }[] };
      if (!Array.isArray(result.data)) return { domain: null, denied: true };
      const domains = result.data.filter(d => {
        const name = d.name?.toLowerCase() || "";
        return /^[a-z0-9.-]+$/.test(name) && name !== currentDomain &&
          BRAND_DOMAINS.some(root => name === root || name.endsWith("." + root)) &&
          d.status === "verified" && (!d.capabilities?.sending || d.capabilities.sending === "enabled");
      });
      return { domain: domains[0]?.name?.toLowerCase() || null, denied: false };
    } catch { return { domain: null, denied: true }; }
  }

  let result: DeliveryResult = { sent: false, reason: "not_configured" };
  for (const transport of transports) {
    result = await post(transport, from, messageId);
    if (result.sent) return result;
    if (result.reason === "sender_unverified") {
      // Retry only after an explicit rejection and only with a verified
      // Rifanis sender. Never try unrelated domains or test-only senders.
      const alternative = await findAlternate(transport);
      if (!alternative.domain) return { sent: false, reason: alternative.denied ? "sender_unverified_domain_lookup_denied" : "sender_unverified_no_verified_alternative" };
      return post(transport, "ريفانس المالية <no-reply@" + alternative.domain + ">", messageId + "-alternate");
    }
    if (result.reason !== "provider_auth") return result;
  }
  return result;
}
