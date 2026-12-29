import { useEffect, useRef } from "react";
import { ImagePlus } from "lucide-react";
import { type EditorProps } from "./Grid";
import {
  useDraftInput,
  type ApplyDraft,
  type FieldActivity,
} from "./useDraftInput";
import { textAnchor } from "./officeSelection";
import { Modal } from "./ui";
import { t, type List, useData } from "./api";
export function Write({
  value,
  apply,
  activity,
  label,
  mark,
  target,
  range,
  disabled = false,
}: {
  value: string;
  apply: ApplyDraft;
  activity: FieldActivity;
  label: string;
  mark?: (value: string) => void;
  target: string;
  range?: EditorProps["range"];
  disabled?: boolean;
}) {
  const input = useDraftInput(
    value,
    (v) => ({ op: "set", target, value: v }),
    apply,
    activity,
  );
  const text = input.text;
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = field.current;
    if (!el || !mark || !target || value !== text) return;
    const remember = () => {
      if (el === document.activeElement && el.value === text)
        mark(textAnchor(target, text, el.selectionStart, el.selectionEnd));
    };
    // Touch selection handles and keyboard shortcuts can change a textarea
    // selection without a mouseup or keyup reaching React.
    el.addEventListener("selectionchange", remember);
    el.addEventListener("select", remember);
    return () => {
      el.removeEventListener("selectionchange", remember);
      el.removeEventListener("select", remember);
    };
  }, [text, value, mark, target]);
  useEffect(() => {
    if (
      !range ||
      !field.current ||
      range.key !== target ||
      field.current === document.activeElement
    )
      return;
    const chars = Array.from(value);
    if (range.end <= chars.length)
      field.current.setSelectionRange(
        chars.slice(0, range.start).join("").length,
        chars.slice(0, range.end).join("").length,
      );
  }, [value, target, range?.key, range?.start, range?.end]);
  return (
    <textarea
      ref={field}
      readOnly={disabled}
      aria-label={label}
      value={text}
      rows={Math.min(14, Math.max(2, text.split("\n").length))}
      onChange={(e) => input.change(e.target.value)}
      onSelect={(event) => {
        if (!mark || !target || value !== text) return;
        const { selectionStart, selectionEnd } = event.currentTarget;
        mark(textAnchor(target, text, selectionStart, selectionEnd));
      }}
      onBlur={input.blur}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === "Escape") {
          e.stopPropagation();
          input.cancel();
        } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey))
          e.currentTarget.blur();
      }}
    />
  );
}
export function PickImage({
  set,
  close,
}: {
  set: (s: string) => void;
  close: () => void;
}) {
  const { data } = useData<List>("items?kind=file");
  return (
    <Modal title={t("Bild wählen", "Select image")} close={close}>
      <div className="choiceList">
        {data?.items
          .filter((f) => f.meta.type === "image")
          .map((f) => (
            <div key={f.id} className="entry">
              <button
                className="grow"
                onClick={() => {
                  set(f.id);
                  close();
                }}
              >
                <ImagePlus />
                {f.name}
              </button>
            </div>
          ))}
        <small>
          {t(
            "Eigene Bilder im selben Projekt können eingefügt werden.",
            "You can insert your own images from the same project.",
          )}
        </small>
      </div>
    </Modal>
  );
}
