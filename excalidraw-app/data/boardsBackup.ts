import { serializeAsJSON } from "@excalidraw/excalidraw/data/json";
import { getMany, setMany } from "idb-keyval";

import type { BinaryFileData, BinaryFiles } from "@excalidraw/excalidraw/types";

import { createBoardFromScene, getBoards, readBoardScene } from "./boards";
import { filesStore } from "./LocalData";

const BACKUP_TYPE = "excalidraw-boards";

/** all boards, with their images, as one JSON file */
export const createBackup = async (): Promise<Blob> => {
  const boards = [];
  for (const { id, name } of getBoards()) {
    const stored = readBoardScene(id);
    const elements = JSON.parse(stored.elements);
    const fileIds: string[] = elements.flatMap((element: any) =>
      element.fileId ? [element.fileId] : [],
    );
    const files: BinaryFiles = {};
    for (const file of await getMany<BinaryFileData | undefined>(
      fileIds,
      filesStore,
    )) {
      if (file) {
        files[file.id] = file;
      }
    }
    boards.push({
      name,
      // the same as an .excalidraw file
      scene: JSON.parse(
        serializeAsJSON(elements, JSON.parse(stored.appState), files, "local"),
      ),
    });
  }
  return new Blob([JSON.stringify({ type: BACKUP_TYPE, version: 1, boards })], {
    type: "application/json",
  });
};

/** Adds the boards of a backup next to the current ones. Returns how many. */
export const restoreBackup = async (json: string): Promise<number> => {
  let backup: any = null;
  try {
    backup = JSON.parse(json);
  } catch {
    // reported below
  }
  if (
    backup?.type !== BACKUP_TYPE ||
    !Array.isArray(backup.boards) ||
    !backup.boards.every(
      (board: any) =>
        typeof board?.name === "string" && Array.isArray(board.scene?.elements),
    )
  ) {
    throw new Error("This file isn't a boards backup.");
  }

  for (const { name, scene } of backup.boards) {
    const files = Object.values<any>(scene.files || {}).filter(
      (file) =>
        typeof file?.id === "string" && typeof file.dataURL === "string",
    );
    await setMany(
      files.map((file) => [file.id, { ...file, lastRetrieved: Date.now() }]),
      filesStore,
    );
    createBoardFromScene(name, {
      elements: JSON.stringify(scene.elements),
      appState: JSON.stringify(scene.appState || {}),
    });
  }
  return backup.boards.length;
};
