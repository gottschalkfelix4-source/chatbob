import { isValidElement, type ReactNode } from "react";
import Markdown from "react-markdown";
import math from "remark-math";
import gfm from "remark-gfm";
import { Copy, Download, PanelRightOpen } from "lucide-react";
import { type Obj, t, saveText, run } from "./api";
import { Icon } from "./ui";
import { useHub } from "./state";
function extract(n: ReactNode): string {
  if (typeof n === "string" || typeof n === "number") return String(n);
  if (isValidElement<{ children: ReactNode }>(n))
    return extract(n.props.children);
  return Array.isArray(n) ? n.map(extract).join("") : "";
}
import { copy } from "./Answer";
function Code({ children }: { children?: ReactNode }) {
  const h = useHub();
  const src = extract(children);
  const lang =
    (isValidElement<Obj>(children) &&
      children.props.className?.match(/language-([\w+#-]+)/)?.[1]) ||
    "txt";
  return (
    <div className="code">
      <div className="spread">
        <span>{lang}</span>
        <div className="row">
          <Icon
            label={t("Code öffnen", "Open code")}
            onClick={() => h.open("code", { src, lang })}
          >
            <PanelRightOpen />
          </Icon>
          <Icon
            label={t("Herunterladen", "Download")}
            onClick={() => saveText(src, "code." + lang)}
          >
            <Download />
          </Icon>
          <Icon
            label={t("Code kopieren", "Copy code")}
            onClick={() => run(() => copy(src))}
          >
            <Copy />
          </Icon>
        </div>
      </div>
      <pre>{children}</pre>
    </div>
  );
}
const plugins = [gfm, math];
export function Render({
  text,
  cite,
  extra = [],
}: {
  text: string;
  cite?: (i: number) => void;
  extra?: any[];
}) {
  return (
    <div className="prose">
      <Markdown
        remarkPlugins={plugins}
        rehypePlugins={extra}
        components={{
          pre: Code,
          table: ({ children }) => (
            <div className="tableWrap">
              <table>{children}</table>
            </div>
          ),
          img: ({ alt }) => (
            <em>{alt || t("Bild blockiert", "Image blocked")}</em>
          ),
          a: ({ href, children }) =>
            cite && href && /^#source-[1-9]\d?$/.test(href) ? (
              <button
                className="researchRef"
                onClick={() => cite(Number(href.slice(8)) - 1)}
              >
                {children}
              </button>
            ) : href && /^https?:\/\//i.test(href) ? (
              <a href={href} target="_blank" rel="noopener noreferrer nofollow">
                {children}
              </a>
            ) : (
              <span>{children}</span>
            ),
        }}
      >
        {text}
      </Markdown>
    </div>
  );
}
