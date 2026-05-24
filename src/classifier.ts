/**
 * Mod triage classifier — rule-based with structured output.
 *
 * Classifies a post or comment by examining title, body, flair, and
 * author karma/history signals available through the Devvit API.
 *
 * Returns a TriageDecision with:
 *   - category: what kind of item this is
 *   - action: what the mod should do
 *   - confidence: 0–100
 *   - reason: one-sentence explanation
 *   - priority: 1 (low) – 5 (urgent)
 */

export type Category =
  | "spam"
  | "self_promo"
  | "rule_violation"
  | "misinformation"
  | "harassment"
  | "off_topic"
  | "low_effort"
  | "borderline"
  | "clean";

export type Action = "remove" | "review" | "approve" | "lock" | "ban_review";

export interface TriageDecision {
  category: Category;
  action: Action;
  confidence: number; // 0–100
  priority: number; // 1–5
  reason: string;
  mod_note: string; // short note to log on the item
}

// ---- signal helpers --------------------------------------------------------

const SPAM_PATTERNS = [
  /\b(buy now|limited offer|click here|earn \$|make money fast)\b/i,
  /\b(free gift|prize|winner|congratulations)\b/i,
  /bit\.ly|tinyurl\.com|t\.co\/[a-zA-Z0-9]{8,}/,
];

const HARASSMENT_PATTERNS = [
  /\b(kys|kill yourself|go die|worthless piece)\b/i,
  /\b(doxx|dox|swat|swatting)\b/i,
];

const MISINFORMATION_PATTERNS = [
  /\b(proven|doctors hate|they don't want you to know|secret cure)\b/i,
  /\b(5g causes|vaccine causes|chemtrails)\b/i,
];

const SELF_PROMO_PATTERNS = [
  /\b(my (channel|discord|subreddit|shop|store|etsy|merch))\b/i,
  /\b(check out my|follow me|subscribe to)\b/i,
  /\blink in bio\b/i,
];

function matchesAny(text: string, patterns: RegExp[]): boolean {
  return patterns.some((p) => p.test(text));
}

// ---- main classifier -------------------------------------------------------

export interface PostSignals {
  title: string;
  body: string;
  authorKarma: number; // combined karma
  accountAgeDays: number;
  isNewAccount: boolean; // age < 30 days
  hasFlair: boolean;
  flairText: string;
  reportReasons: string[]; // community reports
}

export function classify(signals: PostSignals): TriageDecision {
  const fullText = `${signals.title} ${signals.body}`.toLowerCase();

  // --- harassment (highest priority) ---
  if (matchesAny(fullText, HARASSMENT_PATTERNS) || signals.reportReasons.some((r) => /harass|threat/i.test(r))) {
    return {
      category: "harassment",
      action: "remove",
      confidence: 90,
      priority: 5,
      reason: "Contains harassment or threat language.",
      mod_note: "Removed: harassment/threats",
    };
  }

  // --- spam ---
  const isSpam = matchesAny(fullText, SPAM_PATTERNS);
  const isNewLowKarma = signals.isNewAccount && signals.authorKarma < 50;
  if (isSpam || (isNewLowKarma && matchesAny(fullText, SELF_PROMO_PATTERNS))) {
    return {
      category: "spam",
      action: "remove",
      confidence: isSpam ? 85 : 70,
      priority: 4,
      reason: isSpam ? "Matches known spam patterns." : "New low-karma account with self-promo.",
      mod_note: "Removed: spam",
    };
  }

  // --- misinformation ---
  if (matchesAny(fullText, MISINFORMATION_PATTERNS) || signals.reportReasons.some((r) => /misinfo|false/i.test(r))) {
    return {
      category: "misinformation",
      action: "review",
      confidence: 65,
      priority: 4,
      reason: "Possible misinformation — needs manual review.",
      mod_note: "Flagged: potential misinformation",
    };
  }

  // --- self-promotion ---
  if (matchesAny(fullText, SELF_PROMO_PATTERNS) && signals.authorKarma < 500) {
    return {
      category: "self_promo",
      action: "review",
      confidence: 72,
      priority: 3,
      reason: "Self-promotion from low-karma account.",
      mod_note: "Review: self-promo",
    };
  }

  // --- reported items ---
  if (signals.reportReasons.length >= 3) {
    return {
      category: "rule_violation",
      action: "review",
      confidence: 60,
      priority: 3,
      reason: `Multiple community reports (${signals.reportReasons.length}).`,
      mod_note: `Review: ${signals.reportReasons.length} reports`,
    };
  }

  // --- low-effort ---
  if (signals.body.trim().length < 20 && !signals.hasFlair) {
    return {
      category: "low_effort",
      action: "review",
      confidence: 55,
      priority: 2,
      reason: "Very short post with no flair.",
      mod_note: "Review: low-effort post",
    };
  }

  // --- clean ---
  return {
    category: "clean",
    action: "approve",
    confidence: 75,
    priority: 1,
    reason: "No rule violations detected.",
    mod_note: "",
  };
}
