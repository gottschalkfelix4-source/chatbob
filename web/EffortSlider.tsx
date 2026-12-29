import {
  useLayoutEffect,
  useRef,
  type CSSProperties,
  type PointerEvent,
  type RefObject,
} from "react";

type Drag = {
  id: number;
  start: number;
  label: number;
  previous: number;
  moved: boolean;
  left: number;
  width: number;
};

// Keep a native range for assistive technologies and keyboard operation.
// Follow the pointer continuously, but never send a fractional setting.
export function EffortSlider({
  input,
  labels,
  index,
  name,
  onSelect,
}: {
  input: RefObject<HTMLInputElement | null>;
  labels: string[];
  index: number;
  name: string;
  onSelect: (step: number) => void;
}) {
  const max = labels.length - 1;
  const drag = useRef<Drag | null>(null);
  const track = useRef<HTMLDivElement>(null);
  const position = (clientX: number, gesture: Drag) =>
    Math.max(0, Math.min(1, (clientX - gesture.left) / gesture.width));

  function change(e: PointerEvent<HTMLInputElement>, gesture: Drag) {
    const ratio = position(e.clientX, gesture);
    if (Math.abs(e.clientX - gesture.start) > 2) gesture.moved = true;
    if (gesture.moved && track.current) {
      track.current.style.setProperty("--drag", ratio * 100 + "%");
      track.current.dataset.tracking = "true";
    }
    const selected = Math.round(ratio * max);
    if (selected !== gesture.label) {
      gesture.label = selected;
      onSelect(selected);
    }
  }

  function begin(e: PointerEvent<HTMLInputElement>) {
    if (
      e.button !== 0 ||
      !e.isPrimary ||
      drag.current ||
      window.matchMedia("(forced-colors: active)").matches
    )
      return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 28) return;
    e.preventDefault();
    e.currentTarget.focus({ preventScroll: true });
    e.currentTarget.setPointerCapture(e.pointerId);
    const gesture = {
      id: e.pointerId,
      start: e.clientX,
      label: index,
      previous: index,
      moved: false,
      left: rect.x + 14,
      width: rect.width - 28,
    };
    drag.current = gesture;
    change(e, gesture);
  }
  function finish(e: PointerEvent<HTMLInputElement>, cancelled = false) {
    const gesture = drag.current;
    if (!gesture || gesture.id !== e.pointerId) return;
    if (!cancelled) change(e, gesture);
    else if (gesture.previous !== gesture.label) onSelect(gesture.previous);
    drag.current = null;
    if (track.current) {
      delete track.current.dataset.tracking;
      track.current.style.removeProperty("--drag");
    }
    if (e.currentTarget.hasPointerCapture(e.pointerId))
      e.currentTarget.releasePointerCapture(e.pointerId);
  }
  useLayoutEffect(
    () => () => {
      drag.current = null;
    },
    [],
  );
  return (
    <div
      ref={track}
      className="effortTrack"
      style={{ "--progress": (100 * index) / max + "%" } as CSSProperties}
    >
      <div className="effortStops" aria-hidden="true">
        {labels.map((level, i) => (
          <i
            key={i}
            style={{ left: (100 * i) / max + "%" }}
            data-passed={i < index}
          />
        ))}
        <span />
      </div>
      <input
        ref={input}
        type="range"
        min={0}
        max={max}
        step={1}
        value={index}
        aria-label={name}
        aria-valuetext={labels[index]}
        onChange={(e) => {
          if (!drag.current) onSelect(Number(e.target.value));
        }}
        onPointerDown={begin}
        onPointerMove={(e) => {
          if (drag.current?.id === e.pointerId) change(e, drag.current);
        }}
        onPointerUp={(e) => finish(e)}
        onPointerCancel={(e) => finish(e, true)}
        onLostPointerCapture={(e) => finish(e, true)}
      />
    </div>
  );
}
