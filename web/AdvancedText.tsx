import katex from "rehype-katex";
import highlight from "rehype-highlight";
import "katex/dist/katex.min.css";

export const syntax = [
  [katex, { trust: false, maxExpand: 500, maxSize: 10, strict: "warn" }],
  [highlight, { detect: false, ignoreMissing: true }],
];
export const formulas = syntax.slice(0, 1);
