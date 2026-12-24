// Where menus open. Shared so every menu fits inside the window: it flips or shifts when there
// isn't room, and a menu taller than the window scrolls instead of running off the edge.
import type { PositioningProps, PositioningVirtualElement } from "@fluentui/react-components";

const FIT: PositioningProps = { autoSize: "height", overflowBoundaryPadding: 6 };

/** A right-click menu at the pointer: below it if it fits, else above, else moved up until it fits. */
export const pointMenu = (target: PositioningVirtualElement | undefined): PositioningProps => ({
  ...FIT, target, position: "below", align: "start", shiftToCoverTarget: true,
});

/** A submenu (▸): beside its item, kept on screen. */
export const SUB_MENU: PositioningProps = { ...FIT, position: "after", align: "top", fallbackPositions: ["before-top", "after-bottom", "before-bottom"] };

/** A toolbar dropdown. */
export const DROP_MENU: PositioningProps = { ...FIT, position: "below", align: "start" };
