// Reads questions and answers out of a Claude Code transcript (JSON lines). Tool calls and their output are left out.

const textOf = (content) =>
  typeof content === "string"
    ? content
    : Array.isArray(content)
      ? content.map((b) => (b?.type === "text" ? b.text : b?.type === "image" ? "[image]" : "")).filter(Boolean).join("\n\n")
      : "";

const COMMAND = /^\s*<command-(?:name|message)>/;
// Things Claude Code writes as user messages that nobody typed.
const NOT_TYPED = /^\s*(?:<(?:local-command|bash-|task-notification|system-reminder>)|\[Request interrupted)/;

/** What the person typed, or null. */
function typed(content) {
  const raw = textOf(content).replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, "").trim();
  if (!raw || NOT_TYPED.test(raw)) return null;
  if (COMMAND.test(raw)) {
    const name = raw.match(/<command-name>([\s\S]*?)<\/command-name>/)?.[1].trim();
    const args = raw.match(/<command-args>([\s\S]*?)<\/command-args>/)?.[1].trim();
    return name ? { text: `${name} ${args ?? ""}`.trim(), command: true } : null;
  }
  return { text: raw, command: false };
}

/**
 * One entry per question: { key, prompt, answer, at }.
 * The answer is what Claude said after its last tool call. When something else woke Claude up again in the same turn
 * (a background task finishing, for example), those closing messages are joined.
 */
export function readTurns(jsonl) {
  const turns = [];
  let turn = null;
  let tail = []; // text since the last tool call
  let lastText = ""; // fallback for a turn that was stopped partway
  const closeSegment = () => {
    if (turn && tail.length) turn.answers.push(tail.join("\n\n"));
    tail = [];
  };
  const closeTurn = () => {
    closeSegment();
    if (!turn) return;
    const { command, answers, ...rest } = turn;
    const answer = answers.join("\n\n") || lastText;
    // Built-in commands such as /clear never get an answer.
    if (answer || !command) turns.push({ ...rest, answer });
    turn = null;
  };

  for (const line of jsonl.split("\n")) {
    if (!line) continue;
    let e;
    try { e = JSON.parse(line); } catch { continue; } // half-written line
    if (e.isSidechain) continue;

    if (e.type === "assistant") {
      for (const b of Array.isArray(e.message?.content) ? e.message.content : []) {
        if (b.type === "tool_use") tail = [];
        else if (b.type === "text" && b.text.trim()) tail.push((lastText = b.text.trim()));
      }
    } else if (e.type === "attachment" && e.attachment?.type === "queued_command") {
      // A message typed while Claude was working belongs to the question being answered.
      const more = (e.attachment.commandMode ?? "prompt") === "prompt" && typed(e.attachment.prompt);
      if (turn && more) turn.prompt += `\n\n${more.text}`;
    } else if (e.type === "user") {
      const content = e.message?.content;
      if (Array.isArray(content) && content.some((b) => b?.type === "tool_result")) continue;
      const human = !e.isMeta && !e.isCompactSummary && (!e.origin || e.origin.kind === "human");
      const said = human ? typed(content) : null;
      if (!said) {
        closeSegment();
        continue;
      }
      closeTurn();
      lastText = "";
      turn = { key: e.uuid, prompt: said.text, at: e.timestamp, command: said.command, answers: [] };
    }
  }
  closeTurn();
  return turns.filter((t) => t.key && t.at);
}
