// Token Radar — the scoring model (radar-2).
//
// One sealed snapshot goes in; one ranked board comes out. The board always covers the whole
// watchlist (the house's floor: pre-token protocols at or above the snapshot's TVL floor) and then
// adds the strongest pre-token protocols below that floor — the early radar. Protocols that already
// have a token are never ranked; they are set aside as the live set, where the market cap is a fact
// rather than a model output.
//
// How a row's implied launch value is derived — only from figures the snapshot itself carries:
//
//   peer multiple   For the row's category, take every live-token protocol in the snapshot, form
//                   its market-cap / TVL ratio (winsorised into [0.01, 10] so one absurd print
//                   cannot carry a median), and take the median. Shrink that median toward the
//                   global median by the peer count: (n * category + 4 * global) / (n + 4).
//                   A category with no live peers falls back to the global median.
//   growth factor   The 7-day TVL change, clamped to [-50, +100] percent, at weight 0.35.
//                   A protocol with no reported change is scored at -5: silence is not momentum.
//   maturity factor 0.55 plus up to 0.45 earned over four years of being listed with no token.
//                   An unknown listing date is treated as one year.
//   implied value   round(TVL * peer multiple * growth factor * maturity factor), at least 1.
//
// One function scores every row. No protocol is named anywhere in this file: a name can earn a
// rank only through its numbers.

// ---------------------------------------------------------------------------
// Snapshot shapes — exactly the fields the sealed input carries, nothing more.
// ---------------------------------------------------------------------------

export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

// ---------------------------------------------------------------------------
// Model constants. The dashboard prints these, and a reader can recompute any
// row from them plus the row's own peer multiple.
// ---------------------------------------------------------------------------

export interface ModelConstants {
  base_multiple: number;
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
}

export const MODEL: ModelConstants = {
  base_multiple: 0.25,
  growth_weight: 0.35,
  growth_floor: -50,
  growth_cap: 100,
  maturity_floor: 0.55,
  maturity_range: 0.45,
  maturity_days: 1460,
  unknown_age_days: 365,
};

/** Label the dashboard and the board carry for this version of the model. */
export const MODEL_VERSION = 'radar-2';

/** Peer-count shrinkage: a category median is trusted as if it had this many extra global peers. */
export const PEER_SHRINKAGE = 4;

/** Winsorising band for a live protocol's market-cap / TVL ratio before any median is taken. */
export const RATIO_MIN = 0.01;
export const RATIO_MAX = 10;

/** The 7-day change scored when the snapshot reports none. */
export const UNKNOWN_GROWTH_PCT = -5;

/** How many below-floor protocols the early radar adds to the board. */
export const EARLY_ROWS = 160;

/** How many live-token protocols the dashboard's live view carries. */
export const LIVE_ROWS = 24;

// ---------------------------------------------------------------------------
// Output shapes.
// ---------------------------------------------------------------------------

/** One farm-plan step before it is flattened to a single string. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** One row of board.json. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  model: {
    base_multiple: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
}

/** The dashboard's compact per-row view. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  peer_multiple: number;
  early: boolean;
  tier: RadarTier;
}

/**
 * A reader's short-hand for a row's implied value, in three bands. The bands are wide on
 * purpose: implied value is an estimate with real error bars, and a tier says "same order
 * of magnitude" without pretending to a precision the model does not have.
 */
export type RadarTier = 'prime' | 'strong' | 'watch';

export function tierFor(impliedValueUsd: number): RadarTier {
  if (impliedValueUsd >= 100_000_000) return 'prime';
  if (impliedValueUsd >= 10_000_000) return 'strong';
  return 'watch';
}

/** One category's peer multiple, with the peer count that produced it. */
export interface PeerMultiple {
  category: string;
  multiple: number;
  peers: number;
}

/** A protocol that already trades: shown with the market's own numbers. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** Everything data.js hands to the dashboard. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  rows: RadarRow[];
  live: LiveRow[];
  peer_multiples: PeerMultiple[];
  global_multiple: number;
}

/** The headline counts of a built board. */
export interface BoardSummary {
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
}

/** Raised when the snapshot is not shaped like one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

// ---------------------------------------------------------------------------
// Small numeric helpers.
// ---------------------------------------------------------------------------

const DAY_MS = 86_400_000;

function clamp(value: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, value));
}

function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

function medianOf(values: number[]): number {
  const ordered = [...values].sort((a, b) => a - b);
  const half = Math.floor(ordered.length / 2);
  return ordered.length % 2 === 1 ? ordered[half]! : (ordered[half - 1]! + ordered[half]!) / 2;
}

function bySlugAsc(a: { slug: string }, b: { slug: string }): number {
  return a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0;
}

/**
 * Whole days between the day a protocol was first listed and the snapshot's
 * own date; null when either date is missing or unparseable.
 */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const end = Date.parse(`${asOf}T00:00:00Z`);
  const start = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(end) || !Number.isFinite(start)) return null;
  return Math.max(0, Math.floor((end - start) / DAY_MS));
}

// ---------------------------------------------------------------------------
// Peer multiples — the market's own price for a dollar of TVL, per category.
// ---------------------------------------------------------------------------

export function peerMultiples(snapshot: Snapshot): {
  table: PeerMultiple[];
  global: number;
  forCategory: (category: string | null) => { multiple: number; peers: number };
} {
  const ratios = new Map<string, number[]>();
  const everyRatio: number[] = [];
  for (const p of snapshot.protocols) {
    if (p.mcap_usd === null || p.tvl_usd <= 0) continue;
    const ratio = clamp(p.mcap_usd / p.tvl_usd, RATIO_MIN, RATIO_MAX);
    everyRatio.push(ratio);
    const key = p.category ?? 'Other';
    const bucket = ratios.get(key);
    if (bucket === undefined) ratios.set(key, [ratio]);
    else bucket.push(ratio);
  }
  const globalMedian = everyRatio.length > 0 ? medianOf(everyRatio) : MODEL.base_multiple;
  const table: PeerMultiple[] = [...ratios.entries()]
    .map(([category, list]) => {
      const shrunk = (list.length * medianOf(list) + PEER_SHRINKAGE * globalMedian) / (list.length + PEER_SHRINKAGE);
      return { category, multiple: round4(shrunk), peers: list.length };
    })
    .sort((a, b) => b.peers - a.peers || bySlugAsc({ slug: a.category }, { slug: b.category }));
  const lookup = new Map(table.map((row) => [row.category, row]));
  return {
    table,
    global: round4(globalMedian),
    forCategory(category: string | null) {
      const hit = lookup.get(category ?? 'Other');
      return hit === undefined ? { multiple: round4(globalMedian), peers: 0 } : { multiple: hit.multiple, peers: hit.peers };
    },
  };
}

// ---------------------------------------------------------------------------
// The scoring function itself.
// ---------------------------------------------------------------------------

export function impliedValue(
  protocol: SnapshotProtocol,
  asOf: string,
  model: ModelConstants,
  peerMultiple: number,
): { implied: number; growthPct: number; growthMult: number; maturityMult: number; age: number | null } {
  const age = ageDays(asOf, protocol.listed_at);
  const reported = protocol.change_7d;
  const growthPct = clamp(typeof reported === 'number' && Number.isFinite(reported) ? reported : UNKNOWN_GROWTH_PCT, model.growth_floor, model.growth_cap);
  const growthMult = 1 + (growthPct / 100) * model.growth_weight;
  const ageForMaturity = clamp(age ?? model.unknown_age_days, 0, model.maturity_days);
  const maturityMult = model.maturity_floor + (ageForMaturity / model.maturity_days) * model.maturity_range;
  const implied = Math.max(1, Math.round(protocol.tvl_usd * peerMultiple * growthMult * maturityMult));
  return { implied, growthPct, growthMult, maturityMult, age };
}

/** DefiLlama's version-marker shape: a name ending in a release is another protocol's pool. */
const VERSIONED_NAME = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** True when the snapshot records no token for the protocol at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** True when the board may rank the protocol: pre-token, not an exchange, not a versioned pool. */
export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && p.category !== 'CEX' && !VERSIONED_NAME.test(p.name);
}

// ---------------------------------------------------------------------------
// Farm plans. Every step is derived from the protocol's own record — its
// category picks the action, its first chain names the venue, its TVL sizes
// the position, its age sets the hold and whether a test position comes
// first. Research before capital, a weekly rhythm, a safe claim, a written
// exit: the same discipline on every row.
// ---------------------------------------------------------------------------

function firstChain(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

function positionSize(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

function holdDays(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

function categoryText(p: SnapshotProtocol): string {
  return (p.category ?? '').toLowerCase();
}

function coreAction(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = categoryText(p);
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC to ${name} on ${chain} and keep the position open.`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) return `Provide $${capital} of liquidity to ${name}'s main pool on ${chain} and keep the position open.`;
  if (c.includes('bridge')) return `Bridge $${capital} of USDC to ${chain} through ${name} and use the bridged funds in its app.`;
  if (c.includes('staking') || c.includes('restak')) return `Stake $${capital} of the chain's staking asset through ${name} and keep the receipt.`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Deposit $${capital} of USDC as margin on ${name} and open one small hedge.`;
  if (c.includes('prediction')) return `Fund $${capital} and place one market position on ${name}.`;
  if (c.includes('curator') || c.includes('allocator')) return `Deposit $${capital} into a ${name} vault on ${chain} and keep the shares.`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain}.`;
  if (c.includes('rwa')) return `Mint $${capital} of the protocol's yield asset on ${chain} and hold it.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

function weeklyAction(p: SnapshotProtocol): string {
  const c = categoryText(p);
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Keep the ${name} position healthy: check the borrow ratio weekly and add collateral or repay a slice before it nears liquidation.`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) return `Rebalance the ${name} position weekly: harvest any fees, and move the range or pool if volume has shifted elsewhere.`;
  if (c.includes('bridge')) return `Bridge a small amount through ${name} once a week in alternating directions, and use the destination chain's apps each time.`;
  if (c.includes('staking') || c.includes('restak')) return `Restake the rewards ${name} issues each week instead of selling them, so the position compounds on the record.`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Trade one small hedged position on ${name} each week and close it the same day, keeping volume steady without directional risk.`;
  if (c.includes('prediction')) return `Place one small position in a new ${name} market each week and let it settle on the record.`;
  return `Make one qualifying action on ${name} each week, such as a deposit, a swap, a vote or a claim, and vary the action so the history reads as real use.`;
}

/** Flattens a step to one string inside the gate's 20..600 character band. */
export function stepText(step: FarmStep): string {
  let text = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (text.length > 600) text = `${text.slice(0, 596)}...`;
  if (text.length < 20) text = `${text} Hold the position and check the protocol's own page.`;
  return text;
}

/** A protocol's seven-step farm plan, as structured steps. */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = firstChain(p);
  const capital = positionSize(p);
  const hold = holdDays(age);
  const gasForCore = capital >= 150 ? 8 : 4;
  const young = age !== null && age < 90;
  const core: FarmStep = {
    text: coreAction(p, capital, chain),
    cost: `$${capital} of capital and about $${gasForCore} of gas`,
    time: '15 minutes to set up',
  };
  const steps: FarmStep[] = [
    {
      text: `Research first: open ${p.name}'s own site and docs from its DefiLlama page, confirm it still has no token, and check its points or rewards page, its eligibility rules and any geographic or KYC limits before spending anything.`,
      cost: 'nothing',
      time: '20 minutes',
    },
    {
      text: 'Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.',
      cost: 'under $3 of gas for the first transaction',
      time: '5 minutes',
    },
  ];
  if (young) {
    steps.push({
      text: `Start with a $10 test position in ${p.name} on ${chain} first: this protocol is under 90 days old, so prove the deposit and withdrawal both work before adding the full amount.`,
      cost: '$10 of test capital and about $4 of gas',
      time: '15 minutes to set up',
    });
    steps.push(core);
  } else {
    steps.push(core);
    steps.push({ text: weeklyAction(p), cost: 'about $2 of gas a week', time: '10 minutes a week' });
  }
  steps.push(
    {
      text: `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot.`,
      cost: `the $${capital} stays in the position`,
      time: `${hold} days`,
    },
    {
      text: "Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes.",
      cost: 'no fee to check, and never pay to claim',
      time: '10 minutes',
    },
    {
      text: 'Exit on a plan, not a headline: withdraw in two halves a week apart, swap any reward token the day it lands if you do not intend to hold it, and write the wallet, the dates and every transaction in a farm log.',
      cost: 'about $5 of gas to unwind',
      time: '20 minutes',
    },
  );
  return steps;
}

// ---------------------------------------------------------------------------
// Board construction.
// ---------------------------------------------------------------------------

/** The ranked board: every watchlist slug, plus the early radar, strongest first. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const index = new Map(snapshot.protocols.map((p) => [p.slug, p]));
  const chosen = new Map<string, SnapshotProtocol>();
  // Coverage first: every watchlist slug the snapshot carries is on the board,
  // whatever its score. The board's coverage is never gambled on a ranking.
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  const peers = peerMultiples(snapshot);
  const scoreOf = (p: SnapshotProtocol) => impliedValue(p, snapshot.as_of, model, peers.forCategory(p.category).multiple);
  // The early radar picks below-floor protocols by implied value under the same
  // model — not by raw TVL — so a smaller protocol with strong growth and a rich
  // peer multiple can outrank a merely big one.
  const early = snapshot.protocols
    .filter((p) => !chosen.has(p.slug) && isRankable(p) && p.tvl_usd < snapshot.floor_usd)
    .map((p) => ({ p, implied: scoreOf(p).implied }))
    .sort((a, b) => b.implied - a.implied || bySlugAsc(a.p, b.p))
    .slice(0, EARLY_ROWS);
  for (const e of early) chosen.set(e.p.slug, e.p);

  const scored = [...chosen.values()].map((p) => {
    const peer = peers.forCategory(p.category);
    const s = impliedValue(p, snapshot.as_of, model, peer.multiple);
    return { p, peerMultiple: peer.multiple, ...s };
  });
  scored.sort((a, b) => b.implied - a.implied || bySlugAsc(a.p, b.p));
  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: 'pre-token',
    age_days: s.age,
    implied_value_usd: s.implied,
    model: {
      base_multiple: round4(s.peerMultiple),
      growth_pct: s.growthPct,
      growth_multiplier: round4(s.growthMult),
      maturity_multiplier: round4(s.maturityMult),
      age_days: s.age,
    },
    farm_steps: farmSteps(s.p, s.age).map(stepText),
  }));
}

/** The live set: protocols that already trade, by market cap, for the dashboard. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

/** A board row's compact dashboard form. */
export function radarRow(row: BoardRow, early: boolean): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
    peer_multiple: row.model.base_multiple,
    early,
    tier: tierFor(row.implied_value_usd),
  };
}

/** The board plus everything the dashboard renders. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model);
  const watch = new Set(snapshot.watchlist);
  const peers = peerMultiples(snapshot);
  const live = liveRows(snapshot);
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: board.filter((r) => !watch.has(r.slug)).length,
    live_size: live.length,
    rows: board.map((r) => radarRow(r, !watch.has(r.slug))),
    live,
    peer_multiples: peers.table,
    global_multiple: peers.global,
  };
  return { board, radar };
}

// ---------------------------------------------------------------------------
// Snapshot parsing. The input is sealed, but it is still validated field by
// field: a malformed snapshot must fail loudly here, not score garbage.
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringOrNull(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function parseProtocol(raw: unknown, at: number): SnapshotProtocol {
  if (!isRecord(raw)) throw new SnapshotError(`snapshot.json's protocol ${at} is not an object`);
  if (typeof raw.slug !== 'string' || typeof raw.name !== 'string' || typeof raw.tvl_usd !== 'number' || !Number.isFinite(raw.tvl_usd)) {
    throw new SnapshotError(`snapshot.json's protocol ${at} lacks a slug, a name or a TVL`);
  }
  return {
    slug: raw.slug,
    name: raw.name,
    category: stringOrNull(raw.category),
    chains: Array.isArray(raw.chains) ? raw.chains.filter((c): c is string => typeof c === 'string') : [],
    tvl_usd: raw.tvl_usd,
    change_7d: numberOrNull(raw.change_7d),
    mcap_usd: numberOrNull(raw.mcap_usd),
    listed_at: stringOrNull(raw.listed_at),
    gecko_id: stringOrNull(raw.gecko_id),
    symbol: stringOrNull(raw.symbol),
  };
}

/** Parses and validates a snapshot document's text. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (!isRecord(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  if (typeof raw.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof raw.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof raw.floor_usd !== 'number' || !Number.isSafeInteger(raw.floor_usd) || raw.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(raw.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(raw.watchlist) || raw.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  return {
    as_of: raw.as_of,
    source: raw.source,
    floor_usd: raw.floor_usd,
    protocols: raw.protocols.map((entry, i) => parseProtocol(entry, i)),
    watchlist: raw.watchlist as string[],
  };
}

// ---------------------------------------------------------------------------
// The board's self-check: the same refusals the gate makes, run before
// anything is written, so a bad board never reaches the output directory.
// ---------------------------------------------------------------------------

export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const covered = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((slug) => !covered.has(slug));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug(s): ${missing.slice(0, 5).join(', ')}`;
  const ranksInOrder = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranksInOrder.length; i++) {
    if (ranksInOrder[i] !== i + 1) return `rank ${i + 1} is ${ranksInOrder[i]}`;
  }
  for (let i = 1; i < board.length; i++) {
    if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  }
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const row of board) {
    if (row.farm_steps.length < 3 || row.farm_steps.length > 12) return `${row.slug} has ${row.farm_steps.length} farm steps`;
    for (const step of row.farm_steps) {
      if (step.length < 20 || step.length > 600) return `${row.slug} has a farm step of ${step.length} characters`;
    }
    if (!Number.isSafeInteger(row.implied_value_usd) || row.implied_value_usd <= 0) return `${row.slug} has implied value ${row.implied_value_usd}`;
  }
  return null;
}

/** The dashboard's dataset as one script: no fetch, no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
