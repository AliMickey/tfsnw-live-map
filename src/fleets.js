// Dimensions, deck count, doors per side and livery colours come from the
// fleet's `sources`. Anything not published (most nose shapes, window and door
// heights, door widths, roof colour) uses the generic values below.

const STEEL = '#c9ced4';
const ROOF = '#9aa1a8';
const YELLOW = '#f2c200';
const ORANGE = '#e8731c';
const BLACK = '#1d2228';
const TEAL = '#168388';

const DOUBLE_DECK = {
  decks: 2,
  length: 20,
  width: 3.0,
  height: 4.4,
  floor: 0.55,
  shoulder: 3.0,
  lean: 0.25,
  roofRadius: 0.5,
  doorFloor: 1.0,
  doorWidth: 1.6,
  doorsPerSide: 2,
  windows: [[1.25, 2.0], [2.6, 3.3]],
  stripe: null,
  cabSideLength: 0,
  nose: { length: 2.2, rake: 0.6, rakeFrom: 2.4, chin: 0.2, taper: 0.05, round: 0.2, frontFrom: 0.6, screen: [2.5, 3.5], lights: 1.3 },
  livery: { body: STEEL, roof: ROOF, doors: STEEL, front: STEEL, cabSide: STEEL, stripe: STEEL },
};

const SINGLE_DECK = {
  ...DOUBLE_DECK,
  decks: 1,
  height: 3.9,
  shoulder: 3.0,
  lean: 0.1,
  roofRadius: 0.45,
  doorFloor: 1.1,
  doorWidth: 1.3,
  windows: [[1.6, 2.4]],
  nose: { ...DOUBLE_DECK.nose, rakeFrom: 1.8, screen: [1.9, 2.9], lights: 1.3 },
};

const LOCO = {
  ...SINGLE_DECK,
  doorsPerSide: 0,
  windows: [],
  nose: { ...SINGLE_DECK.nose, length: 1.6, rake: 0.3 },
  livery: { body: '#3b4148', roof: '#2c3136', doors: '#3b4148', front: '#d9b52b', cabSide: '#3b4148', stripe: '#d9b52b' },
};

const livery = (base, colours) => ({ ...base.livery, ...colours });

function fleet(base, { end, intermediate, width, height, ...rest }, cab = {}) {
  const spec = { ...base, width, height, ...rest, livery: livery(base, rest.livery || {}) };
  return {
    mid: { ...spec, length: intermediate },
    cab: { ...spec, length: end, ...cab, livery: { ...spec.livery, ...(cab.livery || {}) } },
    sources: rest.sources,
  };
}

const WARATAH = {
  end: 20.732,
  intermediate: 20.3,
  width: 3.035,
  height: 4.41,
  doorFloor: 1.27,
  cabSideLength: 2.5,
  sources: [
    'https://en.wikipedia.org/wiki/Sydney_Trains_A_%26_B_sets',
    'https://transportnsw.info/travel-info/ways-to-get-around/train/fleet-facilities/waratah-trains',
    'https://www.railtram.com.au/a-set-waratah',
  ],
};

export const FLEETS = {
  A: fleet(DOUBLE_DECK, { ...WARATAH, livery: { doors: YELLOW, front: YELLOW, cabSide: ORANGE } }),
  B: fleet(DOUBLE_DECK, {
    ...WARATAH,
    livery: { doors: YELLOW, front: ORANGE, cabSide: BLACK },
    sources: [...WARATAH.sources, 'https://www.railtram.com.au/b-set-waratah-series-2'],
  }),
  T: fleet(DOUBLE_DECK, {
    end: 20.32,
    intermediate: 20.22,
    width: 3.0,
    height: 4.413,
    livery: { doors: YELLOW, front: YELLOW },
    sources: [
      'https://en.wikipedia.org/wiki/Tangara_(train)',
      'https://transportnsw.info/travel-info/ways-to-get-around/train/fleet-facilities/tangara-trains',
    ],
  }),
  M: fleet(DOUBLE_DECK, {
    end: 20.532,
    intermediate: 20.243,
    width: 3.03,
    height: 4.381,
    livery: { doors: YELLOW },
    sources: [
      'https://en.wikipedia.org/wiki/Millennium_train',
      'https://transportnsw.info/travel-info/ways-to-get-around/train/fleet-facilities/millennium-trains',
    ],
  }),
  H: fleet(DOUBLE_DECK, {
    end: 20.34,
    intermediate: 20.435,
    width: 3.034,
    height: 4.403,
    livery: { doors: YELLOW, front: YELLOW },
    sources: [
      'https://en.wikipedia.org/wiki/New_South_Wales_H_set',
      'https://transportnsw.info/travel-info/ways-to-get-around/train/fleet-facilities/oscar-trains',
    ],
  }),
  D: fleet(DOUBLE_DECK, {
    end: 20.435,
    intermediate: 20.34,
    width: 3.034,
    height: 4.402,
    livery: { doors: ORANGE },
    sources: [
      'https://en.wikipedia.org/wiki/New_South_Wales_D_set',
      'https://transportnsw.info/travel-info/ways-to-get-around/train/fleet-facilities/sydney-intercity-train-fleet/mariyung-trains',
    ],
  }),
  N: fleet(SINGLE_DECK, {
    end: 25.25,
    intermediate: 25.25,
    width: 2.92,
    height: 4.11,
    doorFloor: 1.27,
    doorWidth: 0.9,
    livery: { doors: YELLOW, front: YELLOW },
    sources: [
      'https://en.wikipedia.org/wiki/New_South_Wales_Endeavour_railcar',
      'https://transportnsw.info/travel-info/ways-to-get-around/train/fleet-facilities/endeavour-trains',
    ],
  }),
  J: fleet(SINGLE_DECK, {
    end: 25.25,
    intermediate: 25.25,
    width: 2.93,
    height: 4.24,
    doorFloor: 1.27,
    livery: { doors: YELLOW },
    sources: [
      'https://en.wikipedia.org/wiki/New_South_Wales_Hunter_railcar',
      'https://transportnsw.info/travel-info/ways-to-get-around/train/fleet-facilities/hunter-trains',
    ],
  }),
  P: fleet(SINGLE_DECK, {
    end: 25.25,
    intermediate: 25.25,
    width: 2.921,
    height: 4.11,
    sources: ['https://en.wikipedia.org/wiki/New_South_Wales_Xplorer'],
  }),
  X: fleet(
    SINGLE_DECK,
    {
      end: 17.35,
      intermediate: 25.25,
      width: 2.92,
      height: 4.04,
      sources: ['https://en.wikipedia.org/wiki/New_South_Wales_XPT'],
    },
    { width: 2.89, height: 4.22, doorsPerSide: 0, windows: [], nose: { ...SINGLE_DECK.nose, length: 4, rake: 1.4, rakeFrom: 1.2, taper: 0.12, round: 0.5, screen: [2.4, 3.2] } },
  ),
  metro: fleet(SINGLE_DECK, {
    end: 20.25,
    intermediate: 20.25,
    width: 3.035,
    height: 3.7,
    doorsPerSide: 3,
    doorWidth: 1.6,
    windows: [[1.55, 2.5]],
    stripe: [1.3, 1.45],
    livery: { stripe: TEAL },
    nose: { ...SINGLE_DECK.nose, length: 2.6, rake: 0.9, rakeFrom: 1.4, taper: 0.1, round: 0.4, screen: [1.5, 2.9] },
    sources: ['https://en.wikipedia.org/wiki/Sydney_Metro_Metropolis_Stock', 'https://sydneymetro.info/metro-trains'],
  }),
  dd: fleet(DOUBLE_DECK, { end: 20, intermediate: 20, width: 3.0, height: 4.4 }),
  sd: fleet(SINGLE_DECK, { end: 20, intermediate: 20, width: 3.0, height: 3.9 }),
  loco: fleet(LOCO, { end: 20, intermediate: 20, width: 3.0, height: 3.9 }),
};

export function fleetFor(setCode, kind) {
  return FLEETS[setCode] ? setCode : FLEETS[kind] ? kind : 'dd';
}
