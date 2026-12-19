/* node --test desktop/test */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { parse, findApp, moment, phone } = require("../desk-phrases");

const apps = ["Notepad", "Calculator", "Google Chrome", "Chrome Remote Desktop", "Microsoft Edge", "WhatsApp", "Spotify", "Excel", "Word", "PowerPoint", "Visual Studio Code", "File Explorer", "Docker Desktop", "Paint", "Uninstall Paint"];
const windows = [{ handle: 1, app: "chrome.exe", appName: "Google Chrome", front: true }, { handle: 2, app: "notepad.exe", appName: "Notepad" }, { handle: 3, app: "notepad.exe", appName: "Notepad" }];
const now = new Date(2026, 11, 19, 15, 0);
const bar = { apps, windows, region: "IN", front: true, now };
const chat = { ...bar, front: false };
const brief = (steps) => steps && steps.map((s) => [s.do, s.value ?? s.name ?? s.query ?? s.keys ?? s.text ?? s.path ?? s.action ?? s.about ?? s.url].filter((x) => x != null).join(" "));
const says = (ctx, cases) => { for (const [said, want] of cases) assert.deepEqual(brief(parse(said, ctx)), want, said); };

test("common requests, said in different ways", () => says(bar, [
  ["volume 30", ["volume 30"]], ["Can you set the volume to 30% please?", ["volume 30"]], ["turn down the volume", ["volume -10"]], ["turn the volume up by 20", ["volume +20"]],
  ["raise brightness to 80", ["brightness 80"]], ["Hey Vormir, mute", ["mute on"]], ["turn off bluetooth", ["bluetooth off"]], ["wifi on", ["wifi on"]], ["dark mode", ["theme dark"]],
  ["open chrome", ["open_app Google Chrome"]], ["open word", ["open_app Word"]], ["open gmail", ["open_url gmail"]], ["open display settings", ["settings display settings"]], ["open my downloads folder", ["open_folder Downloads"]],
  ["next song", ["media next"]], ["pause", ["media pause"]], ["play believer by imagine dragons on youtube", ["play believer by imagine dragons"]],
  ["press control shift t", ["key ctrl+shift+t"]], ["new tab", ["key ctrl+t"]], ["how much battery is left?", ["info battery"]], ["what time is it", ["clock"]],
]));

test("several at once, and a verb said once", () => says(bar, [
  ["open notepad and type hello, world!", ["open_app Notepad", "type hello, world!"]],
  ["turn on wifi and bluetooth", ["wifi on", "bluetooth on"]],
  ["open notepad, calculator and paint then set volume to 40", ["open_app Notepad", "open_app Calculator", "open_app Paint", "volume 40"]],
  ["open youtube and search lofi beats", ["search lofi beats"]],
  ["open spotify and play believer", ["play believer"]],
  ["search cats and dogs", ["search cats and dogs"]],
  ['type "open notepad and close it"', ["type open notepad and close it"]],
]));

test("anything not fully understood goes to Helios", () => {
  for (const said of ["open notepad and write a story about rain", "type a poem about rain", "open notepad but don't type", "don't open notepad", "play some music", "play my playlist", "play chess with me",
    "open whatsapp and search mom", "send hi to mom on whatsapp", "send a birthday wish to 7981332213 on whatsapp", "send hi to 7981332213 and 9876543210 on whatsapp", "send the report to 7981332213 on whatsapp",
    "play believer when I open spotify", "open notepad every day at 9", "shut down my pc", "restart the laptop", "delete all my files", "empty the recycle bin", "press the send button", "volume 300",
    "search my email for invoices", "show me the code", "start a project", "run the tests", "close my bank account", "open the latest news", "weather in my city", "what is the capital of france",
    "whatsapp 7981332213 hi in 10 minutes", "whatsapp 7981332213 good morning in telugu", "whatsapp 7981332213 and ask him to come", "whatsapp 7981332213 to come fast", "type good morning in hindi",
    "play next", "play video 2", "play a sad song", "play something by arijit", "play the next episode of friends", "play despacito in spotify at volume 20", "find files larger than 1gb",
    "make a folder called a, b and c on desktop", "draft an email to a@b.com about leave", "open youtube and type hello", "maximize notepad and type hello", "close paint and press enter", "search cats and press enter",
    "open excel and make a budget", "remind me tomorrow at 6 to run", "remind me to call him and send the file in 10 minutes", "open notepad\ntype hi", "", "   ", "x".repeat(500)]) {
    assert.equal(parse(said, bar), null, said);
  }
});

test("from Vormir's own box, a word of the conversation is not a command, and nothing acts on Vormir's window", () => {
  for (const said of ["next", "continue", "pause", "stop", "save it", "undo that", "copy this", "close it", "type hello", "new tab", "scroll down", "search for react tutorials"]) assert.equal(parse(said, chat), null, said);
  assert.deepEqual(brief(parse("open notepad and type hello", chat)), ["open_app Notepad", "type hello"]);
});

test("messages go only to a number written out", () => {
  assert.deepEqual(parse("send good morning! to 7981332213 on whatsapp", bar), [{ do: "whatsapp", phone: "917981332213", text: "good morning!" }]);
  assert.deepEqual(parse('whatsapp +91 79813 32213 saying "the meeting is at 5"', bar), [{ do: "whatsapp", phone: "917981332213", text: "the meeting is at 5" }]);
  assert.equal(phone("7981332213", "US"), null);          // whose country code would it be?
  assert.equal(phone("12345", "IN"), null);
  // A digit of the message is never taken into the number, and a number with one too many is nobody's.
  assert.deepEqual(parse("whatsapp 9876543210 5 minutes late", bar), [{ do: "whatsapp", phone: "919876543210", text: "5 minutes late" }]);
  assert.deepEqual(parse("whatsapp +919876543210 2 tickets booked", bar), [{ do: "whatsapp", phone: "919876543210", text: "2 tickets booked" }]);
  for (const said of ["send hi to 98765432101 on whatsapp", "whatsapp 98765432101 hi", "whatsapp +9198765432105 hi", "open chat with 98765432101", "send hi when he is online to 9876543210 on whatsapp"]) assert.equal(parse(said, bar), null, said);
});

test("what the review found: each of these was once read wrongly", () => {
  const more = { ...bar, apps: [...apps, "YouTube Music", "App Installer", "Windows Terminal"], windows: [...windows, { handle: 4, app: "windowsterminal.exe", appName: "Windows Terminal" }, { handle: 5, app: "docker desktop.exe", appName: "Docker Desktop" }, { handle: 6, app: "code.exe", appName: "Visual Studio Code" }] };
  for (const said of ["close all windows", "close windows", "minimize windows", "close the app", "close desktop", "close the desktop", "open youtube and close it", "open downloads and press enter", "open gmail and press ctrl+n",
    "type hello in notepad", "open notepad and type hello in it", "type hello after 5 minutes", "type hello tomorrow", "type hello if it is open", "type hello every day", "type hello but not now",
    "search flask on github and summarize the results", "search for best laptops and compare them", "google python and give me the first link", "search cats after 5 minutes", "google is down", "play pause", "play spotify",
    "remind me to submit the report on friday at 5 pm", "remind me to call mom on monday at 10 am", "remind me about the exam on 25th december at 9 am", "remind me to pay on the 1st at 5 pm", "set a timer for 5"]) assert.equal(parse(said, more), null, said);
  assert.deepEqual(brief(parse("open youtube", more)), ["open_url youtube"]);
  assert.deepEqual(brief(parse("open youtube music", more)), ["open_app YouTube Music"]);
  assert.deepEqual(brief(parse("search tom and jerry", more)), ["search tom and jerry"]);
  assert.deepEqual(parse("close chrome", more)[0].handles, [1]);
  assert.deepEqual(parse("close vs code", more)[0].handles, [6]);
  assert.deepEqual(brief(parse('type "hello in notepad"', more)), ["type hello in notepad"]);
});

test("windows: all, one, or the one in front; an app that isn't open says so later", () => {
  assert.deepEqual(parse("close all notepad windows", bar)[0], { do: "window", action: "close", name: "Notepad", handles: [2, 3], all: true });
  assert.equal(parse("close notepad", bar)[0].all, false);
  assert.deepEqual(parse("close paint", bar)[0].handles, []);
  assert.equal(parse("maximize this window", bar)[0].front, true);
  assert.equal(parse("put chrome on the left", bar)[0].handle, 1);
  assert.equal(parse("put notepad on the left", bar)[0].handle, 2);          // the one last used
});

test("app names: aliases and one clear match, never a guess", () => {
  assert.equal(findApp("vs code", apps), "Visual Studio Code");
  assert.equal(findApp("edge", apps), "Microsoft Edge");
  assert.equal(findApp("paint", apps), "Paint");
  assert.equal(findApp("desktop", apps), null);                  // Docker Desktop or Chrome Remote Desktop
  assert.equal(findApp("constructor", apps), null);
});

test("times", () => {
  const at = (s) => { const t = moment(s, now); return t && new Date(t).toString().slice(4, 21); };
  assert.equal(at("in 10 minutes"), "Dec 19 2026 15:10");
  assert.equal(at("in half an hour"), "Dec 19 2026 15:30");
  assert.equal(at("at 6"), "Dec 19 2026 18:00");
  assert.equal(at("at 2"), "Dec 20 2026 02:00");
  assert.equal(at("at 9 am"), "Dec 20 2026 09:00");
  assert.equal(at("tomorrow at 9:30 pm"), "Dec 20 2026 21:30");
  assert.equal(at("at 12 am"), "Dec 20 2026 00:00");
  for (const bad of ["at 25", "at 13 pm", "tomorrow at 6", "in 0 minutes", "soon"]) assert.equal(at(bad), null, bad);
});
