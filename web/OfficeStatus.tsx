import {
  FileText,
  FileSpreadsheet,
  Presentation,
  LoaderCircle,
} from "lucide-react";
import "./officeStatus.css";

export default function OfficeStatus({
  text,
  ext,
  inline = false,
}: {
  text: string;
  ext?: string;
  inline?: boolean;
}) {
  const Glyph =
    ext === "xlsx" ? FileSpreadsheet : ext === "pptx" ? Presentation : FileText;
  return (
    <span
      role="status"
      aria-live="polite"
      className={"officeStatus" + (inline ? " officeInline" : "")}
    >
      {inline ? (
        <LoaderCircle aria-hidden />
      ) : (
        <span className="officeGlyph">
          <Glyph aria-hidden />
          <i />
        </span>
      )}
      <span>{text}</span>
    </span>
  );
}
