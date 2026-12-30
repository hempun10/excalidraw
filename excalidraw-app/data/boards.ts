/**
 * Multiple boards, stored in this browser.
 *
 * The active board is picked once per page load (from `#board=<id>`, else the
 * last opened one) and never changes afterwards: switching boards reloads the
 * page. That way a pending save, or the undo history, can't end up in another
 * board, and two tabs can have different boards open.
 *
 * ponytail: scenes share localStorage's ~5MB quota (images are in IndexedDB).
 * Move scenes to IndexedDB or a server if that gets tight.
 */

import { cleanAppStateForExport } from "@excalidraw/excalidraw/appState";
import { nanoid } from "nanoid";

import type { AppState } from "@excalidraw/excalidraw/types";

import { STORAGE_KEYS } from "../app_constants";

export type Board = { id: string; name: string; updatedAt: number };

const BOARDS_KEY = "excalidraw-boards";
const LAST_BOARD_KEY = "excalidraw-last-board";

/** uses the original, unsuffixed storage keys, so that a drawing made before
 * there were boards becomes the first board. Never synced, as every browser
 * has one (see `settleDefaultBoard`). */
export const DEFAULT_BOARD_ID = "default";

const SCENE_KEYS = [
  STORAGE_KEYS.LOCAL_STORAGE_ELEMENTS,
  STORAGE_KEYS.LOCAL_STORAGE_APP_STATE,
  STORAGE_KEYS.VERSION_DATA_STATE,
];

export const getBoards = (): Board[] => {
  try {
    const boards = JSON.parse(localStorage.getItem(BOARDS_KEY) || "null");
    if (Array.isArray(boards) && boards.length) {
      return boards;
    }
  } catch (error: any) {
    // Unable to access localStorage
    console.error(error);
  }
  return [{ id: DEFAULT_BOARD_ID, name: "My board", updatedAt: Date.now() }];
};

const setBoards = (boards: Board[]) => {
  localStorage.setItem(BOARDS_KEY, JSON.stringify(boards));
};

export const getBoard = (id: string) =>
  getBoards().find((board) => board.id === id);

export const hasBoard = (id: string) => !!getBoard(id);

export const sortByLatest = (boards: readonly Board[]) =>
  [...boards].sort((a, b) => b.updatedAt - a.updatedAt);

export const getBoardIdFromUrl = () =>
  window.location.hash.match(/^#board=([\w-]+)$/)?.[1] ?? null;

export const getBoardUrl = (id: string) => `#board=${id}`;

const resolveActiveBoardId = () => {
  const boards = getBoards();
  let lastBoardId: string | null = null;
  try {
    lastBoardId = localStorage.getItem(LAST_BOARD_KEY);
  } catch (error: any) {
    console.error(error);
  }
  return (
    [getBoardIdFromUrl(), lastBoardId].find((id) =>
      boards.some((board) => board.id === id),
    ) ?? sortByLatest(boards)[0].id
  );
};

export const activeBoardId = resolveActiveBoardId();

export const boardStorageKey = (key: string, boardId = activeBoardId) =>
  boardId === DEFAULT_BOARD_ID ? key : `${key}:${boardId}`;

const updateTitle = () => {
  const board = getBoards().find((board) => board.id === activeBoardId);
  if (board) {
    document.title = `${board.name} | Excalidraw`;
  }
};

/** opens the board on the next page load without a board in the URL */
export const setLastBoard = (id: string) => {
  localStorage.setItem(LAST_BOARD_KEY, id);
};

/** remembers the active board, and shows it in the URL and the tab title */
export const initActiveBoard = () => {
  try {
    setBoards(getBoards());
    setLastBoard(activeBoardId);
  } catch (error: any) {
    console.error(error);
  }
  // leave other hashes (#json, #url, #addLibrary) to their handlers
  if (!window.location.hash || getBoardIdFromUrl()) {
    window.history.replaceState(
      window.history.state,
      "",
      getBoardUrl(activeBoardId),
    );
  }
  updateTitle();
};

export const createBoard = (name: string): Board => {
  const board = {
    id: nanoid(),
    name: name.trim() || "Untitled board",
    updatedAt: Date.now(),
  };
  setBoards([...getBoards(), board]);
  return board;
};

/** adds the board, or replaces the one with its id */
export const putBoard = (board: Board) => {
  setBoards(
    hasBoard(board.id)
      ? getBoards().map((other) => (other.id === board.id ? board : other))
      : [...getBoards(), board],
  );
  updateTitle();
};

const updateBoard = (id: string, update: Partial<Omit<Board, "id">>) => {
  setBoards(
    getBoards().map((board) =>
      board.id === id ? { ...board, ...update } : board,
    ),
  );
};

export const touchBoard = (id: string) =>
  updateBoard(id, { updatedAt: Date.now() });

export const renameBoard = (id: string, name: string) => {
  if (name.trim()) {
    updateBoard(id, { name: name.trim(), updatedAt: Date.now() });
    updateTitle();
  }
};

/** the last board can't be deleted */
export const deleteBoard = (id: string) => {
  const boards = getBoards().filter((board) => board.id !== id);
  if (!boards.length) {
    return;
  }
  // first, so that a tab that has the board open stops saving it
  setBoards(boards);
  for (const key of SCENE_KEYS) {
    localStorage.removeItem(boardStorageKey(key, id));
  }
};

export type StoredScene = { elements: string; appState: string };

export const readBoardScene = (id: string): StoredScene => ({
  elements:
    localStorage.getItem(
      boardStorageKey(STORAGE_KEYS.LOCAL_STORAGE_ELEMENTS, id),
    ) || "[]",
  appState:
    localStorage.getItem(
      boardStorageKey(STORAGE_KEYS.LOCAL_STORAGE_APP_STATE, id),
    ) || "{}",
});

/** Makes the open tabs load what was stored. Newer than a save in the same
 * millisecond, or they would ignore it, and overwrite it with their next save. */
export const bumpVersion = (versionKey: string) => {
  localStorage.setItem(
    versionKey,
    JSON.stringify(
      Math.max(Date.now(), Number(localStorage.getItem(versionKey)) + 1),
    ),
  );
};

/** The tabs that have the board open load it when they get focus. */
export const writeBoardScene = (id: string, scene: StoredScene) => {
  localStorage.setItem(
    boardStorageKey(STORAGE_KEYS.LOCAL_STORAGE_ELEMENTS, id),
    scene.elements,
  );
  localStorage.setItem(
    boardStorageKey(STORAGE_KEYS.LOCAL_STORAGE_APP_STATE, id),
    scene.appState,
  );
  bumpVersion(boardStorageKey(STORAGE_KEYS.VERSION_DATA_STATE, id));
};

/** The part of the appState that belongs to the drawing (background, grid),
 * unlike scroll or selection. As JSON, which can be compared. */
export const serializeSharedAppState = (appState: Partial<AppState>) =>
  JSON.stringify(
    Object.fromEntries(Object.entries(cleanAppStateForExport(appState)).sort()),
  );

/** Goes by the versions of the elements, as loading a scene normalizes some of
 * their other props. */
export const isSameDrawing = (a: StoredScene, b: StoredScene) => {
  const getVersions = (elements: string) =>
    JSON.parse(elements)
      .map((element: any) =>
        [element.id, element.version, element.versionNonce].join(":"),
      )
      .join();
  const getAppState = (appState: string) =>
    serializeSharedAppState(JSON.parse(appState));
  return (
    (a.elements === b.elements ||
      getVersions(a.elements) === getVersions(b.elements)) &&
    getAppState(a.appState) === getAppState(b.appState)
  );
};

/** throws, and leaves no board behind, if the storage is full */
export const createBoardFromScene = (
  name: string,
  scene: StoredScene,
): Board => {
  const board = createBoard(name);
  try {
    writeBoardScene(board.id, scene);
  } catch (error: any) {
    deleteBoard(board.id);
    throw error;
  }
  return board;
};

/** Images used in a scene. Reads the raw JSON, so that a scene that doesn't
 * parse still keeps its images. */
export const getFileIds = (sceneJSON: string): string[] => [
  ...new Set(
    [...sceneJSON.matchAll(/"fileId":"([^"]+)"/g)].map((match) => match[1]),
  ),
];

export const getFileIdsOfAllBoards = (): string[] =>
  getBoards().flatMap((board) => getFileIds(readBoardScene(board.id).elements));
