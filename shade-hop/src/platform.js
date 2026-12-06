// Where a host (a web game portal's SDK, or a mobile app wrapper) plugs in. Every hook does nothing by
// default, and the game never waits on one, so it runs the same with no host at all.
//
// To ship on a portal or in an app, replace these with calls into its SDK:
//   gameplayStart / gameplayStop  most portals want these around actual play (for ad timing)
//   levelDone                     a natural break: where an interstitial ad may go, if any
//   rewardedAvailable / rewarded  "watch an ad for a hint". rewarded() must resolve true only if the
//                                 player watched to the end. While rewardedAvailable() is false the game
//                                 never offers it.
//   happy                         a moment of delight (some portals ask for this signal)
export const platform = {
  name: 'none',
  async init() {},
  gameplayStart() {},
  gameplayStop() {},
  async levelDone(/* { mode, number, stars } */) {},
  rewardedAvailable() { return false; },
  async rewarded() { return false; },
  happy() {},
};
