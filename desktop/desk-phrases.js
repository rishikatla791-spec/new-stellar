/* Reads a request the user typed and says which ready-made functions do it (desk-instant.js runs them),
   or null when it isn't sure of every part. Null is the safe answer: the request then goes to Helios, which
   thinks. So a rule here must fit the whole request, and words that describe rather than say ("type a poem
   about rain", "send a birthday wish") are never taken literally. No model, no network: under a millisecond.

   parse(text, { apps, windows, region, front, now }) -> [{ do, ... }] | null
     apps     names of the installed apps       windows  [{ handle, app, appName, title, front }], open ones
     region   the PC's country, like "IN"       front    may the request act on the window in front?

   More rules are in desk-phrases-more.js. The tables of sites, settings pages, folders and shortcuts are in desk-names.js. */
"use strict";

const { SITES, SITE_NAMES, SETTINGS, PLACES, APPS, BROWSERS, BROWSER_KEYS, KEYS, KEY_NAMES, FILE_TYPES } = require("./desk-names");
const { moreRules } = require("./desk-phrases-more");

const MAX_REQUEST = 400;
const MAX_STEPS = 8;

// Words that mean "make something up" or point at something, not "these exact words".
const DESCRIBES = /\b(?:poems?|story|stories|essay|letter|e?mails?|paragraphs?|code|program|script|list|summary|article|report|jokes?|about|explain\w*|describ\w*|lines? of|message|text|photos?|images?|files?|videos?|pictures?|pdf|documents?|links?|location|screenshots?|wish(?:es)?|greetings?|reminder|contents?|something|anything|translat\w*)\b/i;
// "good morning in Telugu", "hi in 10 minutes", "and ask him to come": how, when or what to write, not the words.
const MANNER = /^(?:and|to|that|about|asking|ask|tell|for|with|whether|regarding)\b|\b(?:in|into) (?:telugu|hindi|english|tamil|kannada|malayalam|marathi|bengali|urdu|gujarati|punjabi|spanish|french|german|arabic|japanese|chinese|korean|capitals?|capital letters|caps|uppercase|lowercase|bold|emojis?|short|detail)\b|\b(?:in|after) (?:an?|half an?|\d+) ?\w+$|\bat \d[\d:.]* ?(?:[ap]\.?m\.?)?$|\b(?:\d+|two|three|four|five|ten) times$|\b(?:tomorrow|tonight|later|daily)$|\b(?:today|tomorrow|tonight|later) (?:at|morning|evening)\b.*$/i;
// "hello in notepad", "hello in it": where to type it.
const PLACED = /\b(?:in|into|inside|on|onto|at|to|for) (?:\S+ ){0,2}\S+$/i;
const POINTS = /^(?:a|an|the|some|my|his|her|their|this|that|it|him|them|what|how|why)\b/i;
// A condition or a repeat: never a one-off.
const CONDITION = /\b(?:if|when|whenever|until|unless|every|each time|after|before|while|except|but|not|don'?t|never|without|instead)\b/i;
// After "and" these begin another command, so words holding one were probably two requests.
const VERB = /(?:,|;|&|\band\b|\bthen\b)\s*(?:then\s+)?(?:open|close|launch|start|stop|play|pause|send|set|turn|switch|type|write|press|click|search|find|show|make|create|delete|move|copy|paste|save|take|mute|minimi[sz]e|maximi[sz]e|remind|tell|call|email|message|lower|raise|increase|decrease|dim|lock|download|read|check|add|put|go|do|change|rename|reply|summari[sz]e|compare|list|give|get|explain|pick|choose|translate|watch|edit|fix|use|install|run|sort|filter|see|post|share|print|book|order|buy)\b/i;
const HERE = /^(?:it|this|this window|the window|window|current window|this app)$/;

const low = (s) => s.toLowerCase();
const plain = (s) => low(s).replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const unquote = (s) => s.trim().replace(/^"([^"]+)"$/, "$1").trim();

/* --- what a name stands for --- */
// Words for any window, never the name of one.
const ANY = /^(?:windows?|apps?|applications?|programs?|desktop|everything|all|files?|microsoft|google|new|tabs?)$/;

/** The installed app meant. exact: not by a part of its name. */
function findApp(said, apps = [], { exact: whole = false } = {}) {
  const asked = plain(said.replace(/ (?:app|application|program)$/i, "")), want = plain(Object.hasOwn(APPS, asked) ? APPS[asked] : asked);
  if (!want) return null;
  const named = apps.filter((a) => !/\b(?:uninstall|readme|help|website|release notes)\b/i.test(a)).map((a) => [a, plain(a)]);
  const exact = named.find(([, n]) => n === want);
  if (exact) return exact[0];
  if (whole || ANY.test(want)) return null;
  const part = named.filter(([, n]) => ` ${n} `.includes(` ${want} `));
  return want.length > 2 && part.length === 1 ? part[0][0] : null;
}

function findWindows(said, windows = [], apps = [], { exact: whole = false } = {}) {
  const asked = plain(said.replace(/ (?:app|application|window)$/i, "")), want = plain(Object.hasOwn(APPS, asked) ? APPS[asked] : asked);
  if (!want) return [];
  const installed = findApp(said, apps), also = installed ? plain(installed) : want;
  const names = (w) => [w.appName, String(w.appName || "").replace(/^(?:microsoft|google) /i, ""), String(w.app || "").replace(/(\.root)?\.exe$/i, "")].map((n) => plain(String(n || ""))).filter(Boolean);
  const exact = windows.filter((w) => names(w).some((n) => n === want || n === also));
  return exact.length || whole || ANY.test(want) ? exact : windows.filter((w) => names(w).some((n) => ` ${n} `.includes(` ${want} `)));
}

function site(said) {
  const key = plain(said.replace(/(?: website| site| web|\.com)$/i, ""));
  const name = Object.hasOwn(SITE_NAMES, key) ? SITE_NAMES[key] : key;
  return Object.hasOwn(SITES, name) ? { name, home: SITES[name][0], search: SITES[name][1] || null } : null;
}

function address(said) {
  const s = said.trim();
  const m = /^(?:https?:\/\/)?((?:[a-z0-9-]+\.)+(?:com|org|net|in|io|ai|dev|app|co|edu|gov|me|space|site|xyz|tv|uk|us|info|tech)(?::\d+)?(?:[/?#]\S*)?)$/i.exec(s);
  return m ? (/^https?:/i.test(s) ? s : `https://${m[1]}`) : null;
}

/** A number WhatsApp can open: with its country code, or a plain Indian mobile on a PC set to India. */
function phone(said, region) {
  const digits = said.replace(/\D/g, "");
  if (/^\s*\+/.test(said)) return /^[1-9]\d{7,14}$/.test(digits) && !(digits.startsWith("91") && !/^91[6-9]\d{9}$/.test(digits)) ? digits : null;
  // Without a plus, a digit too many would be someone else's number: only a whole Indian mobile will do.
  return region === "IN" && /^(?:91)?[6-9]\d{9}$/.test(digits) ? digits.padStart(12, "91") : null;
}

/** "5 minutes", "half an hour", "6:30 pm", "tomorrow at 9 am" -> milliseconds since 1970, or null. */
function moment(said, now = new Date()) {
  const s = low(said).trim();
  if (/^(?:in |for )?half an hour$/.test(s)) return now.getTime() + 1800000;
  const span = /^(?:in |for )?(an?|\d{1,3}(?:\.\d)?)[ -]?(seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h)$/.exec(s);
  if (span) {
    const unit = { s: 1000, m: 60000, h: 3600000 }[span[2][0]];
    const ms = (/^an?$/.test(span[1]) ? 1 : Number(span[1])) * unit;
    return ms > 0 ? now.getTime() + ms : null;
  }
  const m = /^(tomorrow )?(?:at )?(\d{1,2})(?:[:.](\d{2}))? ?(am|pm|a\.m\.|p\.m\.)?( tomorrow)?$/.exec(s);
  if (!m) return null;
  const hour = Number(m[2]), minute = Number(m[3] || 0), half = m[4] && m[4][0], tomorrow = !!(m[1] || m[5]);
  if (hour > 23 || minute > 59 || (half && (hour < 1 || hour > 12))) return null;
  const at = (h, day) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + day, h, minute).getTime();
  if (!half && hour >= 1 && hour <= 12) {
    // "at 6" alone: the next time a clock shows 6. Tomorrow's could be either, so that isn't taken.
    return tomorrow ? null : Math.min(...[hour % 12, (hour % 12) + 12].flatMap((h) => [at(h, 0), at(h, 1)]).filter((t) => t > now.getTime()));
  }
  const h = half ? (hour % 12) + (half === "p" ? 12 : 0) : hour;
  return tomorrow || at(h, 0) <= now.getTime() ? at(h, 1) : at(h, 0);
}

/** The user's exact words to type or send, or null when they describe what to write. */
function exactText(t) {
  const quoted = /^"([^"]+)"$/.exec(t.trim());
  if (quoted) return quoted[1];
  return DESCRIBES.test(t) || MANNER.test(t.trim()) || CONDITION.test(t) || POINTS.test(t.trim()) || VERB.test(t) || t.includes('"') ? null : t.trim();
}
function query(t) {
  const q = unquote(t);
  // "... and summarize the results": more than a search. One word after it ("cats and dogs") is part of the name.
  return !q || VERB.test(t) || (!/^"/.test(t.trim()) && (CONDITION.test(t) || /(?:,|&|\band\b|\bthen\b)\s*\S+\s+\S/i.test(t))) || /^(?:it|this|that|something|anything)$/i.test(q) ? null : q;
}

/* --- one command: each rule gets (b, s, c) and answers a step or null ---
   b: the request in lower case, without a closing "please" or full stop; s: as written; c: the context. */
const SOUND = [
  (b) => {
    const m = /^(?:set |change |put |turn )?(?:the |my )?(volume|sound|brightness)(?: level)?(?: to| at)? (\d{1,3})(?: ?%| percent)?$/.exec(b)
      || /^(?:increase|decrease|raise|lower|reduce|turn up|turn down) (?:the |my )?(volume|sound|brightness) to (\d{1,3})(?: ?%| percent)?$/.exec(b);
    return m && Number(m[2]) <= 100 ? { do: m[1] === "brightness" ? "brightness" : "volume", value: m[2] } : null;
  },
  (b) => {
    const by = "(?: a (?:bit|little))?(?: by (\\d{1,2})(?: ?%| percent)?)?$";
    const verb = new RegExp(`^(increase|raise|turn up|decrease|lower|reduce|turn down) (?:the |my )?(volume|sound|brightness)${by}`).exec(b);
    const tail = new RegExp(`^(?:turn )?(?:the |my )?(volume|sound|brightness) (up|down)${by}`).exec(b);
    const dim = new RegExp(`^dim (?:the |my )?(?:screen|display)${by}`).exec(b);
    const [what, up, n] = verb ? [verb[2], /^(?:increase|raise|turn up)$/.test(verb[1]), verb[3]] : tail ? [tail[1], tail[2] === "up", tail[3]] : dim ? ["brightness", false, dim[1]] : [];
    return what ? { do: what === "brightness" ? "brightness" : "volume", value: `${up ? "+" : "-"}${n || 10}` } : null;
  },
  (b) => (/^(?:make it |a (?:bit|little) )?louder$/.test(b) ? { do: "volume", value: "+10" } : /^(?:make it |a (?:bit|little) )?(?:quieter|softer)$/.test(b) ? { do: "volume", value: "-10" } : null),
  (b) => {
    const m = /^(?:set (?:the )?)?(?:(full|max|maximum|minimum|min) (volume|brightness)|(volume|brightness) (?:to )?(full|max|maximum|minimum|min))$/.exec(b);
    return m ? { do: m[2] || m[3], value: /^(?:full|max)/.test(m[1] || m[4]) ? "100" : "0" } : null;
  },
  (b) => { const m = /^(un)?mute(?: (?:the |my )?(?:sound|volume|audio|laptop|pc|computer|system|speakers?))?$/.exec(b); return m ? { do: "mute", value: m[1] ? "off" : "on" } : null; },
  (b) => {
    const m = /^(?:turn|switch) (on|off) (?:the |my )?(wi-?fi|bluetooth)$/.exec(b) || /^(?:turn |switch )?(?:the |my )?(?:wi-?fi|bluetooth) (on|off)$/.exec(b) || /^(enable|disable) (?:the |my )?(wi-?fi|bluetooth)$/.exec(b);
    return m ? { do: b.includes("bluetooth") ? "bluetooth" : "wifi", value: /^(?:on|enable)$/.test(m[1]) ? "on" : "off" } : null;
  },
  (b) => { const m = /^(?:turn on|switch to|enable|use|go|set|change to)(?: the)? (dark|light)(?: mode| theme)$/.exec(b) || /^(dark|light) (?:mode|theme)(?: on)?$/.exec(b); return m ? { do: "theme", value: m[1] } : null; },
  (b) => (/^lock (?:the |my |this )?(?:pc|computer|laptop|screen|windows|system)$/.test(b) ? { do: "lock" } : null),
  (b) => (/^(?:take|capture|grab)(?: me)? a screenshot(?: of (?:the |my )?(?:screen|desktop))?$|^screenshot$/.test(b) ? { do: "screenshot" } : null),
];

const ABOUT = { ram: "memory", "disk space": "disks", storage: "disks", "wi-fi": "internet", wifi: "internet" };
const ASKING = [
  (b) => (/^(?:what(?:'s| is) the |what )?time(?: is it)?$/.test(b) ? { do: "clock" }
    : /^(?:what(?:'s| is) )?(?:the |today'?s )(?:date|day)(?: today)?$|^date$|^what (?:day|date) is (?:it|today)(?: today)?$/.test(b) ? { do: "clock", date: true } : null),
  (b) => {
    const m = /^(?:(?:what(?:'s| is)|check|show|show me|how much|tell me) )?(?:the |my )?(battery|ram|memory|volume|brightness|disk space|storage|wi-?fi|internet)(?: (?:level|percentage|percent|status|usage|do i have|is|left|remaining|free))*$/.exec(b);
    return m ? { do: "info", about: ABOUT[m[1]] || m[1] } : null;
  },
  (b) => (/^(?:check |show |show me )?(?:my |this )?(?:pc|system|laptop|computer) (?:info|status|details|health)$/.test(b) ? { do: "info" } : null),
  (b) => {
    const m = /^what(?:'s| is) (?:using|eating|taking)(?: up)? (?:all )?(?:my |the )?(cpu|processor|ram|memory)$/.exec(b);
    return m ? { do: "processes", by: /cpu|proc/.test(m[1]) ? "cpu" : "memory" } : null;
  },
  (b) => {
    const m = /^(?:(?:what|how)(?:'s| is) the |show (?:me )?the |check the )?weather (?:today )?(?:in|at|for) ([\p{L} .'-]{2,60}?)(?: today| right now| like)?$/u.exec(b);
    return m && !/^(?:my|the|this|next|here)\b/.test(m[1]) && !/\b(?:tomorrow|week|weekend|and|or)\b/.test(m[1]) ? { do: "weather", place: m[1] } : null;
  },
];

const MUSIC = [
  (b, s, c) => {
    // A word alone in the middle of a chat ("next", "pause") may be about the chat.
    if (/^(?:pause|resume|play|next|previous|skip)$/.test(b)) return c.front ? { do: "media", action: { resume: "play", skip: "next" }[b] || b } : null;
    const m = /^(pause|resume|stop|play|unpause|continue)(?: the| my)? (?:music|song|video|playback)$/.exec(b);
    return m ? { do: "media", action: /^(?:pause|stop)$/.test(m[1]) ? "pause" : "play" } : null;
  },
  (b) => (/^(?:play )?(?:the )?next (?:song|track)$|^skip (?:(?:this|the) )?(?:song|track)$/.test(b) ? { do: "media", action: "next" }
    : /^(?:play )?(?:the )?(?:previous|last) (?:song|track)$/.test(b) ? { do: "media", action: "previous" } : null),
  (b) => (/^what(?:'s| is) (?:playing|this song|the name of this song)$|^(?:what|which) song is (?:this|playing)$/.test(b) ? { do: "media", action: "status" } : null),
  (b, s) => {
    const m = /^play (.+?)(?: (?:on|in|from) (youtube|spotify))?$/i.exec(s);
    const q = m && !CONDITION.test(m[1]) && !/^(?:this|that|it|my|some|any)\b| (?:on|in|from|with) (?:me|you|my .+|the \S+)$/i.test(m[1]) ? query(m[1].replace(/^(?:the )?(?:song|video|track) (?=\S)/i, "")) : null;
    // "some music", "a sad song", "video 2", "the next episode": a choice, not a title.
    return !q || /^(?:something|anything|next|previous|last|the (?:next|last|latest|first|second|previous))\b|^an? (?:\S+ )?(?:song|video|movie|film|track|tune)\b|^(?:video |song |track )?\d+$|^(?:pause|stop|spotify|youtube)$|\bvolume\b| (?:on|in|from) (?:youtube|spotify)\b/i.test(q) || /\b(?:random|playlists?|games?|liked|favou?rites?|music|songs|chess|ludo|sudoku|snake|quiz)\b/i.test(q) ? null : { do: "play", query: q, on: m[2] ? low(m[2]) : null };
  },
];

const WEB = [
  (b, s) => {
    const m = /^(?:search|look up|find)(?: for)? (.+?) (?:on|in) (.+)$/i.exec(s), n = /^search (\S+(?: \S+)?) for (.+)$/i.exec(s);
    const [words, at] = m && site(m[2]) ? [m[1], site(m[2])] : n && site(n[1]) ? [n[2], site(n[1])] : [];
    const q = at && at.search && query(words);
    return q ? { do: "search", query: q, site: at.name } : null;
  },
  (b, s, c) => {
    const m = /^(google|search (?:(?:the )?(?:web|internet|google) )?for|search|look up) (.+)$/i.exec(s);
    // What is the user's own must never become a web search; and in a chat, "search ..." asks Helios to find out.
    if (!m || /\b(?:my|our|files?|folders?)\b|\b(?:on|in) (?:the )?\S+$|^(?:is|are|was|has|does|did|can|will|not|says?)\b/i.test(m[2])) return null;
    if (!/google|web|internet/i.test(m[1]) && !c.front && !c.opened) return null;
    const q = query(m[2]);
    return q ? { do: "search", query: q, site: "google", open: !/^google/i.test(s) } : null;
  },
  (b, s) => {
    const m = /^(?:get |show (?:me )?)?directions (?:to|for) (.+)$/i.exec(s) || /^navigate to (.+)$/i.exec(s), q = m && query(m[1]);
    return q && !/^(?:my |the )?(?:home|work|office)$/i.test(q) ? { do: "open_url", url: `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(q)}`, name: `directions to ${q}` } : null;
  },
];

// Only to a number or address that is written out: a name could be the wrong person.
// Its length is fixed, so that in "9876543210 5 minutes late" the 5 stays in the message.
const NUMBER = "((?:\\+?91[ -]?)?\\d{5}[ -]?\\d{5}(?!\\d)|\\+\\d{8,15}(?!\\d))";
const SEND = [new RegExp(`^(?:send|whatsapp|text|message) (.+?) to ${NUMBER} (?:on|in|via|through) whats ?app[.!]?$`, "i")];
const SEND_TO = [new RegExp(`^(?:send (?:a )?)?whats ?app(?: message)?(?: to)? ${NUMBER}(?: saying| that says|:)? (.+)$`, "i"),
  new RegExp(`^(?:message|text|send (?:a )?message to) ${NUMBER} (?:on|in|via) whats ?app(?: saying| that says|:)? (.+)$`, "i")];
const MESSAGES = [
  (b, s, c) => {
    const m = SEND.map((re) => re.exec(s)).find(Boolean), n = SEND_TO.map((re) => re.exec(s)).find(Boolean);
    const [to, words] = m ? [m[2], m[1]] : n ? [n[1], n[2]] : [];
    const number = to && phone(to, c.region), text = number && exactText(words);
    return text ? { do: "whatsapp", phone: number, text } : null;
  },
  (b, s, c) => {
    const m = /^(?:open|show)(?: the| my)? (?:whats ?app )?chat (?:with|of|for) (\+?[\d -]{10,18})(?: (?:on|in) whats ?app)?$/i.exec(s), number = m && phone(m[1], c.region);
    return number ? { do: "whatsapp", phone: number, opens: true } : null;
  },
  (b, s) => {
    const m = /^(?:write|compose|draft|start) (?:an? )?(?:new )?e?mail to ([\w.+-]+@[\w-]+(?:\.[\w-]+)+)(?: (?:about|with (?:the )?subject) (.+?))?(?: saying (.+))?$/i.exec(s);
    // "a mail about my leave" asks for it to be written.
    const body = m && m[3] ? exactText(m[3]) : null;
    return !m || body === null || VERB.test(m[2] || "") ? null : { do: "mail_draft", to: m[1], subject: unquote(m[2] || ""), body };
  },
];

const WHEN = "((?:in (?:half an hour|an? \\w+|\\d+(?:\\.\\d)? ?\\w+))|(?:tomorrow )?at [\\d:.]+ ?(?:[ap]\\.?m\\.?)?(?: tomorrow)?)";
// "on Friday at 5 pm": a day these times don't hold.
const DAY = /\b(?:(?:mon|tues|wednes|thurs|fri|satur|sun)days?|jan(?:uary)?|feb(?:ruary)?|march|april|may|june|july|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|today|tonight|tomorrow|week(?:end|ly)?|month(?:ly)?|daily|next|\d{1,2}(?:st|nd|rd|th))\b/i;
const REMINDERS = [
  (b, s, c) => {
    const m = new RegExp(`^remind me (?:to |about |that )(.+?) ${WHEN}$`, "i").exec(s), n = new RegExp(`^remind me ${WHEN} (?:to |about |that )(.+)$`, "i").exec(s);
    const [when, words] = m ? [m[2], m[1]] : n ? [n[1], n[2]] : [];
    const at = when && moment(when, c.now);
    return at && !CONDITION.test(words) && !VERB.test(words) && !DAY.test(words) ? { do: "remind", at, text: unquote(words) } : null;
  },
  (b, s, c) => {
    const m = /^(?:set |start )?(?:a |an )?(?:timer for (.+)|(.+?) timer)$/.exec(b), span = m && (m[1] || m[2]);
    const at = span && /^(?:\d|half|an? (?:minute|hour))/.test(span) && /[a-z]/.test(span) && !/[ap]\.?m|:/.test(span) && moment(span, c.now);
    return at ? { do: "remind", at, text: `Time's up: ${span.replace(/-/g, " ")}`, timer: true } : null;
  },
  (b) => (/^(?:show|list|what are)(?: me)?(?: all)?(?: my)? (?:reminders|timers)$/.test(b) ? { do: "reminders" }
    : /^(?:cancel|clear|delete|stop) (?:all )?(?:my |the )?(?:reminders?|timers?)$/.test(b) ? { do: "reminders", clear: true } : null),
];

const FILES = [
  (b) => (/^(?:open|show)(?: me)?(?: the| my)? (?:latest|last|newest|most recent|recent)(?: file in)? download(?:s|ed file)?$/.test(b) ? { do: "open_latest", place: "Downloads", opens: true } : null),
  (b, s) => {
    const m = /^(?:create|make)(?: an?)?(?: new)? folder (called |named )?(.+?) (?:on|in|inside)(?: the| my)? (desktop|documents|downloads|pictures|music|videos)(?: folder)?$/i.exec(s);
    const name = m && unquote(m[2]);
    return name && (/^"/.test(m[2]) || !/,| and /i.test(name)) && !/[\\/:*?"<>|]/.test(name) && !VERB.test(name) && (m[1] || !POINTS.test(name)) ? { do: "make_folder", path: `${PLACES[low(m[3])]}\\${name}` } : null;
  },
  (b, s) => {
    const m = /^(?:find|search for|locate|look for|where is)(?: me)?(?: all)?(?: the| my)? (?:(pdf|word|excel|powerpoint|ppt|image|photo|video) )?files? (?:called |named |about |for )?(.+)$/i.exec(s);
    const named = /^(?:find|locate|look for|where is)(?: the| my)? ([^\\/:*?"<>|]+\.[a-z0-9]{2,5})$/i.exec(s);
    const q = m ? query(m[2]) : named ? query(named[1]) : null;
    return q && !CONDITION.test(q) && !/\b(?:than|size|larger|bigger|older|newer|duplicate|from|on|in|and|or|last|week|month|yesterday|today)\b/i.test(q) ? { do: "find_file", name: q, ...(m && m[1] ? { type: FILE_TYPES[low(m[1])] } : {}) } : null;
  },
  (b) => (/^(?:show|list)(?: me)?(?: (?:my|the|all))*(?: docker)? containers$/.test(b) ? { do: "docker", action: "containers" } : null),
  (b, s) => { const m = /^(start|stop|restart) (?:the )?(?:docker )?container ([\w.-]+)$/i.exec(s); return m ? { do: "docker", action: low(m[1]), container: m[2] } : null; },
];

const WINDOWS = [
  (b) => (/^(?:show (?:me )?(?:the |my )?desktop|minimi[sz]e (?:all|everything)(?: windows)?)$/.test(b) ? { do: "show_desktop" } : null),
  (b, s, c) => {
    const m = /^(close|quit|exit|minimi[sz]e|maximi[sz]e|restore)(?: the| my)? (all )?(?:the |my )?(.+?)( windows)?$/.exec(b);
    if (!m) return null;
    const action = /^(?:close|quit|exit)/.test(m[1]) ? "close" : m[1].replace("ise", "ize");
    if (HERE.test(m[3])) return m[2] ? null : { do: "window", action, front: true };
    // Only by the app's whole name: "close code" or "close windows" must not find something that has the word in it.
    const open = findWindows(m[3], c.windows, c.apps, { exact: true }), name = open.length ? open[0].appName : findApp(m[3], c.apps, { exact: true });
    return name ? { do: "window", action, name, handles: open.map((w) => w.handle), all: !!(m[2] || m[4]) } : null;
  },
  (b, s, c) => {
    const m = /^(?:snap|put|move|dock)(?: the| my)? (.+?)(?: (?:on|to|at))?(?: the)? (left|right)(?: side| half)?(?: of (?:the |my )?screen)?$/.exec(b);
    if (!m) return null;
    if (HERE.test(m[1])) return { do: "snap", side: m[2], front: true };
    const open = findWindows(m[1], c.windows, c.apps);
    return open.length ? { do: "snap", side: m[2], name: open[0].appName, handle: open[0].handle } : null;
  },
  (b, s, c) => {
    const m = /^(?:switch to|go to|focus(?: on)?|bring up)(?: the| my)? (.+)$/.exec(b), open = m ? findWindows(m[1], c.windows, c.apps) : [];
    return open.length ? { do: "window", action: "focus", name: open[0].appName, handles: [open[0].handle], opens: true } : null;
  },
];

const OPENING = [
  (b, s, c) => {
    const m = /^(?:open|launch|start|run|go to|visit|show(?: me)?|bring up|switch to)(?: up)?(?: the| my)? (.+)$/i.exec(s);
    if (!m) return null;
    const what = m[1].replace(/ (?:in|on) (?:the |my )?browser$/i, ""), web = what !== m[1];
    const url = address(what);
    if (url) return { do: "open_url", url, name: what.replace(/^https?:\/\//i, ""), opens: true };
    const set = /^(.+?) settings$/i.exec(what);
    if (set && Object.hasOwn(SETTINGS, low(set[1]))) return { do: "settings", page: SETTINGS[low(set[1])], name: `${low(set[1])} settings`, opens: true };
    const folder = low(what.replace(/ folder$/i, ""));
    if (Object.hasOwn(PLACES, folder) && (folder !== "photos" || / folder$/i.test(what))) return { do: "open_folder", path: PLACES[folder], opens: true };
    const named = !web && !/^show/i.test(s);       // "show me the paint" isn't asking for Paint
    // YouTube is the site, even with YouTube Music installed.
    const app = named ? findApp(what, c.apps, { exact: !!site(what) }) : null;
    if (app) return { do: "open_app", name: app, opens: true };
    const w = /^show/i.test(s) ? null : site(what);
    return w ? { do: "open_url", url: w.home, name: w.name, site: w.search ? w.name : null, opens: true } : null;
  },
];

const KEYBOARD = [
  (b, s) => { const m = /^type(?: in| out)? (.+)$/i.exec(s) || /^write ("[^"]+")$/i.exec(s), text = m && exactText(m[1]); return text && (/^"/.test(m[1]) || !PLACED.test(text)) ? { do: "type", text, front: true } : null; },
  (b) => {
    const m = /^(?:press|hit)(?: the)? (.+?)(?: key)?$/.exec(b);
    const keys = m && m[1].replace(/\bcontrol\b/g, "ctrl").replace(/\bwindows\b/g, "win").replace(/\breturn\b/g, "enter").replace(/\bpage (up|down)\b/g, "page$1").split(/\s*\+\s*|\s+/);
    return keys && keys.length < 5 && keys.every((k) => KEY_NAMES.test(k)) && keys.filter((k) => !/^(?:ctrl|alt|shift|win)$/.test(k)).length === 1 ? { do: "key", keys: keys.join("+"), front: true } : null;
  },
  (b, s, c) => {
    const hit = BROWSER_KEYS.find(([re]) => re.test(b)), at = (c.windows || []).find((w) => w.front);
    return hit && (c.opened === "browser" || (!c.opened && at && BROWSERS.test(at.app))) ? { do: "key", keys: hit[1], front: true } : null;
  },
  (b) => { const hit = KEYS.find(([re]) => re.test(b)); return hit ? { do: "key", keys: hit[1], front: true } : null; },
  (b) => { const m = /^scroll (up|down)( a lot| more)?$/.exec(b); return m ? { do: "scroll", direction: m[1], amount: m[2] ? 15 : 6, front: true } : null; },
];

const RULES = [...SOUND, ...ASKING, ...MUSIC, ...WEB, ...MESSAGES, ...REMINDERS, ...FILES, ...WINDOWS, ...OPENING, ...KEYBOARD,
  ...moreRules({ exactText, unquote, findApp, findWindows, moment, WHEN, CONDITION, VERB, POINTS, DAY })];
// These look for their part by its name, in whatever the step before brought up.
const BY_NAME = new Set(["press", "fill", "check"]);

const LEAD = /^(?:(?:hey |hi |ok |okay )?(?:vormir|helios)[,:! ]+|(?:please|pls|plz|kindly|just|now|can you|could you|would you|will you|i want you to|i want to|let's)[, ]+)/i;
const TAIL = /(?:[, ]+(?:please|pls|plz|for me|right now|now|thanks|thank you))*[.!? ]*$/i;
const OWN_WORDS = /^(?:type|write|whats ?app|send|message|text)\b/i;
const JOINT = /\s*(?:[,;]\s*(?:and\s+)?(?:then\s+)?|\s(?:and\s+then|then|and|&)\s)\s*/gi;
// "open notepad and calculator": the second part borrows the first one's verb.
const SHARED = /^(open|launch|close|quit|turn on|turn off|switch on|switch off|put|snap|minimi[sz]e|maximi[sz]e)\b/i;
const A_BROWSER = /chrome|edge|firefox|brave|opera/i;

function one(said, ctx) {
  const s = said.trim(), tidy = s.replace(TAIL, ""), b = low(tidy).replace(/\s+/g, " ");
  if (!b) return null;
  // The user's own words to send or type keep their full stop; everything else is read without it.
  const written = OWN_WORDS.test(s) ? s : tidy;
  for (const rule of RULES) {
    const step = rule(b, written, ctx);
    if (step) return step;
  }
  return null;
}

/** The request as steps: the shortest start that is a command, then the same for the rest. */
function sequence(said, ctx, verb = "", depth = 0) {
  if (depth >= MAX_STEPS) return null;
  for (const m of said.matchAll(JOINT)) {
    const head = said.slice(0, m.index), rest = said.slice(m.index + m[0].length);
    if (!head.trim() || !rest.trim() || (head.match(/"/g) || []).length % 2) continue;       // inside quotes
    const first = one(head, ctx) || (verb && one(`${verb} ${head}`, ctx));
    if (!first) continue;
    const shared = SHARED.exec(head), opened = first.opens ? (first.do === "open_url" || A_BROWSER.test(first.name || "") ? "browser" : "app") : ctx.opened;
    const more = sequence(rest, { ...ctx, opened }, shared ? shared[1] : verb, depth + 1);
    if (more) return [first, ...more];
  }
  const whole = one(said, ctx) || (verb && one(`${verb} ${said}`, ctx));
  return whole ? [whole] : null;
}

/** Is it certain which window is in front after these steps? Only then is it typed into.
    At first it is the user's own, or Vormir's when the request was written there. */
function knownFront(steps, front) {
  return steps.reduce((known, s) => {
    if (s.do === "open_app" || (s.do === "window" && (s.action === "focus" || (s.front && s.action === "maximize"))) || (s.do === "whatsapp" && s.opens) || s.do === "snap") return true;
    // What a press opens may take the focus.
    if (s.do === "press") return false;
    // A page or folder is still loading, and a closed or minimised window leaves another in front.
    return s.opens || ["window", "show_desktop", "play", "search", "mail_draft", "whatsapp", "lock", "open_folder", "find_file"].includes(s.do) ? false : known;
  }, front);
}

/** Steps that only make sense together become one; null when they don't make sense. */
function joined(steps, front) {
  let out = [];
  for (const step of steps) {
    const last = out[out.length - 1];
    if (step.do === "search" && step.open && last) {
      // "open youtube and search cats" means on YouTube; in an app that isn't a browser, only Helios knows where.
      if (last.do === "open_url" && last.site) { out = [...out.slice(0, -1), { ...step, site: last.site }]; continue; }
      if (!(last.do === "open_app" && A_BROWSER.test(last.name))) return null;
      out = [...out.slice(0, -1), step];
    } else if (step.do === "key" && step.keys === "enter" && last && last.do === "fill") {
      out = [...out.slice(0, -1), { ...last, submit: true }];
    } else if (step.do === "play" && !step.on && last && /^(?:spotify|youtube)$/i.test(last.name || "")) {
      out = [...out.slice(0, -1), { ...step, on: low(last.name) }];
    } else {
      if (step.front && !knownFront(BY_NAME.has(step.do) ? out.filter((s) => s.do !== "press") : out, front)) return null;
      out = [...out, step];
    }
  }
  return out;
}

/** The request with plain quotes and without its "hey Vormir" and "please"; "" when it can't be one of ours. */
function clean(text) {
  let said = String(text == null ? "" : text).replace(/[\u201c\u201d]/g, '"').replace(/[\u2018\u2019]/g, "'").trim();
  if (!said || said.length > MAX_REQUEST || /[\r\n]/.test(said)) return "";
  said = said.replace(/[ \t\u00a0]+/g, " ");
  while (LEAD.test(said)) said = said.replace(LEAD, "");
  return said;
}

function parse(text, ctx = {}) {
  const said = clean(text);
  if (!said) return null;
  // After "note:" every word is the note.
  const note = /^(?:(?:take|make|add|save|write)(?: a)? )?note ?: ?(.+)$/i.exec(said);
  if (note) return [{ do: "note", text: note[1] }];
  const steps = sequence(said, ctx);
  return steps && joined(steps, ctx.front === true);
}

module.exports = { parse, clean, bare: (text) => clean(text).replace(TAIL, ""), exactText, findApp, findWindows, moment, phone };
