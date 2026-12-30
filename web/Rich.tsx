import {
  createContext,
  isValidElement,
  memo,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import Markdown, { type Components } from "react-markdown";
import math from "remark-math";
import gfm from "remark-gfm";
import {
  Copy,
  Download,
  PanelRightOpen,
  ListTree,
  WrapText,
} from "lucide-react";
import { type Obj, t, saveText, run } from "./api";
import { Drop, Icon } from "./ui";
import { previewBlocks } from "./markdownBlocks";
import { equationSource, linkAllowed, sourceFile } from "./markdownCode";
import "./markdownCode.css";
import { useHub } from "./state";
function extract(n: ReactNode): string {
  if (typeof n === "string" || typeof n === "number") return String(n);
  if (isValidElement<{ children: ReactNode }>(n))
    return extract(n.props.children);
  return Array.isArray(n) ? n.map(extract).join("") : "";
}
import { copy } from "./Answer";
const FormulaContext = createContext<
  typeof import("./AdvancedText").Formula | undefined
>(undefined);
function Code({ children }: { children?: ReactNode }) {
  const h = useHub();
  const [wrap, setWrap] = useState(false);
  const Formula = useContext(FormulaContext);
  const src = extract(children);
  const lang =
    (isValidElement<Obj>(children) &&
      (children.props["data-original-language"] ??
        children.props.className
          ?.match(/(?:^|\s)language-([\w+#-]{1,34})(?:\s|$)/)?.[1]
          ?.toLowerCase())) ||
    "txt";
  const equation = Formula && equationSource(src, lang);
  const body = (
    <pre
      tabIndex={0}
      role="region"
      aria-label={t("Quelltext", "Source code") + " · " + lang}
    >
      {children}
    </pre>
  );
  return (
    <div className="code" data-wrap={wrap}>
      <div className="spread">
        <span title={lang}>{lang}</span>
        <div className="row">
          <Icon
            label={t("Codezeilen umbrechen", "Wrap code lines")}
            aria-pressed={wrap}
            onClick={() => setWrap(!wrap)}
          >
            <WrapText />
          </Icon>
          <Icon
            label={t("Code öffnen", "Open code")}
            onClick={() => h.open("code", { src, lang })}
          >
            <PanelRightOpen />
          </Icon>
          <Icon
            label={t("Herunterladen", "Download")}
            onClick={() => saveText(src, sourceFile(lang))}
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
      {equation && Formula ? (
        <Formula key={equation} expression={equation}>
          {body}
        </Formula>
      ) : (
        body
      )}
    </div>
  );
}
const plugins = [gfm, math];
const none: any[] = [];
type Props = {
  text: string;
  cite?: (i: number, occurrence: number) => void;
  evidenceOnly?: boolean;
  extra?: any[];
  streaming?: boolean;
  outline?: boolean;
};

const Block = memo(function Block({
  text,
  cite,
  evidenceOnly,
  extra = none,
}: Props) {
  // Keep the same component types while more Markdown is revealed. A fresh
  // link component on every frame unmounts the focused citation button.
  const components = useMemo<Components>(
    () => ({
      pre: Code,
      table: ({ children }) => (
        <div className="tableWrap">
          <table>{children}</table>
        </div>
      ),
      img: ({ alt }) => <em>{alt || t("Bild blockiert", "Image blocked")}</em>,
      a: ({ href, children }) =>
        cite &&
        href &&
        /^#source-[1-9]\d?$/.test(href) &&
        String(children) === href.slice(8) ? (
          <button
            type="button"
            aria-label={t("Quelle ", "Source ") + href.slice(8)}
            className="researchRef"
            onClick={(event) => {
              const button = event.currentTarget;
              const refs = button
                .closest(".prose")
                ?.querySelectorAll(".researchRef");
              cite(
                Number(href.slice(8)) - 1,
                refs ? Array.from(refs).indexOf(button) : -1,
              );
            }}
          >
            {children}
          </button>
        ) : !evidenceOnly && linkAllowed(href) ? (
          <a href={href} target="_blank" rel="noopener noreferrer nofollow">
            {children}
          </a>
        ) : (
          <span>{children}</span>
        ),
    }),
    [cite, evidenceOnly],
  );
  return (
    <Markdown
      remarkPlugins={plugins}
      rehypePlugins={extra}
      components={components}
    >
      {text}
    </Markdown>
  );
});

export function Render({
  text,
  cite,
  evidenceOnly,
  streaming,
  outline,
}: Props) {
  // Keep the same visible Markdown tree while optional syntax support loads.
  // A late code fence should never replace the whole answer with plain text.
  const [extensions, setExtensions] =
    useState<typeof import("./AdvancedText")>();
  const advanced =
    text.includes("$") || text.includes("```") || text.includes("~~~");
  useEffect(() => {
    if (!advanced || extensions) return;
    let active = true;
    void import("./AdvancedText")
      .then((module) => {
        if (active) setExtensions(module);
      })
      .catch(() => {
        /* Keep basic code and math readable offline. */
      });
    return () => {
      active = false;
    };
  }, [advanced, extensions]);
  const extra =
    advanced && extensions
      ? streaming || text.length > 150000
        ? extensions.formulas
        : extensions.syntax
      : none;
  const root = useRef<HTMLDivElement>(null);
  // Keep the actual inline button mounted while its dialog opens. The caller
  // can refresh its message and handler without losing keyboard focus on close.
  const citation = useRef(cite);
  useLayoutEffect(() => {
    citation.current = cite;
  }, [cite]);
  const onCite = useCallback(
    (i: number, occurrence: number) => citation.current?.(i, occurrence),
    [],
  );
  const jump = useRef<HTMLElement | null>(null);
  const [sections, setSections] = useState<HTMLElement[]>([]);
  const index = !!outline && !streaming && text.length >= 800;
  const finished = index ? text : "";
  useLayoutEffect(() => {
    if (!finished || !root.current) return;
    const headings = Array.from(
      root.current.querySelectorAll<HTMLElement>("h1,h2,h3,h4,h5,h6"),
    ).filter((el) => el.textContent?.trim());
    setSections(headings.length > 1 ? headings : []);
    jump.current = null;
  }, [finished, extra]);
  // The actual parsed headings are the index. Hashes in code blocks are
  // never entries and duplicate titles still select the right paragraph.
  return (
    <div className="prose" ref={root}>
      {index && sections.length > 0 && (
        <Drop
          trigger={
            <button type="button" className="answerSections">
              <ListTree /> {t("Abschnitte", "Sections")}
            </button>
          }
          focusTarget={() => {
            const result = jump.current;
            jump.current = null;
            return result;
          }}
          items={sections.map((heading, i) => ({
            label: i + 1 + ". " + heading.textContent!.trim().slice(0, 100),
            click: () => {
              heading.tabIndex = -1;
              jump.current = heading;
            },
          }))}
        />
      )}
      <FormulaContext.Provider
        value={!streaming ? extensions?.Formula : undefined}
      >
        {(streaming ? previewBlocks(text) : [text]).map((part, i) => (
          <Block
            key={i}
            text={part}
            cite={cite ? onCite : undefined}
            evidenceOnly={evidenceOnly}
            extra={extra}
          />
        ))}
      </FormulaContext.Provider>
    </div>
  );
}
