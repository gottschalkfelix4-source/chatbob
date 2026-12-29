import katex from "rehype-katex";
import math from "katex";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { t } from "./api";
import { preserveMathSource } from "./markdownCode";
import highlight from "rehype-highlight";
import "katex/dist/katex.min.css";

export const syntax = [
  preserveMathSource,
  [katex, { trust: false, maxExpand: 500, maxSize: 10, strict: "warn" }],
  [highlight, { detect: false, ignoreMissing: true }],
];
export const formulas = syntax.slice(0, 2);

export function Formula({
  expression,
  children,
}: {
  expression: string;
  children: ReactNode;
}) {
  const target = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);
  useLayoutEffect(() => {
    const node = target.current;
    if (!node) return;
    try {
      math.render(expression, node, {
        displayMode: true,
        trust: false,
        maxExpand: 500,
        maxSize: 10,
        strict: "error",
        throwOnError: true,
      });
    } catch {
      node.replaceChildren();
      setFailed(true);
    }
  }, [expression]);
  if (failed) return children;
  return (
    <>
      <div ref={target} className="formulaPreview" />
      <details className="formulaSource">
        <summary>
          {t("Formel als Code anzeigen", "Show formula source")}
        </summary>
        {children}
      </details>
    </>
  );
}
