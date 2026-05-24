/**
 * mod-triage-bot — Devvit app for the Reddit Mod Tools Hackathon 2026.
 *
 * Features:
 *   - Mod-queue menu item: classify top 10 mod-queue posts
 *   - Custom post dashboard: shows recent triage decisions from Redis
 *   - Create Dashboard post menu item
 *   - Every decision logged to Redis sorted set (score = timestamp)
 *
 * Compatibility: Devvit 0.12.x
 */

import { Devvit, useAsync, useState } from "@devvit/public-api";
import type { Post } from "@devvit/public-api";
import { classify } from "./classifier.js";
import type { PostSignals, TriageDecision } from "./classifier.js";

// ── configuration ────────────────────────────────────────────────────────────

Devvit.configure({
  redditAPI: true,
  redis: true,
});

// ── constants ────────────────────────────────────────────────────────────────

const PRIORITY_COLORS: Record<number, string> = {
  1: "#2ecc71",
  2: "#f1c40f",
  3: "#e67e22",
  4: "#e74c3c",
  5: "#8e44ad",
};

const ACTION_LABELS: Record<string, string> = {
  remove: "Remove",
  review: "Review",
  approve: "Approve",
  lock: "Lock",
  ban_review: "Ban?",
};

// ── helpers ──────────────────────────────────────────────────────────────────

async function buildSignals(
  post: Post,
  context: Devvit.Context
): Promise<PostSignals> {
  let authorKarma = 0;
  let accountAgeDays = 999;
  let isNewAccount = false;

  try {
    const author = await context.reddit.getUserByUsername(post.authorName ?? "");
    authorKarma = (author?.linkKarma ?? 0) + (author?.commentKarma ?? 0);
    if (author?.createdAt) {
      accountAgeDays = Math.floor(
        (Date.now() - author.createdAt.getTime()) / 86_400_000
      );
      isNewAccount = accountAgeDays < 30;
    }
  } catch {
    // author may be deleted; fall through to defaults
  }

  const reportReasons: string[] = [
    ...(post.userReportReasons ?? []),
    ...(post.modReportReasons ?? []),
  ];

  return {
    title: post.title ?? "",
    body: post.body ?? "",
    authorKarma,
    accountAgeDays,
    isNewAccount,
    hasFlair: !!post.flair?.text,
    flairText: post.flair?.text ?? "",
    reportReasons,
  };
}

interface LogEntry extends TriageDecision {
  ts: string;
  postId: string;
  title: string;
}

async function logDecision(
  context: Devvit.Context,
  postId: string,
  title: string,
  decision: TriageDecision
): Promise<void> {
  const key = `triage:log:${context.subredditName}`;
  const score = Date.now();
  const value = JSON.stringify({ ts: new Date(score).toISOString(), postId, title, ...decision });
  await context.redis.zAdd(key, { member: value, score });
  // keep last 200 entries
  const count = await context.redis.zCard(key);
  if (count > 200) {
    await context.redis.zRemRangeByRank(key, 0, count - 201);
  }
}

// ── Triage menu item ─────────────────────────────────────────────────────────

Devvit.addMenuItem({
  label: "Triage mod queue (AI)",
  location: "subreddit",
  forUserType: "moderator",
  onPress: async (_event, context) => {
    const sub = await context.reddit.getCurrentSubreddit();
    const listing = sub.getModQueue({ type: "post" });
    const items = await listing.all();

    if (items.length === 0) {
      context.ui.showToast("Mod queue is empty.");
      return;
    }

    const toProcess = items.slice(0, 10);
    const lines: string[] = [];

    for (const post of toProcess) {
      try {
        const signals = await buildSignals(post, context);
        const decision = classify(signals);
        await logDecision(context, post.id, post.title ?? post.id, decision);
        const label = ACTION_LABELS[decision.action] ?? decision.action;
        lines.push(`[P${decision.priority}] ${label}: ${(post.title ?? "").slice(0, 50)}`);
      } catch {
        lines.push(`(error classifying ${post.id})`);
      }
    }

    context.ui.showToast(`Classified ${toProcess.length} posts. Check the Dashboard.`);
    // Log summary to console for playtest debugging
    console.log("=== triage results ===");
    lines.forEach((l) => console.log(l));
  },
});

// ── Custom post: Triage Dashboard ────────────────────────────────────────────

Devvit.addCustomPostType({
  name: "Mod Triage Dashboard",
  description: "Live AI triage of mod queue items",
  height: "tall",
  render: (context) => {
    const [page, setPage] = useState(0);
    const PAGE_SIZE = 5;

    // useAsync must return JSONValue; we serialize the array as a string
    const { data: rawJson, loading } = useAsync(async () => {
      const key = `triage:log:${context.subredditName}`;
      const raw = await context.redis.zRange(key, 0, -1, { by: "rank", reverse: true });
      const parsed: LogEntry[] = [];
      for (const item of raw) {
        try {
          const val = typeof item === "string" ? item : (item as { member: string }).member;
          parsed.push(JSON.parse(val) as LogEntry);
        } catch {
          // skip malformed
        }
      }
      return JSON.stringify(parsed);
    });

    const entries: LogEntry[] = rawJson ? (JSON.parse(rawJson as string) as LogEntry[]) : [];
    const totalPages = Math.max(1, Math.ceil(entries.length / PAGE_SIZE));
    const pageEntries = entries.slice(page * PAGE_SIZE, page * PAGE_SIZE + PAGE_SIZE);

    if (loading) {
      return (
        <vstack alignment="center middle" grow>
          <text style="heading" size="medium">Loading…</text>
        </vstack>
      );
    }

    return (
      <vstack padding="medium" gap="small" grow>
        {/* Header */}
        <hstack gap="small" alignment="middle">
          <text style="heading" size="large">Mod Triage Bot</text>
          <spacer />
          <text size="small" color="neutral-content-weak">
            {entries.length} logged
          </text>
        </hstack>

        {entries.length === 0 ? (
          <vstack alignment="center middle" grow>
            <text>No triage data yet.</text>
            <text size="small" color="neutral-content-weak">
              Use "Triage mod queue (AI)" to start.
            </text>
          </vstack>
        ) : (
          <vstack gap="small" grow>
            {pageEntries.map((e, i) => (
              <hstack
                key={String(page * PAGE_SIZE + i)}
                gap="small"
                alignment="middle"
                padding="small"
                backgroundColor="neutral-background-weak"
                cornerRadius="small"
              >
                {/* Priority badge */}
                <vstack
                  width="24px"
                  height="24px"
                  alignment="center middle"
                  cornerRadius="full"
                  backgroundColor={PRIORITY_COLORS[e.priority] ?? "#aaa"}
                >
                  <text size="xsmall" weight="bold" color="white">
                    {e.priority}
                  </text>
                </vstack>

                <vstack gap="none" grow>
                  <hstack gap="small">
                    <text size="small" weight="bold">
                      {ACTION_LABELS[e.action] ?? e.action}
                    </text>
                    <text size="small" color="neutral-content-weak">
                      {e.category}
                    </text>
                    <spacer />
                    <text size="xsmall" color="neutral-content-weak">
                      {e.confidence}%
                    </text>
                  </hstack>
                  <text size="xsmall" overflow="ellipsis">
                    {(e.title ?? "").slice(0, 55)}
                  </text>
                  <text size="xsmall" color="neutral-content-weak">
                    {e.reason}
                  </text>
                </vstack>
              </hstack>
            ))}
          </vstack>
        )}

        {/* Pagination */}
        {totalPages > 1 && (
          <hstack gap="medium" alignment="center">
            <button
              onPress={() => setPage(Math.max(0, page - 1))}
              disabled={page === 0}
              size="small"
            >
              Prev
            </button>
            <text size="small">
              {page + 1} / {totalPages}
            </text>
            <button
              onPress={() => setPage(Math.min(totalPages - 1, page + 1))}
              disabled={page >= totalPages - 1}
              size="small"
            >
              Next
            </button>
          </hstack>
        )}
      </vstack>
    );
  },
});

// ── Create Dashboard post ────────────────────────────────────────────────────

Devvit.addMenuItem({
  label: "Create Triage Dashboard post",
  location: "subreddit",
  forUserType: "moderator",
  onPress: async (_event, context) => {
    const sub = await context.reddit.getCurrentSubreddit();
    const post = await context.reddit.submitPost({
      subredditName: sub.name,
      title: "Mod Triage Dashboard",
      preview: (
        <vstack alignment="center middle" grow>
          <text style="heading">Loading Triage Dashboard…</text>
        </vstack>
      ),
    });
    context.ui.showToast("Dashboard post created!");
    context.ui.navigateTo(post.url);
  },
});

export default Devvit;
