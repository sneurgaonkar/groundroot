// Finds the tables in one SQL statement. It knows only the shapes that this app
// writes. For anything else it answers null, and whoever asks has to refuse:
// a statement that can't be read is never taken for a harmless one.

type Token = { kind: "name" | "word" | "mark"; text: string };

/** Quoted names lose their quotes. Texts, numbers and comments count for nothing. Null if something isn't closed or known. */
function tokensOf(sql: string): Token[] | null {
  const tokens: Token[] = [];
  const next = /\s+|--[^\n]*(?:\n|$)|\/\*[\s\S]*?\*\/|'(?:[^']|'')*'|"((?:[^"]|"")*)"|`((?:[^`]|``)*)`|\[([^\]]*)\]|([A-Za-z_][A-Za-z0-9_$]*)|\?\d*|[0-9][0-9A-Za-z_.]*|(->>|->|\|\||<>|<=|>=|==|!=|<<|>>|[-(),.;*+%<>=&|~]|\/(?!\*))/y;
  while (next.lastIndex < sql.length) {
    const from = next.lastIndex;
    const found = next.exec(sql);
    if (!found || next.lastIndex === from) return null;
    const name = found[1] ?? found[2] ?? found[3];
    if (name !== undefined) tokens.push({ kind: "name", text: name.replace(/""/g, '"').toLowerCase() });
    else if (found[4]) tokens.push({ kind: "word", text: found[4].toLowerCase() });
    else if (found[5]) tokens.push({ kind: "mark", text: found[5] });
    // A text still takes up a place, so that what stands around it doesn't move together.
    else if (/^['?0-9]/.test(found[0])) tokens.push({ kind: "mark", text: "'" });
  }
  return tokens;
}

const STARTS = new Set(["select", "with", "insert", "update", "delete", "replace"]);
/** Read rows out of a bound value, not out of a table. */
const FUNCTIONS = new Set(["json_each", "json_tree"]);
/** What ends a list of tables. */
const AFTER_TABLES = new Set(["where", "group", "having", "order", "limit", "window", "union", "intersect", "except", "set", "returning", "values"]);
/** Never a table's name, unless in quotes. */
const NOT_NAMES = new Set(["select", "with", "values", "where", "set", "on", "using", "join", "from", "as", "order", "group", "limit", "natural", "left", "inner", "cross", "outer", "full", "right"]);

/**
 * What a WITH at the start calls its own queries. Those names count in the whole
 * statement. One further inside counts only there, so its names are taken for
 * tables, and refused.
 */
function namesOfWith(tokens: Token[], is: (at: number, ...words: string[]) => boolean): Set<string> | null {
  const own = new Set<string>();
  if (!is(0, "with")) return own;
  /** From an open bracket to right after the one that closes it. */
  const past = (at: number): number => { let depth = 0; do { if (is(at, "(")) depth++; if (is(at, ")")) depth--; at++; } while (depth > 0 && at < tokens.length); return at; };
  let at = is(1, "recursive") ? 2 : 1;
  for (;;) {
    const name = tokens[at++];
    if (!name || name.kind === "mark") return null;
    own.add(name.text);
    if (is(at, "(")) at = past(at);
    if (!is(at++, "as")) return null;
    if (is(at, "not")) at++;
    if (is(at, "materialized")) at++;
    if (!is(at, "(")) return null;
    at = past(at);
    if (!is(at++, ",")) return own;
  }
}

/** Every table that a statement reads or changes, in small letters. Null if it can't be read for sure. */
export function tablesUsed(sql: string): ReadonlySet<string> | null {
  const tokens = tokensOf(sql);
  if (!tokens?.length) return null;
  while (tokens.at(-1)?.text === ";" && tokens.at(-1)!.kind === "mark") tokens.pop();
  const is = (at: number, ...words: string[]) => { const token = tokens[at]; return token !== undefined && token.kind !== "name" && words.includes(token.text); };
  if (tokens[0]?.kind !== "word" || !STARTS.has(tokens[0].text) || tokens.some((token) => token.kind === "mark" && token.text === ";")) return null;

  const own = namesOfWith(tokens, is);
  if (!own) return null;
  const used = new Set<string>();
  /** One entry per open bracket: are we in a list of tables, and is the next name one? */
  const levels = [{ list: false, expects: false }];
  for (let at = 0; at < tokens.length; at++) {
    const token = tokens[at]!;
    const level = levels.at(-1)!;
    if (level.expects) {
      if (is(at, "(")) { level.expects = false; levels.push({ list: true, expects: true }); continue; }
      if (token.kind === "word" && ["select", "with", "values"].includes(token.text) && levels.length > 1) { level.expects = false; level.list = false; continue; }
      if (token.kind === "mark" || (token.kind === "word" && NOT_NAMES.has(token.text))) return null;
      level.expects = false;
      let name = token.text;
      if (is(at + 1, ".")) {
        const inner = tokens[at + 2];
        // Only this database's own part, and none that was attached.
        if (name !== "main" || !inner || inner.kind === "mark") return null;
        name = inner.text;
        at += 2;
      } else if (own.has(name) && !is(at + 1, "(")) continue;
      // A name with a bracket is a function that gives rows. After INTO it is a table with its columns.
      const called = is(at + 1, "(") && !is(at - 1, "into");
      if (called) { if (FUNCTIONS.has(name)) continue; return null; }
      used.add(name);
      continue;
    }
    if (is(at, "(")) { levels.push({ list: false, expects: false }); continue; }
    if (is(at, ")")) { levels.pop(); if (levels.length === 0) return null; continue; }
    if (is(at, ",")) { level.expects = level.list; continue; }
    if (token.kind !== "word" || is(at - 1, ".")) continue;
    switch (token.text) {
      // "a IS NOT DISTINCT FROM b" compares, and reads nothing.
      case "from": if (!is(at - 1, "distinct")) { level.list = true; level.expects = true; } break;
      case "join": level.list = true; level.expects = true; break;
      case "into": level.expects = true; break;
      case "update":
        // "DO UPDATE SET" belongs to the table after INTO.
        if (is(at - 1, "do")) break;
        level.expects = true;
        if (is(at + 1, "or")) at += 2;
        break;
      // "x IN (...)" is a list or a query. "x IN name" would read a whole table.
      case "in": if (!is(at + 1, "(")) level.expects = true; break;
      // Neither does anything here that a job needs.
      case "attach": case "detach": case "pragma": case "vacuum": case "create": case "drop": case "alter": return null;
      default: if (AFTER_TABLES.has(token.text)) level.list = false;
    }
  }
  return levels.length === 1 && !levels[0]!.expects ? used : null;
}
