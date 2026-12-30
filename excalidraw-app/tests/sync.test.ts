import "fake-indexeddb/auto";
import { clear, get, set } from "idb-keyval";
import { vi } from "vitest";

const el = (id: string, extra = {}) => ({ id, type: "rectangle", ...extra });

/** follows the rules of `api/` */
const createServer = () => {
  const boards = new Map<string, any>();
  const files = new Map<string, { type: string; data: ArrayBuffer }>();
  const respond = (body: any, status = 200) => Response.json(body, { status });
  const server = {
    boards,
    files,
    isDown: false,
    isSignedIn: true,
    writes: 0,
    fetch: async (url: string, init: RequestInit = {}) => {
      if (server.isDown) {
        throw new TypeError("Failed to fetch");
      }
      const { pathname, searchParams } = new URL(url, "http://localhost");
      const method = init.method || "GET";
      const id = searchParams.get("id")!;
      if (pathname === "/api/session") {
        server.isSignedIn = method === "POST";
        return respond({ ok: true });
      }
      if (!server.isSignedIn) {
        return respond({ error: "Sign in again to sync." }, 401);
      }
      if (pathname === "/api/files") {
        if (method === "POST") {
          const { ids } = JSON.parse(init.body as string);
          return respond({
            missing: ids.filter((id: string) => !files.has(id)),
          });
        }
        if (method === "PUT") {
          const data = await new Promise<ArrayBuffer>((resolve) => {
            const reader = new FileReader();
            reader.onload = () => resolve(reader.result as ArrayBuffer);
            reader.readAsArrayBuffer(init.body as Blob);
          });
          files.set(id, { type: searchParams.get("type")!, data });
          return respond({ ok: true });
        }
        const file = files.get(id);
        return file
          ? new Response(file.data, { headers: { "X-Image-Type": file.type } })
          : respond({}, 404);
      }
      const board = boards.get(id);
      if (method === "PUT") {
        const base = Number(searchParams.get("base"));
        if (base ? board?.version !== base || board.deleted : board) {
          return respond({ error: "Changed" }, 409);
        }
        server.writes++;
        boards.set(id, {
          id,
          name: searchParams.get("name"),
          updatedAt: Number(searchParams.get("updatedAt")),
          scene: init.body,
          version: base + 1,
          deleted: false,
        });
        return respond({ version: base + 1 });
      }
      if (method === "DELETE") {
        boards.set(id, { ...board, deleted: true, version: board.version + 1 });
        return respond({ ok: true });
      }
      return respond(id ? board : [...boards.values()]);
    },
  };
  return server;
};

const devices: Record<string, Record<string, string>> = {};
let currentDevice = "";

/** loads the page on a device, each of which has its own localStorage */
const load = async (device: string) => {
  devices[currentDevice] = Object.fromEntries(localStorage as any);
  localStorage.clear();
  for (const [key, value] of Object.entries(devices[device] || {})) {
    localStorage.setItem(key, value);
  }
  currentDevice = device;
  window.history.replaceState(null, "", "/");
  vi.resetModules();
  const boards = await import("../data/boards");
  boards.initActiveBoard();
  const sync = await import("../data/sync");
  const { filesStore } = await import("../data/LocalData");
  const { appJotaiStore } = await import("../app-jotai");
  const conflicts: string[] = [];
  sync.setSyncHandlers({
    onActiveBoardChange: () => {},
    onConflict: (name) => conflicts.push(name),
  });
  return {
    ...boards,
    ...sync,
    filesStore,
    conflicts,
    status: () => appJotaiStore.get(sync.syncStatusAtom),
    names: () =>
      boards
        .getBoards()
        .map(({ name }) => name)
        .sort(),
    byName: (name: string) =>
      boards.getBoards().find((board) => board.name === name)!,
    elements: (name: string) =>
      JSON.parse(
        boards.readBoardScene(
          boards.getBoards().find((board) => board.name === name)!.id,
        ).elements,
      ).map(({ id }: { id: string }) => id),
    draw: (name: string, ...elements: any[]) => {
      const board = boards.getBoards().find((board) => board.name === name)!;
      boards.writeBoardScene(board.id, {
        elements: JSON.stringify(elements),
        appState: "{}",
      });
      boards.putBoard({ ...board, updatedAt: board.updatedAt + 1 });
    },
  };
};

/** Signing in replaces the first board, which reloads the page. */
const signInAndReload = async (page: Awaited<ReturnType<typeof load>>) => {
  await page.signIn("password");
  const reloaded = await load(currentDevice);
  await reloaded.syncBoards();
  return reloaded;
};

describe("sync", () => {
  let server: ReturnType<typeof createServer>;

  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    localStorage.clear();
    Object.keys(devices).forEach((device) => delete devices[device]);
    currentDevice = "";
    server = createServer();
    vi.stubGlobal("fetch", server.fetch);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  /** laptop and phone, both with the board "Plan" */
  const setUp = async () => {
    const laptop = await load("laptop");
    laptop.renameBoard("default", "Plan");
    laptop.draw("Plan", el("a"));
    await signInAndReload(laptop);
    await signInAndReload(await load("phone"));
  };

  it("does nothing while signed out", async () => {
    const laptop = await load("laptop");
    server.isDown = true;
    await laptop.syncBoards();
    expect(laptop.status()).toEqual({ state: "off" });
  });

  it("brings boards to another device, without its empty first board", async () => {
    await setUp();
    const phone = await load("phone");
    expect(phone.names()).toEqual(["Plan"]);
    expect(phone.elements("Plan")).toEqual(["a"]);
    expect(phone.activeBoardId).toBe(phone.byName("Plan").id);
  });

  it("keeps the drawings that both devices had before signing in", async () => {
    const laptop = await load("laptop");
    laptop.draw("My board", el("laptop"));
    await signInAndReload(laptop);
    const phone = await load("phone");
    phone.draw("My board", el("phone"));
    await signInAndReload(phone);

    const scenes = [...server.boards.values()].map(({ scene }) => scene);
    expect(scenes).toHaveLength(2);
    expect(scenes.join()).toContain("laptop");
    expect(scenes.join()).toContain("phone");
  });

  it("brings edits and renames back, and doesn't write without changes", async () => {
    await setUp();
    const phone = await load("phone");
    phone.draw("Plan", el("a"), el("b"));
    phone.renameBoard(phone.byName("Plan").id, "Plan 2");
    await phone.syncBoards();

    const laptop = await load("laptop");
    const { writes } = server;
    await laptop.syncBoards();
    await laptop.syncBoards();
    expect(laptop.names()).toEqual(["Plan 2"]);
    expect(laptop.elements("Plan 2")).toEqual(["a", "b"]);
    expect(laptop.conflicts).toEqual([]);
    expect(server.writes).toBe(writes);
  });

  it("keeps both versions of a board edited on both devices", async () => {
    await setUp();
    const phone = await load("phone");
    phone.draw("Plan", el("phone"));
    await phone.syncBoards();
    const laptop = await load("laptop");
    laptop.draw("Plan", el("laptop"));
    await laptop.syncBoards();

    expect(laptop.elements("Plan")).toEqual(["phone"]);
    expect(laptop.elements("Plan (conflict copy)")).toEqual(["laptop"]);
    expect(laptop.conflicts).toEqual(["Plan (conflict copy)"]);
    expect(server.boards.size).toBe(2);
  });

  it("deletes a board everywhere, unless it was edited elsewhere", async () => {
    await setUp();
    let laptop = await load("laptop");
    laptop.createBoard("Other");
    await laptop.syncBoards();
    await (await load("phone")).syncBoards();

    laptop = await load("laptop");
    laptop.deleteSyncedBoard(laptop.byName("Plan").id);
    laptop.deleteSyncedBoard(laptop.byName("Other").id);
    laptop.createBoard("New");
    // it was the open board
    laptop = await load("laptop");
    await laptop.syncBoards();

    const phone = await load("phone");
    phone.draw("Plan", el("edited"));
    await phone.syncBoards();
    expect(phone.names()).toContain("Plan (recovered)");
    expect(phone.elements("Plan (recovered)")).toEqual(["edited"]);
    expect(phone.names()).toContain("New");
    expect(phone.names()).not.toContain("Plan");
  });

  it("syncs images", async () => {
    const laptop = await load("laptop");
    const file = {
      id: "img",
      mimeType: "image/png",
      dataURL: "data:image/png;base64,AAEC",
    };
    await set("img", file, laptop.filesStore);
    laptop.draw("My board", el("i", { fileId: "img" }));
    await signInAndReload(laptop);
    await clear(laptop.filesStore);

    const phone = await load("phone");
    await phone.signIn("password");
    expect(await get("img", phone.filesStore)).toMatchObject(file);
  });

  it("keeps changes while offline or signed out, and pushes them later", async () => {
    await setUp();
    const laptop = await load("laptop");
    laptop.draw("Plan", el("offline"));
    server.isDown = true;
    await laptop.syncBoards();
    expect(laptop.status()).toMatchObject({ state: "error" });

    server.isDown = false;
    server.isSignedIn = false;
    await laptop.syncBoards();
    expect(laptop.status()).toMatchObject({ isSignedOut: true });

    await laptop.signIn("password");
    expect(laptop.status()).toMatchObject({ state: "synced" });
    expect([...server.boards.values()][0].scene).toContain("offline");
  });

  it("doesn't duplicate boards when signing out and in again", async () => {
    await setUp();
    const laptop = await load("laptop");
    await laptop.signOut();
    await laptop.signIn("password");
    expect(laptop.names()).toEqual(["Plan"]);
  });
});
