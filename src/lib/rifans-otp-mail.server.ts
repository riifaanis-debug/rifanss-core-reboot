// Email OTP uses the existing Resend connection. This transport never exposes credentials.
const GATEWAY = "https://connector-gateway.lovable.dev/resend/emails";
const DIRECT = "https://api.resend.com/emails";

type DeliveryFailure = "not_configured" | "sender_unverified" | "provider_auth" | "rate_limited" | "provider_rejected" | "network_error";
type DeliveryResult = { sent: true; providerId?: string } | { sent: false; reason: DeliveryFailure };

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
  const body = JSON.stringify({ from, to: [opts.to], subject: opts.subject, html: opts.html, text: opts.text });
  const post = async (url: string, auth: Record<string, string>): Promise<DeliveryResult> => {
    try {
      const resp = await fetch(url, { method: "POST", headers: {
        "Content-Type": "application/json", "Idempotency-Key": messageId, ...auth,
      }, body });
      const raw = await resp.text();
      let result: any;
      try { result = JSON.parse(raw); } catch { result = null; }
      if (!resp.ok) return { sent: false, reason: classifyDelivery(resp.status, raw) };
      // Resend returns an ID when accepted; do not falsely report success for a skipped send.
      if (typeof result?.id !== "string" || !result.id) return { sent: false, reason: "provider_rejected" };
      return { sent: true, providerId: result.id };
    } catch {
      return { sent: false, reason: "network_error" };
    }
  };
  // Use the same authorized Resend account directly if the existing environment
  // contains a real Resend API key. This avoids dependence on the Lovable gateway
  // for OTP delivery. A connector handle must stay with the original gateway.
  if (key.startsWith("re_")) {
    const direct = await post(DIRECT, { Authorization: "Bearer " + key });
    if (direct.sent || direct.reason !== "provider_auth" || !gatewayKey) return direct;
  }
  if (!gatewayKey) return { sent: false, reason: "not_configured" };
  return post(GATEWAY, { Authorization: "Bearer " + gatewayKey, "X-Connection-Api-Key": key });
}
