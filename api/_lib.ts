import { createHmac, timingSafeEqual } from "node:crypto";

import { neon } from "@neondatabase/serverless";

export const sql = neon(process.env.DATABASE_URL!);

const COOKIE = "boards_session";
const SESSION_SECONDS = 90 * 24 * 60 * 60;

export const json = (
  data: unknown,
  status = 200,
  headers: Record<string, string> = {},
) =>
  Response.json(data, {
    status,
    headers: { "Cache-Control": "no-store", ...headers },
  });

const hmac = (value: string) => {
  const { BOARDS_PASSWORD, SESSION_SECRET } = process.env;
  if (!BOARDS_PASSWORD || !SESSION_SECRET) {
    throw new Error("BOARDS_PASSWORD and SESSION_SECRET must be set");
  }
  // with the password in the key, changing it signs every device out
  return createHmac("sha256", `${SESSION_SECRET}:${BOARDS_PASSWORD}`)
    .update(value)
    .digest("hex");
};

const isEqual = (a: string, b: string) => {
  // hashed, as timingSafeEqual needs equal lengths
  return timingSafeEqual(Buffer.from(hmac(a)), Buffer.from(hmac(b)));
};

export const isPassword = (password: string) =>
  isEqual(password, process.env.BOARDS_PASSWORD || "");

const cookie = (value: string, maxAge: number) =>
  `${COOKIE}=${value}; Path=/api; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Strict`;

export const createSessionCookie = () => {
  const expires = String(Date.now() + SESSION_SECONDS * 1000);
  return cookie(`${expires}.${hmac(expires)}`, SESSION_SECONDS);
};

export const clearSessionCookie = () => cookie("", 0);

const isSignedIn = (request: Request) => {
  const [, expires, signature] =
    (request.headers.get("cookie") || "").match(
      /(?:^|;\s*)boards_session=(\d+)\.([0-9a-f]+)/,
    ) || [];
  return (
    !!expires &&
    Number(expires) > Date.now() &&
    isEqual(signature, hmac(expires))
  );
};

type Handler = (request: Request, params: URLSearchParams) => Promise<Response>;

/** every route but the login goes through this */
export const signedIn =
  (handler: Handler) =>
  async (request: Request): Promise<Response> =>
    isSignedIn(request)
      ? handler(request, new URL(request.url).searchParams)
      : json({ error: "Sign in again to sync." }, 401);

export const isId = (id: unknown): id is string =>
  typeof id === "string" && /^[\w-]{1,64}$/.test(id);
