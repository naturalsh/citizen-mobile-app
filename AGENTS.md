# AGENTS.md: citizen-mobile-app

## What this repo is

The **citizen app** ("Safe places"), an offline-first PWA.

- **Content:** safe places, hospitals, and walking routes computed on the phone.
- **Areas:** three, picked in the header: Antakya–Defne (Hatay), Marmaris (fire) and Thessaly (flood).
- **From the dashboard hub:** fire and flood layers, closed streets, and **the operators' notice** (`/api/citizen/{scenario}`).
- **Stack:** Node, zero npm dependencies. Framework7 stylesheet and Ionicons under `citizen_app/vendor`.
- **Owner:** Mehmet Efe (`ILIMANN`). İsmail's three-area work is on `main` (#1).

## Run

```bash
node server.mjs --port 3000 --hub http://127.0.0.1:8020     # env: DASHBOARD_HUB_URL DASHBOARD_AREAS DASHBOARD_SCENARIOS_DIR DRONE_VISION_API
```

- **Open:** `http://127.0.0.1:3000/app/?view=mobile`.
- **Data:** it reads `../OPERATOR-JOINT-DASHBOARD/public/scenarios`.

## Test

```bash
npm test
```

Last result (3 Dec): 47/47.

## Know

- **Notices:** the operator screen's **Notice to citizens** box sends a notice, and it shows here within about 2 s. Withdraw old notices before recording.
- **Open gap:** in Hatay the phone says "0 streets blocked" while the operator screen shows about 426 closed. The hub's feed does not carry the screen's practice closures.
- **Design source:** the field app's new design (field-responder-app PR #16) copies this app's look (`citizen_app/app.css`). Keep them in step if the look changes.

## The whole project

- **General handoff, read it first:** `../OPERATOR-JOINT-DASHBOARD/docs/HANDOFF.md`. The same note is on the presenter's Windows Desktop as `NASH_HANDOFF.md`.
- **It covers:** every repo, the start order and ports (5173, 8020, 3010, 3000, 8002, 8011), the state and open PRs, what is left, the pitfalls, and the demo.
- **Final:** 4 December 2026, 09:00. Everything shown must run on `main`.

## Rules (all repos)

- **Work on a branch and open a PR. No direct push to `main`.** Merge only with the team's OK; docs-only PRs whose tests pass may be merged.
- **No AI names** in commits or PRs: no "Claude", "Codex", "Co-Authored-By" or "Generated with".
- **No secrets anywhere:**
  - Never commit `.env`, keys, tokens, caller data or personal details.
  - Never print key values; check only a key's prefix.
- **Git hygiene:**
  - No force push.
  - Do not delete other people's files or branches.
  - Do not push to someone else's branch.
- **Who works where:**

  | Person | Repos |
  |---|---|
  | Buruc | dashboard and field app |
  | Mehmet | citizen app |
  | John | Voice_Agents |
  | İsmail | testing |

- **Clones:** clone every repo side by side in one folder.
- **On this WSL machine:** run Python as `env -u PYTHONPATH -u AMENT_PREFIX_PATH .venv/bin/python ...` (ROS is sourced). Node 20+ is at `~/.local/node/bin`.
