import { AuxItem, WEAPONS, WeaponType } from '../../../data/constants';
import type { ModApi, ModPlugin } from '../../modHost';
import { hasActLaw } from './content/actLaws';
import { FOE_VARIANTS } from './content/veterans';
import { SUB_FROST, SUB_LASER, VIRTUAL_SUB_SPECS, isVirtualSub } from './content/weapons';
import { CoopFlow, isHeldPhase } from './core/coopFlow';
import { findSectorNode, generateSectorMap } from './core/runDirector';
import { computeEffectiveBuildStats } from './core/statPipeline';
import { renderRoguelikeHud } from './render/hudOverlay';
import { renderRoguelikePlayfield } from './render/playfieldOverlay';
import {
  createFreshRunState,
  createPlayerMenuState,
  getDisplayAuxCore,
  getPlayerBuild,
  anyPlayerHasRelic,
  getActivePlayerBuilds,
  getRelicStacks,
  getRunState,
  hasRelic,
  removeRelicFromBuild,
} from './state';
import {
  HULL_HIT_INVULN_MS,
  PLAYER_HIT_FLASH_MS,
  PLAYER_MAX_DAMAGE_PER_HIT,
  BOSS_MAX_DAMAGE_PER_HIT,
  SHIELD_ABSORB_INVULN_MS,
  SHIELD_BREAK_INVULN_MS,
  absorbEnemyShieldHit,
  getExpansionBonusDamage,
  handleBaseHit,
  handleShieldAbsorb,
  handleAfterBulletSpawn,
  handleBulletHitWall,
  handleBulletKill,
  handleRoguelikeMineTrigger,
  handleRoguelikeTankKilled,
  initRoguelikeBattleField,
  runBossAiControl,
  runHunterAiControl,
  updateRoguelikeTick,
} from './systems/combatSystem';
import {
  HEART_DROP_PCT,
  HEART_DROP_RELIC_PCT,
  handleRoguelikeCookiePickup,
  isShockwaveDamageActive,
  rollRoguelikeDrop,
  sanitizeRoguelikeCookie,
} from './systems/lootSystem';
import {
  adjustEnemyAi,
  adjustEnemyFire,
  anyEliteWith,
  decorateEnemyShell,
  enemyAiOverride,
  interceptEnemyHit,
  onEnemyHitsPlayer,
  onEnemySpawn,
} from './systems/foeSystem';
import { PRISM_REFRACT_PCT, applyShotFlags, computeMainCannonShot, getWardenTaunter } from './systems/playerPassives';
import {
  chillPlayer,
  consumeFrostHitDamage,
  foeSpeedPct,
  frostShellLevel,
  getFoe,
  onFrostShellHit,
  tagFrostShell,
  updatePlayerChargeLasers,
} from './systems/specialWeapons';
import { generateRoguelikeStageForNode } from './systems/stageSystem';
import { handleSignatureBulletSpawn, handleSignatureHit, handleSignatureKill, updateSignatureRelics } from './systems/signatureRelics';
import { ROGUELIKE_MOD_ID, type RunState } from './types';
import { RunScreens } from './ui/runScreens';

export { ROGUELIKE_MOD_ID };

/**
 * Large Built-in Roguelike Mod: 《铁血轮回 / Iron Protocol》
 * Full 3-Act × 12-Floor Slay-the-Spire style DAG strategy Roguelike overhaul of Battle Tank v1.2.2.
 */
/**
 * Test hook: when true, a new game skips the chassis pick / map and drops straight into the
 * first battle (used by engine-level tests that only exercise combat).
 */
export const ironProtocolTestOptions = { quickStart: false };

export const ironProtocolMod: ModPlugin = {
  manifest: {
    id: ROGUELIKE_MOD_ID,
    name: { en: 'Iron Protocol (Roguelike)', zh: '铁血轮回 (大型肉鸽模式)' },
    version: '2.0.0',
    author: 'Official Built-in',
    description: {
      en: 'Full Roguelike overhaul: 3-Act 12-floor branching map, 9 tank chassis, swappable main & sub weapons (Lv1-3), 146 one-line relics, persistent Hull, 13 elite affixes, 12 Act Laws, 9 treasure vault variants, 61 field events & 13 multi-phase Act Bosses drawn per Act.',
      zh: '大型内置 Roguelike 玩法重制：三幕 12 层分支路线图、9 款坦克底盘、可换装可升级的主炮与副武器、146 件简明遗物、跨关持续的车体、13 种精英词缀、12 条战区法则、9 种宝库变体、61 个奇遇事件与每战区随机抽取的 13 名多阶段首领。',
    },
    source: 'builtin',
  },

  setup(api: ModApi) {
    const engine = api.engine;

    const flow = new CoopFlow(engine);
    const ui = new RunScreens(api, flow);
    flow.onChange = () => ui.sync();
    const rearmNet = () => flow.attachNet();

    // 1. New Game -> shared chassis pick -> sector map (solo, local 2P and online 2P)
    api.on('onNewGame', (ctx) => {
      const playerCount: 1 | 2 = ctx.twoPlayers ? 2 : 1;
      if (ironProtocolTestOptions.quickStart) {
        // Test mode: auto-generate Act 1 map & start Floor 0 battle directly
        const fresh = createFreshRunState('vanguard', 0);
        fresh.playerCount = playerCount;
        fresh.sectorMap = generateSectorMap(1, 0, engine.rng);
        const firstNode = fresh.sectorMap.nodes.find((n) => n.floor === 0);
        if (firstNode) {
          fresh.currentNodeId = firstNode.id;
          fresh.battleNodeType = firstNode.type;
          fresh.phase = 'in_battle';
        }
        api.setData(fresh);
        return;
      }
      ctx.cancelBeginStage = true;
      rearmNet();
      // Online: the host owns the run; the guest waits for the host's first snapshot
      if (flow.isHost) flow.beginChassisPick(playerCount, ctx.customSeed);
      else engine.simulationHeld = true;
      ui.sync();
    });

    const resumeInRunScreen = (preferStageStartSnapshot: boolean): boolean => {
      let run = getRunState(engine);
      if (!run.active || ironProtocolTestOptions.quickStart) return false;
      const upgradedToCoop = engine.twoPlayerMode && run.playerCount !== 2;
      if (upgradedToCoop) {
        run.playerCount = 2;
      }
      if (run.phase === 'in_battle') {
        if (preferStageStartSnapshot) {
          const snap = engine.getStageStartModData<RunState>(ROGUELIKE_MOD_ID);
          if (snap && snap.active) {
            api.setData(snap);
            run = getRunState(engine);
            if (upgradedToCoop) run.playerCount = 2;
          }
        }
        run.currentNodeId = run.lastCompletedNodeId;
        run.pendingEffect = null;
        flow.enterMap(run);
      } else if (upgradedToCoop && run.phase === 'sector_map') {
        flow.enterMap(run);
      } else if (!run.sectorMap && run.phase !== 'chassis_pick') {
        run.sectorMap = generateSectorMap(run.act, run.protocol, engine.rng, run.bossHistory ?? []);
      }
      engine.simulationHeld = true;
      rearmNet();
      ui.sync();
      return true;
    };

    // 2. Overlays follow the engine: close on Title, show the defeat summary on Game Over
    api.on('onStateChange', (ctx) => {
      if (ctx.nextState === 'title') {
        ui.close();
        api.ui.closeAllOverlays();
      } else if (ctx.nextState === 'game_over') {
        const run = getRunState(engine);
        if (run.active) flow.enterDefeat();
      }
    });

    // 2b. Continue from Title -> return to the Sector Map (or active intermission overlay) instead of starting a stage directly
    api.on('onContinueGame', (ctx) => {
      if (resumeInRunScreen(true)) {
        ctx.cancelBeginStage = true;
      }
    });

    // 3. Stage Generation for active DAG Node
    api.on('beforeStageGenerate', (ctx) => {
      const run = getRunState(engine);
      if (!run.active) return;
      if (!run.sectorMap) {
        run.sectorMap = generateSectorMap(run.act, run.protocol, engine.rng, run.bossHistory ?? []);
      }
      // A co-op partner destroyed last battle redeploys (the engine only spawns players with lives left)
      for (const p of engine.players) {
        if (p.joined && p.lives <= 0) p.lives = 1;
      }
      const node =
        findSectorNode(run.sectorMap, run.currentNodeId) ??
        run.sectorMap.nodes.find((n) => n.floor === 0);
      if (!node) return;
      run.currentNodeId = node.id;
      run.battleNodeType = node.type;
      run.battleBossId = node.bossId ?? null;
      ctx.stage = generateRoguelikeStageForNode(run, node, engine.rng, engine.difficulty);
    });

    // 4. After Stage Load -> Init Battle Runtime (or re-open the current menu phase when resuming a save)
    api.on('afterStageLoad', () => {
      const run = getRunState(engine);
      if (!run.active) return;
      if (isHeldPhase(run.phase)) {
        engine.simulationHeld = true;
        ui.sync();
        return;
      }
      run.phase = 'in_battle';
      initRoguelikeBattleField(engine, run);
    });

    // 5. After Victory Settlement -> Defer auto-advance & launch the shared reward phase
    api.on('beforeStageAdvance', (ctx) => {
      const run = getRunState(engine);
      if (!run.active) return;
      ctx.cancel = true;
      if (ironProtocolTestOptions.quickStart) return;
      // Both peers reach this tick in lockstep; only the host decides, the guest waits for its snapshot
      if (flow.isHost) {
        flow.enterPostBattle();
      } else {
        engine.simulationHeld = true;
        flow.adoptPendingSnapshot();
      }
      ui.sync();
    });

    // 6. On Save Export / Load -> Always checkpoint & resume at the Sector Map (or active intermission screen), never mid-battle
    api.on('onExportSave', (ctx) => {
      const run = getRunState(engine);
      if (!run.active || ironProtocolTestOptions.quickStart || run.phase !== 'in_battle') return;
      const snap = engine.getStageStartModData<RunState>(ROGUELIKE_MOD_ID);
      const checkpoint: RunState = snap && snap.active ? snap : JSON.parse(JSON.stringify(run));
      checkpoint.currentNodeId = checkpoint.lastCompletedNodeId;
      checkpoint.pendingEffect = null;
      checkpoint.phase = 'sector_map';
      checkpoint.menu = { '1': createPlayerMenuState(), '2': createPlayerMenuState() };
      if (checkpoint.playerCount === 1) checkpoint.menu['2'].done = true;
      ctx.slot.modData = { ...(ctx.slot.modData ?? {}), [ROGUELIKE_MOD_ID]: checkpoint };
      const prevNode = findSectorNode(checkpoint.sectorMap, checkpoint.currentNodeId);
      if (prevNode) {
        ctx.slot.stageNumber = (checkpoint.act - 1) * 12 + prevNode.floor + 1;
      } else if (checkpoint.sectorMap) {
        ctx.slot.stageNumber = (checkpoint.act - 1) * 12 + 1;
      }
    });

    api.on('onLoadSave', (ctx) => {
      const run = getRunState(engine);
      if (!run.active) return;
      if (ironProtocolTestOptions.quickStart) {
        if (!run.sectorMap) {
          run.sectorMap = generateSectorMap(run.act, run.protocol, engine.rng, run.bossHistory ?? []);
        }
        rearmNet();
        return;
      }
      if (resumeInRunScreen(false)) {
        ctx.cancelBeginStage = true;
      }
    });

    // 7. Stacked Aux Core Support
    api.on('checkTankAux', (ctx) => {
      if (!ctx.tank.isPlayer) return;
      const run = getRunState(engine);
      if (!run.active) return;
      const b = getPlayerBuild(run, ctx.tank.playerNum as 1 | 2);
      if (b.auxCores.includes(ctx.aux)) {
        ctx.hasAux = true;
      }
    });

    // 8. Enemy Spawn scaling (Protocol HP & Haste)
    api.on('onTankSpawn', (ctx) => {
      const run = getRunState(engine);
      if (!run.active) return;
      if (!ctx.isPlayer) onEnemySpawn(engine, run, ctx.tank);
    });

    // 9. Movement Stats (Player Build + Enemy Protocol/Elite Haste)
    api.on('computeTankMovementStats', (ctx) => {
      const run = getRunState(engine);
      if (!run.active) return;
      if (ctx.tank.isPlayer) {
        const b = getPlayerBuild(run, ctx.tank.playerNum as 1 | 2);
        const stats = computeEffectiveBuildStats(run, b, engine, ctx.tank);
        ctx.maxSpeed = Math.trunc(ctx.maxSpeed * stats.maxSpeedMult);
        ctx.accel = Math.trunc(ctx.accel * stats.maxSpeedMult);
      } else {
        if (run.protocol >= 6) {
          ctx.maxSpeed = Math.trunc(ctx.maxSpeed * 1.1);
        }
        // Frost chill / stun
        const pct = foeSpeedPct(run, ctx.tank.id);
        if (pct < 100) ctx.maxSpeed = Math.trunc((ctx.maxSpeed * pct) / 100);
      }
    });

    // 10. Weapon Fire Stats (main-gun profile, cooldown, damage/pierce, shell speed)
    api.on('computeFireStats', (ctx) => {
      const run = getRunState(engine);
      if (!run.active) return;
      if (!ctx.tank.isPlayer) {
        adjustEnemyFire(run, ctx.tank, ctx);
        return;
      }
      const b = getPlayerBuild(run, ctx.tank.playerNum as 1 | 2);
      const stats = computeEffectiveBuildStats(run, b, engine, ctx.tank, ctx.weapon);

      ctx.bulletLife = Math.max(1, ctx.bulletLife + stats.bulletLifeBonus);
      ctx.bulletSpeed = Math.trunc(ctx.bulletSpeed * stats.bulletSpeedMult);
      ctx.bulletMaxSpeed = Math.trunc(ctx.bulletMaxSpeed * stats.bulletSpeedMult);
      // Fire Lv2 burns hotter: the shell itself hits for 1 more (the patch is unchanged)
      if (ctx.weapon === WeaponType.Fire && b.subWeapon === WeaponType.Fire && b.subLevel >= 2) ctx.bulletLife += 1;
      if (ctx.weapon === WeaponType.Normal) {
        // Main-cannon range is its own stat: flight time shrinks with shell speed so
        // travel distance = vanilla distance * rangeMult (speed only changes time-to-target)
        ctx.bulletAccel = Math.trunc(ctx.bulletAccel * stats.bulletSpeedMult);
        ctx.bulletLifetimeMs = Math.max(120, Math.round((ctx.bulletLifetimeMs * stats.rangeMult) / stats.bulletSpeedMult));
        // Main cannon: the magazine (fire interval / reload) is the only fire-rate limit, so shells
        // neither use nor wait for bullet slots
        const delta = computeMainCannonShot(engine, run, b, ctx.tank, ctx);
        if (delta === null) {
          ctx.cancel = true;
          return;
        }
        ctx.cooldownDelta = delta;
        ctx.slotCost = 0;
        ctx.maxSlots = Number.MAX_SAFE_INTEGER;
      } else {
        // Charge Laser handles hold-to-charge & release-to-fire in beforeTick; suppress the Explose carrier
        if (ctx.weapon === WeaponType.Explose && b.subWeapon === SUB_LASER) {
          ctx.cancel = true;
          return;
        }
        // Virtual subs (Mortar / Arc / Frost) use their own cadence on the Explose carrier slot
        const virt = isVirtualSub(b.subWeapon) && ctx.weapon === WeaponType.Explose ? VIRTUAL_SUB_SPECS[b.subWeapon] : null;
        const base = virt ? virt.cooldownBase * (6 - ctx.tank.speedLvl) : ctx.cooldownDelta;
        ctx.cooldownDelta = Math.max(50, Math.trunc(base * stats.fireCooldownMult));
        if (ctx.weapon === WeaponType.Explose && b.subWeapon === SUB_FROST) {
          const rapid = WEAPONS[WeaponType.Rapid];
          ctx.slotCost = rapid.slotCost;
          ctx.bulletSpeed = Math.trunc(rapid.initSpeed * stats.bulletSpeedMult);
          ctx.bulletAccel = rapid.accelPerSec;
          ctx.bulletMaxSpeed = Math.trunc(rapid.maxSpeed * stats.bulletSpeedMult);
          ctx.bulletLifetimeMs = 2200;
          if (b.subLevel >= 3) ctx.maxSlots += 16;
        }
        if (ctx.weapon === WeaponType.Rapid && b.subWeapon === WeaponType.Rapid && b.subLevel >= 3) ctx.maxSlots += 16;
      }
    });

    // 11. Main-cannon firing patterns & Rapid tracers on Bullet Spawn
    api.on('afterBulletSpawn', (ctx) => {
      const run = getRunState(engine);
      if (!run.active) return;
      if (!ctx.tank.isPlayer) {
        decorateEnemyShell(run, ctx.tank, ctx.bullet);
        // Frost tanks' cannon shells look like frost shells (they chill on hit, see onEnemyHitsPlayer)
        if (ctx.weapon === WeaponType.Normal && getFoe(run, ctx.tank.id)?.variant === 'frost') tagFrostShell(run, ctx.bullet.id, 1);
        return;
      }
      if (ctx.weapon === WeaponType.Normal) applyShotFlags(ctx.tank.id, ctx.bullet);
      handleAfterBulletSpawn(engine, run, ctx.tank, ctx.bullet.id, ctx.weapon);
      handleSignatureBulletSpawn(engine, run, ctx.tank, ctx.bullet, ctx.weapon);
    });

    // 12. Ricochet main cannon on Wall Hit
    api.on('onBulletHitWall', (ctx) => {
      const run = getRunState(engine);
      if (!run.active) return;
      if (handleBulletHitWall(engine, run, ctx.bullet, ctx.hitTiles, ctx.maxWallCost)) {
        ctx.cancel = true;
      }
    });

    // 13. Impact effects (Incendiary Tip, Lv3 sub-weapon impacts)
    api.on('onBulletKill', (ctx) => {
      const run = getRunState(engine);
      if (!run.active) return;
      handleBulletKill(engine, run, ctx.bullet);
    });

    // 13b. Frost chill ignores the Shield of Moon (the shell itself is still blocked);
    // heavy AP shells (life >= 6) shatter a player's Shield of Moon and remove its relic.
    api.on('onBulletBlocked', (ctx) => {
      const run = getRunState(engine);
      if (!run.active) return;
      if (frostShellLevel(run, ctx.bullet.id) > 0) {
        if (ctx.tank.isPlayer) chillPlayer(run, ctx.tank);
        else onFrostShellHit(run, ctx.bullet.id, ctx.tank);
      }
      if (ctx.tank.isPlayer && ctx.bullet.weapon === WeaponType.Armor && ctx.bullet.life >= 6) {
        const b = getPlayerBuild(run, ctx.tank.playerNum as 1 | 2);
        if (hasRelic(b, 'aux_moon_shield')) removeRelicFromBuild(b, 'aux_moon_shield');
        b.auxCores = b.auxCores.filter((a) => a !== AuxItem.ShieldOfMoon);
        ctx.tank.auxItem = getDisplayAuxCore(b);
        engine.spawnFloatingText('MOON SHIELD SHATTERED!', ctx.tank.x - 20, ctx.tank.y - 16, 'Text', {
          kind: 'localized',
          en: 'MOON SHIELD SHATTERED!',
          zh: '月之护盾碎裂!',
        });
      }
    });

    // 14. Custom Boss AI & Survival Blitz hunters (chase and attack the nearest player)
    api.on('beforeEnemyAiControl', (ctx) => {
      const run = getRunState(engine);
      if (!run.active) return;
      if (run.bosses.length > 0 && runBossAiControl(engine, run, ctx.tank)) {
        ctx.cancel = true;
        return;
      }
      const override = enemyAiOverride(engine, run, ctx.tank);
      if (override === 'cancel') {
        ctx.cancel = true;
        return;
      }
      if (override === 'hunter') {
        runHunterAiControl(engine, ctx.tank);
        ctx.cancel = true;
        return;
      }
      // Blitz hunters; vault variants may set vars.hunt = 1 (e.g. Scattered Caches)
      if (run.battleNodeType === 'blitz' || (run.battleNodeType === 'vault' && run.vault?.vars.hunt === 1)) {
        runHunterAiControl(engine, ctx.tank);
        ctx.cancel = true;
        return;
      }
      // Warden Taunt: nearby enemies leave the base alone and hunt the Warden
      const taunter = getWardenTaunter(engine, run, ctx.tank);
      if (taunter) {
        runHunterAiControl(engine, ctx.tank, taunter);
        ctx.cancel = true;
      }
    });

    // 14b. Act-tiered enemy AI cadence + Commander aura
    api.on('computeEnemyAiParams', (ctx) => {
      const run = getRunState(engine);
      if (!run.active) return;
      adjustEnemyAi(engine, run, ctx.tank, ctx);
    });

    // 15. Damage Pipeline (fire immunity, Shield, Hull, integer bonus damage, boss cap)
    api.on('beforeTankDamage', (ctx) => {
      const run = getRunState(engine);
      if (!run.active) return;

      if (ctx.tank.isPlayer) {
        if (ctx.tank.invulnMs > 0) {
          ctx.cancel = true;
          return;
        }
        const b = getPlayerBuild(run, ctx.tank.playerNum as 1 | 2);

        // Remove vanilla hit-downgrade / aux-strip punishment in Roguelike mode
        ctx.skipGroundSideEffects = true;

        // Fire immunity (updateFires sets fireDmgCooldownMs to 1500 or 750 right before damageTank)
        if (
          (b.chassisId === 'pyromancer' || hasRelic(b, 'asbestos_plating')) &&
          ctx.damage === 1 &&
          (ctx.tank.fireDmgCooldownMs === 1500 || ctx.tank.fireDmgCooldownMs === 750)
        ) {
          ctx.cancel = true;
          return;
        }

        if (ctx.attackerTeam === 0) onEnemyHitsPlayer(run, ctx.attackerId, ctx.tank);

        // Prism Striker Refraction: 50% chance for normal enemy shells to deflect for 0 damage
        if (b.chassisId === 'prism' && ctx.attackerTeam === 0) {
          const shell = engine.bullets.find(
            (bl) =>
              !bl.dead &&
              bl.ownerId === ctx.attackerId &&
              bl.weapon === WeaponType.Normal &&
              Math.abs(bl.x + 8 - (ctx.tank.x + 16)) <= 24 &&
              Math.abs(bl.y + 8 - (ctx.tank.y + 16)) <= 24
          );
          if (shell && engine.rng.random(100) < PRISM_REFRACT_PCT) {
            ctx.cancel = true;
            engine.playSfx('HitWall2');
            engine.spawnFloatingText('REFRACT', ctx.tank.x, ctx.tank.y - 10, 'Text2', {
              kind: 'localized',
              en: 'REFRACT',
              zh: '折射',
            });
            return;
          }
        }

        ctx.damage = Math.min(PLAYER_MAX_DAMAGE_PER_HIT, ctx.damage);
        b.shieldRegenTimerMs = 0;

        // Shield absorbs whole hits first (unified hit-flash + brief invulnerability blink)
        if (b.shield > 0) {
          b.shield -= 1;
          ctx.cancel = true;
          ctx.tank.hitFlashMs = Math.max(ctx.tank.hitFlashMs, PLAYER_HIT_FLASH_MS);
          engine.playSfx('HitTank2');
          ctx.tank.invulnMs = Math.max(ctx.tank.invulnMs, b.shield === 0 ? SHIELD_BREAK_INVULN_MS : SHIELD_ABSORB_INVULN_MS);
          handleShieldAbsorb(engine, run, b, ctx.tank, ctx.attackerId);
          if (b.shield === 0) {
            if (hasRelic(b, 'shield_discharge')) {
              engine.holdEnemyMs = Math.max(engine.holdEnemyMs, 3000);
              engine.spawnFloatingText('EMP BURST!', ctx.tank.x - 10, ctx.tank.y - 14, 'Text2', {
                kind: 'localized',
                en: 'EMP BURST!',
                zh: '电磁震荡!',
              });
            }
          }
          engine.spawnFloatingText('SHIELD', ctx.tank.x, ctx.tank.y - 10, 'Text2', {
            kind: 'localized',
            en: 'SHIELD',
            zh: '护盾格挡',
          });
          return;
        }

        run.battlePerfect = false;
        ctx.tank.hitFlashMs = Math.max(ctx.tank.hitFlashMs, PLAYER_HIT_FLASH_MS);
        ctx.tank.invulnMs = Math.max(ctx.tank.invulnMs, HULL_HIT_INVULN_MS);
        return;
      }

      // Enemy shield layers (Aegis elites, some bosses) absorb whole hits from any source
      if (absorbEnemyShieldHit(engine, run, ctx.tank)) {
        ctx.cancel = true;
        return;
      }

      // Enemy taking damage from a Player
      if (ctx.attackerTeam === 1 || ctx.attackerTeam === 2) {
        const b = getPlayerBuild(run, ctx.attackerTeam);
        if (!isShockwaveDamageActive && interceptEnemyHit(engine, run, ctx.tank, ctx.damage, ctx.attackerId)) {
          ctx.cancel = true;
          return;
        }
        let hitByFrost = false;
        const bitingCold = hasRelic(b, 'frost_biting_cold');
        for (const bl of engine.bullets) {
          if (!bl.dead && bl.ownerId === ctx.attackerId && Math.abs(bl.x + 8 - (ctx.tank.x + 16)) <= 24 && Math.abs(bl.y + 8 - (ctx.tank.y + 16)) <= 24) {
            if (frostShellLevel(run, bl.id) > 0) hitByFrost = true;
            onFrostShellHit(run, bl.id, ctx.tank, bitingCold ? 2 : 1);
          }
        }
        if (hitByFrost && !bitingCold && !isShockwaveDamageActive && !consumeFrostHitDamage(run, ctx.tank)) {
          ctx.cancel = true;
          engine.playSfx('HitTank2');
          return;
        }
        let dmg = ctx.damage;
        if (hasRelic(b, 'static_sniper') && b.stillTimerMs >= 1000) {
          dmg += 2 * getRelicStacks(b, 'static_sniper');
          b.stillTimerMs = 0;
        }
        const bossMeta = run.bosses.find((bm) => bm.tankId === ctx.tank.id);
        const isBoss = !!bossMeta;
        if (isBoss || run.elites.some((em) => em.tankId === ctx.tank.id)) dmg += getRelicStacks(b, 'hunter_protocol');
        dmg += getExpansionBonusDamage(engine, b, ctx.tank, ctx.attackerId);
        dmg += handleSignatureHit(engine, run, b, ctx.tank, ctx.attackerId);
        // Vanguard Link elite affix: -1 damage (min 1) while any ordinary ally is within 5 tiles
        const eliteMeta = run.elites.find((em) => em.tankId === ctx.tank.id);
        if (eliteMeta?.affixes.includes('vanguard_link')) {
          const hasEscort = engine.tanks.some(
            (a) =>
              !a.isPlayer &&
              !a.dead &&
              a.id !== ctx.tank.id &&
              a.spawnAnimMs <= 0 &&
              !run.elites.some((e) => e.tankId === a.id) &&
              !run.bosses.some((bm) => bm.tankId === a.id) &&
              Math.hypot(a.x - ctx.tank.x, a.y - ctx.tank.y) <= 80
          );
          if (hasEscort) dmg = Math.max(1, dmg - 1);
        }
        if (isBoss && !isShockwaveDamageActive) {
          // Soft attenuation above BOSS_MAX_DAMAGE_PER_HIT (5) so heavy cannons still feel rewarding without one-shotting
          if (dmg > BOSS_MAX_DAMAGE_PER_HIT) {
            dmg = Math.min(8, BOSS_MAX_DAMAGE_PER_HIT + Math.ceil((dmg - BOSS_MAX_DAMAGE_PER_HIT) / 2));
          }
          // Per-window burst cap (max 8 damage per 6 ticks = 120ms) so multi-shell shotguns can't one-shot bosses
          const v = (bossMeta.vars ??= {});
          const winTick = v._burstTick ?? -999;
          if (engine.tickCount - winTick >= 6) {
            v._burstTick = engine.tickCount;
            v._burstDmg = 0;
          }
          const remaining = Math.max(0, 8 - (v._burstDmg ?? 0));
          if (remaining <= 0) {
            ctx.cancel = true;
            return;
          }
          dmg = Math.min(dmg, remaining);
          v._burstDmg = (v._burstDmg ?? 0) + dmg;
        } else if (!isBoss && hasRelic(b, 'sig_glacier_heart')) {
          ctx.tank.slowed = true; // Glacier Heart
        }
        ctx.damage = Math.max(1, dmg);
        run.stats.damageDealt += ctx.damage;
        const hitFoe = getFoe(run, ctx.tank.id);
        if (hitFoe) hitFoe.outOfCombatMs = 0;
      }
    });

    // 16. Memory of Sea: each stack survives one fatal hit per run, then shatters
    api.on('onPlayerDeath', (ctx) => {
      const run = getRunState(engine);
      if (!run.active) return;
      const b = getPlayerBuild(run, ctx.profile.playerNum);
      if (hasRelic(b, 'aux_memory_sea')) {
        removeRelicFromBuild(b, 'aux_memory_sea');
        ctx.tank.dead = false;
        ctx.tank.armor = 1;
        b.hull = 1;
        ctx.tank.invulnMs = 3000;
        if (ctx.tank.auxItem === AuxItem.MemoryOfSea) ctx.tank.auxItem = getDisplayAuxCore(b);
        engine.playSfx('UpRest');
        engine.spawnFloatingText('MEMORY SHATTERED!', ctx.tank.x - 16, ctx.tank.y - 16, 'Text', {
          kind: 'localized',
          en: 'MEMORY SHATTERED!',
          zh: '沧海记忆碎裂!',
        });
        ctx.cancel = true;
      }
    });

    // 17. Kill Rewards & Effects
    api.on('onTankKilled', (ctx) => {
      const run = getRunState(engine);
      if (!run.active) return;
      handleRoguelikeTankKilled(engine, run, ctx.tank, ctx.attackerTeam, ctx.attackerId);
      handleSignatureKill(engine, run, ctx.tank, ctx.attackerTeam, ctx.attackerId);
    });

    // 17b. Timed Mine Slow (L1=10s, L2=15s, L3=20s instead of permanent vanilla slow)
    api.on('onMineTrigger', (ctx) => {
      const run = getRunState(engine);
      if (!run.active) return;
      handleRoguelikeMineTrigger(engine, run, ctx.mine, ctx.tank);
    });

    // 18. Multi-HP Base Flag & Non-Flag Protection
    api.on('beforeFlagDestroy', (ctx) => {
      const run = getRunState(engine);
      if (!run.active) return;
      if (run.battleNoFlag) {
        ctx.cancel = true;
        return;
      }
      run.flagHp = Math.max(0, run.flagHp - 1);
      run.battlePerfect = false;
      engine.playSfx('ExploseShort1');
      // Iron Bastion relic: the first base hit raises steel walls
      if (!run.flagAutoGuardUsed && anyPlayerHasRelic(engine, run, 'flag_auto_iron')) {
        run.flagAutoGuardUsed = true;
        engine.guardFlag(false);
      }
      handleBaseHit(engine, run);
      if (run.flagHp > 0) {
        ctx.flag.invulnMs = 1500;
        engine.spawnFloatingText(`BASE HP ${run.flagHp}/${run.flagMaxHp}`, ctx.flag.x - 18, ctx.flag.y - 14, 'Text2', {
          kind: 'localized',
          en: `BASE HP ${run.flagHp}/${run.flagMaxHp}`,
          zh: `基地耐久 ${run.flagHp}/${run.flagMaxHp}`,
        });
        ctx.cancel = true;
      }
    });

    // 19. Custom Stage Outcomes (45s Survival Blitz & Boss Elimination)
    api.on('checkStageOutcome', (ctx) => {
      const run = getRunState(engine);
      if (!run.active) return;

      const anyPlayerAlive = engine.players.some((p) => p.joined && p.lives > 0);
      if ((!run.battleNoFlag && !engine.flag.alive) || !anyPlayerAlive) {
        ctx.outcome = 'lose';
        ctx.handled = true;
        return;
      }

      if (run.battleNodeType === 'blitz' && run.battleSurvivalElapsedMs >= run.battleSurvivalTargetMs) {
        for (const e of engine.tanks) {
          if (!e.isPlayer && !e.dead) {
            e.dead = true;
            engine.spawnFx('_B_48', e.x + 16, e.y + 16);
          }
        }
        engine.enemyPool = [];
        ctx.outcome = 'win';
        ctx.handled = true;
        return;
      }

      if (run.battleNodeType === 'boss' && run.bosses.length === 0) {
        ctx.outcome = 'win';
        ctx.handled = true;
      }
    });

    // 20. Battlefield drops: gold, ammo, tactical tools and a rare yellow Heart (+1 Hull)
    api.on('beforeEnemyDrop', (ctx) => {
      const run = getRunState(engine);
      if (!run.active) return;
      const builds = getActivePlayerBuilds(engine, run);
      const beacon = Math.max(...builds.map((b) => getRelicStacks(b, 'medic_beacon')));
      const heartPct =
        anyPlayerHasRelic(engine, run, 'boss_leech_rounds') || anyEliteWith(engine, run, 'nullify') ? 0 : HEART_DROP_PCT + beacon * HEART_DROP_RELIC_PCT;
      // Kills during / right after a Shockwave or EMP Freeze never drop tactical cookies (no drop chains)
      const locked = (run.tacticalLockMs ?? 0) > 0 || engine.holdEnemyMs > 0;
      ctx.cookieType = rollRoguelikeDrop(engine.rng, heartPct, {
        cryo: builds.some((b) => hasRelic(b, 'cryo_capacitor')),
        aegis: builds.some((b) => hasRelic(b, 'aegis_extender')),
        shockwave: builds.some((b) => hasRelic(b, 'shockwave_amplifier')),
        noTactical: locked,
      });
      ctx.lifeMs = hasActLaw(run, 'supply_embargo') ? 8000 : 15000;
    });

    // Every other cookie source (enemy hit-strips, hidden treasures) only yields Roguelike-legal cookies
    api.on('beforeCookieSpawn', (ctx) => {
      const run = getRunState(engine);
      if (!run.active) return;
      const legal = sanitizeRoguelikeCookie(run, ctx.cookieType);
      if (legal === null) ctx.cancel = true;
      else ctx.cookieType = legal;
    });

    api.on('beforeCookiePickup', (ctx) => {
      const run = getRunState(engine);
      if (!run.active) return;
      if (handleRoguelikeCookiePickup(engine, run, ctx.tank, ctx.cookie)) {
        ctx.cancel = true;
      }
    });

    // 21. 50Hz Tick Update
    api.on('beforeTick', (ctx) => {
      const run = getRunState(engine);
      if (!run.active) return;
      if ((run.tacticalLockMs ?? 0) > 0) run.tacticalLockMs = Math.max(0, (run.tacticalLockMs ?? 0) - ctx.dt);
      updateRoguelikeTick(engine, run, ctx.dt);
      updatePlayerChargeLasers(engine, run, ctx.dt, ctx.p1Input, ctx.p2Input);
      updateSignatureRelics(engine, run);
    });

    // 22. Playfield & Full Custom Roguelike HUD (completely replaces vanilla HUD layout!)
    api.on('afterRenderPlayfield', (ctx) => {
      const run = getRunState(engine);
      if (!run.active) return;
      renderRoguelikePlayfield(engine, ctx.ctx, run, api.getLang());
    });

    // 22a. Frost shells (player Frost sub-weapon, enemy Frost tanks) use RlBullet.png (render only)
    api.on('resolveBulletSprite', (ctx) => {
      const run = getRunState(engine);
      if (!run.active || frostShellLevel(run, ctx.bullet.id) <= 0) return;
      ctx.sheet = 'RlBullet';
      ctx.index = ctx.bullet.dir * 2 + ((ctx.bullet.animFrame >> 2) & 1);
    });

    // 22b. Enemy variant sprites (RlTank.png) (render only)
    api.on('resolveTankSprite', (ctx) => {
      if (ctx.tank.isPlayer) return;
      const run = getRunState(engine);
      if (!run.active || run.phase !== 'in_battle') return;
      const variant = getFoe(run, ctx.tank.id)?.variant;
      if (!variant) return;
      // Heavy hull for tougher archetypes, red hull for drop carriers
      const heavy = ctx.tank.maxArmor >= 3 ? 2 : 0;
      ctx.sheet = 'RlTank';
      ctx.index = ctx.row * 12 + FOE_VARIANTS[variant].col + heavy + (ctx.tank.isRed ? 1 : 0);
    });

    api.on('beforeRenderHud', (ctx) => {
      const run = getRunState(engine);
      if (!run.active) return;
      ctx.cancel = true;
    });

    api.on('afterRenderHud', (ctx) => {
      const run = getRunState(engine);
      if (!run.active) return;
      renderRoguelikeHud(engine, ctx.ctx, ctx.renderer, run, api.getLang());
    });

    return () => {
      engine.net?.onMessage(ROGUELIKE_MOD_ID, null);
      engine.simulationHeld = false;
      ui.close();
      api.ui.closeAllOverlays();
    };
  },
};
