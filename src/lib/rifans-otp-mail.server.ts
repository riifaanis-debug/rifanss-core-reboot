// OTP delivery uses the existing, authorized Resend connection only.
// The alternate sender is restricted to verified domains owned by Rifanis.
const GATEWAY = "https://connector-gateway.lovable.dev/resend";
const DIRECT = "https://api.resend.com";
const BRAND_DOMAINS = ["rifans.net", "rifanss.com"];

type DeliveryFailure = "not_configured" | "sender_unverified" | "sender_unverified_no_verified_alternative" | "sender_unverified_domain_lookup_denied" | "provider_auth" | "rate_limited" | "provider_rejected" | "network_error";
type DeliveryResult = { sent: true; providerId?: string } | { sent: false; reason: DeliveryFailure };
type Transport = { base: string; auth: Record<string, string> };

export function classifyDelivery(status: number, body: unknown): DeliveryFailure {
  const detail = typeof body === "string" ? body : JSON.stringify(body ?? {});
  if (/domain.*(?:not verified|unverified|verify)|(?:not verified|verify).*domain|testing (?:email|domain)|only send testing/i.test(detail)) return "sender_unverified";
  if (status === 401 || status === 402 || status === 403) return "provider_auth";
  if (status === 429) return "rate_limited";
  return "provider_rejected";
}

export async function sendOtpEmail(opts: { to: string; subject: string; html: string; text: string }, messageId: string): Promise<DeliveryResult> {
  const key = process.env.RESEND_API_KEY?.trim();
  const gatewayKey = process.env.LOVABLE_API_KEY;
  if (!key) return { sent: false, reason: "not_configured" };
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
