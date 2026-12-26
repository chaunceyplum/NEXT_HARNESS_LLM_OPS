// Shared by the sync CLI (so a secret never leaves your machine) and the server (as a second check).
const PATTERNS = [
  ["AWS access key", /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/],
  ["private key", /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----/],
  ["GitHub token", /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})\b/],
  ["Anthropic key", /\bsk-ant-[A-Za-z0-9_-]{20,}/],
  ["OpenAI-style key", /\bsk-(?:proj-)?[A-Za-z0-9_-]{32,}/],
  ["Stripe live key", /\b[rs]k_live_[A-Za-z0-9]{16,}/],
  ["Slack token", /\bxox[abprs]-[A-Za-z0-9-]{16,}/],
  ["Databricks token", /\bdapi[0-9a-f]{32}\b/],
  ["Google API key", /\bAIza[0-9A-Za-z_-]{35}\b/],
  ["signed token (JWT)", /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/],
];
const DB_URL = /\b[a-z][a-z0-9+]*:\/\/[^\s:/@]+:([^\s@/]+)@([^\s/:"'`]+)/gi;
const PLACEHOLDER = /^(?:pass(?:word)?|secret|postgres|changeme|change-me|x+|\*+|\.+|…|<.*>|\$\{?.*|\[.*\])$/i;

/** Names of the secret types found in the text, never the values. */
export function findSecrets(text) {
  const found = PATTERNS.filter(([, re]) => re.test(text)).map(([name]) => name);
  for (const [, password, host] of text.matchAll(DB_URL)) {
    if (!PLACEHOLDER.test(password) && !/^(?:localhost|127\.|host\.docker)/.test(host)) {
      found.push("URL with a password");
      break;
    }
  }
  return found;
}

const PRIVATE_KEY = /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----[\s\S]*?(?:-----END (?:[A-Z]+ )*PRIVATE KEY-----|$)/g;
const BEARER = /\b(Bearer\s+)[A-Za-z0-9._~+/-]{16,}=*/gi;
// WIKI_API_TOKEN=..., "client_secret": "...", password: ...
const ASSIGNMENT =
  /((?:secret|token|passw(?:or)?d|api[_-]?key|access[_-]?key|private[_-]?key)(?:[_-][A-Z0-9]{1,30}){0,3}["']?\s{0,5}[=:]\s{0,5})(?:"([^"\n]{6,})"|'([^'\n]{6,})'|([^\s"'`,;)}\]]{8,}))/gi;

/**
 * Replace secrets with a label and keep the rest. Used for conversations, where refusing the whole text would lose too
 * much. It hides more than findSecrets catches (any "password = ..." for example), because a false alarm only costs a word.
 */
export function redactSecrets(text) {
  let out = text.replace(PRIVATE_KEY, "[redacted: private key]");
  for (const [name, re] of PATTERNS) out = out.replace(new RegExp(re.source, "g"), `[redacted: ${name}]`);
  out = out.replace(DB_URL, (whole, password, host) =>
    PLACEHOLDER.test(password) ? whole : whole.replace(`:${password}@${host}`, `:[redacted]@${host}`),
  );
  out = out.replace(BEARER, "$1[redacted]");
  return out.replace(ASSIGNMENT, (whole, key, a, b, c) => {
    const value = a ?? b ?? c;
    // Leave placeholders and code such as `token = process.env.TOKEN` or `password: string;` readable.
    if (PLACEHOLDER.test(value) || value.startsWith("[redacted") || (c && /^(?:process\.|os\.|env\.|[a-z_$][\w$.]*\(|[a-z]+$)/i.test(c)))
      return whole;
    return `${key}[redacted]`;
  });
}
