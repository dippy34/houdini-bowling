// Generates the stored campaign and daily levels into src/levels-data.js.
// Run: node tools/build-levels.mjs [campaignCount=300] [dailyDays=760]
import { writeFileSync } from 'node:fs';
import { generate } from '../src/generator.js';
import { campaignTier, dailyTier, encode, CAMPAIGN_SEED, DAILY_SEED, TUTORIAL } from '../src/levels.js';
import { DAILY_FROM } from '../src/levels-data.js';

const campaignCount = +(process.argv[2] || 300), dailyDays = +(process.argv[3] || 760);
const PICK = 3;
const t0 = Date.now();
const campaign = [];
for (let k = 0; k < campaignCount; k++) {
  const r = generate(CAMPAIGN_SEED + k, campaignTier(k), { pick: PICK });
  if (!r) throw new Error(`campaign level ${k} could not be generated`);
  campaign.push(encode(r.level));
  if (k % 25 === 0) console.log(`campaign ${k + TUTORIAL.length + 1}: ${campaignTier(k).name}, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}
const daily = [];
const [y, m, d] = DAILY_FROM.split('-').map(Number);
for (let n = 1; n <= dailyDays; n++) {
  const date = new Date(Date.UTC(y, m - 1, d + n - 1)).toISOString().slice(0, 10);
  const r = generate(DAILY_SEED + n, dailyTier(date), { pick: PICK });
  if (!r) throw new Error(`daily ${date} could not be generated`);
  daily.push(encode(r.level));
  if (n % 50 === 0) console.log(`daily #${n} (${date}): ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}
const lines = [
  '// Made by tools/build-levels.mjs. Don\'t edit by hand.',
  `export const DAILY_FROM = '${DAILY_FROM}';`,
  `export const CAMPAIGN = ${JSON.stringify(campaign).replace(/","/g, '",\n"')};`,
  `export const DAILY = ${JSON.stringify(daily).replace(/","/g, '",\n"')};`,
  '',
];
writeFileSync(new URL('../src/levels-data.js', import.meta.url), lines.join('\n'));
console.log(`wrote ${campaign.length} campaign and ${daily.length} daily levels in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
