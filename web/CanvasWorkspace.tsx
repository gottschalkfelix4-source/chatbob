import type { Ref, Obj } from "./api";
import type { EditorProps } from "./Grid";
import Board from "./Board";
import ModelViewer from "./ModelViewer";
import "./canvas-workspace.css";

export interface CanvasProps extends EditorProps {
  file: Ref;
  original: Obj;
  ops: Obj[];
  canDownload: boolean;
  setZoom: (zoom: number) => void;
}

export default function CanvasWorkspace(props: CanvasProps) {
  return props.v.type === "board" ? (
    <Board {...props} />
  ) : (
    <ModelViewer mesh={props.v.mesh} file={props.file} />
  );
}
