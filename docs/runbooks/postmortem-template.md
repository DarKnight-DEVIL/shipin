# Postmortem template

Copy this file to `docs/postmortems/YYYY-MM-DD-<short-name>.md` and fill it in
within a week of a production incident. Keep it blameless: the subject is what
happened and what the system made easy or hard, not who. A postmortem that
names a person is a document nobody writes honestly.

Delete the guidance text as you fill each section in.

```markdown
# <YYYY-MM-DD> — <one-line title>

**Severity:** P0 / P1 / P2 / P3 (use the audit's severity model)
**Duration:** detected HH:MM UTC → mitigated HH:MM UTC → resolved HH:MM UTC
**Owner:** who ran the response (one name; a single-operator shop means it is
usually you)

## Impact

What customers, money or data actually experienced. Numbers over adjectives:
N requests failed, N customers saw X, ₹/$ amount affected, N minutes of
degraded health. If no customer impact, say so explicitly.

## Detection

How it was found (UptimeRobot alert, Discord cron embed, Sentry issue,
customer report) and how long it took from onset to detection. If nothing
detected it and a human noticed, that is the most important line in the
document — it names the missing alert.

## Timeline

UTC times, one line each, only the facts:

- HH:MM — trigger / first symptom
- HH:MM — detected by <source>
- HH:MM — mitigation started
- HH:MM — mitigated / resolved

## Root cause

The technical cause, stated so a new engineer could reproduce the reasoning.
Distinguish trigger (what set it off) from vulnerability (why the system
could not absorb it). If the cause is not fully understood, say what is
unknown — a postmortem with an unresolved cause stays open.

## What went well

What limited the blast radius: a gate, a test, a runbook step, a fail-closed
default. This is where the next investment decision reads its evidence.

## Follow-ups

Each item: what, owner, and where it is tracked (issue / commit / doc
section). Every monitoring gap found during the incident becomes a follow-up
with an alert name, not a "we should watch this more closely".

- [ ] <follow-up> — <owner> — <tracker>
```

## Where postmortems live

`docs/postmortems/` — committed with the fix, linked from the OPERATIONS.md
entry the incident runbook already requires. The postmortem is the narrative;
the OPERATIONS entry is the durable configuration record.
