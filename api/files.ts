import { isId, json, signedIn, sql } from "./_lib";

// ponytail: images live in Postgres (0.5GB on Neon's free plan) and are never
// deleted. Move them to Vercel Blob if that fills up.

/** which of the given images aren't stored yet */
export const POST = signedIn(async (request) => {
  const body = await request.json().catch(() => null);
  if (!Array.isArray(body?.ids) || !body.ids.every(isId)) {
    return json({ error: "Invalid ids." }, 400);
  }
  const stored = await sql`select id from files where id = any(${body.ids})`;
  const storedIds = new Set(stored.map(({ id }) => id));
  return json({ missing: body.ids.filter((id: string) => !storedIds.has(id)) });
});

export const PUT = signedIn(async (request, params) => {
  const id = params.get("id");
  const type = params.get("type");
  const data = Buffer.from(await request.arrayBuffer());
  if (
    !isId(id) ||
    !type ||
    !/^[\w.+-]+\/[\w.+-]+$/.test(type) ||
    !data.length
  ) {
    return json({ error: "Invalid image." }, 400);
  }
  await sql`
    insert into files (id, mime_type, data)
    values (${id}, ${type}, decode(${data.toString("base64")}, 'base64'))
    on conflict (id) do nothing`;
  return json({ ok: true });
});

export const GET = signedIn(async (_request, params) => {
  const [file] = await sql`
    select mime_type, encode(data, 'base64') as data
    from files where id = ${params.get("id")}`;
  if (!file) {
    return json({ error: "No such image." }, 404);
  }
  return new Response(Buffer.from(file.data, "base64"), {
    headers: {
      // the actual type is only a header, so that an SVG opened by its URL
      // can't run scripts on this origin
      "Content-Type": "application/octet-stream",
      "X-Image-Type": file.mime_type,
      "Cache-Control": "private, max-age=31536000, immutable",
    },
  });
});
