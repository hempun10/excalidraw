import React from "react";

import { KEYS } from "@excalidraw/common";

import { Excalidraw, MainMenu } from "../../index";
import { Keyboard } from "../../tests/helpers/ui";
import {
  act,
  render,
  waitFor,
  getByTestId,
  fireEvent,
} from "../../tests/test-utils";

describe("Test <DropdownMenu/>", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("closes on Escape", async () => {
    const { container } = await render(<Excalidraw />);

    expect(window.h.state.openMenu).toBe(null);

    fireEvent.click(getByTestId(container, "main-menu-trigger"));
    expect(window.h.state.openMenu).toBe("canvas");

    await waitFor(() => {
      Keyboard.keyDown(KEYS.ESCAPE);
      expect(window.h.state.openMenu).toBe(null);
    });
  });

  it.each([
    ["main menu", '[data-testid="main-menu-trigger"]'],
    ["more tools", ".App-toolbar__extra-tools-trigger"],
  ])(
    "closes %s on outside pointer and touch events after reopening",
    async (_, triggerSelector) => {
      const { container } = await render(<Excalidraw />);
      const trigger = container.querySelector<HTMLElement>(triggerSelector)!;
      const canvas = container.querySelector<HTMLCanvasElement>("canvas")!;
      const toolbar = getByTestId(container, "toolbar-rectangle");

      for (const outsideTarget of [canvas, toolbar]) {
        for (const event of [fireEvent.pointerDown, fireEvent.touchStart]) {
          fireEvent.click(trigger);
          await waitFor(() => {
            expect(
              container.querySelector('[data-testid="dropdown-menu"]'),
            ).not.toBeNull();
          });

          event(outsideTarget);
          await waitFor(() => {
            expect(
              container.querySelector('[data-testid="dropdown-menu"]'),
            ).toBeNull();
          });
        }
      }
    },
  );

  it("closes the canvas background picker when a submenu opens", async () => {
    // the picker's arrow is measured by Radix
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    const { container } = await render(
      <Excalidraw>
        <MainMenu>
          <MainMenu.DefaultItems.Preferences />
          <MainMenu.DefaultItems.ChangeCanvasBackground />
        </MainMenu>
      </Excalidraw>,
    );
    const query = (selector: string) =>
      container.ownerDocument.querySelector<HTMLElement>(selector);

    fireEvent.click(getByTestId(container, "main-menu-trigger"));
    await waitFor(() =>
      expect(query('[data-openpopup="canvasBackground"]')).not.toBeNull(),
    );
    fireEvent.click(query('[data-openpopup="canvasBackground"]')!);
    await waitFor(() =>
      expect(window.h.state.openPopup).toBe("canvasBackground"),
    );

    fireEvent.click(query(".dropdown-menu__submenu-trigger")!);
    await waitFor(() => expect(query(".dropdown-submenu")).not.toBeNull());
    expect(window.h.state.openPopup).toBe(null);

    // the picker moves the focus shortly after it closes
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(query(".dropdown-submenu")).not.toBeNull();
  });
});
