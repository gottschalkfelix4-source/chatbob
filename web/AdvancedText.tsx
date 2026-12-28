import { Render } from "./Rich";
import katex from "rehype-katex";
import highlight from "rehype-highlight";
import "katex/dist/katex.min.css";

const syntax = [
  [katex, { trust: false, maxExpand: 500, maxSize: 10, strict: "warn" }],
  [highlight, { detect: false, ignoreMissing: true }],
];
export default function AdvancedText(props: {
  text: string;
  cite?: (i: number) => void;
}) {
  return <Render {...props} extra={syntax} />;
}
