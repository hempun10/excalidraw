import { isId, json, signedIn, sql } from "./_lib";

/** the list (with deleted boards, but without scenes), or one board */
export const GET = signedIn(async (_request, params) => {
  const id = params.get("id");
  if (id === null) {
    return json(
      await sql`
        select id, name, version, updated_at::float8 as "updatedAt", deleted
        from boards`,
    );
  }
  const [board] = await sql`
    select id, name, version, updated_at::float8 as "updatedAt", scene
    from boards where id = ${id} and not deleted`;
  return board ? json(board) : json({ error: "No such board." }, 404);
});

/**
 * Saves a board (the body is its scene) if it's still at version `base`, which
 * is 0 for a new board. Otherwise responds with 409, and the client pulls first.
 */
export const PUT = signedIn(async (request, params) => {
  const id = params.get("id");
  const name = params.get("name");
  const base = Number(params.get("base"));
  const updatedAt = Number(params.get("updatedAt"));
  const scene = await request.text();
  if (
    !isId(id) ||
    !name ||
    !Number.isInteger(base) ||
    !Number.isSafeInteger(updatedAt) ||
    !scene
  ) {
    return json({ error: "Invalid board." }, 400);
  }

  const [saved] =
    base === 0
      ? await sql`
          insert into boards (id, name, scene, updated_at)
          values (${id}, ${name}, ${scene}, ${updatedAt})
          on conflict (id) do nothing
          returning version`
      : await sql`
          update boards
          set name = ${name}, scene = ${scene}, updated_at = ${updatedAt},
            version = version + 1
          where id = ${id} and version = ${base} and not deleted
          returning version`;
  if (saved) {
    return json(saved);
  }

  // a retry of a save whose response got lost isn't a conflict
  const [same] = await sql`
    select version from boards
    where id = ${id} and name = ${name} and scene = ${scene} and not deleted`;
  return same ? json(same) : json({ error: "Changed on another device." }, 409);
});

/** Only marks it, so that the other devices learn about it. */
export const DELETE = signedIn(async (_request, params) => {
  await sql`
    update boards set deleted = true, version = version + 1
    where id = ${params.get("id")} and not deleted`;
  return json({ ok: true });
});
