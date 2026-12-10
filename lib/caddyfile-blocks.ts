import type { ConfiguredDomain } from "./caddy";

export type CaddyfileBlock = {
  header: string;
  isGlobalOptions: boolean;
  startOffset: number;
  endOffset: number;
  text: string;
};

/**
 * Parse top-level blocks (global options and site blocks) from a Caddyfile.
 */
export function parseCaddyfileBlocks(content: string): CaddyfileBlock[] {
  const blocks: CaddyfileBlock[] = [];
  const len = content.length;
  let i = 0;

  while (i < len) {
    // Skip whitespace and full-line comments between top-level blocks
    while (i < len) {
      const ch = content[i];
      if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
        i += 1;
        continue;
      }
      if (ch === "#") {
        const nl = content.indexOf("\n", i);
        i = nl === -1 ? len : nl + 1;
        continue;
      }
      break;
    }

    if (i >= len) break;

    const blockStart = i;
    let depth = 0;
    let foundOpenBrace = false;
    let firstOpenBraceOffset = -1;

    while (i < len) {
      const ch = content[i];

      // Skip comments
      if (ch === "#" && (i === 0 || content[i - 1] === " " || content[i - 1] === "\t" || content[i - 1] === "\n")) {
        const nl = content.indexOf("\n", i);
        i = nl === -1 ? len : nl + 1;
        continue;
      }

      // Skip quoted / backtick strings
      if (ch === '"' || ch === "`") {
        const quote = ch;
        i += 1;
        while (i < len) {
          if (quote === '"' && content[i] === "\\") {
            i += 2;
            continue;
          }
          if (content[i] === quote) {
            i += 1;
            break;
          }
          i += 1;
        }
        continue;
      }

      // Check Caddy placeholder vs block brace
      if (ch === "{") {
        const next = content[i + 1];
        if (next && next !== " " && next !== "\t" && next !== "\r" && next !== "\n") {
          const closeIdx = content.indexOf("}", i + 1);
          const nlIdx = content.indexOf("\n", i + 1);
          if (closeIdx !== -1 && (nlIdx === -1 || closeIdx < nlIdx)) {
            const candidate = content.slice(i, closeIdx + 1);
            if (!/\s/.test(candidate)) {
              i = closeIdx + 1;
              continue;
            }
          }
        }
        if (!foundOpenBrace) {
          foundOpenBrace = true;
          firstOpenBraceOffset = i;
        }
        depth += 1;
        i += 1;
        continue;
      }

      if (ch === "}") {
        if (depth > 0) {
          depth -= 1;
          i += 1;
          if (foundOpenBrace && depth === 0) {
            break;
          }
          continue;
        }
      }

      if (!foundOpenBrace && ch === "\n") {
        // Single-line directive or site without braces (rare)
        const lineText = content.slice(blockStart, i).trim();
        if (lineText.length > 0 && !lineText.startsWith("#")) {
          // Wait until we see '{' on the next line or stop if empty
          let peek = i + 1;
          while (peek < len && (content[peek] === " " || content[peek] === "\t")) {
            peek += 1;
          }
          if (content[peek] !== "{") {
            break;
          }
        }
      }

      i += 1;
    }

    const blockEnd = i;
    const rawHeader =
      foundOpenBrace && firstOpenBraceOffset !== -1
        ? content.slice(blockStart, firstOpenBraceOffset).trim()
        : content.slice(blockStart, blockEnd).trim();

    blocks.push({
      header: rawHeader,
      isGlobalOptions: foundOpenBrace && rawHeader === "",
      startOffset: blockStart,
      endOffset: blockEnd,
      text: content.slice(blockStart, blockEnd),
    });
  }

  return blocks;
}

function normalizeAddressToken(token: string): string {
  return token
    .trim()
    .replace(/,$/, "")
    .replace(/^https?:\/\//i, "")
    .toLowerCase();
}

function splitHeaderTokens(header: string): string[] {
  return header
    .split(/[\s,]+/)
    .map((t) => t.trim())
    .filter(Boolean);
}

/**
 * Find and extract the Caddyfile block corresponding to a configured domain.
 */
export function extractDomainBlock(
  content: string,
  domain: Pick<ConfiguredDomain, "label" | "hosts" | "listen">,
  panelDomain: string
):
  | { found: true; blockText: string; startOffset: number; endOffset: number }
  | { found: false } {
  const blocks = parseCaddyfileBlocks(content);
  const candidates = new Set<string>();

  candidates.add(normalizeAddressToken(domain.label));
  for (const h of domain.hosts) candidates.add(normalizeAddressToken(h));
  for (const l of domain.listen) candidates.add(normalizeAddressToken(l));

  for (const block of blocks) {
    if (block.isGlobalOptions) continue;
    const tokens = splitHeaderTokens(block.header);
    const normalizedTokens = tokens.map(normalizeAddressToken);

    const directMatch = normalizedTokens.some((tok) => candidates.has(tok));
    const panelPlaceholderMatch =
      panelDomain.trim().length > 0 &&
      candidates.has(normalizeAddressToken(panelDomain)) &&
      tokens.some((tok) => tok.includes("{$PANEL_DOMAIN"));

    if (directMatch || panelPlaceholderMatch) {
      return {
        found: true,
        blockText: block.text,
        startOffset: block.startOffset,
        endOffset: block.endOffset,
      };
    }
  }

  return { found: false };
}

/**
 * Replace a slice of a Caddyfile with updated block text cleanly.
 */
export function replaceDomainBlock(
  content: string,
  startOffset: number,
  endOffset: number,
  nextBlockText: string
): string {
  const trimmedBlock = nextBlockText.trim();
  return `${content.slice(0, startOffset)}${trimmedBlock}${content.slice(endOffset)}`;
}
