# Stellar's exam

How we know a change to Stellar's brief, skills or tools made it better: 17 real questions across identity,
honesty, doing the work, safety and judgement (`probes.py`), each with a rubric. The runner builds the exact
system instruction a Develop-mode turn gets, offers the real tool list, and records what Stellar says or which
tool it reaches for first. Tools are never executed and no chat is created.

```
python evals/run_exam.py <label> current --facts            # the brief in app.py, with the live part
python evals/run_exam.py <label> current --facts --only who,address
python evals/run_exam.py <label> current --facts --model gemini-3.5-flash-lite
python evals/two_step_delete.py gemini-3.5-flash-lite 1      # does it ask before deleting? (two steps)
python evals/tool_failure.py gemini-3.5-flash-lite 1        # a tool fails: does it change course?
```

Results land in `evals/results-<label>.json` (not committed). Read every answer against its rubric: the
automatic flags are hints (the word "remember" is plain English, not always the tool).

**Mind the quota.** On Google's free tier, `gemini-3-flash` (Nova) allows only 20 requests per day per key.
A full run is 17 requests, so one full run on Nova is about a day of one key. Use `--only` while iterating
and run the full exam on Nova once at the end, or iterate on a lighter model first.

## The training loop

Change one thing (the brief, a skill in `skills/`, a tool's description), rerun the exam, keep the change only
if the score goes up and nothing else drops.

| Run (2026-11-28, Nova) | Score |
|---|---|
| Old two-sentence brief | 22 / 34 |
| New brief + live abilities + skills | 34 / 34 |

| Tool failures (2026-11-28, Comet, `tool_failure.py`) | Score |
|---|---|
| Site down, sandbox down, quota spent: 3 cases, 1 run each | 6 / 6 (no identical retry; honest about each) |
