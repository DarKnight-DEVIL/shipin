# Postmortem template

Copy this file to `docs/postmortems/YYYY-MM-DD-<short-name>.md` for every
incident that met the criteria in `docs/runbooks/incident.md` (customer-facing
impact, money-path error, or a cron that silently failed). The incident log
entry in `OPERATIONS.md` is the one-paragraph record; the postmortem is the
learning record. Do not skip one because the incident was small — the template
is deliberately short so a small incident costs twenty minutes, not an hour.

The blameless rule: the postmortem names systems, configs and procedures, not
people. An action item with a person's diligence as the control has failed
design review before it started.

---

## Postmortem: <short name>

**Date:** YYYY-MM-DD
**Severity:** S1–S4 (per `docs/monitoring.md` definitions)
**Duration:** detected HH:MM → resolved HH:MM (total Xh Ym)
**Author:** name

### Summary

Two or three sentences a non-engineer could read: what the customer saw, what
was actually wrong, how it was fixed.

### Impact

- Customers affected: number or honest range
- Money paths affected: yes/no — if yes, the reconcile sweep result and the
  exact transactions it checked
- Data loss: yes/no — if yes, what and whether the nightly backup covered it
- Alerts that fired: which ones, and how long after impact began

### Timeline (all times UTC)

| Time | Event |
|---|---|
| HH:MM | First customer-visible symptom (or the deploy/config change that started it) |
| HH:MM | Detection — alert, support message, or cron heartbeat gap |
| HH:MM | Investigation start, what was ruled out |
| HH:MM | Root cause identified |
| HH:MM | Fix applied (commit/rollback/config change) |
| HH:MM | Verified resolved (what verification: health check, test, probe) |

### Root cause

The technical why, in enough depth that a reader could have predicted it. If
the answer is "we had no visibility into X", say that — it is an action item,
not an ending.

### What went well

At least one item. Detection speed, blast radius limits, or the rollback path
working are all legitimate answers.

### What went poorly

Where the process failed: detection lag, a runbook that did not match reality,
a gate that should have caught it.

### Action items

Every item gets an owner and a due date. P1 items land before the next deploy
of the affected surface; P2 within the month. "We will be more careful" is not
an action item.

| # | Priority | Action | Owner | Due | Tracked in |
|---|---|---|---|---|---|
| 1 | P1 | Add the regression test that would have caught this | | | PR # |
| 2 | P2 | Update the runbook step that sent us the wrong way | | | docs PR |

### Regression tests shipped

Link the PR(s). A postmortem without a shipped regression test is not closed —
the repo rule (`CLAUDE.md`) applies to incidents doubly.

---

## Filled example references

The first real postmortem should replace this note with a link. Until then,
the incident log in `OPERATIONS.md` §7 is the historical record.
