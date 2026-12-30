import "fake-indexeddb/auto";
import { get, set } from "idb-keyval";
import { vi } from "vitest";

const image = (fileId: string) => ({ id: fileId, type: "image", fileId });

/** loads the modules as a page load of `hash` does */
const loadPage = async (hash = "") => {
  window.history.replaceState(null, "", `/${hash}`);
  vi.resetModules();
  const boards = await import("../data/boards");
  boards.initActiveBoard();
  return boards;
};

describe("boards", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("keeps a drawing from before boards as the first board", async () => {
    localStorage.setItem("excalidraw", JSON.stringify([{ id: "old" }]));
    await loadPage();
    const { importFromLocalStorage } = await import("../data/localStorage");

    expect(importFromLocalStorage().elements).toEqual([{ id: "old" }]);
    expect(window.location.hash).toBe("#board=default");
  });

  it("opens the board in the URL, else the last opened one", async () => {
    const { id } = (await loadPage()).createBoard("Second");

    expect((await loadPage(`#board=${id}`)).activeBoardId).toBe(id);
    expect((await loadPage()).activeBoardId).toBe(id);
    expect((await loadPage("#board=default")).activeBoardId).toBe("default");
    expect((await loadPage("#board=unknown")).activeBoardId).toBe("default");
  });

  it("keeps the scenes of boards apart", async () => {
    localStorage.setItem("excalidraw", JSON.stringify([{ id: "first" }]));
    const { id } = (await loadPage()).createBoard("Second");

    await loadPage(`#board=${id}`);
    const { importFromLocalStorage } = await import("../data/localStorage");
    expect(importFromLocalStorage().elements).toEqual([]);
  });

  it("deletes only the given board, and never the last one", async () => {
    const boards = await loadPage();
    const scene = { elements: JSON.stringify([image("a")]), appState: "{}" };
    const first = boards.createBoardFromScene("A", scene);
    const second = boards.createBoardFromScene("B", scene);

    boards.deleteBoard(first.id);
    expect(boards.readBoardScene(first.id).elements).toBe("[]");
    expect(boards.readBoardScene(second.id)).toEqual(scene);

    boards.deleteBoard("default");
    boards.deleteBoard(second.id);
    expect(boards.getBoards().map(({ id }) => id)).toEqual([second.id]);
    expect(boards.readBoardScene(second.id)).toEqual(scene);
  });

  it("shows a synced scene even right after a save of the open board", async () => {
    const boards = await loadPage();
    const { isBrowserStorageStateNewer, updateBrowserStateVersion } =
      await import("../data/tabSync");
    vi.spyOn(Date, "now").mockReturnValue(1000);
    updateBrowserStateVersion("version-dataState");
    boards.writeBoardScene("default", { elements: "[]", appState: "{}" });
    vi.restoreAllMocks();

    expect(isBrowserStorageStateNewer("version-dataState")).toBe(true);
  });

  it("tells an edit from the normalization of a loaded scene", async () => {
    const { isSameDrawing } = await loadPage();
    const scene = (props: object) => ({
      elements: JSON.stringify([{ id: "a", version: 1, ...props }]),
      appState: "{}",
    });

    expect(
      isSameDrawing(
        scene({ boundElements: null }),
        scene({ boundElements: [] }),
      ),
    ).toBe(true);
    expect(isSameDrawing(scene({}), scene({ version: 2 }))).toBe(false);
  });

  it("lists the images of every board", async () => {
    localStorage.setItem("excalidraw", JSON.stringify([image("a")]));
    const boards = await loadPage();
    boards.createBoardFromScene("B", {
      elements: JSON.stringify([image("b")]),
      appState: "{}",
    });

    expect(boards.getFileIdsOfAllBoards()).toEqual(["a", "b"]);
  });

  it("restores a backup, with images, next to the current boards", async () => {
    localStorage.setItem("excalidraw", JSON.stringify([image("a")]));
    const boards = await loadPage();
    const { createBackup, restoreBackup } = await import(
      "../data/boardsBackup"
    );
    const { filesStore } = await import("../data/LocalData");
    const file = { id: "a", dataURL: "data:image/png;base64,AA==" };
    await set("a", file, filesStore);

    const backup = await new Promise<string>(async (resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as string);
      reader.readAsText(await createBackup());
    });
    await set("a", undefined, filesStore);

    expect(await restoreBackup(backup)).toBe(1);
    const [current, restored] = boards.getBoards();
    expect(current.id).toBe("default");
    expect(restored.name).toBe(current.name);
    expect(JSON.parse(boards.readBoardScene(restored.id).elements)).toEqual([
      image("a"),
    ]);
    expect(await get("a", filesStore)).toMatchObject(file);
  });

  it("rejects a file that isn't a backup", async () => {
    const boards = await loadPage();
    const { restoreBackup } = await import("../data/boardsBackup");

    for (const json of ["nope", "{}", '{"type":"excalidraw","elements":[]}']) {
      await expect(restoreBackup(json)).rejects.toThrow(
        "isn't a boards backup",
      );
    }
    expect(boards.getBoards()).toHaveLength(1);
  });
});
