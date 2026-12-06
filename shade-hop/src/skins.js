// The cubes a player can unlock with stars. Only the look changes.
export const SKINS = [
  { id: 'ice', name: 'Ice cube', stars: 0, colour: '#a6e4ff', shape: 'cube' },
  { id: 'lemon', name: 'Lemon ice', stars: 12, colour: '#fff07e', shape: 'cube' },
  { id: 'mint', name: 'Mint', stars: 30, colour: '#9cefcb', shape: 'cube' },
  { id: 'berry', name: 'Berry', stars: 55, colour: '#ffadcf', shape: 'cube' },
  { id: 'cola', name: 'Cola', stars: 85, colour: '#cf9466', shape: 'cube' },
  { id: 'snow', name: 'Snowball', stars: 120, colour: '#ffffff', shape: 'ball' },
  { id: 'night', name: 'Midnight', stars: 170, colour: '#7d88ff', shape: 'cube' },
];
export const skinById = (id) => SKINS.find((s) => s.id === id) || SKINS[0];
