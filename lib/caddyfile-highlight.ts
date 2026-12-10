export type CaddyTokenType =
  | "comment"
  | "site"
  | "directive"
  | "matcher"
  | "placeholder"
  | "string"
  | "path"
  | "address"
  | "value"
  | "brace"
  | "plain";

export type CaddyToken = {
  type: CaddyTokenType;
  value: string;
};

/**
 * Pure color (plus italic for comments) classes so font metrics and character
 * advance widths remain 100% identical to the underlying <textarea>.
 */
export const TOKEN_CLASS_MAP: Record<CaddyTokenType, string> = {
  comment: "text-zinc-400 italic",
  site: "text-violet-700",
  directive: "text-violet-600",
  matcher: "text-fuchsia-700",
  placeholder: "text-amber-700",
  string: "text-emerald-700",
  path: "text-teal-700",
  address: "text-sky-700",
  value: "text-orange-600",
  brace: "text-zinc-500",
  plain: "text-zinc-800",
};

const VALUE_REGEX = /^(?:on|off|true|false|-?\d+(?:\.\d+)?(?:ns|us|µs|ms|s|m|h|d|B|KB|MB|GB|KiB|MiB|GiB)?)$/i;
const ADDRESS_REGEX = /^(?:[a-zA-Z0-9._-]+)?:\d{1,5}(?:\/[^\s]*)?$/;

function isWhitespaceChar(ch: string): boolean {
  return ch === " " || ch === "\t" || ch === "\r";
}

function classifyArgumentToken(word: string): CaddyTokenType {
  if (word === "*" || word.startsWith("@")) {
    return "matcher";
  }
  if (word.startsWith("/")) {
    return "path";
  }
  if (VALUE_REGEX.test(word)) {
    return "value";
  }
  if (ADDRESS_REGEX.test(word)) {
    return "address";
  }
  return "plain";
}

/**
 * Tokenize a Caddyfile line-by-line while preserving every character verbatim
 * so concatenating all token values reproduces `source` byte-for-byte.
 */
export function tokenizeCaddyfile(source: string): CaddyToken[][] {
  const lines = source.split("\n");
  let braceDepth = 0;

  return lines.map((line) => {
    const tokens: CaddyToken[] = [];
    let i = 0;
    let seenNonWhitespace = false;

    while (i < line.length) {
      const ch = line[i];

      // Preserve spaces, tabs, and CR verbatim
      if (isWhitespaceChar(ch)) {
        let end = i + 1;
        while (end < line.length && isWhitespaceChar(line[end])) {
          end += 1;
        }
        tokens.push({ type: "plain", value: line.slice(i, end) });
        i = end;
        continue;
      }

      // Caddyfile comments start with # at line start or after whitespace
      if (ch === "#" && (i === 0 || isWhitespaceChar(line[i - 1]))) {
        tokens.push({ type: "comment", value: line.slice(i) });
        break;
      }

      // Double-quoted or backtick strings
      if (ch === '"' || ch === "`") {
        const quote = ch;
        let end = i + 1;
        while (end < line.length) {
          if (quote === '"' && line[end] === "\\") {
            end += 2;
            continue;
          }
          if (line[end] === quote) {
            end += 1;
            break;
          }
          end += 1;
        }
        tokens.push({ type: "string", value: line.slice(i, end) });
        seenNonWhitespace = true;
        i = end;
        continue;
      }

      // Caddy placeholder ({$ENV}, {http.request.uri}, etc.) vs block opener {
      if (ch === "{") {
        const next = line[i + 1];
        if (next && !isWhitespaceChar(next)) {
          const closeIdx = line.indexOf("}", i + 1);
          if (closeIdx !== -1) {
            const candidate = line.slice(i, closeIdx + 1);
            if (!/\s/.test(candidate)) {
              tokens.push({ type: "placeholder", value: candidate });
              seenNonWhitespace = true;
              i = closeIdx + 1;
              continue;
            }
          }
        }
        tokens.push({ type: "brace", value: "{" });
        braceDepth += 1;
        seenNonWhitespace = true;
        i += 1;
        continue;
      }

      if (ch === "}") {
        tokens.push({ type: "brace", value: "}" });
        braceDepth = Math.max(0, braceDepth - 1);
        seenNonWhitespace = true;
        i += 1;
        continue;
      }

      // Non-whitespace word token (stop before whitespace or block brace)
      let end = i + 1;
      while (end < line.length && !isWhitespaceChar(line[end]) && line[end] !== "{" && line[end] !== "}") {
        end += 1;
      }
      const word = line.slice(i, end);

      let type: CaddyTokenType;
      if (braceDepth === 0) {
        type = "site";
      } else if (!seenNonWhitespace) {
        type = word.startsWith("@") ? "matcher" : "directive";
      } else {
        type = classifyArgumentToken(word);
      }

      tokens.push({ type, value: word });
      seenNonWhitespace = true;
      i = end;
    }

    return tokens;
  });
}
