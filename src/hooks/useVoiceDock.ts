import { useRef, type PointerEvent, type RefObject } from "react";
import { useCommittedEffect } from "./useCommittedEffect";
import {
  ORB_SIZE,
  constrainOrb,
  placeOrb,
  readOrbPosition,
  type Point,
} from "@/lib/voice/orb-position";

function frameFor(panel: HTMLElement) {
  const view = window.visualViewport;
  const css = getComputedStyle(panel);
  const x = view?.offsetLeft ?? 0;
  const y = view?.offsetTop ?? 0;
  const inset = (side: string) => 7 + (parseFloat(css.getPropertyValue("--voice-" + side)) || 0);
  return {
    left: x + inset("left"),
    right: x + (view?.width ?? window.innerWidth) - inset("right"),
    top: y + inset("top"),
    bottom: y + (view?.height ?? window.innerHeight) - inset("bottom"),
  };
}

function position(node: HTMLElement, point: Point | null) {
  if (point) {
    node.style.setProperty("--orb-x", Math.round(point.x) + "px");
    node.style.setProperty("--orb-y", Math.round(point.y) + "px");
    node.dataset.detached = "true";
  } else delete node.dataset.detached;
}

// The dock always has a dedicated strip outside the scrolling content.
// Drag the core out of it to work with a 60px orb. Tap to restore controls.
export function useVoiceDock(
  panel: RefObject<HTMLElement | null>,
  visible: boolean,
  canFloat: boolean,
  scope?: string,
) {
  const key = scope ? "snoop:voice-orb:" + scope : null;
  const preference = useRef<Point | null>(null);
  const dragging = useRef<{ id: number; x: number; y: number; moved: boolean } | null>(null);
  const sync = useRef(() => {});
  const suppressClick = useRef(false);

  useCommittedEffect(() => {
    try {
      preference.current = readOrbPosition(key && localStorage.getItem(key));
    } catch {
      preference.current = null;
    }
  }, [key]);

  useCommittedEffect(() => {
    const node = panel.current;
    if (!node || !visible) return;
    let frame = 0;
    const update = () => {
      if (dragging.current?.moved) return;
      const view = window.visualViewport;
      const top = view?.offsetTop ?? 0;
      const height = view?.height ?? innerHeight;
      const body = document.body.style;
      body.setProperty("--voice-pan", top + "px");
      body.setProperty("--voice-viewport", height + "px");
      let spot: Point | null = null;
      if (
        canFloat &&
        preference.current &&
        document.body.dataset.snoopKeyboard !== "true" &&
        !document.querySelector(
          '.premium-menu,[role="alertdialog"],[aria-modal="true"],[role="menu"]',
        )
      ) {
        // Measure the form where it will actually land with no strip. Otherwise
        // a full-height form can alternately leave room above it, then hide it.
        body.setProperty("--gervis-height", Math.ceil(top) + "px");
        const bounds = frameFor(node);
        // Only inspect geometry. Never read field values or page contents.
        const blockers = document.querySelectorAll<HTMLElement>(
          "form,button,a[href],input,textarea,select,[contenteditable=true],[role=button],[role=dialog],[role=alert],[data-voice-field],[data-sonner-toast],.premium-topbar,.premium-bottom-nav,.snoop-desktop-rail,.premium-page-heading",
        );
        const boxes = [];
        for (const element of blockers) {
          if (node.contains(element)) continue;
          const box = element.getBoundingClientRect();
          if (box.width && box.height && box.bottom > bounds.top && box.top < bounds.bottom)
            boxes.push(box);
        }
        spot = placeOrb(preference.current, bounds, boxes);
      }
      position(node, spot);
      const bottom = spot ? top : node.getBoundingClientRect().bottom + 6;
      body.setProperty("--gervis-height", Math.ceil(bottom) + "px");
    };
    sync.current = update;
    const schedule = () => {
      if (!frame)
        frame = requestAnimationFrame(() => {
          frame = 0;
          update();
        });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(node);
    const changes = new MutationObserver((records) => {
      if (preference.current && canFloat && records.some((item) => !node.contains(item.target)))
        schedule();
    });
    changes.observe(document.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-snoop-keyboard", "data-menu-open"],
    });
    const check = () => {
      if (canFloat && preference.current) schedule();
    };
    document.addEventListener("scroll", check, true);
    document.addEventListener("focusin", check);
    window.addEventListener("resize", schedule);
    window.visualViewport?.addEventListener("resize", schedule);
    window.visualViewport?.addEventListener("scroll", schedule);
    return () => {
      observer.disconnect();
      changes.disconnect();
      cancelAnimationFrame(frame);
      document.removeEventListener("scroll", check, true);
      document.removeEventListener("focusin", check);
      window.removeEventListener("resize", schedule);
      window.visualViewport?.removeEventListener("resize", schedule);
      window.visualViewport?.removeEventListener("scroll", schedule);
      for (const property of ["--gervis-height", "--voice-pan", "--voice-viewport"])
        document.body.style.removeProperty(property);
      dragging.current = null;
      suppressClick.current = false;
      sync.current = () => {};
    };
  }, [visible, canFloat, key, panel]);

  function remember(value: Point | null) {
    preference.current = value;
    try {
      if (key) {
        if (value) localStorage.setItem(key, JSON.stringify(value));
        else localStorage.removeItem(key);
      }
    } catch {
      /* The in-memory preference still works in private tabs. */
    }
    sync.current();
  }
  const pointer = (event: PointerEvent<HTMLButtonElement>) => ({
    x: event.clientX - ORB_SIZE / 2,
    y: event.clientY - ORB_SIZE / 2,
  });
  return {
    onPointerDown(event: PointerEvent<HTMLButtonElement>) {
      if (!canFloat || !event.isPrimary || event.button !== 0) return;
      event.currentTarget.setPointerCapture(event.pointerId);
      dragging.current = { ...pointer(event), id: event.pointerId, moved: false };
      suppressClick.current = false;
    },
    onPointerMove(event: PointerEvent<HTMLButtonElement>) {
      const current = dragging.current;
      const node = panel.current;
      if (!node || !current || current.id !== event.pointerId) return;
      const p = pointer(event);
      if (!current.moved && Math.hypot(p.x - current.x, p.y - current.y) < 7) return;
      current.moved = true;
      suppressClick.current = true;
      position(node, constrainOrb(p, frameFor(node)));
    },
    onPointerUp(event: PointerEvent<HTMLButtonElement>) {
      const current = dragging.current;
      if (!current || current.id !== event.pointerId) return;
      dragging.current = null;
      if (!current.moved || !panel.current) return;
      const bounds = frameFor(panel.current);
      const p = constrainOrb(pointer(event), bounds);
      remember({
        x: (p.x - bounds.left) / Math.max(1, bounds.right - bounds.left - ORB_SIZE),
        y: (p.y - bounds.top) / Math.max(1, bounds.bottom - bounds.top - ORB_SIZE),
      });
    },
    onLostPointerCapture() {
      if (dragging.current) {
        dragging.current = null;
        sync.current();
      }
    },
    toggleDock() {
      if (suppressClick.current) {
        suppressClick.current = false;
        return;
      }
      remember(panel.current?.dataset.detached ? null : { x: 1, y: 0.8 });
    },
  };
}
