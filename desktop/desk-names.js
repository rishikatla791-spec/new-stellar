/* What common names stand for, for desk-phrases.js: web sites, Windows settings pages, folders, apps and shortcuts. */
"use strict";

// name: [address, address of a search on it]
const SITES = {
  google: ["https://www.google.com", "https://www.google.com/search?q="],
  youtube: ["https://www.youtube.com", "https://www.youtube.com/results?search_query="],
  gmail: ["https://mail.google.com", "https://mail.google.com/mail/u/0/#search/"],
  "google maps": ["https://www.google.com/maps", "https://www.google.com/maps/search/"],
  "google drive": ["https://drive.google.com", "https://drive.google.com/drive/search?q="],
  "google docs": ["https://docs.google.com/document"],
  "google sheets": ["https://docs.google.com/spreadsheets"],
  "google calendar": ["https://calendar.google.com"],
  "google photos": ["https://photos.google.com"],
  "google translate": ["https://translate.google.com"],
  "google meet": ["https://meet.google.com"],
  github: ["https://github.com", "https://github.com/search?q="],
  chatgpt: ["https://chatgpt.com"],
  claude: ["https://claude.ai"],
  gemini: ["https://gemini.google.com"],
  linkedin: ["https://www.linkedin.com", "https://www.linkedin.com/search/results/all/?keywords="],
  instagram: ["https://www.instagram.com"],
  facebook: ["https://www.facebook.com"],
  twitter: ["https://x.com", "https://x.com/search?q="],
  reddit: ["https://www.reddit.com", "https://www.reddit.com/search/?q="],
  amazon: ["https://www.amazon.com", "https://www.amazon.com/s?k="],
  flipkart: ["https://www.flipkart.com", "https://www.flipkart.com/search?q="],
  wikipedia: ["https://en.wikipedia.org", "https://en.wikipedia.org/w/index.php?search="],
  "stack overflow": ["https://stackoverflow.com", "https://stackoverflow.com/search?q="],
  netflix: ["https://www.netflix.com"],
  pinterest: ["https://www.pinterest.com", "https://www.pinterest.com/search/pins/?q="],
  vercel: ["https://vercel.com/dashboard"],
  npm: ["https://www.npmjs.com", "https://www.npmjs.com/search?q="],
};
const SITE_NAMES = {
  maps: "google maps", drive: "google drive", docs: "google docs", sheets: "google sheets", calendar: "google calendar", photos: "google photos",
  translate: "google translate", "google search": "google", yt: "youtube", "you tube": "youtube", stackoverflow: "stack overflow", "chat gpt": "chatgpt",
  insta: "instagram", wiki: "wikipedia", "google mail": "gmail", "git hub": "github",
};

// "open ... settings" -> ms-settings:<page>
const SETTINGS = {
  display: "display", screen: "display", sound: "sound", audio: "sound", volume: "sound", bluetooth: "bluetooth", "wi-fi": "network-wifi", wifi: "network-wifi",
  network: "network", internet: "network", vpn: "network-vpn", hotspot: "network-mobilehotspot", battery: "batterysaver", power: "powersleep", sleep: "powersleep",
  update: "windowsupdate", "windows update": "windowsupdate", apps: "appsfeatures", "installed apps": "appsfeatures", "default apps": "defaultapps",
  "startup apps": "startupapps", startup: "startupapps", storage: "storagesense", personalization: "personalization", wallpaper: "personalization-background",
  background: "personalization-background", theme: "themes", taskbar: "taskbar", mouse: "mousetouchpad", touchpad: "devices-touchpad", printer: "printers", printers: "printers",
  notification: "notifications", notifications: "notifications", "night light": "nightlight", language: "regionlanguage", date: "dateandtime", time: "dateandtime",
  "date and time": "dateandtime", privacy: "privacy", camera: "privacy-webcam", microphone: "privacy-microphone", account: "yourinfo", about: "about",
  windows: "", pc: "", system: "system",
};

// Folder names as desk-files.js takes them.
const PLACES = {
  downloads: "Downloads", download: "Downloads", documents: "Documents", desktop: "Desktop", pictures: "Pictures", photos: "Pictures",
  music: "Music", videos: "Videos", home: "~", screenshots: "Pictures\\Screenshots",
};

// What people call an app -> its name in Start.
const APPS = {
  chrome: "google chrome", edge: "microsoft edge", "ms word": "word", "microsoft word": "word", "ms excel": "excel", "microsoft excel": "excel",
  "ms powerpoint": "powerpoint", "microsoft powerpoint": "powerpoint", ppt: "powerpoint", "power point": "powerpoint", "ms paint": "paint",
  "vs code": "visual studio code", vscode: "visual studio code", calc: "calculator", explorer: "file explorer", files: "file explorer", "my files": "file explorer",
  cmd: "command prompt", "whats app": "whatsapp", "windows settings": "settings", store: "microsoft store", teams: "microsoft teams", docker: "docker desktop",
};

const BROWSERS = /^(?:chrome|msedge|firefox|brave|opera|vivaldi|arc|comet)\.exe$/i;
const BROWSER_KEYS = [
  [/^(?:open )?(?:a )?new tab$/, "ctrl+t"],
  [/^close (?:the |this |current )*tab$/, "ctrl+w"],
  [/^(?:reopen|restore)(?: the| my)?(?: last)?(?: closed)? tab$/, "ctrl+shift+t"],
  [/^(?:refresh|reload)(?: the| this)?(?: page| tab)?$/, "f5"],
  [/^go back(?: a page)?$/, "alt+left"],
  [/^go forward$/, "alt+right"],
  [/^next tab$/, "ctrl+tab"],
  [/^previous tab$/, "ctrl+shift+tab"],
  [/^zoom in$/, "ctrl+="],
  [/^zoom out$/, "ctrl+-"],
];
const KEYS = [
  [/^save(?: it| this| the file| this file)?$/, "ctrl+s"],
  [/^undo(?: it| that)?$/, "ctrl+z"],
  [/^redo(?: it| that)?$/, "ctrl+y"],
  [/^copy(?: it| this| that)?$/, "ctrl+c"],
  [/^paste(?: it| that)?$/, "ctrl+v"],
  [/^select (?:all|everything)$/, "ctrl+a"],
];
const KEY_NAMES = /^(?:ctrl|alt|shift|win|enter|tab|esc|escape|space|backspace|delete|home|end|pageup|pagedown|up|down|left|right|insert|f(?:[1-9]|1[0-2])|[a-z0-9])$/;

const FILE_TYPES = {
  pdf: "pdf", word: "docx,doc", excel: "xlsx,xls,csv", powerpoint: "pptx,ppt", ppt: "pptx,ppt", image: "png,jpg,jpeg,webp", photo: "png,jpg,jpeg", video: "mp4,mkv,mov",
};

module.exports = { SITES, SITE_NAMES, SETTINGS, PLACES, APPS, BROWSERS, BROWSER_KEYS, KEYS, KEY_NAMES, FILE_TYPES };
