import type { Checklist } from '../../core/userdata';

/** Built-in preparedness checklists. Tick state is stored per list in `checklists.done`. */
const list = (id: string, name: string, items: string[]): Checklist => ({ id, name, builtin: true, items: items.map((text, i) => ({ id: `${id}-${i}`, text })) });

export const BUILTIN_CHECKLISTS: Checklist[] = [
  list('kit72', '72-hour kit', [
    'Water: 1 gallon (4 L) per person per day, 3 days minimum',
    'Water treatment: filter, purification tablets or unscented bleach',
    'Food: 3 days non-perishable, no-cook; manual can opener',
    'Prescription medication: 7-day supply and a written list of doses',
    'First-aid kit (see First-aid kit list)',
    'Flashlight or headlamp per person, spare batteries',
    'NOAA weather radio with battery or hand-crank power',
    'Phone power: charged power bank and cables',
    'Cash in small bills; cards may not work',
    'Copies of ID, insurance, deeds and prescriptions in a waterproof bag',
    'Change of clothes, sturdy shoes, rain layer, warm layer',
    'Blanket or sleeping bag per person',
    'Hygiene: soap, sanitiser, toilet paper, menstrual supplies, trash bags',
    'N95 masks, work gloves, safety glasses',
    'Multi-tool or knife, duct tape, paracord',
    'Whistle and signal mirror',
    'Lighter, waterproof matches, fire starter',
    'Paper map of the area with routes marked',
    'Infant, elder or pet needs: formula, diapers, mobility aids, pet food and leash',
    'Spare keys for home and vehicle',
  ]),
  list('vehicle', 'Vehicle kit', [
    'Fuel kept above half a tank',
    'Spare tire inflated; jack and lug wrench present and tested',
    'Jumper cables or lithium jump pack (charged)',
    'Tire plug kit and 12 V compressor',
    'Tow strap rated for the vehicle; soft shackles',
    'Fluids: 1 qt engine oil, coolant, washer fluid',
    'Basic tools: screwdrivers, pliers, adjustable wrench, socket set, fuses',
    'Flashlight or headlamp, spare batteries',
    'Reflective triangles or flares; high-visibility vest',
    'First-aid kit and trauma kit (tourniquet, pressure bandage)',
    'Fire extinguisher (ABC), mounted within reach',
    'Water: 1 gallon minimum; shelf-stable snacks',
    'Blanket, rain poncho, gloves, hat',
    'Paper road atlas',
    'Phone charger (12 V) and cable',
    'Seat-belt cutter / window punch within reach of the driver',
    'Winter: ice scraper, traction aid, shovel, hand warmers',
    'Mobile radio or handheld with programmed local channels',
  ]),
  list('comms', 'Communications go-kit', [
    'Handheld radio(s) charged; spare battery or AA shell',
    'Programming confirmed: local repeaters, simplex, GMRS, NOAA weather channels',
    'Printed frequency list and comms plan (primary / alternate / contingency / emergency)',
    'Licence copy (amateur / GMRS) and call signs written down',
    'Improved antenna: roll-up J-pole or mag-mount, coax, adapters (SMA/BNC/PL-259)',
    'Meshtastic node(s) charged; channel and region set; node names recorded',
    'Power: 12 V battery or power bank, fused leads, Anderson Powerpole adapters',
    'Folding solar panel and charge controller; cables tested',
    'USB cables for every device; wall and 12 V chargers',
    'Earpiece or speaker-mic',
    'Notebook, pencils, message forms (ICS-213 or radiogram)',
    'Headlamp with red mode',
    'Satellite terminal: dish, router, power cable, mount; account active',
    'Watch set to UTC or a known offset',
    'Weather protection: dry bags or zip bags for electronics',
    'Test call completed with a contact before departure',
  ]),
  list('outage', 'Power outage', [
    'Report the outage to the utility; check whether neighbours are affected',
    'Unplug sensitive electronics; leave one light on to see power return',
    'Keep refrigerator and freezer closed (about 4 h fridge, 48 h full freezer)',
    'Generator outdoors only, 20 ft from openings, exhaust pointing away',
    'Never back-feed a panel without a transfer switch or interlock',
    'Carbon-monoxide alarm working on every level with battery backup',
    'Fuel stock checked and stored away from living space',
    'Flashlights and lanterns staged; avoid candles',
    'Charge phones, radios and power banks while power is available',
    'Medical devices: backup power plan and a contact for the supplier',
    'Water: fill containers if the supply depends on an electric pump',
    'Heating or cooling plan: one insulated room, layers, or a cooling centre',
    'Cooler and ice for medication that needs refrigeration',
    'Check on elderly or medically dependent neighbours',
    'Discard perishable food held above 40 °F (4 °C) for more than 2 hours',
  ]),
  list('storm', 'Severe weather / hurricane', [
    'Know your evacuation zone and route; decide a leave-by time',
    'Monitor NWS forecasts and local emergency management',
    'Fuel vehicles and generator; withdraw cash',
    'Refill prescriptions; stock 7 days of medication',
    'Water: 1 gallon per person per day for 7 days; fill tubs for flushing',
    'Food: 7 days non-perishable',
    'Charge every battery; freeze water bottles to hold fridge temperature',
    'Secure or bring in outdoor furniture, bins, grills and tools',
    'Shutters or plywood on windows; brace garage door',
    'Clear gutters and drains; move valuables above expected flood level',
    'Photograph property and contents for insurance',
    'Documents and backups in a waterproof container or off-site',
    'Know how to shut off gas, water and main breaker',
    'Tornado: identify the lowest interior room without windows; helmets and shoes there',
    'Out-of-area contact agreed with family; meeting point set',
    'After: avoid floodwater and downed lines; treat every wire as live',
  ]),
  list('evac', 'Evacuation', [
    'Go-bags loaded in the vehicle',
    'People and pets accounted for; pet carriers, leashes and food',
    'Medication, glasses, hearing aids, medical devices and chargers',
    'Documents: ID, insurance, titles, medical records, cash',
    'Phones, radios, power banks and chargers',
    'Water and food for the trip',
    'Vehicle fuelled; route and alternate route chosen; paper map aboard',
    'Destination confirmed and shared with your out-of-area contact',
    'Home: lock doors and windows',
    'Home: shut off water and gas if instructed; switch off main breaker if flooding is expected',
    'Home: unplug appliances; empty refrigerator if a long absence is likely',
    'Leave a note stating when you left and where you are going',
    'Irreplaceable items: photos, drives, heirlooms',
    'Check on neighbours who may need a ride',
    'Check in on arrival',
  ]),
  list('firstaid', 'First-aid kit', [
    'Nitrile gloves, several pairs',
    'Tourniquet (windlass type) — and training to use it',
    'Pressure bandage / trauma dressing',
    'Hemostatic gauze or plain packing gauze',
    'Chest seals, vented, pair',
    'Adhesive bandages, assorted; butterfly closures',
    'Sterile gauze pads and roller gauze',
    'Medical tape; elastic wrap',
    'Triangular bandage; SAM-type splint',
    'Trauma shears and tweezers',
    'Antiseptic wipes; antibiotic ointment',
    'Burn dressing or burn gel',
    'Irrigation syringe or saline',
    'Pain and fever relief (acetaminophen, ibuprofen)',
    'Antihistamine; aspirin for suspected cardiac chest pain in adults',
    'Oral rehydration salts; anti-diarrhoeal',
    'CPR face shield',
    'Emergency (mylar) blanket',
    'Thermometer',
    'Personal prescriptions; epinephrine auto-injector if prescribed',
    'First-aid reference card; pen and marker to note times',
  ]),
];

export interface BuiltinRef {
  id: string;
  title: string;
  category: string;
  body: string;
}

/** Read-only offline references. Plain text; rendered monospaced where tabular. */
export const BUILTIN_LIBRARY: BuiltinRef[] = [
  {
    id: 'rule3',
    title: 'Survival priorities — rule of threes',
    category: 'Survival',
    body: `A planning heuristic for ordering priorities, not a physiological guarantee.

3 minutes   without air or with severe bleeding
3 hours     without shelter in harsh conditions (heat loss or heat stress)
3 days      without water
3 weeks     without food

Order of work in most emergencies:
1. Stop — get out of immediate danger, then think before acting.
2. Treat life threats: major bleeding, airway, breathing.
3. Shelter and insulation from ground, wind and wet.
4. Signal and communicate your position.
5. Water: find, treat, ration sweat not water.
6. Food last.`,
  },
  {
    id: 'g2a',
    title: 'Ground-to-air signals',
    category: 'Signalling',
    body: `International ground-to-air visual code (ICAO Annex 12) for survivors.
Make symbols at least 8 ft / 2.5 m long with strong contrast to the ground.

V    Require assistance
X    Require medical assistance
N    No / negative
Y    Yes / affirmative
↑    Proceeding in this direction

Body signals to aircraft:
Both arms raised (Y)         Yes / need help / pick us up
One arm up, one down (N)     No / do not need help
Lying flat, arms overhead    Need urgent medical assistance

Other recognised distress signals:
Three of anything (fires, whistle blasts, shots, flashes) — repeated after a pause.
SOS in Morse:  · · ·  — — —  · · ·
Signal mirror: sweep the flash across the horizon; aim through the sighting hole at the aircraft.
Radio: MAYDAY ×3 for grave and imminent danger; PAN-PAN ×3 for urgency.`,
  },
  {
    id: 'phonetic',
    title: 'Phonetic alphabet & procedure words',
    category: 'Communications',
    body: `Full radio references (band plans, GMRS/FRS channels, CTCSS, Q-codes, Morse) live in Comms → Reference.

A Alfa      J Juliett   S Sierra
B Bravo     K Kilo      T Tango
C Charlie   L Lima      U Uniform
D Delta     M Mike      V Victor
E Echo      N November  W Whiskey
F Foxtrot   O Oscar     X X-ray
G Golf      P Papa      Y Yankee
H Hotel     Q Quebec    Z Zulu
I India     R Romeo

Numbers: 3 "tree", 4 "fow-er", 5 "fife", 9 "niner".

OVER       I have finished, reply expected
OUT        I have finished, no reply expected
ROGER      Received and understood
WILCO      Will comply
SAY AGAIN  Repeat your last transmission
BREAK      Separation between parts of a message
STANDBY    Wait, I will call you back`,
  },
  {
    id: 'units',
    title: 'Unit quick reference',
    category: 'Reference',
    body: `Exact or standard factors. Use Field → Unit conversion for anything else.

Length    1 in = 25.4 mm        1 ft = 0.3048 m       1 mi = 1.609344 km
          1 nmi = 1.852 km      1 m = 3.28084 ft      1 km = 0.621371 mi
Mass      1 lb = 0.45359237 kg  1 oz = 28.3495 g      1 kg = 2.20462 lb
Volume    1 US gal = 3.78541 L  1 US qt = 0.946353 L  1 L = 33.814 US fl oz
Speed     1 kn = 1.852 km/h     1 mph = 1.609344 km/h 1 m/s = 3.6 km/h
Pressure  1 inHg = 33.8639 hPa  1 psi = 68.9476 hPa   1 atm = 1013.25 hPa
Energy    1 Wh = 3600 J         1 BTU = 1055.06 J     1 kcal = 4184 J
Power     1 hp = 745.7 W        1 BTU/h = 0.29307 W
Temp      °F = °C × 9/5 + 32    K = °C + 273.15
Angle     1 NATO mil = 0.05625° (6400 mils per circle)
Water     1 L = 1 kg            1 US gal = 8.34 lb
Fuel      gasoline ≈ 0.74 kg/L  diesel ≈ 0.84 kg/L   propane ≈ 0.51 kg/L (liquid)

Field estimates
1° latitude ≈ 111 km / 69 mi / 60 nmi
1 minute of latitude = 1 nmi
Pace count: ~62–66 double paces per 100 m on level ground (calibrate your own)
Sound travels ~343 m/s: seconds between flash and thunder ÷ 3 ≈ km`,
  },
  {
    id: 'ampacity',
    title: 'Copper wire quick table',
    category: 'Electrical',
    body: `Resistance is for solid/stranded copper at 20 °C. Ampacity is the NEC 60 °C column
(building wire, ≤3 conductors, 30 °C ambient) — conservative for short DC runs.
Always fuse for the wire, and size up for voltage drop on low-voltage DC.

AWG    mm²     Ω / 1000 ft   Ω / km    Ampacity
18     0.82    6.385         20.95     7 A  (typical, chassis)
16     1.31    4.016         13.17     10 A (typical, chassis)
14     2.08    2.525         8.286     15 A
12     3.31    1.588         5.211     20 A
10     5.26    0.9989        3.277     30 A
8      8.37    0.6282        2.061     40 A
6      13.3    0.3951        1.296     55 A
4      21.2    0.2485        0.8152    70 A
2      33.6    0.1563        0.5127    95 A
1      42.4    0.1239        0.4066    110 A
1/0    53.5    0.0983        0.3224    125 A
2/0    67.4    0.0779        0.2557    145 A
4/0    107     0.0490        0.1608    195 A

Rule of thumb: keep 12 V runs under 3 % drop (0.36 V); under 1 % for
charge sources where voltage sets the charge stage.`,
  },
  {
    id: 'water',
    title: 'Water treatment',
    category: 'Survival',
    body: `Clear cloudy water first: let it settle, then pour through cloth or a coffee filter.

Boiling     Rolling boil for 1 minute (3 minutes above 6,500 ft / 2,000 m).
Bleach      Unscented household bleach, 5–9 % sodium hypochlorite:
            8 drops (about 1/8 tsp) per US gallon of clear water,
            16 drops per gallon if cloudy or very cold. Stir, wait 30 minutes.
            A faint chlorine smell should remain; if not, repeat and wait 15 more minutes.
Filters     0.2 µm or finer removes bacteria and protozoa, not viruses or chemicals.
Tablets     Follow the label; chlorine dioxide needs up to 4 hours for Cryptosporidium.

None of these remove fuel, pesticides, heavy metals or salt.
Planning figure: 1 gallon (4 L) per person per day for drinking and minimal hygiene.`,
  },
];

export const INVENTORY_CATEGORIES = ['Comms', 'Power', 'Navigation', 'Medical', 'Water', 'Food', 'Shelter', 'Tools', 'Clothing', 'Lighting', 'Documents', 'Other'];
