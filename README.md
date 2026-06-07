# mod-triage-bot

A Reddit Devvit app that auto-classifies mod queue posts using rule-based AI, then surfaces the results in a live dashboard post.

Built for the **Reddit Mod Tools Hackathon 2026** ($45K prize pool).

## What it does

- **"Triage mod queue (AI)"** — moderator menu item that pulls the top 10 posts from the mod queue, classifies each by category and urgency, and logs every decision to Redis.
- **Dashboard post** — a custom post type that shows recent triage decisions (category, recommended action, confidence, priority 1-5) with pagination.
- **"Create Triage Dashboard post"** — one-click menu item to drop a dashboard into the subreddit.

## Classification categories

| Category | Action | Priority |
|---|---|---|
| `harassment` | Remove | 5 (urgent) |
| `spam` | Remove | 4 |
| `misinformation` | Review | 4 |
| `self_promo` | Review | 3 |
| `rule_violation` | Review | 3 |
| `low_effort` | Review | 2 |
| `clean` | Approve | 1 |

## Setup (playtest)

1. Log into your Reddit account with mod access to a test subreddit.
2. `npx devvit login`
3. `npx devvit playtest r/YourTestSubreddit`
4. Go to your subreddit → menu → "Create Triage Dashboard post"
5. Submit a few test posts to the mod queue
6. Menu → "Triage mod queue (AI)"
7. Refresh the dashboard post to see results.

## Stack

- **Devvit 0.12** — Devvit public API (Reddit custom post + Redis + Reddit API)
- Rule-based classifier (`src/classifier.ts`) — zero external LLM calls, runs inside Devvit's sandboxed runtime
- Redis sorted set for audit log (most recent 200 decisions, auto-trimmed)

## Project structure

```
src/
  classifier.ts   rule-based triage engine
  main.tsx        Devvit app (menu items + custom post)
test/
  classifier.test.ts   unit tests for the classifier
devvit.yaml       app manifest
```

## Tests

The classifier is pure and covered by unit tests that run on Node's built-in
test runner (no extra dependencies):

```
npm test
```
