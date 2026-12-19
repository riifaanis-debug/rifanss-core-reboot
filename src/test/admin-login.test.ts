import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  users: [] as Array<Record<string, unknown>>,
  passwordValid: true,
  from: vi.fn(),
  rpc: vi.fn(),
  mintSessionToken: vi.fn(),
  eq: vi.fn(),
  limit: vi.fn(),
}));

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { from: mocks.from, rpc: mocks.rpc },
}));

vi.mock("@/lib/auth-session.server", () => ({
  mintSessionToken: mocks.mintSessionToken,
}));

import { Route } from "@/routes/api/public/fn/verify-login";

const post = (Route as unknown as {
  options: { server: { handlers: { POST: (args: { request: Request }) => Promise<Response> } } };
}).options.server.handlers.POST;

function request(body: Record<string, unknown>) {
  return new Request("http://localhost/api/public/fn/verify-login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  mocks.users = [{ id: "admin-1", role: "admin", email: "admin@example.com", password_hash: "hash" }];
  mocks.passwordValid = true;
  vi.clearAllMocks();
  mocks.limit.mockImplementation(async () => ({ data: mocks.users, error: null }));
  mocks.eq.mockImplementation(() => ({ limit: mocks.limit }));
  mocks.from.mockImplementation(() => ({ select: () => ({ eq: mocks.eq }) }));
  mocks.rpc.mockImplementation(async () => ({ data: mocks.passwordValid, error: null }));
  mocks.mintSessionToken.mockResolvedValue("one-time-token");
});

describe("admin password-only login", () => {
  it("selects the single admin and issues a session after valid password verification", async () => {
    const response = await post({ request: request({ password: "correct" }) });
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body).toMatchObject({ success: true, token_hash: "one-time-token" });
    expect(mocks.eq).toHaveBeenCalledWith("role", "admin");
    expect(mocks.rpc).toHaveBeenCalledWith("verify_password", {
      input_password: "correct",
      stored_hash: "hash",
    });
  });

  it("rejects a wrong password without issuing a session", async () => {
    mocks.passwordValid = false;

    const response = await post({ request: request({ password: "wrong" }) });

    expect(response.status).toBe(401);
    expect(mocks.mintSessionToken).not.toHaveBeenCalled();
  });

  it("rejects password-only login when more than one admin exists", async () => {
    mocks.users = [mocks.users[0]!, { ...mocks.users[0]!, id: "admin-2" }];

    const response = await post({ request: request({ password: "correct" }) });

    expect(response.status).toBe(401);
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.mintSessionToken).not.toHaveBeenCalled();
  });

  it("keeps email and password login compatible", async () => {
    const response = await post({
      request: request({ email: "admin@example.com", password: "correct" }),
    });

    expect(response.status).toBe(200);
    expect(mocks.eq).toHaveBeenCalledWith("email", "admin@example.com");
  });
});
