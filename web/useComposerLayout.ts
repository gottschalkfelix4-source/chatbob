import { useEffect, useLayoutEffect, type RefObject } from "react";
import { reduceMotion } from "./streamMotion";

// Use the browser's own line wrapping, including emoji and IME text. In the
// wide layout the empty middle track still has the compact input's width.
export function useComposerLayout(
  box: RefObject<HTMLDivElement | null>,
  field: RefObject<HTMLTextAreaElement | null>,
  text: string,
  scope: string,
  visible: boolean,
) {
  // Browsers also give a pointer-focused textarea :focus-visible. Keep the
  // stronger outline for navigation, shortcuts and keyboard-triggered returns.
  useEffect(() => {
    const show = (event: KeyboardEvent) => {
      if (
        event.key.length > 1 ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey
      )
        box.current?.setAttribute("data-keyboard", "");
    };
    const hide = () => box.current?.removeAttribute("data-keyboard");
    window.addEventListener("keydown", show, true);
    window.addEventListener("pointerdown", hide, true);
    return () => {
      window.removeEventListener("keydown", show, true);
      window.removeEventListener("pointerdown", hide, true);
    };
  }, [box]);
  useLayoutEffect(() => {
    const input = field.current;
    const container = box.current;
    if (!input || !container || !visible) return;
    function fit() {
      if (!input?.clientWidth || !container) return;
      const scroll = input.scrollTop;
      const wide = container.classList.contains("expanded");
      input.style.height = "auto";
      let height = text ? input.scrollHeight : 24;
      let multiline = text.includes("\n") || height > 38;
      if (wide && text && !multiline) {
        const tracks =
          getComputedStyle(container).gridTemplateColumns.split(" ");
        const compact = parseFloat(tracks[1]);
        if (compact > 8) {
          input.style.width = compact - 6 + "px";
          multiline = input.scrollHeight > 38;
          input.style.removeProperty("width");
        } else {
          // A transient zero-width grid track cannot fit any text. Keep the
          // full row until there is room to measure the compact input again.
          multiline = true;
        }
      }
      if (multiline !== wide) {
        container.classList.toggle("expanded", multiline);
        height = text ? input.scrollHeight : 24;
      }
      input.style.height = Math.min(210, height) + "px";
      if (scroll) input.scrollTop = scroll;
    }
    fit();
    let width = container.clientWidth;
    const tools = container.querySelector<HTMLElement>(".composeTools");
    let actions = tools?.clientWidth;
    let frame = 0;
    const observer = new ResizeObserver(() => {
      if (container.clientWidth === width && actions === tools?.clientWidth)
        return;
      width = container.clientWidth;
      actions = tools?.clientWidth;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fit);
    });
    observer.observe(container);
    if (tools) observer.observe(tools);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, [text, scope, visible, field, box]);

  // Only animate the paint layer and the controls. Applying a height
  // transition to the scroller would move the reading position every frame.
  useLayoutEffect(() => {
    const node = box.current;
    const surface = node?.querySelector<HTMLElement>(".composeSurface");
    const input = field.current;
    if (!node || !input || !surface || !visible) return;
    const motion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const actions = node.querySelectorAll<HTMLElement>(
      ".composeTools, .addTool",
    );
    const measure = () => {
      const rect = node.getBoundingClientRect();
      return {
        top: rect.top,
        bottom: rect.bottom,
        width: rect.width,
        height: rect.height,
        text: rect.top + input.offsetTop,
      };
    };
    let previous = measure();
    const animations = new Set<Animation>();
    function clear() {
      animations.forEach((effect) => effect.cancel());
      animations.clear();
    }
    function play(element: HTMLElement, start: Keyframe, end: Keyframe) {
      const effect = element.animate([start, end], {
        duration: 183,
        easing: "cubic-bezier(.15,.83,.25,1)",
      });
      animations.add(effect);
      effect.onfinish = () => animations.delete(effect);
    }
    const observer = new ResizeObserver(() => {
      const old = previous;
      const next = measure();
      previous = next;
      if (next.height === old.height && next.width === old.width) return;
      clear();
      const change = Math.abs(old.height - next.height);
      if (
        reduceMotion() ||
        !old.height ||
        !next.height ||
        change < 10 ||
        change > 170 ||
        old.width !== next.width ||
        Math.abs(old.top - next.top) > change + 10
      )
        return;
      play(
        surface,
        {
          top: old.top - next.top - 1 + "px",
          bottom: next.bottom - old.bottom - 1 + "px",
        },
        { top: "-1px", bottom: "-1px" },
      );
      function glide(element: HTMLElement, delta: number) {
        if (Math.abs(delta) < 1) return;
        play(element, { translate: "0 " + delta + "px" }, { translate: "0 0" });
      }
      actions.forEach((action) => glide(action, old.bottom - next.bottom));
      glide(input, old.text - next.text);
    });
    observer.observe(node);
    motion.addEventListener("change", clear);
    return () => {
      observer.disconnect();
      motion.removeEventListener("change", clear);
      clear();
    };
  }, [scope, visible, box, field]);
}
