import type { ModPlugin } from '../modHost';

/**
 * Built-in Example Mod 1: Turbo Overdrive
 * Demonstrates stat pipeline hooks (`computeTankMovementStats` & `computeFireStats`).
 * Disabled by default so vanilla gameplay remains 100% untouched.
 */
export const turboOverdriveMod: ModPlugin = {
  manifest: {
    id: 'builtin-turbo-overdrive',
    name: { en: 'Turbo Overdrive', zh: '极速狂飙' },
    version: '1.0.0',
    author: 'Official Example',
    description: {
      en: 'Boosts player tank movement speed by +25% and reduces weapon fire cooldown by 30%.',
      zh: '玩家坦克移动速度提升 25%，武器射击冷却缩短 30%。',
    },
    source: 'builtin',
  },
  setup(api) {
    api.on('computeTankMovementStats', (ctx) => {
      if (!ctx.tank.isPlayer) return;
      ctx.maxSpeed = Math.trunc(ctx.maxSpeed * 1.25);
      ctx.accel = Math.trunc(ctx.accel * 1.25);
    });

    api.on('computeFireStats', (ctx) => {
      if (!ctx.tank.isPlayer) return;
      ctx.cooldownDelta = Math.max(60, Math.trunc(ctx.cooldownDelta * 0.7));
    });
  },
};

interface BountyState extends Record<string, unknown> {
  gold: number;
  kills: number;
}

/**
 * Built-in Example Mod 2: Bounty Hunter
 * Demonstrates `onTankKilled`, persistent `modData`, `spawnFloatingText`, and `afterRenderHud`.
 * Disabled by default.
 */
export const bountyHunterMod: ModPlugin = {
  manifest: {
    id: 'builtin-bounty-hunter',
    name: { en: 'Bounty Hunter', zh: '赏金猎人' },
    version: '1.0.0',
    author: 'Official Example',
    description: {
      en: 'Awards Gold on every enemy kill (+10G / +30G for Red tanks) and displays a Gold counter on the HUD.',
      zh: '每次击杀敌军获得金币（普通 +10G / 红坦 +30G），并在战场 HUD 显示金币计数。',
    },
    source: 'builtin',
  },
  setup(api) {
    const getState = () => api.getData<BountyState>(() => ({ gold: 0, kills: 0 }));

    api.on('onTankKilled', (ctx) => {
      if (ctx.tank.isPlayer) return;
      const state = getState();
      const reward = ctx.tank.isRed ? 30 : 10;
      state.gold += reward;
      state.kills += 1;
      api.engine.spawnFloatingText(`+${reward}G`, ctx.tank.x, ctx.tank.y - 8, 'Text2');
    });

    api.on('afterRenderHud', ({ renderer }) => {
      const state = api.engine.modData[api.modId] as BountyState | undefined;
      const gold = state?.gold ?? 0;
      renderer.drawBitmapText(`GOLD:${gold}`, 12, 456, 'Text2');
    });
  },
};

export const BUILTIN_EXAMPLE_MODS: readonly ModPlugin[] = [
  turboOverdriveMod,
  bountyHunterMod,
];
