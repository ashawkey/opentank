/**
 * Quartermaster Briefing (Slay the Spire "Neow's Blessing" style):
 * At the start of each run, players may spend local Black-Box points on 1 of 3 tactical
 * starting packages — or deploy without spending any points.
 */
import type { DelphiRng } from '../../../../engine/rng';
import type { LocalizedText } from '../../../modHost';
import { MAIN_GUNS } from './weapons';
import { MAX_SHIELD_LAYERS, getPlayerBuild, hasRelic, switchMainGun } from '../state';
import { createEventCtx, pickDistinct } from '../systems/lootSystem';
import type { EventOutcome, PlayerBuildState, RunState } from '../types';

export interface BriefingOptionDef {
  id: string;
  cost: number;
  tone: 'silver' | 'blue' | 'gold' | 'red' | 'jade';
  glyphKey: string;
  title: LocalizedText;
  desc: LocalizedText;
  /** Optional eligibility check (e.g. shield cap) */
  eligible?(build: PlayerBuildState): boolean;
  /** Applies the briefing package using deterministic RNG */
  apply(run: RunState, playerNum: 1 | 2, rng: DelphiRng): EventOutcome;
}

export const BRIEFING_OPTIONS: readonly BriefingOptionDef[] = [
  {
    id: 'supply_crate',
    cost: 60,
    tone: 'gold',
    glyphKey: 'coin_purse',
    title: { en: 'War Chest Crate', zh: '军需补给箱' },
    desc: { en: 'Gain +90 Gold and refill sub-weapon ammo.', zh: '获得 +90 金币，并补满副武器弹药。' },
    apply(run, pn, rng) {
      const ctx = createEventCtx(run, rng, pn);
      ctx.gainGold(90);
      ctx.refillAmmo();
      return { en: 'War Chest: +90G and full sub ammo.', zh: '军需补给箱：+90G，副武器弹药补满。' };
    },
  },
  {
    id: 'armor_plating',
    cost: 60,
    tone: 'jade',
    glyphKey: 'sandbag_wall',
    title: { en: 'Field Fortification', zh: '前沿加固套件' },
    desc: { en: 'Max Hull +1 (heals 1) and Base Max HP +1.', zh: '车体上限 +1（同步修复 1 点），基地耐久上限 +1。' },
    apply(run, pn, rng) {
      const ctx = createEventCtx(run, rng, pn);
      ctx.gainMaxHull(1);
      run.flagMaxHp += 1;
      run.flagHp = Math.min(run.flagMaxHp, run.flagHp + 1);
      return { en: 'Fortified: Max Hull +1, Base HP +1.', zh: '前沿加固：车体上限 +1，基地耐久 +1。' };
    },
  },
  {
    id: 'field_relic',
    cost: 80,
    tone: 'silver',
    glyphKey: 'tactical_blueprint',
    title: { en: 'Standard Requisition', zh: '标准遗物调拨' },
    desc: { en: 'Gain 1 random Common relic and +30 Gold.', zh: '获得 1 件随机普通遗物与 +30 金币。' },
    apply(run, pn, rng) {
      const ctx = createEventCtx(run, rng, pn);
      ctx.gainGold(30);
      return ctx.randomRelic(['common'], ' (+30G)', '（+30G）');
    },
  },
  {
    id: 'weapon_tune',
    cost: 80,
    tone: 'gold',
    glyphKey: 'autoloader',
    title: { en: 'Ordnance Calibration', zh: '火控校准' },
    desc: { en: 'Upgrade Main Cannon or Sub-Weapon to Lv2.', zh: '随机将主炮或副武器升级至 Lv2。' },
    apply(run, pn, rng) {
      const ctx = createEventCtx(run, rng, pn);
      const slot = rng.random(2) === 0 ? 'main' : 'sub';
      return ctx.upgradeOutcome(slot);
    },
  },
  {
    id: 'refit_kit',
    cost: 80,
    tone: 'blue',
    glyphKey: 'spare_parts',
    title: { en: 'Prototype Refit', zh: '实验主炮换装' },
    desc: { en: 'Swap Main Cannon to a random different gun and upgrade it to Lv2.', zh: '将主炮随机改装为另一种武器并升至 Lv2。' },
    apply(run, pn, rng) {
      const ctx = createEventCtx(run, rng, pn);
      const pool = MAIN_GUNS.filter((g) => g.id !== ctx.build.mainGun);
      const next = pool[rng.random(pool.length)];
      if (next) {
        switchMainGun(ctx.build, next.id);
        run.stats.weaponSwaps = (run.stats.weaponSwaps ?? 0) + 1;
      }
      return ctx.upgradeOutcome('main');
    },
  },
  {
    id: 'blood_upgrade',
    cost: 90,
    tone: 'red',
    glyphKey: 'hot_loaded_rounds',
    title: { en: 'Overdrive Tuning', zh: '极限超频改装' },
    desc: { en: 'Lose 1 Hull; upgrade both Main Cannon and Sub-Weapon to Lv2.', zh: '损失 1 点车体；主炮与副武器同时升至 Lv2。' },
    eligible: (b) => b.hull >= 2,
    apply(run, pn, rng) {
      const ctx = createEventCtx(run, rng, pn);
      ctx.loseHull(1);
      ctx.upgradeOutcome('main');
      ctx.upgradeOutcome('sub');
      return { en: 'Overdrive: Main & Sub Lv2 (-1 Hull).', zh: '极限超频：主炮与副武器均升至 Lv2（-1 车体）。' };
    },
  },
  {
    id: 'cursed_bargain',
    cost: 100,
    tone: 'red',
    glyphKey: 'cursed_gamblers_die',
    title: { en: 'Contraband Cache', zh: '违禁走私箱' },
    desc: { en: 'Gain 1 random Rare relic, 1 random Cursed relic, and +70 Gold.', zh: '获得 1 件随机稀有遗物、1 件诅咒遗物与 +70 金币。' },
    apply(run, pn, rng) {
      const ctx = createEventCtx(run, rng, pn);
      ctx.gainGold(70);
      ctx.randomRelic(['cursed']);
      return ctx.randomRelic(['rare'], ' (+Cursed, +70G)', '（+诅咒遗物，+70G）');
    },
  },
  {
    id: 'rare_prototype',
    cost: 120,
    tone: 'blue',
    glyphKey: 'command_core',
    title: { en: 'Classified Prototype', zh: '机密稀有原型' },
    desc: { en: 'Gain 1 random Rare relic.', zh: '获得 1 件随机稀有遗物。' },
    apply(run, pn, rng) {
      const ctx = createEventCtx(run, rng, pn);
      return ctx.randomRelic(['rare']);
    },
  },
  {
    id: 'shield_module',
    cost: 120,
    tone: 'blue',
    glyphKey: 'capacitor_cell',
    title: { en: 'Aegis Emitter', zh: '应急护盾发生器' },
    desc: { en: 'Permanently gain +1 Shield layer (refills each battle).', zh: '永久获得 +1 层护盾上限（每战自动回满）。' },
    eligible: (b) => b.maxShield < MAX_SHIELD_LAYERS && !hasRelic(b, 'cursed_berserk_engine'),
    apply(run, pn, rng) {
      const ctx = createEventCtx(run, rng, pn);
      ctx.addShieldLayer();
      return { en: 'Aegis Emitter: +1 permanent Shield.', zh: '应急护盾：永久护盾 +1 层。' };
    },
  },
];

export const BRIEFING_MAP: Readonly<Record<string, BriefingOptionDef>> = Object.fromEntries(
  BRIEFING_OPTIONS.map((o) => [o.id, o])
);

export function getBriefingOption(id: string): BriefingOptionDef | undefined {
  return BRIEFING_MAP[id];
}

/** Draws 3 distinct eligible briefing option ids for a player at run start */
export function drawBriefingOptions(run: RunState, playerNum: 1 | 2, rng: DelphiRng): string[] {
  const b = getPlayerBuild(run, playerNum);
  const pool = BRIEFING_OPTIONS.filter((o) => !o.eligible || o.eligible(b));
  return pickDistinct(pool, 3, rng).map((o) => o.id);
}

export function applyBriefingOption(
  run: RunState,
  playerNum: 1 | 2,
  optionId: string,
  rng: DelphiRng
): EventOutcome | null {
  const def = BRIEFING_MAP[optionId];
  if (!def) return null;
  const b = getPlayerBuild(run, playerNum);
  if (def.eligible && !def.eligible(b)) return null;
  return def.apply(run, playerNum, rng);
}
