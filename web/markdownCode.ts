const languages = new Map<string, string>(
  Object.entries({
    python: "py",
    py: "py",
    javascript: "js",
    js: "js",
    typescript: "ts",
    ts: "ts",
    json: "json",
    html: "html",
    css: "css",
    sql: "sql",
    markdown: "md",
    md: "md",
    text: "txt",
    plaintext: "txt",
    shell: "sh",
    bash: "sh",
    sh: "sh",
    "c++": "cpp",
    "c#": "cs",
    cpp: "cpp",
    c: "c",
    java: "java",
    rust: "rs",
    go: "go",
    kotlin: "kt",
    r: "r",
    ruby: "rb",
    xml: "xml",
    yaml: "yaml",
    yml: "yml",
    tex: "tex",
    latex: "tex",
    katex: "tex",
    math: "tex",
    equation: "tex",
    csv: "csv",
  }),
);

export function sourceFile(language: string) {
  return "code." + (languages.get(language.toLowerCase()) || "txt");
}

export function linkAllowed(href?: string) {
  if (
    !href ||
    !/^https?:\/\//i.test(href) ||
    /[\u0000-\u001f\u007f\\]/u.test(href)
  )
    return false;
  try {
    const url = new URL(href);
    return !!url.hostname && !url.username && !url.password;
  } catch {
    return false;
  }
}

// Preview only a deliberately labelled equation or complete delimiters in
// an unlabeled fence. Source code and spreadsheet formulas stay literal.
export function equationSource(raw: string, language: string) {
  if (raw.length > 4096) return;
  const math = /^(?:latex|tex|math|katex|equation|formula)$/i.test(language);
  const unlabeled = /^(?:txt|text|plaintext)$/i.test(language);
  if (!math && !unlabeled) return;
  let value = raw.trim();
  const wrappers = [
    ["$$", "$$"],
    ["\\[", "\\]"],
    ["\\(", "\\)"],
    ["$", "$"],
  ];
  const pair = wrappers.find(
    ([left, right]) =>
      value.startsWith(left) &&
      value.endsWith(right) &&
      value.length > left.length + right.length,
  );
  if (pair) value = value.slice(pair[0].length, -pair[1].length).trim();
  if (!pair && !math) return;
  if (
    !value ||
    value.startsWith("=") ||
    /\\(?:documentclass|usepackage|input|include|url|href|html|def|newcommand|renewcommand|begin\s*\{document\})/i.test(
      value,
    )
  )
    return;
  return value;
}

type Node = {
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: Node[];
};
// rehype-katex replaces an entire language-math fence by default. Keep the
// source and its controls. Leave inline and display math nodes unchanged.
export function preserveMathSource() {
  return (root: Node) => {
    const visit = (node: Node) => {
      const code = node.tagName === "pre" ? node.children?.[0] : undefined;
      const props = code?.tagName === "code" ? code.properties : undefined;
      const classes = props?.className;
      if (
        props &&
        Array.isArray(classes) &&
        classes.includes("language-math") &&
        !classes.includes("math-display")
      ) {
        props.className = ["language-tex"];
        props["data-original-language"] = "math";
      }
      node.children?.forEach(visit);
    };
    visit(root);
  };
}
