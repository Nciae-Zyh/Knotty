import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TERMINAL_BG,
  DEFAULT_TERMINAL_FG,
  parseAnsiScreen,
  xterm256ToHex,
} from './ansi';

describe('ANSI SGR screen parser', () => {
  it('parses standard 16-color, bold, dim, reverse, and reset sequences into styled spans', () => {
    const screen =
      '\x1b[1;32mPASS\x1b[0m \x1b[2m(55s)\x1b[0m \x1b[7;36mACTIVE\x1b[0m';
    const lines = parseAnsiScreen(screen);

    expect(lines).toHaveLength(1);
    expect(lines[0]).toEqual([
      { text: 'PASS', fg: '#7fd962', bold: true },
      { text: ' ' },
      { text: '(55s)', dim: true },
      { text: ' ' },
      {
        text: 'ACTIVE',
        fg: DEFAULT_TERMINAL_BG,
        bg: '#66d9ef',
        reverse: true,
      },
    ]);
  });

  it('supports 256-color and 24-bit truecolor foreground/background codes and strips OSC/non-SGR CSI', () => {
    const screen =
      '\x1b]8;;https://example.com\x07\x1b[38;5;196mRED256\x1b[39m \x1b[38;2;12;34;56;48;2;200;210;220mRGB\x1b[0m\x1b[?25h\x1b]8;;\x07';
    const lines = parseAnsiScreen(screen);

    expect(lines).toHaveLength(1);
    expect(lines[0]).toEqual([
      { text: 'RED256', fg: xterm256ToHex(196) },
      { text: ' ' },
      { text: 'RGB', fg: 'rgb(12, 34, 56)', bg: 'rgb(200, 210, 220)' },
    ]);
  });

  it('carries active SGR attributes across lines and swaps default fg/bg for plain reverse', () => {
    const lines = parseAnsiScreen('\x1b[7mLine 1\nLine 2\x1b[27m plain');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toEqual([
      {
        text: 'Line 1',
        fg: DEFAULT_TERMINAL_BG,
        bg: DEFAULT_TERMINAL_FG,
        reverse: true,
      },
    ]);
    expect(lines[1]).toEqual([
      {
        text: 'Line 2',
        fg: DEFAULT_TERMINAL_BG,
        bg: DEFAULT_TERMINAL_FG,
        reverse: true,
      },
      { text: ' plain' },
    ]);
  });
});
