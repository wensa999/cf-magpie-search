// Tolerant parser for the JavaScript object/array literal that Brave Search
// embeds in its HTML as `data: [{type:"data", ...}]`. Workers forbid eval(), so
// we parse the subset of JS literal syntax that the payload uses.

export function parseJSLiteral(source) {
  const text = String(source ?? "");
  let i = 0;

  const fail = (message) => {
    const err = new SyntaxError(`${message} at ${i}`);
    err.position = i;
    throw err;
  };
  const ws = () => {
    while (i < text.length) {
      const ch = text[i];
      if (ch === " " || ch === "\t" || ch === "\n" || ch === "\r" || ch === "\ufeff") {
        i++;
      } else if (ch === "/" && text[i + 1] === "/") {
        while (i < text.length && text[i] !== "\n") i++;
      } else if (ch === "/" && text[i + 1] === "*") {
        const end = text.indexOf("*/", i + 2);
        i = end === -1 ? text.length : end + 2;
      } else break;
    }
  };

  const parseString = () => {
    const quote = text[i++];
    let out = "";
    while (i < text.length) {
      const ch = text[i++];
      if (ch === quote) return out;
      if (ch !== "\\") {
        out += ch;
        continue;
      }
      const esc = text[i++];
      if (esc === "n") out += "\n";
      else if (esc === "r") out += "\r";
      else if (esc === "t") out += "\t";
      else if (esc === "b") out += "\b";
      else if (esc === "f") out += "\f";
      else if (esc === "v") out += "\v";
      else if (esc === "0") out += "\0";
      else if (esc === "x") {
        out += String.fromCharCode(parseInt(text.slice(i, i + 2), 16));
        i += 2;
      } else if (esc === "u") {
        if (text[i] === "{") {
          const end = text.indexOf("}", i);
          out += String.fromCodePoint(parseInt(text.slice(i + 1, end), 16));
          i = end + 1;
        } else {
          out += String.fromCharCode(parseInt(text.slice(i, i + 4), 16));
          i += 4;
        }
      } else if (esc === "\n") {
        // line continuation
      } else if (esc !== undefined) out += esc;
    }
    fail("unterminated string");
  };

  const parseNumber = () => {
    const start = i;
    if (text[i] === "-" || text[i] === "+") i++;
    while (i < text.length && /[0-9.eE+\-]/.test(text[i])) i++;
    const raw = text.slice(start, i);
    const num = Number(raw);
    if (Number.isNaN(num)) fail(`bad number ${raw}`);
    return num;
  };

  const parseIdentifier = () => {
    const start = i;
    while (i < text.length && /[A-Za-z0-9_$]/.test(text[i])) i++;
    if (start === i) fail("expected identifier");
    return text.slice(start, i);
  };

  const parseValue = () => {
    ws();
    const ch = text[i];
    if (ch === undefined) fail("unexpected end");
    if (ch === "{") return parseObject();
    if (ch === "[") return parseArray();
    if (ch === '"' || ch === "'" || ch === "`") return parseString();
    if (ch === "-" || ch === "+" || (ch >= "0" && ch <= "9") || (ch === "." && /[0-9]/.test(text[i + 1] ?? ""))) {
      return parseNumber();
    }
    if (ch === "!" || ch === "v" || /[A-Za-z_$]/.test(ch)) {
      // Support `void 0`, `!0`, `!1` and true/false/null/undefined/NaN.
      if (ch === "!") {
        i++;
        return !parseValue();
      }
      const id = parseIdentifier();
      if (id === "true") return true;
      if (id === "false") return false;
      if (id === "null") return null;
      if (id === "undefined") return undefined;
      if (id === "NaN") return NaN;
      if (id === "Infinity") return Infinity;
      if (id === "void") return parseValue();
      if (id === "new") {
        ws();
        const ctor = parseIdentifier();
        ws();
        const args = [];
        if (text[i] === "(") {
          i++;
          ws();
          if (text[i] === ")") {
            i++;
          } else {
            while (i < text.length) {
              args.push(parseValue());
              ws();
              if (text[i] === ",") {
                i++;
                continue;
              }
              if (text[i] === ")") {
                i++;
                break;
              }
              fail("expected ',' or ')'");
            }
          }
        }
        if (ctor === "Date" && typeof args[0] === "string") return args[0];
        return args.length === 1 ? args[0] : { __new: ctor, args };
      }
      fail(`unexpected identifier ${id}`);
    }
    fail(`unexpected character ${ch}`);
  };

  const parseObject = () => {
    i++; // {
    const out = {};
    ws();
    if (text[i] === "}") {
      i++;
      return out;
    }
    while (i < text.length) {
      ws();
      let key;
      const ch = text[i];
      if (ch === '"' || ch === "'" || ch === "`") key = parseString();
      else if (ch >= "0" && ch <= "9") key = String(parseNumber());
      else key = parseIdentifier();
      ws();
      if (text[i] !== ":") fail("expected ':'");
      i++;
      out[key] = parseValue();
      ws();
      if (text[i] === ",") {
        i++;
        ws();
        if (text[i] === "}") {
          i++;
          return out;
        }
        continue;
      }
      if (text[i] === "}") {
        i++;
        return out;
      }
      fail("expected ',' or '}'");
    }
    fail("unterminated object");
  };

  const parseArray = () => {
    i++; // [
    const out = [];
    ws();
    if (text[i] === "]") {
      i++;
      return out;
    }
    while (i < text.length) {
      out.push(parseValue());
      ws();
      if (text[i] === ",") {
        i++;
        ws();
        if (text[i] === "]") {
          i++;
          return out;
        }
        continue;
      }
      if (text[i] === "]") {
        i++;
        return out;
      }
      fail("expected ',' or ']'");
    }
    fail("unterminated array");
  };

  return parseValue();
}
