import {
  clearSessionCookie,
  createSessionCookie,
  isPassword,
  json,
  sql,
} from "./_lib";

const MAX_ATTEMPTS = 10;

export const POST = async (request: Request) => {
  const body = await request.json().catch(() => null);
  if (typeof body?.password !== "string") {
    return json({ error: "Enter the password." }, 400);
  }

  // set by Vercel, a client can't fake it
  const ip = request.headers.get("x-real-ip") || "unknown";
  // recorded before it's checked, so that parallel guesses count too
  await sql`insert into login_attempts (ip) values (${ip})`;
  await sql`delete from login_attempts where at < now() - interval '1 day'`;
  const [{ attempts }] = await sql`
    select count(*)::int as attempts from login_attempts
    where ip = ${ip} and at > now() - interval '15 minutes'`;
  if (attempts > MAX_ATTEMPTS) {
    return json({ error: "Too many attempts. Try again in 15 minutes." }, 429);
  }
  if (!isPassword(body.password)) {
    return json({ error: "Wrong password." }, 401);
  }
  await sql`delete from login_attempts where ip = ${ip}`;
  return json({ ok: true }, 200, { "Set-Cookie": createSessionCookie() });
};

export const DELETE = async () =>
  json({ ok: true }, 200, { "Set-Cookie": clearSessionCookie() });
