import {
  createHighlighterCore,
  type HighlighterCore,
  type LanguageRegistration,
  type ThemeRegistration,
} from "@shikijs/core";
import { createJavaScriptRegexEngine } from "@shikijs/engine-javascript";
import { tokenizeCaddyfile, type CaddyTokenType } from "./caddyfile-highlight";

export type CodeLanguage =
  | "html"
  | "css"
  | "scss"
  | "less"
  | "javascript"
  | "jsx"
  | "typescript"
  | "tsx"
  | "php"
  | "json"
  | "jsonc"
  | "markdown"
  | "mdx"
  | "xml"
  | "yaml"
  | "toml"
  | "ini"
  | "shellscript"
  | "dotenv"
  | "sql"
  | "docker"
  | "make"
  | "caddyfile"
  | "plain";

export type HighlightedToken = {
  content: string;
  color?: string;
  italic?: boolean;
};

type ShikiLang = Exclude<CodeLanguage, "caddyfile" | "plain">;
type LangModuleLoader = () => Promise<{
  default: LanguageRegistration | LanguageRegistration[];
}>;

const DEFAULT_FG = "#27272A";

/**
 * Custom light TextMate theme tailored to FrankenPanel's zinc & pastel-violet palette.
 * Never sets `bold` fontStyle so `<pre>` glyph widths stay 100% identical to `<textarea>`.
 */
const FRANKENPANEL_LIGHT_THEME: ThemeRegistration = {
  name: "frankenpanel-light",
  type: "light",
  colors: {
    "editor.foreground": DEFAULT_FG,
    "editor.background": "#FFFFFF",
  },
  tokenColors: [
    {
      scope: ["comment", "punctuation.definition.comment"],
      settings: { foreground: "#A1A1AA", fontStyle: "italic" },
    },
    {
      scope: [
        "keyword",
        "storage.type",
        "storage.modifier",
        "keyword.control",
        "keyword.operator.new",
        "keyword.operator.expression",
        "keyword.operator.logical",
        "keyword.operator.word",
      ],
      settings: { foreground: "#7C3AED" },
    },
    {
      scope: [
        "entity.name.tag",
        "meta.tag.sgml.doctype",
        "markup.heading",
        "entity.name.section",
      ],
      settings: { foreground: "#6D28D9" },
    },
    {
      scope: [
        "entity.other.attribute-name",
        "entity.other.attribute-name.id",
        "entity.other.attribute-name.class",
        "keyword.other.unit",
        "support.type.vendored.property-name",
      ],
      settings: { foreground: "#A21CAF" },
    },
    {
      scope: [
        "support.type.property-name",
        "meta.object-literal.key",
        "variable.other.property",
        "variable.other.object.property",
        "entity.name.type",
        "support.class",
        "support.type",
      ],
      settings: { foreground: "#0369A1" },
    },
    {
      scope: [
        "string",
        "punctuation.definition.string",
        "markup.inline.raw",
        "markup.fenced_code",
      ],
      settings: { foreground: "#047857" },
    },
    {
      scope: [
        "constant.numeric",
        "constant.language",
        "constant.other.color",
        "support.constant",
        "constant.character.escape",
      ],
      settings: { foreground: "#EA580C" },
    },
    {
      scope: [
        "variable",
        "variable.language",
        "variable.parameter",
        "variable.other.php",
        "punctuation.definition.variable",
        "punctuation.definition.template-expression",
        "punctuation.section.embedded",
      ],
      settings: { foreground: "#E11D48" },
    },
    {
      scope: [
        "entity.name.function",
        "support.function",
        "meta.function-call",
        "entity.name.method",
      ],
      settings: { foreground: "#4F46E5" },
    },
    {
      scope: ["keyword.operator", "keyword.operator.assignment"],
      settings: { foreground: "#71717A" },
    },
    {
      scope: [
        "punctuation",
        "meta.brace",
        "punctuation.definition.tag",
        "punctuation.separator",
        "punctuation.terminator",
      ],
      settings: { foreground: "#A1A1AA" },
    },
  ],
};

const CADDY_STYLE_MAP: Record<CaddyTokenType, { color: string; italic?: boolean }> = {
  comment: { color: "#A1A1AA", italic: true },
  site: { color: "#6D28D9" },
  directive: { color: "#7C3AED" },
  matcher: { color: "#A21CAF" },
  placeholder: { color: "#B45309" },
  string: { color: "#047857" },
  path: { color: "#0369A1" },
  address: { color: "#4F46E5" },
  value: { color: "#EA580C" },
  brace: { color: "#71717A" },
  plain: { color: DEFAULT_FG },
};

const LANG_LOADERS: Record<ShikiLang, LangModuleLoader> = {
  html: () => import("@shikijs/langs/html"),
  css: () => import("@shikijs/langs/css"),
  scss: () => import("@shikijs/langs/scss"),
  less: () => import("@shikijs/langs/less"),
  javascript: () => import("@shikijs/langs/javascript"),
  jsx: () => import("@shikijs/langs/jsx"),
  typescript: () => import("@shikijs/langs/typescript"),
  tsx: () => import("@shikijs/langs/tsx"),
  php: () => import("@shikijs/langs/php"),
  json: () => import("@shikijs/langs/json"),
  jsonc: () => import("@shikijs/langs/jsonc"),
  markdown: () => import("@shikijs/langs/markdown"),
  mdx: () => import("@shikijs/langs/mdx"),
  xml: () => import("@shikijs/langs/xml"),
  yaml: () => import("@shikijs/langs/yaml"),
  toml: () => import("@shikijs/langs/toml"),
  ini: () => import("@shikijs/langs/ini"),
  shellscript: () => import("@shikijs/langs/shellscript"),
  dotenv: () => import("@shikijs/langs/dotenv"),
  sql: () => import("@shikijs/langs/sql"),
  docker: () => import("@shikijs/langs/docker"),
  make: () => import("@shikijs/langs/make"),
};

const EDITABLE_EXTENSIONS = new Set([
  ".html",
  ".htm",
  ".css",
  ".scss",
  ".less",
  ".js",
  ".mjs",
  ".cjs",
  ".jsx",
  ".ts",
  ".tsx",
  ".json",
  ".jsonc",
  ".php",
  ".phtml",
  ".xml",
  ".svg",
  ".md",
  ".mdx",
  ".txt",
  ".yml",
  ".yaml",
  ".toml",
  ".ini",
  ".conf",
  ".env",
  ".sh",
  ".bash",
  ".sql",
  ".htaccess",
  ".gitignore",
  ".dockerignore",
]);

const EDITABLE_EXACT_NAMES = new Set([
  "caddyfile",
  "dockerfile",
  "makefile",
  ".env",
  ".htaccess",
  ".gitignore",
  ".dockerignore",
]);

let highlighterPromise: Promise<HighlighterCore> | null = null;
let highlighterInstance: HighlighterCore | null = null;
const loadedLanguages = new Set<string>();
const languageLoadPromises = new Map<string, Promise<void>>();

async function getHighlighter(): Promise<HighlighterCore> {
  if (highlighterInstance) return highlighterInstance;
  if (!highlighterPromise) {
    highlighterPromise = createHighlighterCore({
      themes: [FRANKENPANEL_LIGHT_THEME],
      langs: [],
      engine: createJavaScriptRegexEngine({ forgiving: true }),
    }).then((instance) => {
      highlighterInstance = instance;
      return instance;
    });
  }
  return highlighterPromise;
}

export async function ensureLanguageLoaded(language: CodeLanguage): Promise<void> {
  if (language === "plain" || language === "caddyfile") return;
  if (loadedLanguages.has(language)) return;

  const existing = languageLoadPromises.get(language);
  if (existing) return existing;

  const loader = LANG_LOADERS[language];
  const promise = (async () => {
    const highlighter = await getHighlighter();
    await highlighter.loadLanguage(loader);
    for (const id of highlighter.getLoadedLanguages()) {
      loadedLanguages.add(id);
    }
    loadedLanguages.add(language);
  })().catch((err) => {
    languageLoadPromises.delete(language);
    throw err;
  });

  languageLoadPromises.set(language, promise);
  return promise;
}

function extractExtension(filename: string): string {
  const lower = filename.trim().toLowerCase();
  const dotIdx = lower.lastIndexOf(".");
  if (dotIdx === -1) return "";
  return lower.slice(dotIdx);
}

export function isHtmlFileName(name: string): boolean {
  const ext = extractExtension(name);
  return ext === ".html" || ext === ".htm";
}

export function isPreviewableAssetFileName(name: string): boolean {
  const ext = extractExtension(name);
  return ext === ".css" || ext === ".js" || ext === ".mjs";
}

export function isEditableTextFileName(name: string): boolean {
  const lower = name.trim().toLowerCase();
  if (!lower) return false;
  if (EDITABLE_EXACT_NAMES.has(lower) || lower.startsWith(".env.")) {
    return true;
  }
  return EDITABLE_EXTENSIONS.has(extractExtension(lower));
}

export function detectCodeLanguage(filename: string): CodeLanguage {
  const lower = filename.trim().toLowerCase();
  if (lower === "caddyfile" || lower.startsWith("caddyfile.")) return "caddyfile";
  if (lower === "dockerfile" || lower.startsWith("dockerfile.")) return "docker";
  if (lower === "makefile") return "make";
  if (lower === ".env" || lower.startsWith(".env.")) return "dotenv";

  switch (extractExtension(lower)) {
    case ".html":
    case ".htm":
      return "html";
    case ".xml":
    case ".svg":
      return "xml";
    case ".css":
      return "css";
    case ".scss":
      return "scss";
    case ".less":
      return "less";
    case ".js":
    case ".mjs":
    case ".cjs":
      return "javascript";
    case ".jsx":
      return "jsx";
    case ".ts":
      return "typescript";
    case ".tsx":
      return "tsx";
    case ".php":
    case ".phtml":
      return "php";
    case ".json":
      return "json";
    case ".jsonc":
      return "jsonc";
    case ".md":
      return "markdown";
    case ".mdx":
      return "mdx";
    case ".yml":
    case ".yaml":
      return "yaml";
    case ".toml":
      return "toml";
    case ".ini":
    case ".conf":
    case ".htaccess":
      return "ini";
    case ".sh":
    case ".bash":
      return "shellscript";
    case ".sql":
      return "sql";
    default:
      return "plain";
  }
}

export function getLanguageLabel(language: CodeLanguage): string {
  switch (language) {
    case "html":
      return "HTML";
    case "xml":
      return "XML";
    case "css":
      return "CSS";
    case "scss":
      return "SCSS";
    case "less":
      return "Less";
    case "javascript":
      return "JS";
    case "jsx":
      return "JSX";
    case "typescript":
      return "TS";
    case "tsx":
      return "TSX";
    case "php":
      return "PHP";
    case "json":
      return "JSON";
    case "jsonc":
      return "JSONC";
    case "markdown":
      return "Markdown";
    case "mdx":
      return "MDX";
    case "yaml":
      return "YAML";
    case "toml":
      return "TOML";
    case "ini":
      return "INI";
    case "shellscript":
      return "Shell";
    case "dotenv":
      return "Env";
    case "sql":
      return "SQL";
    case "docker":
      return "Docker";
    case "make":
      return "Make";
    case "caddyfile":
      return "Caddyfile";
    case "plain":
      return "Text";
  }
}

function toPlainLines(source: string): HighlightedToken[][] {
  return source
    .split("\n")
    .map((line) => (line ? [{ content: line, color: DEFAULT_FG }] : []));
}

/**
 * Highlight source code synchronously once its Shiki TextMate grammar is loaded,
 * falling back cleanly to plain monochrome lines while lazy-loading.
 */
export function highlightCodeSync(
  source: string,
  language: CodeLanguage,
  grammarLoaded = true
): HighlightedToken[][] {
  if (language === "caddyfile") {
    return tokenizeCaddyfile(source).map((line) =>
      line.map((tok) => {
        const style = CADDY_STYLE_MAP[tok.type];
        return {
          content: tok.value,
          color: style.color,
          italic: style.italic,
        };
      })
    );
  }

  if (
    !grammarLoaded ||
    language === "plain" ||
    !highlighterInstance ||
    !loadedLanguages.has(language)
  ) {
    return toPlainLines(source);
  }

  try {
    const tokenLines = highlighterInstance.codeToTokensBase(source, {
      lang: language,
      theme: "frankenpanel-light",
    });

    return tokenLines.map((line) =>
      line.map((tok) => ({
        content: tok.content,
        color: tok.color || DEFAULT_FG,
        italic: Boolean(tok.fontStyle && (tok.fontStyle & 1)),
      }))
    );
  } catch {
    return toPlainLines(source);
  }
}
