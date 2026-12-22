import type { AgentActivityState } from '@knotty/shared';

export interface SessionFileActivityHint {
  activity: AgentActivityState | null;
  lastAssistantText?: string | null;
  detail?: string | null;
  updatedAtMs?: number | null;
}

export interface ClassifyAgentActivityParams {
  profileId: string;
  paneText: string;
  paneDead?: boolean;
  paneCurrentCommand?: string | null;
  sessionFileHint?: SessionFileActivityHint | null;
  hasDispatchedPrompt: boolean;
  previousActivity?: AgentActivityState;
}

export interface AgentActivityClassification {
  activity: AgentActivityState;
  detail: string | null;
  milestoneSummary: string | null;
}

const BARE_SHELL_COMMANDS = new Set([
  'zsh',
  'bash',
  'sh',
  'fish',
  'dash',
  'ksh',
  'tcsh',
  'csh',
]);

const CLI_LIVE_FOOTER_RE =
  /(?:\besc to cancel\b|\besc to interrupt\b|\bctrl\+c to (?:cancel|interrupt)\b|\?\s*for shortcuts|←\s*for agents|›\s*Ask Codex|\bcontext left\b|\bshift\+tab\b|\b(?:manual|auto|plan|bypass permissions|accept edits|don't ask) mode on\b|\b(?:bypass permissions|auto mode|accept edits|plan mode|don't ask) on\b)/i;

const SETTLED_PROMPT_FOOTER_RE =
  /(?:\?\s*for shortcuts|›\s*Ask Codex|←\s*for agents|shift\+tab to cycle|type your message|type a message|enter a prompt)/i;

const INTERRUPT_OR_CANCEL_RE =
  /\b(?:esc to cancel|esc to interrupt|ctrl\+c to (?:cancel|interrupt))\b/i;

const INTERACTIVE_APPROVAL_WIDGET_RE =
  /(?:Do you want to proceed\?|Allow once|Allow always|Yes,\s*allow|Yes,\s*and don't ask again|Press Enter to confirm|\benter to confirm\b|Would you like to run|needs your approval|Approve command|Run this command\?|Do you trust|trust this (?:folder|directory|workspace|project)|trust the contents|Yes,\s*I accept|Yes,\s*I trust|running in bypass permissions mode|↑\/↓ to navigate|please sign in|sign in with|provide your own api key|paste (?:the )?code here|\[y\/N\]|\[Y\/n\]|\(y\/n\)|\(Y\/n\)|\(y\/N\))/i;

const NUMBERED_YES_CHOICE_RE = /^\s*[│]?\s*(?:[❯›>]\s*)?1\.\s*Yes\b/i;
const MULTI_CHOICE_SELECT_RE = /\bEnter to select\b/i;
const NUMBERED_CHOICE_LINE_RE = /^\s*[│]?\s*(?:[❯›>]\s*)?\d+\.\s+\S/;

const AGY_RUNNING_BG_CMD_RE = /●\s*\[(\d{2}:\d{2}:\d{2})\]\s*(.+?)\s+running\b/i;
const AGY_SUBAGENT_COUNT_RE = /\b([1-9]\d*)\s+subagent(?:s|\(s\))?/i;
const AGY_TASK_COUNT_RE = /\b([1-9]\d*)\s+task\(s\)/i;
const AGY_WORKING_INDICATOR_RE =
  /(?:Running command\.\.\.|░\s*Running\b|○\s*Thinking\b|\bThinking(?:\.\.\.|…)|●\s*Ran\s*\(|●\s*Running\b)/i;

const CODEX_ACTIVE_BULLET_RE =
  /^\s*[•◦⠋-⣿]\s*(?:Working|Inspecting|Thinking|Planning|Running|Editing|Searching|Reading|Updating|Analyzing|Exploring|Checking|Testing|Building|Fixing|Writing|Reviewing|Waiting)\b/i;

const CLAUDE_ACTIVE_SPINNER_RE =
  /^\s*[⠋-⣿✳✶✻✽✢✦✧·•◦]\s*(?:Thinking|Crunching|Running|Reading|Searching|Editing|Writing|Working|Brewing|Pondering|Synthesizing|Analyzing|Cooking|Channeling|Percolating|Musing|Vibing|Clauding|Checking|Testing|Building|Determining|Updating|Inspecting|Exploring)[a-zA-Z]*(?:\s*(?:…|\.{2,3}|\())/i;

const BRAILLE_SPINNER_RE = /[⠋-⣿]/u;

const ELAPSED_TIMER_RE =
  /\(\s*(?:\d+h\s*)?(?:\d+m\s*)?\d+(?:\.\d+)?s\b/i;

const EXPLICIT_QUESTION_PHRASE_RE =
  /(?:请确认|请选择|请直接告知|请告诉我|需要你确认|是否继续|下一步[^\n。！!]{0,24}告知|如需我继续[^\n。！!]{0,24}告知|你希望|想先[^\n。！!]{0,20}还是|是否需要我|你更倾向|确认一下|回复[^\n。！!]{0,16}继续|which option|would you like me to|please confirm|let me know which|let me know if you(?:'d| would) like|should i proceed|do you want me to|waiting for your|how would you like to proceed|which approach|please choose|shall i\b)/i;

const PURE_BORDER_LINE_RE = /^[\s─━═╭╮╰╯┌┐└┘├┤┬┴┼│┃╔╗╚╝╠╣╦╩╬\-_=·•]+$/;
const SHELL_PROMPT_LINE_RE = /^[^\n]*@[^\s]+\s+[^\n]*[%$#]\s*(?:\S.*)?$/;
const WELCOME_OR_CHROME_LINE_RE =
  /^(?:Welcome to Claude Code|OpenAI Codex|Antigravity(?:\s+CLI)?|Claude Code\s+v|Gemini CLI|Aider\s+v|Tips for getting started|Use \/help|Type \/help|\/help\b|directory:|cwd:|model:|session:|version:|Swarm\b|Saved conversations:|Resumed historical conversation)/i;

const TOOL_TRACE_LINE_RE =
  /^[●⏺•◦]\s*(?:Ran|Read|Edited|Wrote|Updated|Created|Deleted|Bash|Search|Explored|Glob|Grep|List|MCP|Tool|Agent)\b/i;

const FOOTER_CHROME_LINE_RE =
  /(?:\?\s*for shortcuts|←\s*for agents|\bcontext left\b|shift\+tab|alt\+x\s+dismiss|esc to (?:cancel|interrupt)|ctrl\+c to (?:exit|cancel|interrupt)|tab to queue|\b0\s+task\(s\)|\b(?:manual|auto|plan|bypass permissions|accept edits|don't ask)\s+(?:mode\s+)?on\b|^\s*\d+(?:\.\d+)?%\s*(?:context|left))/i;

const INPUT_PROMPT_EMPTY_OR_PLACEHOLDER_RE =
  /^\s*[│]?\s*[>›❯»]\s*(?:$|Ask Codex\b|Explain this codebase\b|Improve documentation\b|Try\s+"|Type (?:a|your) message\b|Send a message\b|Enter a prompt\b)/i;

export function stripAnsiSequences(input: string): string {
  return input
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\x1b[@-Z\\-_]/g, '');
}

export function isBareShellCommand(cmd?: string | null): boolean {
  if (!cmd) {
    return false;
  }
  const normalized = cmd.trim().toLowerCase().replace(/^-+/, '');
  const base = normalized.split('/').pop() ?? normalized;
  return BARE_SHELL_COMMANDS.has(base);
}

function clampText(raw: string, maxChars = 110): string {
  const cleaned = raw
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (!cleaned) {
    return '';
  }
  if (cleaned.length <= maxChars) {
    return cleaned;
  }
  return `${cleaned.slice(0, Math.max(1, maxChars - 1)).trimEnd()}…`;
}

function cleanLineChrome(line: string): string {
  return line
    .replace(/^\s*[│┃]\s*/, '')
    .replace(/\s*[│┃]\s*$/, '')
    .replace(/^\s*[●⏺•◦○░⠋-⣿✳✶✻✽✢✦✧]\s*/u, '')
    .trim();
}

function cleanMarkdownInline(text: string): string {
  return text
    .replace(/^#{1,6}\s+/, '')
    .replace(/^\s*[-*+]\s+/, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .trim();
}

function stripTimersAndInterruptSuffix(line: string): string {
  return cleanLineChrome(line)
    .replace(/\s*\([^)]*(?:esc to interrupt|esc to cancel|ctrl\+c to interrupt)[^)]*\)\s*$/i, '')
    .replace(/\s*\(\s*(?:\d+h\s*)?(?:\d+m\s*)?\d+(?:\.\d+)?\s*(?:ms|s|sec|secs)\b[^)]*\)\s*$/i, '')
    .replace(/\s*[·•]\s*(?:esc to interrupt|esc to cancel|ctrl\+c to interrupt).*$/i, '')
    .trim();
}

function stripCodeAndUrls(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`[^`]*`/g, ' ')
    .replace(/\[([^\]]+)\]\((?:https?|file):\/\/[^)]+\)/gi, '$1')
    .replace(/(?:https?|file):\/\/\S+/gi, ' ');
}

function splitNonEmptyLines(paneText: string): string[] {
  return stripAnsiSequences(paneText)
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.replace(/\s+$/, ''))
    .filter((line) => line.trim().length > 0);
}

function isChoiceOrWidgetFooterLine(line: string): boolean {
  const trimmed = cleanLineChrome(line);
  if (!trimmed || PURE_BORDER_LINE_RE.test(trimmed)) {
    return true;
  }
  if (
    NUMBERED_CHOICE_LINE_RE.test(line) ||
    /^\s*[│]?\s*[❯›>]\s*(?:Yes|No|Allow|Deny|Cancel|Skip|Continue|Approve|Reject|Accept)\b/i.test(line) ||
    /^\s*(?:Yes|No),\s*(?:allow|I accept|I trust|exit|cancel|continue|proceed|and don't ask)/i.test(trimmed) ||
    /^(?:Allow once|Allow always|Deny|Cancel|Press Enter to confirm|enter to confirm|↑\/↓ to navigate|Enter to select)/i.test(trimmed) ||
    FOOTER_CHROME_LINE_RE.test(trimmed)
  ) {
    return true;
  }
  return false;
}

function extractApprovalPromptDetail(bottomLines: readonly string[]): string {
  // Prefer an explicit question/prompt line directly if present
  let firstChoiceIdx = -1;
  for (let i = 0; i < bottomLines.length; i++) {
    const line = bottomLines[i]!;
    if (
      NUMBERED_CHOICE_LINE_RE.test(line) ||
      /^\s*[│]?\s*[❯›>]\s*(?:Yes|No|Allow|Deny)\b/i.test(line) ||
      /\b(?:Allow once|Allow always|Press Enter to confirm|enter to confirm|↑\/↓ to navigate|Enter to select)\b/i.test(line)
    ) {
      firstChoiceIdx = i;
      break;
    }
  }

  // Check if there's an explicit question/approval sentence near or above the choice list
  const searchEnd = firstChoiceIdx > 0 ? firstChoiceIdx - 1 : bottomLines.length - 1;
  for (let i = searchEnd; i >= 0; i--) {
    const line = bottomLines[i]!;
    if (isChoiceOrWidgetFooterLine(line)) {
      continue;
    }
    const cleaned = cleanLineChrome(line);
    if (cleaned.length < 3) {
      continue;
    }
    // If generic "Do you want to proceed?" has a descriptive command/subject line right above it, include context
    if (/^Do you want to proceed\??$/i.test(cleaned) && i > 0) {
      for (let j = i - 1; j >= Math.max(0, i - 3); j--) {
        const prev = cleanLineChrome(bottomLines[j]!);
        if (prev && !PURE_BORDER_LINE_RE.test(prev) && !isChoiceOrWidgetFooterLine(bottomLines[j]!)) {
          return clampText(`${cleaned} ${prev}`, 110);
        }
      }
    }
    return clampText(cleaned, 110);
  }

  // Fallback: look for the matching interactive prompt line itself (e.g. `Run git push? [y/N]`)
  for (let i = bottomLines.length - 1; i >= 0; i--) {
    const cleaned = cleanLineChrome(bottomLines[i]!);
    if (
      cleaned &&
      !PURE_BORDER_LINE_RE.test(cleaned) &&
      INTERACTIVE_APPROVAL_WIDGET_RE.test(cleaned) &&
      !/^(?:enter to confirm|Press Enter to confirm|↑\/↓ to navigate|Allow once|Allow always)$/i.test(cleaned)
    ) {
      return clampText(cleaned, 110);
    }
  }

  return 'Waiting for terminal confirmation or input';
}

export function extractLastAssistantTextFromPane(
  paneText: string,
  profileId: string,
): string | null {
  const lines = splitNonEmptyLines(paneText);
  if (lines.length === 0) {
    return null;
  }

  // Step 1: Locate bottom input prompt / footer chrome boundary
  let bodyEnd = lines.length;
  let sawFooterOrPrompt = false;
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i]!;
    const trimmed = line.trim();
    if (PURE_BORDER_LINE_RE.test(trimmed)) {
      if (sawFooterOrPrompt || i >= lines.length - 4) {
        bodyEnd = i;
        continue;
      }
      break;
    }
    if (FOOTER_CHROME_LINE_RE.test(trimmed)) {
      sawFooterOrPrompt = true;
      bodyEnd = i;
      continue;
    }
    if (INPUT_PROMPT_EMPTY_OR_PLACEHOLDER_RE.test(line)) {
      sawFooterOrPrompt = true;
      bodyEnd = i;
      continue;
    }
    // Single-line bare prompt right above footer (e.g. `❯ ` or `code> `)
    if (
      sawFooterOrPrompt &&
      /^\s*[│]?\s*(?:[>›❯»]|(?:ready|code|ask|architect|help)>)\s*$/i.test(line)
    ) {
      bodyEnd = i;
      continue;
    }
    break;
  }

  const rawBody = lines.slice(0, bodyEnd);
  if (rawBody.length === 0) {
    return null;
  }

  // Step 2: Filter out box borders, shell prompts, welcome banners, and swarm footer chrome
  const normalizedProfile = profileId.trim().toLowerCase();
  const filtered: string[] = [];
  for (const line of rawBody) {
    const trimmed = line.trim();
    if (!trimmed || PURE_BORDER_LINE_RE.test(trimmed)) {
      continue;
    }
    if (SHELL_PROMPT_LINE_RE.test(trimmed)) {
      continue;
    }
    const unboxed = trimmed
      .replace(/^[│┃╭╮╰╯┌┐└┘─━═\s]+/, '')
      .replace(/[│┃╭╮╰╯┌┐└┘─━═\s]+$/, '')
      .trim();
    if (!unboxed || PURE_BORDER_LINE_RE.test(unboxed)) {
      continue;
    }
    if (WELCOME_OR_CHROME_LINE_RE.test(unboxed)) {
      continue;
    }
    if (FOOTER_CHROME_LINE_RE.test(unboxed)) {
      continue;
    }
    if (/Waiting for @mentions/i.test(unboxed)) {
      continue;
    }
    // Skip echoed CLI launch commands
    if (/^(?:agy|codex|claude|gemini|aider)(?:\s|$)/i.test(unboxed)) {
      continue;
    }
    filtered.push(unboxed);
  }

  if (filtered.length === 0) {
    return null;
  }

  // Step 3: Find the last user turn marker so we only inspect the latest assistant reply
  const isUserTurnMarker = (line: string): boolean => {
    if (normalizedProfile === 'codex') {
      return /^›\s+\S/.test(line);
    }
    if (normalizedProfile === 'claude') {
      return /^❯\s+\S/.test(line);
    }
    // For antigravity and other CLIs, `> ` or `❯ ` or `› ` can denote user turns
    return /^[>›❯]\s+\S/.test(line);
  };

  let sliceStart = 0;
  for (let i = filtered.length - 1; i >= 0; i--) {
    if (isUserTurnMarker(filtered[i]!)) {
      // Only slice after this user marker if there is at least one non-user line below it
      if (i < filtered.length - 1) {
        sliceStart = i + 1;
      } else {
        // The very last line is a user prompt with no assistant reply below it yet
        return null;
      }
      break;
    }
  }

  let turnLines = filtered.slice(sliceStart);

  // If tool trace headers precede assistant prose, take prose after the last tool trace block
  // (while keeping assistant bullets like `• Done...` or `● 已完成...` that are NOT tool traces!)
  let lastToolIdx = -1;
  for (let i = 0; i < turnLines.length; i++) {
    if (TOOL_TRACE_LINE_RE.test(turnLines[i]!)) {
      lastToolIdx = i;
    }
  }
  if (lastToolIdx >= 0 && lastToolIdx < turnLines.length - 1) {
    turnLines = turnLines.slice(lastToolIdx + 1);
  }

  const cleanedLines = turnLines
    .map((line) => cleanLineChrome(line))
    .filter((line) => line.length > 0 && !PURE_BORDER_LINE_RE.test(line));

  if (cleanedLines.length === 0) {
    return null;
  }

  return cleanedLines.slice(-14).join('\n');
}

export function detectAssistantQuestion(text: string): string | null {
  if (!text || !text.trim()) {
    return null;
  }

  const sanitized = stripCodeAndUrls(text);
  const rawLines = sanitized
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => cleanMarkdownInline(cleanLineChrome(l)))
    .filter(
      (l) =>
        l.length > 0 &&
        !PURE_BORDER_LINE_RE.test(l) &&
        !FOOTER_CHROME_LINE_RE.test(l) &&
        !/^(?:tokens|cost|duration|elapsed|usage)\s*:/i.test(l),
    );

  if (rawLines.length === 0) {
    return null;
  }

  // Inspect the final 3 substantive lines & split into sentences for precision
  const tailLines = rawLines.slice(-3);
  const tailText = tailLines.join('\n');

  // Split into sentence chunks while keeping terminal punctuation attached
  const sentences = tailText
    .split(/(?<=[。！？!?.\n])\s+/)
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter((s) => s.length >= 2);

  const finalCandidates = sentences.slice(-2);
  for (let i = finalCandidates.length - 1; i >= 0; i--) {
    const sentence = finalCandidates[i]!;
    if (/[?？][”"')）】》\s]*$/.test(sentence)) {
      // Guard against short placeholder/help snippets like "?"
      const stripped = sentence.replace(/[?？\s”"')）】》]+$/g, '').trim();
      if (stripped.length >= 2 && !/^for shortcuts$/i.test(stripped)) {
        return clampText(sentence, 110);
      }
    }
  }

  for (let i = finalCandidates.length - 1; i >= 0; i--) {
    const sentence = finalCandidates[i]!;
    if (EXPLICIT_QUESTION_PHRASE_RE.test(sentence)) {
      return clampText(sentence, 110);
    }
  }

  return null;
}

function summarizeCompletionText(text: string | null): string {
  if (!text || !text.trim()) {
    return 'Turn completed — ready for review or next instruction';
  }

  const lines = text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((l) => cleanMarkdownInline(cleanLineChrome(l)))
    .filter(
      (l) =>
        l.length > 0 &&
        !PURE_BORDER_LINE_RE.test(l) &&
        !FOOTER_CHROME_LINE_RE.test(l) &&
        !/^```/.test(l),
    );

  if (lines.length === 0) {
    return 'Turn completed — ready for review or next instruction';
  }

  // Prefer explicit Swarm `[done]` summary line when present
  for (let i = lines.length - 1; i >= 0; i--) {
    const doneMatch = /\[done\]\s*(.+)$/i.exec(lines[i]!);
    if (doneMatch && doneMatch[1]!.trim().length > 0) {
      return clampText(doneMatch[1]!.trim(), 110);
    }
  }

  // Pick the last substantive non-trivial conclusion line
  for (let i = lines.length - 1; i >= 0; i--) {
    const candidate = lines[i]!;
    if (candidate.length >= 4) {
      return clampText(candidate, 110);
    }
  }

  return clampText(lines[lines.length - 1]!, 110) || 'Turn completed — ready for review or next instruction';
}

export function classifyAgentActivity(
  params: ClassifyAgentActivityParams,
): AgentActivityClassification {
  const profileId = params.profileId.trim().toLowerCase();
  const lines = splitNonEmptyLines(params.paneText ?? '');
  const bottom3 = lines.slice(-3);
  const bottom6 = lines.slice(-6);
  const bottom10 = lines.slice(-10);
  const bottom12 = lines.slice(-12);
  const bottom16 = lines.slice(-16);
  const bottom18 = lines.slice(-18);

  const bottom6Text = bottom6.join('\n');
  const bottom10Text = bottom10.join('\n');
  const bottom12Text = bottom12.join('\n');
  const bottom18Text = bottom18.join('\n');

  // ---------------------------------------------------------------------------
  // Rule 1: Dead Pane / Exited Back to Bare Shell
  // ---------------------------------------------------------------------------
  const isDead =
    params.paneDead === true ||
    bottom3.some((line) => /^Pane is dead\b/i.test(line.trim()));

  if (isDead) {
    if (params.hasDispatchedPrompt) {
      const msg =
        profileId === 'shell'
          ? 'Terminal session exited'
          : 'CLI session exited — click Resume to continue';
      return {
        activity: 'turn_completed',
        detail: msg,
        milestoneSummary: msg,
      };
    }
    return { activity: 'idle', detail: null, milestoneSummary: null };
  }

  if (profileId === 'shell') {
    const cmd = params.paneCurrentCommand?.trim() ?? '';
    if (cmd && !isBareShellCommand(cmd)) {
      return {
        activity: 'working',
        detail: clampText(`Running: ${cmd}`, 110),
        milestoneSummary: null,
      };
    }
    if (params.hasDispatchedPrompt) {
      const lastOutput = [...lines]
        .reverse()
        .find((l) => !SHELL_PROMPT_LINE_RE.test(l.trim()) && !PURE_BORDER_LINE_RE.test(l.trim()));
      const detail = lastOutput ? clampText(lastOutput, 110) : 'Command completed';
      return {
        activity: 'turn_completed',
        detail,
        milestoneSummary: detail,
      };
    }
    return { activity: 'idle', detail: null, milestoneSummary: null };
  }

  const atBareShell =
    isBareShellCommand(params.paneCurrentCommand) &&
    !CLI_LIVE_FOOTER_RE.test(bottom12Text);

  if (atBareShell) {
    if (params.hasDispatchedPrompt) {
      const msg = 'CLI session exited — click Resume to continue';
      return {
        activity: 'turn_completed',
        detail: msg,
        milestoneSummary: msg,
      };
    }
    return { activity: 'idle', detail: null, milestoneSummary: null };
  }

  // ---------------------------------------------------------------------------
  // Rule 2: Explicit Interactive Approval / Question Widget (highest live priority!)
  // ---------------------------------------------------------------------------
  const hasMultiChoiceWidget =
    MULTI_CHOICE_SELECT_RE.test(bottom18Text) &&
    (/↑\/↓/.test(bottom18Text) ||
      /\bEsc to cancel\b/i.test(bottom18Text) ||
      bottom18.some((line) => NUMBERED_CHOICE_LINE_RE.test(line)));

  const hasApprovalWidget =
    INTERACTIVE_APPROVAL_WIDGET_RE.test(bottom18Text) ||
    bottom18.some((line) => NUMBERED_YES_CHOICE_RE.test(line)) ||
    hasMultiChoiceWidget;

  if (hasApprovalWidget) {
    const detail = extractApprovalPromptDetail(bottom18);
    return {
      activity: 'needs_input',
      detail,
      milestoneSummary: clampText(`Needs confirmation: ${detail}`, 140),
    };
  }

  // ---------------------------------------------------------------------------
  // Rule 3: Actively Executing Internal Task (`working`)
  // ---------------------------------------------------------------------------
  const hasInterruptOrCancel = INTERRUPT_OR_CANCEL_RE.test(bottom10Text);
  const hasSettledReadyFooter =
    SETTLED_PROMPT_FOOTER_RE.test(bottom6Text) && !hasInterruptOrCancel;

  if (profileId === 'antigravity') {
    const hasEscToCancel = /\besc to cancel\b/i.test(bottom10Text);

    let bgCmdMatch: RegExpExecArray | null = null;
    let subagentMatch: RegExpExecArray | null = null;
    let taskCountMatch: RegExpExecArray | null = null;
    for (let i = bottom16.length - 1; i >= 0; i--) {
      const line = bottom16[i]!;
      if (!bgCmdMatch) {
        bgCmdMatch = AGY_RUNNING_BG_CMD_RE.exec(line);
      }
      if (!subagentMatch) {
        subagentMatch = AGY_SUBAGENT_COUNT_RE.exec(line);
      }
      if (!taskCountMatch) {
        taskCountMatch = AGY_TASK_COUNT_RE.exec(line);
      }
    }

    const hasWaitingMentionsActive =
      !hasSettledReadyFooter &&
      bottom16.some((l) => /●\s*Agent\(/i.test(l)) &&
      bottom16.some((l) => /Waiting for @mentions/i.test(l)) &&
      !bottom16.some((l) => /alt\+x\s+dismiss/i.test(l));

    let activeIndicatorLine: string | null = null;
    if (!hasSettledReadyFooter) {
      for (let i = bottom12.length - 1; i >= 0; i--) {
        const line = bottom12[i]!;
        if (AGY_WORKING_INDICATOR_RE.test(line) || BRAILLE_SPINNER_RE.test(line)) {
          activeIndicatorLine = line;
          break;
        }
      }
    }

    if (
      hasEscToCancel ||
      bgCmdMatch ||
      subagentMatch ||
      taskCountMatch ||
      activeIndicatorLine ||
      hasWaitingMentionsActive
    ) {
      let detail = 'Working...';
      let milestone: string | null = null;

      if (bgCmdMatch) {
        const cmd = clampText(bgCmdMatch[2]!.trim(), 88);
        detail = `Background command: ${cmd}`;
        milestone = detail;
      } else if (subagentMatch) {
        detail = `Working · ${subagentMatch[1]} subagent`;
        milestone = detail;
      } else if (taskCountMatch) {
        detail = `Working · ${taskCountMatch[1]} task(s)`;
        milestone = detail;
      } else {
        // Look for latest meaningful active tool/thinking line near bottom
        const candidateLine =
          activeIndicatorLine ??
          [...bottom12]
            .reverse()
            .find(
              (l) =>
                !FOOTER_CHROME_LINE_RE.test(l) &&
                !PURE_BORDER_LINE_RE.test(l) &&
                (/^[│\s]*[●○░⠋-⣿]/u.test(l) || /Running|Thinking|Agent\(/i.test(l)),
            );
        if (candidateLine) {
          const cleaned = stripTimersAndInterruptSuffix(candidateLine);
          if (cleaned) {
            detail = clampText(cleaned, 110);
          }
        }
      }

      return {
        activity: 'working',
        detail,
        milestoneSummary: milestone,
      };
    }

    // Only trust agy sessionFileHint.activity === 'working' when pane is completely empty
    if (lines.length === 0 && params.sessionFileHint?.activity === 'working') {
      return {
        activity: 'working',
        detail: params.sessionFileHint.detail
          ? clampText(params.sessionFileHint.detail, 110)
          : 'Working...',
        milestoneSummary: null,
      };
    }
  } else if (profileId === 'codex') {
    const hasEscToInterrupt = /\besc to interrupt\b/i.test(bottom12Text);
    let activeBulletLine: string | null = null;
    for (let i = bottom10.length - 1; i >= 0; i--) {
      const line = bottom10[i]!;
      if (
        CODEX_ACTIVE_BULLET_RE.test(line) &&
        (/\besc to interrupt\b/i.test(line) ||
          ELAPSED_TIMER_RE.test(line) ||
          /(?:\.\.\.|…)\s*$/.test(line) ||
          !hasSettledReadyFooter)
      ) {
        activeBulletLine = line;
        break;
      }
    }
    const idleCodexPrompt = /›\s*Ask Codex/i.test(bottom6Text);
    const sessionHintWorking =
      params.sessionFileHint?.activity === 'working' &&
      !hasSettledReadyFooter &&
      !idleCodexPrompt;

    if (hasEscToInterrupt || activeBulletLine || sessionHintWorking) {
      const sourceLine =
        activeBulletLine ??
        [...bottom12].reverse().find((l) => /\besc to interrupt\b/i.test(l)) ??
        null;
      const cleaned = sourceLine ? stripTimersAndInterruptSuffix(sourceLine) : '';
      const detail =
        (cleaned && !/^Working$/i.test(cleaned) ? clampText(cleaned, 110) : null) ??
        (params.sessionFileHint?.detail
          ? clampText(params.sessionFileHint.detail, 110)
          : null) ??
        (cleaned ? clampText(cleaned, 110) : 'Codex is working...');

      return {
        activity: 'working',
        detail,
        milestoneSummary:
          detail !== 'Working' && detail !== 'Codex is working...' ? detail : null,
      };
    }
  } else if (profileId === 'claude') {
    const hasClaudeInterrupt =
      /\b(?:esc to interrupt|ctrl\+c to interrupt)\b/i.test(bottom10Text);
    let spinnerLine: string | null = null;
    for (let i = bottom10.length - 1; i >= 0; i--) {
      const line = bottom10[i]!;
      if (
        CLAUDE_ACTIVE_SPINNER_RE.test(line) ||
        (BRAILLE_SPINNER_RE.test(line) && !hasSettledReadyFooter)
      ) {
        spinnerLine = line;
        break;
      }
    }
    const bareClaudePrompt = /^\s*❯\s*(?:$|Try\s+")/m.test(bottom6Text);
    const sessionHintWorking =
      params.sessionFileHint?.activity === 'working' &&
      !hasSettledReadyFooter &&
      !bareClaudePrompt;

    if (hasClaudeInterrupt || spinnerLine || sessionHintWorking) {
      const sourceLine =
        spinnerLine ??
        [...bottom10]
          .reverse()
          .find((l) => /\b(?:esc to interrupt|ctrl\+c to interrupt)\b/i.test(l)) ??
        null;
      const cleaned = sourceLine ? stripTimersAndInterruptSuffix(sourceLine) : '';
      const detail =
        (cleaned ? clampText(cleaned, 110) : null) ??
        (params.sessionFileHint?.detail
          ? clampText(params.sessionFileHint.detail, 110)
          : null) ??
        'Claude Code is working...';

      return {
        activity: 'working',
        detail,
        milestoneSummary:
          detail !== 'Claude Code is working...' ? detail : null,
      };
    }
  } else {
    // Gemini, Aider, custom CLIs
    const spinnerLine = !hasSettledReadyFooter
      ? [...bottom10]
          .reverse()
          .find(
            (l) =>
              BRAILLE_SPINNER_RE.test(l) ||
              /^\s*[•◦|/\\-]\s*(?:Thinking|Running|Working|Generating|Searching|Editing)\b.*(?:\.\.\.|…)/i.test(
                l,
              ),
          ) ?? null
      : null;
    const sessionHintWorking =
      params.sessionFileHint?.activity === 'working' && !hasSettledReadyFooter;

    if (hasInterruptOrCancel || spinnerLine || sessionHintWorking) {
      const sourceLine =
        spinnerLine ??
        [...bottom10].reverse().find((l) => INTERRUPT_OR_CANCEL_RE.test(l)) ??
        null;
      const cleaned = sourceLine ? stripTimersAndInterruptSuffix(sourceLine) : '';
      const detail =
        (cleaned ? clampText(cleaned, 110) : null) ??
        (params.sessionFileHint?.detail
          ? clampText(params.sessionFileHint.detail, 110)
          : null) ??
        'Agent is working...';

      return {
        activity: 'working',
        detail,
        milestoneSummary: detail !== 'Agent is working...' ? detail : null,
      };
    }
  }

  // ---------------------------------------------------------------------------
  // Rule 4: At Ready Prompt -> `idle` vs `needs_input` vs `turn_completed`
  // ---------------------------------------------------------------------------
  const paneAssistantText = extractLastAssistantTextFromPane(
    params.paneText ?? '',
    profileId,
  );
  const fileAssistantText = params.sessionFileHint?.lastAssistantText?.trim() || null;
  const primaryAssistantText = fileAssistantText || paneAssistantText;

  if (!params.hasDispatchedPrompt && !primaryAssistantText) {
    return {
      activity: 'idle',
      detail: null,
      milestoneSummary: null,
    };
  }

  // Check if the agent ended its turn asking the user a question / requesting confirmation
  const questionFromPrimary = primaryAssistantText
    ? detectAssistantQuestion(primaryAssistantText)
    : null;
  const questionFromPane =
    !questionFromPrimary && paneAssistantText && paneAssistantText !== primaryAssistantText
      ? detectAssistantQuestion(paneAssistantText)
      : null;
  const detectedQuestion = questionFromPrimary ?? questionFromPane;

  if (detectedQuestion) {
    return {
      activity: 'needs_input',
      detail: detectedQuestion,
      milestoneSummary: clampText(`Needs reply: ${detectedQuestion}`, 140),
    };
  }

  const summary = summarizeCompletionText(primaryAssistantText);
  return {
    activity: 'turn_completed',
    detail: summary,
    milestoneSummary: summary,
  };
}
