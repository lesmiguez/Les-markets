import { createStore } from './store';

/** Plain-language help for people who have never used an app like this. */
export interface GuideEntry {
  /** One sentence: what this screen is. */
  what: string;
  /** Things to try, each a single action. */
  tips: string[];
}

export const GUIDE: Record<string, GuideEntry> = {
  command: {
    what: 'Your home screen: time, weather, alerts, markets and what is happening around you, all at a glance.',
    tips: [
      'Scroll down to see every panel.',
      'On the round radar, each dot is a real event (earthquake, weather alert, rocket launch). Tap a dot to see what it is.',
      'Tap any panel to open the full screen for it.',
      'Tap the pencil on "Priority indicators" to choose which numbers you see first.',
      'Tap "Layout" to hide panels you do not care about.',
    ],
  },
  intel: {
    what: 'The world, live: a globe you can spin showing real earthquakes, storms, wildfires, internet outages and more.',
    tips: [
      'Drag the globe to spin it. Pinch, or use + and −, to zoom.',
      'Tap a marker, or a row in the list, to open its file: what it is, where, and what else is nearby.',
      'Tap the coloured buttons to show or hide a type of event.',
      'Drag the timeline under the globe to replay the last hours and days.',
      'Tap "Chart" to switch to the flat map. Use "Near me" to see only what is close to you.',
      'Tap "Nuclear near me" under the globe to see nuclear power plants around you, their emergency zones and which way the wind is blowing.',
    ],
  },
  enviro: {
    what: 'Weather for your location: now, the next hours and days, rain radar, a moving wind map, and official warnings.',
    tips: [
      'Tap the tabs at the top: Now, Wind, Timeline, Atmosphere, History.',
      'On the radar, press play to watch the rain move.',
      'Wind: the moving streaks show where the air is going. Brighter means faster. Tap anywhere for the wind at that spot.',
      'Timeline: slide along the strip. Left of NOW is the last three days, right is the forecast.',
      'History: each square is one day of the last three months. Tap one to see that day.',
      'Tap the location name at the top to switch places or use your GPS. Official warnings are US only.',
    ],
  },
  aero: {
    what: 'Space: satellites and the Space Station, the stars and planets over you tonight, northern-lights chances and rocket launches.',
    tips: [
      'Tap "Sky" for a map of the stars above you right now. Tap a star or planet to name it.',
      'Tap "Planets" to see which planets are up tonight and when they rise and set.',
      'Tap "Aurora" for the official forecast of northern lights where you are.',
      'Tap "Passes" to see when the Space Station will fly over you.',
      'Star and planet positions are worked out on your phone from the time and your location. They are not camera views.',
    ],
  },
  finance: {
    what: 'Money and markets: stock indexes, interest rates, oil, crypto, the economy, and calculators.',
    tips: [
      'Tap the tabs at the top (Overview, Board, Rates, Crypto…) to switch topics.',
      'Tap a row to draw its chart.',
      'Every number has a tag: REAL-TIME is live, END-OF-DAY is the last closing value. Only crypto is live.',
      '"Models" has calculators for loans, savings and retirement. They use only the numbers you type.',
      '"Paper portfolio" lets you practise with pretend money. Nothing real is bought or sold.',
    ],
  },
  comms: {
    what: 'Your internet connection and radio: is the link working, how fast is it, plus radio charts and calculators that work offline.',
    tips: [
      'Tap "Run diagnostics" to test your connection right now.',
      'Monitor: press Start and watch the line. Flat and low is healthy, spikes mean congestion, red bars are requests that never came back.',
      'Spectrum: type any frequency (like 462.5625) to see who uses it. It is a summary; the FCC is the authority.',
      'Calculators: change a number and the answer updates. These are planning figures, not measurements.',
      'Propagation: the top row is measured by NOAA. The band table is an estimate — check by listening.',
      'NEXUS cannot talk to a radio or a Starlink dish directly. Those pages are reference and planning.',
    ],
  },
  field: {
    what: 'A toolbox that works without internet: compass, GPS, notes, checklists, calculators, QR codes, passwords and more.',
    tips: [
      'Not sure which tool you need? Type a word like "wifi", "battery" or "ip" in the search box at the top.',
      'Tap the star next to a tool to keep it at the top.',
      'Everything here runs on your device. Passwords, hashes and files you check are never sent anywhere.',
      'Make a QR code for your Wi-Fi so guests can join by pointing their camera at the screen.',
      'The battery, generator and aviation tools are planning aids worked out from the numbers you type. They are not live measurements.',
    ],
  },
  graph: {
    what: 'Your own notebook and memory: notes that link to each other, a picture of how things connect, a drawing board, bookmarks and your own tables.',
    tips: [
      '"Notebooks" is the easiest place to start. Add a page and write.',
      'Type [[ and a name inside a note to link it to another note.',
      '"Graph" draws your notes and things as shapes joined by lines. Tap a shape to open it.',
      '"Canvas" is a big board you can drag cards around on.',
      '"Search" finds a word anywhere in what you have saved. Everything stays on this phone.',
      'The shapes you see at first are examples. Clear them from the ⋯ menu when you are ready.',
    ],
  },
  lab: {
    what: 'A science playground. Each simulation is a small model you can poke: change a number and watch what happens. Nothing here is a live reading.',
    tips: [
      'Tap a simulation to open it. Start with one of the preset buttons.',
      'Move one slider at a time and watch which numbers change.',
      'On a phone, the sliders are tucked under "Controls" below the picture. Tap it to open.',
      'Pause freezes the picture, Step moves it forward a little, Reset puts it back to the start.',
      'Look for the amber "Simulation · not telemetry" tag: everything here is worked out on your device.',
    ],
  },
  system: {
    what: 'The control room: a plain-words briefing of what matters right now, plus a live record of what NEXUS itself is doing.',
    tips: [
      '"Briefing" lists what is worth knowing, most important first. Tap a line to open that topic.',
      'Tap "Mark as read". Next time, NEXUS tells you what changed since then.',
      '"Activity" shows every real request the app makes, as it happens.',
      '"Device" shows what your phone and browser can do, and how much space NEXUS uses.',
    ],
  },
  terminal: {
    what: 'A text box for quick answers. Type a word like "weather" and press Enter.',
    tips: [
      'Tap one of the suggestion buttons above the keyboard to run it.',
      'Type "help" to see every command.',
      'Nothing you type here can break anything.',
    ],
  },
  settings: {
    what: 'Change how NEXUS looks and what it shows.',
    tips: [
      '"Appearance" changes the colours and text size.',
      '"Locations" sets where your weather and alerts come from.',
      '"Home layout" chooses what appears on your home screen.',
      '"Backup" saves everything to a file so you never lose it.',
    ],
  },
};

export const BASICS: string[] = [
  'The bar at the bottom (or the left side on a wide screen) switches between screens. "More" shows the rest.',
  'You cannot break anything by tapping around. Nothing here sends messages or spends money.',
  'A small coloured tag on each panel says how fresh it is: LIVE is current, CACHED is the last copy saved, UNAVAILABLE means the source did not answer. Tap the circular arrow to try again.',
  'Tap the magnifying glass at the top and type what you want ("planets", "password", "loan"). It finds screens, tools and your own notes.',
  'The "Briefing" on the home screen sums up what matters right now in plain words. It only uses information NEXUS has really loaded.',
  'Tap the ? at the top of any screen to see this help again.',
];

export const guide = createStore<{ welcomed: boolean; hidden: Record<string, boolean> }>('guide', { welcomed: false, hidden: {} }, { sync: true });
