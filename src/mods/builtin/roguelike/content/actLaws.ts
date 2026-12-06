import type { DelphiRng } from '../../../../engine/rng';
import type { LocalizedText } from '../../../modHost';
import type { ActLawId, RunState } from '../types';

/**
 * Act Laws (Hades "Heat" / Monster Train covenant style): drawn when an Act starts and active for the
 * whole Act, shown on the sector map so the player can plan around them. Act 1 has none, Act 2 one,
 * Act 3 keeps it and adds a second (Protocol 7+: one more; Endless: three).
 */
export interface ActLawDef {
  id: ActLawId;
  name: LocalizedText;
  desc: LocalizedText;
  color: string;
}

export const ACT_LAWS: readonly ActLawDef[] = [
  {
    id: 'electronic_war',
    name: { en: 'Electronic Warfare', zh: '电子战' },
    desc: { en: 'EMP Freeze and Aegis pickups last half as long; Jammer veterans are twice as common.', zh: '电磁冻结与无敌拾取的持续时间减半；干扰型老兵出现率翻倍。' },
    color: '#7dd3fc',
  },
  {
    id: 'artillery_cover',
    name: { en: 'Artillery Cover', zh: '重炮覆盖' },
    desc: { en: 'Every 18s a telegraphed mortar barrage lands around you.', zh: '每 18 秒会有一轮带预警的迫击炮弹落在你的周围。' },
    color: '#f59e0b',
  },
  {
    id: 'steel_tide',
    name: { en: 'Steel Tide', zh: '钢铁洪流' },
    desc: { en: 'Veteran, Elite and Red enemy cannons fire Heavy shells that survive one interception.', zh: '老兵、精英与红色敌军主炮发射重弹，可扛住一次拦截。' },
    color: '#e2e8f0',
  },
  {
    id: 'flank_breach',
    name: { en: 'Flank Breach', zh: '侧翼突破' },
    desc: { en: '40% of enemies are Flankers that hunt you down from the side.', zh: '40% 的敌军成为侧翼猎手，会从侧面包抄你。' },
    color: '#4ade80',
  },
  {
    id: 'scorched_earth',
    name: { en: 'Scorched Earth', zh: '焦土' },
    desc: { en: 'Battles start with hostile fire patches burning across the field.', zh: '战斗开局时战场上已有敌方火区燃烧（仅灼伤我方）。' },
    color: '#fb923c',
  },
  {
    id: 'permafrost',
    name: { en: 'Permafrost', zh: '冻土寒潮' },
    desc: { en: 'Battles start with icy patches across the field; Frost tanks are twice as common.', zh: '开局战场上覆盖成片冰面；冰霜车出现率翻倍。' },
    color: '#67e8f9',
  },
  {
    id: 'minefield_protocol',
    name: { en: 'Minefield Protocol', zh: '雷区封锁' },
    desc: { en: 'Hostile mines are pre-laid across midfield (shoot to clear); fallen elites leave a mine.', zh: '开局战场中段预埋敌方地雷（可射爆排雷）；精英阵亡时遗留一枚地雷。' },
    color: '#f87171',
  },
  {
    id: 'reactive_plating',
    name: { en: 'Reactive Plating', zh: '反应装甲' },
    desc: { en: '35% of enemies gain Reactive Armor; enemy shields regenerate 30% faster.', zh: '35% 的敌军获得反应装甲；敌方护盾再生速度加快 30%。' },
    color: '#facc15',
  },
  {
    id: 'volatile_wrecks',
    name: { en: 'Volatile Wrecks', zh: '殉爆协议' },
    desc: { en: 'Fallen veterans and elites detonate after a 1.1s warning, hurting everyone nearby.', zh: '老兵与精英阵亡后残骸会在 1.1 秒预警后殉爆（敌我不分）。' },
    color: '#fb7185',
  },
  {
    id: 'field_logistics',
    name: { en: 'Field Logistics', zh: '战地抢修' },
    desc: { en: 'Field Medics appear early and twice as often; injured non-boss foes heal +1 after 6s out of fire.', zh: '维修型老兵提前出现且概率翻倍；受伤的非首领敌军 6 秒未受击恢复 1 点护甲。' },
    color: '#86efac',
  },
  {
    id: 'sniper_lockdown',
    name: { en: 'Sniper Lockdown', zh: '狙击戒严' },
    desc: { en: 'Sniper veterans appear early and twice as often; sniper laser cooldown is 25% shorter.', zh: '狙击型老兵提前出现且概率翻倍；狙击激光冷却缩短 25%。' },
    color: '#f43f5e',
  },
  {
    id: 'supply_embargo',
    name: { en: 'Supply Embargo', zh: '限时补给' },
    desc: { en: 'Battlefield drops expire after 8s instead of 15s, but picking one up awards +4 Gold.', zh: '战场道具 8 秒后自毁消失，但成功拾取时额外获得 +4 金币。' },
    color: '#fde047',
  },
];

export const ACT_LAW_MAP: Readonly<Record<ActLawId, ActLawDef>> = Object.fromEntries(ACT_LAWS.map((l) => [l.id, l])) as Record<
  ActLawId,
  ActLawDef
>;

/** Number of laws active in this Act */
export function actLawCount(act: number, protocol: number): number {
  if (act >= 4) return 3;
  return Math.min(3, Math.max(0, act - 1) + (protocol >= 7 ? 1 : 0));
}

function drawFreshLaw(laws: readonly ActLawId[], rng: DelphiRng): ActLawId | null {
  const pool = ACT_LAWS.filter((l) => !laws.includes(l.id));
  return pool.length > 0 ? pool[rng.random(pool.length)].id : null;
}

/** Called when an Act starts: keeps earlier laws (Act 3 inherits Act 2's) and draws up to the Act's count */
export function drawActLaws(run: RunState, rng: DelphiRng): void {
  const laws = (run.actLaws ?? []).slice();
  const want = actLawCount(run.act, run.protocol);
  while (laws.length > want) laws.shift();
  while (laws.length < want) {
    const id = drawFreshLaw(laws, rng);
    if (!id) break;
    laws.push(id);
  }
  run.actLaws = laws;
}

/** Intel Post: replaces the newest law with a different one. Returns false when there is nothing to reroll. */
export function rerollNewestActLaw(run: RunState, rng: DelphiRng): boolean {
  const laws = (run.actLaws ?? []).slice();
  if (laws.length === 0) return false;
  const old = laws.pop()!;
  const id = drawFreshLaw([...laws, old], rng);
  if (!id) return false;
  laws.push(id);
  run.actLaws = laws;
  return true;
}

export function hasActLaw(run: RunState, id: ActLawId): boolean {
  return run.actLaws?.includes(id) ?? false;
}
