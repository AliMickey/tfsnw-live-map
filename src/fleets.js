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
  nose: { length: 2.2, rake: 0.6, rakeFrom: 2.4, chin: 0.2, taper: 0.05, round: 0.2, frontFrom: 0.6, screen: [2.5, 3.5], lights: 1.3 },
  livery: { body: '#c9ced4', roof: '#9aa1a8', doors: '#c9ced4', front: '#c9ced4', stripe: '#c9ced4' },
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
  length: 20,
  doorsPerSide: 0,
  windows: [],
  nose: { ...SINGLE_DECK.nose, length: 1.6, rake: 0.3 },
  livery: { body: '#3b4148', roof: '#2c3136', doors: '#3b4148', front: '#d9b52b', stripe: '#d9b52b' },
};

const fleet = (spec, cab = {}) => ({ mid: spec, cab: { ...spec, ...cab } });

export const FLEETS = {
  dd: fleet(DOUBLE_DECK),
  sd: fleet(SINGLE_DECK),
  loco: fleet(LOCO),
};

export function fleetFor(setCode, kind) {
  return FLEETS[setCode] ? setCode : FLEETS[kind] ? kind : 'dd';
}
