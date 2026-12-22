export interface AnsiSpan {
  text: string;
  fg?: string;
  bg?: string;
  bold?: boolean;
  dim?: boolean;
  italic?: boolean;
  underline?: boolean;
  strikethrough?: boolean;
  reverse?: boolean;
}

export const DEFAULT_TERMINAL_FG = '#e4e9f2';
export const DEFAULT_TERMINAL_BG = '#141822';

// Harmonious dark-terminal 16-color ANSI palette matching Knotty's console surface
const ANSI_16_COLORS: readonly string[] = [
  '#282e3d', // 0: black
  '#f07178', // 1: red
  '#7fd962', // 2: green
  '#f2c166', // 3: yellow
  '#7aa2f7', // 4: blue
  '#c792ea', // 5: magenta
  '#66d9ef', // 6: cyan
  '#d5dce8', // 7: white
  '#637089', // 8: bright black (gray)
  '#ff8b94', // 9: bright red
  '#a6e88a', // 10: bright green
  '#ffe08a', // 11: bright yellow
  '#9cbaff', // 12: bright blue
  '#dfb4ff', // 13: bright magenta
  '#8be9fd', // 14: bright cyan
  '#f8fafc', // 15: bright white
];

const CUBE_LEVELS = [0, 95, 135, 175, 215, 255] as const;

function clampByte(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(255, Math.round(n)));
}

function toHexByte(n: number): string {
  return clampByte(n).toString(16).padStart(2, '0');
}

export function xterm256ToHex(index: number): string {
  const idx = clampByte(index);
  if (idx < 16) {
    return ANSI_16_COLORS[idx]!;
  }
  if (idx < 232) {
    const cube = idx - 16;
    const r = CUBE_LEVELS[Math.floor(cube / 36) % 6]!;
    const g = CUBE_LEVELS[Math.floor(cube / 6) % 6]!;
    const b = CUBE_LEVELS[cube % 6]!;
    return `#${toHexByte(r)}${toHexByte(g)}${toHexByte(b)}`;
  }
  const gray = 8 + (idx - 232) * 10;
  return `#${toHexByte(gray)}${toHexByte(gray)}${toHexByte(gray)}`;
}

interface SgrState {
  fg?: string;
  bg?: string;
  bold: boolean;
  dim: boolean;
  italic: boolean;
  underline: boolean;
  strikethrough: boolean;
  reverse: boolean;
}

function createInitialState(): SgrState {
  return {
    fg: undefined,
    bg: undefined,
    bold: false,
    dim: false,
    italic: false,
    underline: false,
    strikethrough: false,
    reverse: false,
  };
}

function applySgrParams(state: SgrState, rawParams: string): void {
  if (!rawParams.trim()) {
    Object.assign(state, createInitialState());
    return;
  }

  // Normalize colon-delimited subparameters (e.g. 38:2::r:g:b -> 38;2;r;g;b)
  const tokens = rawParams.split(';');
  const params: number[] = [];
  for (const token of tokens) {
    if (token.includes(':')) {
      const sub = token.split(':');
      const head = Number.parseInt(sub[0] || '0', 10);
      if ((head === 38 || head === 48) && sub[1] === '2') {
        // 38:2:[colorspace:]r:g:b
        const offset = sub.length >= 6 ? 3 : 2;
        params.push(
          head,
          2,
          Number.parseInt(sub[offset] || '0', 10),
          Number.parseInt(sub[offset + 1] || '0', 10),
          Number.parseInt(sub[offset + 2] || '0', 10),
        );
      } else if ((head === 38 || head === 48) && sub[1] === '5') {
        params.push(head, 5, Number.parseInt(sub[2] || '0', 10));
      } else {
        params.push(Number.isNaN(head) ? 0 : head);
      }
    } else {
      const n = token === '' ? 0 : Number.parseInt(token, 10);
      if (!Number.isNaN(n)) {
        params.push(n);
      }
    }
  }

  if (params.length === 0) {
    Object.assign(state, createInitialState());
    return;
  }

  for (let i = 0; i < params.length; i++) {
    const code = params[i]!;
    if (code === 0) {
      Object.assign(state, createInitialState());
    } else if (code === 1) {
      state.bold = true;
    } else if (code === 2) {
      state.dim = true;
    } else if (code === 3) {
      state.italic = true;
    } else if (code === 4) {
      state.underline = true;
    } else if (code === 7) {
      state.reverse = true;
    } else if (code === 9) {
      state.strikethrough = true;
    } else if (code === 22) {
      state.bold = false;
      state.dim = false;
    } else if (code === 23) {
      state.italic = false;
    } else if (code === 24) {
      state.underline = false;
    } else if (code === 27) {
      state.reverse = false;
    } else if (code === 29) {
      state.strikethrough = false;
    } else if (code >= 30 && code <= 37) {
      state.fg = ANSI_16_COLORS[code - 30];
    } else if (code === 39) {
      state.fg = undefined;
    } else if (code >= 40 && code <= 47) {
      state.bg = ANSI_16_COLORS[code - 40];
    } else if (code === 49) {
      state.bg = undefined;
    } else if (code >= 90 && code <= 97) {
      state.fg = ANSI_16_COLORS[8 + (code - 90)];
    } else if (code >= 100 && code <= 107) {
      state.bg = ANSI_16_COLORS[8 + (code - 100)];
    } else if (code === 38 || code === 48) {
      const isFg = code === 38;
      const mode = params[i + 1];
      if (mode === 5 && i + 2 < params.length) {
        const color = xterm256ToHex(params[i + 2]!);
        if (isFg) state.fg = color;
        else state.bg = color;
        i += 2;
      } else if (mode === 2 && i + 4 < params.length) {
        const r = clampByte(params[i + 2]!);
        const g = clampByte(params[i + 3]!);
        const b = clampByte(params[i + 4]!);
        const color = `rgb(${r}, ${g}, ${b})`;
        if (isFg) state.fg = color;
        else state.bg = color;
        i += 4;
      }
    }
  }
}

function makeSpan(text: string, state: SgrState): AnsiSpan {
  const span: AnsiSpan = { text };
  if (state.reverse) {
    span.fg = state.bg ?? DEFAULT_TERMINAL_BG;
    span.bg = state.fg ?? DEFAULT_TERMINAL_FG;
    span.reverse = true;
  } else {
    if (state.fg) span.fg = state.fg;
    if (state.bg) span.bg = state.bg;
  }
  if (state.bold) span.bold = true;
  if (state.dim) span.dim = true;
  if (state.italic) span.italic = true;
  if (state.underline) span.underline = true;
  if (state.strikethrough) span.strikethrough = true;
  return span;
}

// Matches OSC sequences, CSI sequences (SGR and non-SGR), or 2-byte ESC sequences
const ESCAPE_TOKEN_RE =
  /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[([0-9:;?]*)([ -/]*[@-~])|\x1b[@-Z\\-_]/g;

/**
 * Parses an ANSI-encoded terminal screen snapshot into styled spans per line.
 * SGR state carries cleanly across lines and non-SGR escape codes are stripped.
 */
export function parseAnsiScreen(ansiText: string): AnsiSpan[][] {
  if (!ansiText) {
    return [];
  }

  const lines = ansiText.replace(/\r\n/g, '\n').split('\n');
  const state = createInitialState();
  const parsedLines: AnsiSpan[][] = [];

  for (const line of lines) {
    const spans: AnsiSpan[] = [];
    ESCAPE_TOKEN_RE.lastIndex = 0;
    let cursor = 0;
    let match: RegExpExecArray | null;

    while ((match = ESCAPE_TOKEN_RE.exec(line)) !== null) {
      if (match.index > cursor) {
        spans.push(makeSpan(line.slice(cursor, match.index), state));
      }
      const csiParams = match[1];
      const csiFinal = match[2];
      if (csiFinal === 'm' && csiParams !== undefined && !csiParams.includes('?')) {
        applySgrParams(state, csiParams);
      }
      cursor = ESCAPE_TOKEN_RE.lastIndex;
    }

    if (cursor < line.length) {
      spans.push(makeSpan(line.slice(cursor), state));
    }

    parsedLines.push(spans);
  }

  return parsedLines;
}
