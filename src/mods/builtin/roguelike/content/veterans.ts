import type { LocalizedText } from '../../../modHost';
import type { FoeVariantId, VeteranTraitId } from '../types';

/**
 * Veteran traits (Risk of Rain style elite flavors, but on ordinary enemies): rolled from Act 2 on.
 * Each one tests a different habit (standing still to intercept, single-direction defense, priority).
 * Every unblockable attack is telegraphed first (red warning, see playfieldOverlay).
 */
export interface VeteranSpec {
  id: VeteranTraitId;
  name: LocalizedText;
  shortTag: LocalizedText;
  color: string;
  /** First Act it can appear in */
  minAct: 2 | 3;
}

export const VETERAN_TRAITS: Readonly<Record<VeteranTraitId, VeteranSpec>> = {
  heavy: { id: 'heavy', name: { en: 'Heavy Shells', zh: '重弹' }, shortTag: { en: 'HVY', zh: '重弹' }, color: '#e2e8f0', minAct: 2 },
  hunter: { id: 'hunter', name: { en: 'Flanker', zh: '侧翼' }, shortTag: { en: 'FLK', zh: '侧翼' }, color: '#4ade80', minAct: 2 },
  reactive: { id: 'reactive', name: { en: 'Reactive Armor', zh: '反应装甲' }, shortTag: { en: 'ERA', zh: '反应甲' }, color: '#facc15', minAct: 2 },
  jammer: { id: 'jammer', name: { en: 'Jammer', zh: '干扰' }, shortTag: { en: 'JAM', zh: '干扰' }, color: '#c084fc', minAct: 2 },
  sniper: { id: 'sniper', name: { en: 'Sniper', zh: '狙击' }, shortTag: { en: 'SNP', zh: '狙击' }, color: '#f87171', minAct: 3 },
  medic: { id: 'medic', name: { en: 'Field Medic', zh: '维修' }, shortTag: { en: 'MED', zh: '维修' }, color: '#86efac', minAct: 3 },
};

/** Append-only roll order (deterministic draws index into it) */
export const VETERAN_TRAIT_LIST: readonly VeteranTraitId[] = ['heavy', 'hunter', 'reactive', 'jammer', 'sniper', 'medic'];

/** % chance per ordinary enemy of 1 trait / of a 2nd trait, by Act (Endless acts use Act 3 + more) */
export function veteranChances(act: number, protocol: number): { one: number; two: number } {
  const p = protocol >= 3 ? 15 : 0;
  if (act <= 1) return { one: 0, two: 0 };
  if (act === 2) return { one: 25 + p, two: 0 };
  if (act === 3) return { one: 40 + p, two: 15 };
  return { one: 55 + p, two: 30 };
}

/** New enemy weapon variants: drawn from RlTank.png, share physics with a vanilla archetype */
export interface FoeVariantSpec {
  id: FoeVariantId;
  name: LocalizedText;
  /** RlTank.png column group (0 mortar, 4 arc, 8 frost) */
  col: number;
  color: string;
  minAct: 2 | 3;
}

export const FOE_VARIANTS: Readonly<Record<FoeVariantId, FoeVariantSpec>> = {
  mortar: { id: 'mortar', name: { en: 'Mortar Tank', zh: '迫击炮车' }, col: 0, color: '#f59e0b', minAct: 2 },
  frost: { id: 'frost', name: { en: 'Frost Tank', zh: '冰霜车' }, col: 8, color: '#7dd3fc', minAct: 2 },
  arc: { id: 'arc', name: { en: 'Arc Tank', zh: '电弧车' }, col: 4, color: '#22d3ee', minAct: 3 },
};

export const FOE_VARIANT_LIST: readonly FoeVariantId[] = ['mortar', 'frost', 'arc'];

/** % of ordinary enemies replaced by a variant tank, by Act (Protocol 3+: +15% from Act 2) */
export function variantChance(act: number, protocol = 0): number {
  const p = protocol >= 3 ? 15 : 0;
  return act <= 1 ? 0 : (act === 2 ? 18 : 26) + p;
}
