---
name: desktop-speed
description: How to do a task on this PC or on a website in as few calls as possible, and be sure it worked: one desktop_run or browser_run with parts by name and an expect at the end, instead of looking and clicking step by step. Use it for any task with three or more steps in an app or on a site, for work across several apps, for one the user repeats, and when a step keeps failing.
---

# Fast and right, on the desktop and the web

Each call you make costs seconds of thinking. Each step inside a call costs milliseconds. So the whole skill is: **know the task, write all its steps, send them once, and let the last step prove it worked.**

## 1. Choose the shortest way

1. **A tool that does it with no window**: `desktop_instant` (one plain sentence), `desktop_system`, `desktop_media`, `desktop_files`, `desktop_find_file`, `desktop_open_file`, `desktop_office`, `spotify`.
2. **A link or file that opens the exact place**: `open_app` with `ms-settings:display`, `browser_run` opening `github.com/search?q=flask` instead of the home page and its search box.
3. **`desktop_run` or `browser_run` with parts by name.**
4. **`desktop_read` or `browser_read`**, only when you can't know what a part is called.
5. **`desktop_screenshot`**, only when the app can't describe itself (games, drawings, video).

## 2. Write it as one run

You already know most apps: what their buttons are called, what opens first. Write the steps from that. If a name is wrong the run stops there, says what the window does have, and you go on from that step. That is still faster than looking first.

```json
{"steps": [
  {"do": "open_app", "name": "Clock"},
  {"do": "press", "name": "Alarm", "role": "item"},
  {"do": "press", "name": "Add an alarm"},
  {"do": "fill", "name": "Alarm name", "text": "Gym"},
  {"do": "press", "name": "Save"},
  {"do": "expect", "text": "Gym"}
]}
```

```json
{"steps": [
  {"do": "open", "url": "https://pypi.org/search/?q=flask"},
  {"do": "click", "name": "Flask", "role": "link"},
  {"do": "expect", "text": "pip install Flask"},
  {"do": "read", "find": "Released"}
]}
```

- **Never add waits.** `press`, `fill`, `check` and `expect` wait for their part by themselves. `"wait": 15000` on one step gives a slow one longer.
- **Use the full name** you see or know, without the shortcut: `Save`, not `Save (Ctrl+S)`.
- **Two parts fit a name?** Give its full name or its `role`: button, link, tab, menu item, item. Don't fall back to coordinates.
- **`app`** picks an app's window when it isn't in front. Use it when a task goes between two apps.
- **`check`** for switches and boxes, never `press`: it does nothing when the switch is already right.
- **`fill`** reads the box back. If it says the text didn't go in, read the window; don't type it again on top.

## 3. Prove it

End with `expect` on words that are there **only if it worked**: the new name in the list, "Saved", the next page's heading. Words that were on the screen before prove nothing. `{"do": "expect", "text": "Saving", "gone": true}` waits for something to end.

Then tell the user what you saw, in one sentence. If a run failed half way, say what was done and what wasn't. Never say something worked because the steps ran.

## 4. Teach it

When the steps of one `desktop_run` are the whole task, and would be right again whenever the user says the same words, add `"learn": true`. The next time it happens at once, without you.

- Put the words that may differ next time, and that you typed, in `blanks`: for "look up chess in the store", `"blanks": ["chess"]`.
- Don't when the answer depends on something you read, when you wrote the text yourself, when the request means "this", "the latest" or "today", or when something is sent, bought or deleted. The app refuses those, and that is fine.

## 5. Messages, money and deleting

Stop the run **before** the step that can't be undone. Read the window, check the name, number or amount is the one the user gave, and then press it by itself. Never put a Send in the middle of a long run. If a Send may have gone through and you aren't sure, look; don't press it again.

## 6. When a step fails

1. Read the message: it lists what the window has. Usually the name is slightly different.
2. Send the rest of the steps from there, not from the start.
3. Twice wrong: `desktop_read` with `find`, or a screenshot. A dialog may be in front.
4. "Failed 3 times": another way altogether (a shortcut, a link, a file), or tell the user what is in the way.
