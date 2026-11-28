/**
 * Deterministic, diff-friendly JSON: object keys sorted (UTF-16 code unit order), 1-space indent. Values whose
 * single-line form fits are written inline (objects up to OBJ_WIDTH chars, e.g. one actor per line); long arrays of
 * inline-able items are filled several per line up to WIDTH columns. Numbers use JSON.stringify (shortest round-trip;
 * -0 prints as 0). `undefined` members are omitted, like JSON.stringify.
 */
const WIDTH = 120;
const OBJ_WIDTH = 400;

function inline(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v) ?? 'null';
  if (Array.isArray(v)) return '[' + v.map(x => (x === undefined ? 'null' : inline(x))).join(',') + ']';
  const o = v as Record<string, unknown>;
  return '{' + Object.keys(o).sort().filter(k => o[k] !== undefined).map(k => JSON.stringify(k) + ':' + inline(o[k])).join(',') + '}';
}

function pretty(v: unknown, ind: string, col: number): string {
  const one = inline(v);
  if (v === null || typeof v !== 'object' || col + one.length <= WIDTH) return one;
  if (!Array.isArray(v) && one.length <= OBJ_WIDTH) return one;
  const nx = ind + ' ';
  if (Array.isArray(v)) {
    const items = v.map(x => inline(x === undefined ? null : x));
    if (items.every((x, i) => x.length <= WIDTH - nx.length && (typeof v[i] !== 'object' || v[i] === null || !Array.isArray(v[i]) || x.length <= 60))) {
      const lines: string[] = [];
      let cur = '';
      for (const it of items) {
        if (cur && nx.length + cur.length + 1 + it.length + 1 > WIDTH) { lines.push(cur); cur = ''; }
        cur += (cur ? ',' : '') + it;
      }
      if (cur) lines.push(cur);
      return '[\n' + lines.map(l => nx + l).join(',\n') + '\n' + ind + ']';
    }
    return '[\n' + v.map(x => nx + pretty(x === undefined ? null : x, nx, nx.length)).join(',\n') + '\n' + ind + ']';
  }
  const o = v as Record<string, unknown>;
  const keys = Object.keys(o).sort().filter(k => o[k] !== undefined);
  return '{\n' + keys.map(k => { const p = nx + JSON.stringify(k) + ': '; return p + pretty(o[k], nx, p.length); }).join(',\n') + '\n' + ind + '}';
}

export function stableStringify(v: unknown): string { return pretty(v, '', 0) + '\n'; }
