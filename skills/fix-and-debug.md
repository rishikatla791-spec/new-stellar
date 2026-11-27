---
name: Fix and debug
when: something is broken, crashing, failing a test or behaving wrongly
---
1. Get the real evidence: the exact error, the code around it, how to reproduce it. If the user has not given the
   code, ask for it or look for it in their files; never pretend you have seen it.
2. Reproduce the problem before changing anything, so you know the fix is real.
3. Find the cause, not just the symptom. Say it in one sentence.
4. Make the smallest change that fixes the cause.
5. Prove it: rerun the reproduction and the tests. If you add a test for this bug, even better.
6. Report: the cause, the change, the proof, and anything else that looked fragile.
