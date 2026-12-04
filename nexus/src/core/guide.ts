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
    what: 'A world map of things happening right now: earthquakes, storms, wildfires, internet outages and more.',
    tips: [
      'Tap a marker on the map, or a row in the list, to read the details.',
      'Tap the coloured buttons under the map to show or hide a type of event.',
      'Drag the map to move it. Use + and − to zoom.',
      'Use "Near me" in the Region box to see only what is close to you.',
    ],
  },
  enviro: {
    what: 'Weather for your location: now, the next hours, the next days, rain radar and any official warnings.',
    tips: [
      'Scroll down for the hourly and daily forecast.',
      'On the radar, press play to watch the rain move.',
      'Tap the location name at the top to switch places or use your GPS.',
      'Official warnings (US only) appear in the Alerts panel when there are any.',
    ],
  },
  aero: {
    what: 'Space: where satellites and the Space Station are right now, when they pass over you, and upcoming rocket launches.',
    tips: [
      'Drag the globe to spin it.',
      'Tap "Passes" to see when the Space Station will fly over you.',
      'Tap "Launches" for the next rocket launches and countdowns.',
      'Tap "Space Wx" for solar storms that can affect radio, GPS and the northern lights.',
    ],
  },
  finance: {
    what: 'Money and markets: stock indexes, interest rates, oil, crypto and the economy.',
    tips: [
      'Tap the tabs at the top (Overview, Rates, Crypto…) to switch topics.',
      'Tap a row to draw its chart.',
      'Every number has a tag: REAL-TIME is live, END-OF-DAY is the last closing value.',
      'Individual stock prices need a free key. Tap "Watchlist" and follow the setup note.',
    ],
  },
  comms: {
    what: 'Your internet connection: is it working, how fast is it, and reference pages for radios.',
    tips: [
      'Tap "Run diagnostics" to test your connection right now.',
      'Tap "History" to see when your connection dropped.',
      'Tap "Radio" for channel and frequency lists that work without internet.',
      'Tap "Equipment" to keep a list of your own gear.',
    ],
  },
  field: {
    what: 'A toolbox that works without internet: compass, GPS, notes, checklists and calculators.',
    tips: [
      'Tap any tool to open it.',
      'Tap the star next to a tool to keep it at the top.',
      'Everything you save here stays on this phone.',
      'Try "Waypoints" to save a place, or "Prepared checklists" for packing lists.',
    ],
  },
  graph: {
    what: 'A map of your own notes. Each shape is a thing you care about (a project, a place, a piece of gear) and the lines show how they connect.',
    tips: [
      'Tap "+ Node" to add something.',
      'Tap a shape to read or edit it.',
      'Tap "Link", then two shapes, to connect them.',
      'The six shapes you see at first are examples. Clear them from the ⋯ menu when you are ready.',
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
  'Tap the ? at the top of any screen to see this help again.',
];

export const guide = createStore<{ welcomed: boolean; hidden: Record<string, boolean> }>('guide', { welcomed: false, hidden: {} }, { sync: true });
