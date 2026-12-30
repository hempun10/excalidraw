import { CommandPalette } from "@excalidraw/excalidraw/components/CommandPalette/CommandPalette";
import { DEFAULT_CATEGORIES } from "@excalidraw/excalidraw/components/CommandPalette/categories";
import { gridIcon, PlusIcon } from "@excalidraw/excalidraw/components/icons";
import { useUIAppState } from "@excalidraw/excalidraw/context/ui-appState";

import type { CommandPaletteItem } from "@excalidraw/excalidraw/components/CommandPalette/types";

import { activeBoardId, getBoards, sortByLatest } from "../data/boards";

/** the command palette, with commands to create and open boards */
export const AppCommandPalette = ({
  items,
  onOpenBoard,
  onBoardsOpen,
}: {
  items: CommandPaletteItem[];
  onOpenBoard: (id: string) => void;
  onBoardsOpen: () => void;
}) => {
  // read when the palette opens, as boards also change by a sync
  const isOpen = useUIAppState().openDialog?.name === "commandPalette";
  const boards = isOpen ? sortByLatest(getBoards()) : [];

  return (
    <CommandPalette
      customCommandPaletteItems={[
        {
          label: "Create board",
          category: DEFAULT_CATEGORIES.app,
          icon: PlusIcon,
          keywords: ["new", "add"],
          viewMode: true,
          // starts in the field for the new board's name
          perform: onBoardsOpen,
        },
        {
          label: "Boards",
          category: DEFAULT_CATEGORIES.app,
          icon: gridIcon,
          keywords: ["manage", "rename", "delete", "backup", "sync"],
          viewMode: true,
          perform: onBoardsOpen,
        },
        ...boards.map(({ id, name }) => ({
          // names aren't unique
          id: `board:${id}`,
          label: id === activeBoardId ? `${name} (open now)` : name,
          category: "Boards",
          icon: gridIcon,
          keywords: ["board", "open", "switch"],
          viewMode: true,
          perform: () => {
            if (id !== activeBoardId) {
              onOpenBoard(id);
            }
          },
        })),
        ...items,
      ]}
    />
  );
};
