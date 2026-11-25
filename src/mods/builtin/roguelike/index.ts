import { AuxItem, WeaponType } from '../../../data/constants';
import type { ModApi, ModPlugin } from '../../modHost';
import { FIELD_EVENTS } from './content/events';
import { getMainGunProfile } from './content/weapons';
import { advanceToNextAct, findSectorNode, generateSectorMap } from './core/runDirector';
import { computeEffectiveBuildStats } from './core/statPipeline';
import { renderRoguelikeHud } from './render/hudOverlay';
import { renderRoguelikePlayfield } from './render/playfieldOverlay';
import {
  createFreshRunState,
  createPlayerBuildFromChassis,
  getPlayerBuild,
  anyPlayerHasRelic,
  getRunState,
  hasRelic,
  removeRelicFromBuild,
} from './state';
import {
  HULL_HIT_INVULN_MS,
  PLAYER_MAX_DAMAGE_PER_HIT,
  BOSS_MAX_DAMAGE_PER_HIT,
  SHIELD_ABSORB_INVULN_MS,
  SHIELD_BREAK_INVULN_MS,
  applyPostBattleRecovery,
  handleAfterBulletSpawn,
  handleBulletHitWall,
  handleBulletKill,
  handleRoguelikeTankKilled,
  initRoguelikeBattleField,
  runBossAiControl,
  updateRoguelikeTick,
} from './systems/combatSystem';
import {
  generateDraftOptions,
  generateShopStock,
  handleRoguelikeCookiePickup,
  rollRoguelikeDrop,
  SHOP_PRICES,
} from './systems/lootSystem';
import { generateRoguelikeStageForNode } from './systems/stageSystem';
import { ROGUELIKE_MOD_ID, RunState, SectorNode } from './types';
import { openChassisPickerOverlay, openSectorMapOverlay } from './ui/chassisAndMapUi';
import {
  openDepotOverlay,
  openDraftOverlay,
  openEventOverlay,
  openRunSummaryOverlay,
  openShopOverlay,
} from './ui/intermissionUi';

export { ROGUELIKE_MOD_ID };

/**
 * Large Built-in Roguelike Mod: 《铁血轮回 / Iron Protocol》
 * Full 3-Act × 12-Floor Slay-the-Spire style DAG strategy Roguelike overhaul of Battle Tank v1.2.2.
 */
export const ironProtocolMod: ModPlugin = {
  manifest: {
    id: ROGUELIKE_MOD_ID,
    name: { en: 'Iron Protocol (Roguelike)', zh: '铁血轮回 (大型肉鸽模式)' },
    version: '2.0.0',
    author: 'Official Built-in',
    description: {
      en: 'Full Roguelike overhaul: 3-Act 12-floor branching map, 5 tank chassis, swappable main & sub weapons (Lv1-3), 30+ one-line relics, persistent Hull, elite affixes, field events & multi-phase Act Bosses.',
      zh: '大型内置 Roguelike 玩法重制：三幕 12 层分支路线图、5 款坦克底盘、可换装可升级的主炮与副武器、30+ 简明遗物、跨关持续的船体、精英词缀、奇遇事件与多阶段战区首领。',
    },
    source: 'builtin',
  },

  setup(api: ModApi) {
    const engine = api.engine;
    const isInteractiveDom = () => typeof document !== 'undefined';

    const openCurrentSectorMap = (run: RunState) => {
      run.phase = 'sector_map';
      if (!run.sectorMap) {
        run.sectorMap = generateSectorMap(run.act, run.protocol, engine.rng);
      }
      if (!isInteractiveDom()) return;
      openSectorMapOverlay(
        api,
        run,
        (node) => enterNode(run, node),
        () => engine.returnToTitle()
      );
    };

    const completeNonCombatNode = (run: RunState, node: SectorNode) => {
      node.visited = true;
      run.lastCompletedNodeId = node.id;
      run.stats.floorsCleared += 1;
      openCurrentSectorMap(run);
    };

    const enterNode = (run: RunState, node: SectorNode) => {
      run.currentNodeId = node.id;
      run.battleNodeType = node.type;
      run.battleBossId = node.bossId ?? null;

      if (node.type === 'depot') {
        run.phase = 'depot';
        run.depotUsed = false;
        if (isInteractiveDom()) {
          openDepotOverlay(api, run, () => completeNonCombatNode(run, node));
        }
        return;
      }

      if (node.type === 'shop') {
        run.phase = 'shop';
        run.shopRerollCost = SHOP_PRICES.rerollBase;
        run.activeShop = generateShopStock(run, engine.rng);
        if (isInteractiveDom()) {
          openShopOverlay(api, run, () => completeNonCombatNode(run, node));
        }
        return;
      }

      if (node.type === 'event') {
        run.phase = 'event';
        const ev = FIELD_EVENTS[engine.rng.random(FIELD_EVENTS.length)];
        run.activeEventId = ev.id;
        if (isInteractiveDom()) {
          openEventOverlay(api, run, ev.id, () => completeNonCombatNode(run, node));
        }
        return;
      }

      // Combat node: skirmish | elite | blitz | vault | boss
      run.phase = 'in_battle';
      engine.stageNumber = (run.act - 1) * 12 + node.floor + 1;
      engine.beginStage(true);
    };

    const showPostBattleFlow = (run: RunState) => {
      const node = findSectorNode(run.sectorMap, run.currentNodeId);
      if (node) {
        node.visited = true;
        run.lastCompletedNodeId = node.id;
      }
      run.stats.floorsCleared += 1;
      applyPostBattleRecovery(engine, run);

      const wasBoss = node?.type === 'boss';
      const wasElite = node?.type === 'elite';

      // Clear victory on Act 3 Boss (with option to enter Endless Abyss!)
      if (wasBoss && run.act === 3 && run.endlessLoop === 0) {
        run.phase = 'victory';
        if (isInteractiveDom()) {
          openRunSummaryOverlay(
            api,
            run,
            true,
            () => {
              // Enter Endless Abyss (Act 4+)
              run.draftIsBoss = true;
              run.draftRerollsLeft = 0;
              run.activeDraft = generateDraftOptions(run, true, false, engine.rng);
              openDraftOverlay(api, run, () => {
                advanceToNextAct(run, engine.rng);
                openCurrentSectorMap(run);
              });
            },
            () => {
              engine.returnToTitle();
            }
          );
        }
        return;
      }

      const rerollsFor = (pn: 1 | 2) => (wasBoss ? 0 : hasRelic(getPlayerBuild(run, pn), 'tactical_blueprint') ? 1 : 0);
      run.phase = wasBoss ? 'boss_reward' : 'reward_draft';
      run.draftIsBoss = wasBoss;
      run.draftRerollsLeft = rerollsFor(1);
      run.activeDraft = generateDraftOptions(run, wasBoss, wasElite, engine.rng, 1);

      const finishDraft = () => {
        if (wasBoss) {
          advanceToNextAct(run, engine.rng);
        }
        openCurrentSectorMap(run);
      };

      if (isInteractiveDom()) {
        openDraftOverlay(
          api,
          run,
          () => {
            if (engine.twoPlayerMode) {
              // In 2P local co-op, P2 gets their own draft pick immediately after P1!
              run.activeDraft = generateDraftOptions(run, wasBoss, wasElite, engine.rng, 2);
              run.draftRerollsLeft = rerollsFor(2);
              openDraftOverlay(api, run, finishDraft, 2);
            } else {
              finishDraft();
            }
          },
          1
        );
      }
    };

    // 1. New Game -> Chassis Picker -> Sector Map
    api.on('onNewGame', (ctx) => {
      const fresh = createFreshRunState('vanguard', 0);
      api.setData(fresh);

      if (!isInteractiveDom()) {
        // Headless/test mode: auto-generate Act 1 map & start Floor 0 battle directly
        fresh.sectorMap = generateSectorMap(1, 0, engine.rng);
        const firstNode = fresh.sectorMap.nodes.find((n) => n.floor === 0);
        if (firstNode) {
          fresh.currentNodeId = firstNode.id;
          fresh.battleNodeType = firstNode.type;
          fresh.phase = 'in_battle';
        }
        return;
      }

      ctx.cancelBeginStage = true;
      openChassisPickerOverlay(
        api,
        ctx.twoPlayers,
        (p1Chassis, p2Chassis, protocol) => {
          const run = createFreshRunState(p1Chassis, protocol);
          if (ctx.twoPlayers) {
            run.players['2'] = createPlayerBuildFromChassis(2, p2Chassis, protocol);
          }
          run.sectorMap = generateSectorMap(1, protocol, engine.rng);
          api.setData(run);
          openCurrentSectorMap(run);
        },
        () => {
          engine.returnToTitle();
        }
      );
    });

    // 2. Clean up overlays when returning to Title or showing Game Over summary
    api.on('onStateChange', (ctx) => {
      if (ctx.nextState === 'title') {
        api.ui.closeAllOverlays();
      } else if (ctx.nextState === 'game_over') {
        const run = getRunState(engine);
        if (run.active && isInteractiveDom()) {
          run.phase = 'defeat';
          openRunSummaryOverlay(api, run, false, undefined, () => {
            engine.returnToTitle();
          });
        }
      }
    });

    // 3. Stage Generation for active DAG Node
    api.on('beforeStageGenerate', (ctx) => {
      const run = getRunState(engine);
      if (!run.active) return;
      if (!run.sectorMap) {
        run.sectorMap = generateSectorMap(run.act, run.protocol, engine.rng);
      }
      const node =
        findSectorNode(run.sectorMap, run.currentNodeId) ??
        run.sectorMap.nodes.find((n) => n.floor === 0);
      if (!node) return;
      run.currentNodeId = node.id;
      run.battleNodeType = node.type;
      run.battleBossId = node.bossId ?? null;
      ctx.stage = generateRoguelikeStageForNode(run, node, engine.rng);
    });

    // 4. After Stage Load -> Init Battle Runtime (or re-open Sector Map if resuming from Title after clearing a node!)
    api.on('afterStageLoad', () => {
      const run = getRunState(engine);
      if (!run.active) return;
      const curNode = findSectorNode(run.sectorMap, run.currentNodeId);
      if (isInteractiveDom() && run.phase === 'sector_map' && (!curNode || curNode.visited)) {
        openCurrentSectorMap(run);
        return;
      }
      run.phase = 'in_battle';
      initRoguelikeBattleField(engine, run);
    });

    // 5. After Victory Settlement -> Defer auto-advance & launch Roguelike Reward -> Sector Map!
    api.on('beforeStageAdvance', (ctx) => {
      const run = getRunState(engine);
      if (!run.active) return;
      ctx.cancel = true;
      showPostBattleFlow(run);
    });

    // 6. On Save Load -> Ensure valid sector map
    api.on('onLoadSave', () => {
      const run = getRunState(engine);
      if (run.active && !run.sectorMap) {
        run.sectorMap = generateSectorMap(run.act, run.protocol, engine.rng);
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
      if (!ctx.isPlayer) {
        const hpScale = 1 + (run.act - 1) * 0.25 + (run.protocol >= 2 ? 0.15 : 0);
        const scaledHp = Math.max(1, Math.round(ctx.tank.maxArmor * hpScale));
        ctx.tank.maxArmor = scaledHp;
        ctx.tank.armor = scaledHp;
      }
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
        if (run.protocol >= 7) {
          ctx.maxSpeed = Math.trunc(ctx.maxSpeed * 1.1);
        }
        const elite = run.elites.find((e) => e.tankId === ctx.tank.id);
        if (elite?.affixes.includes('haste')) {
          ctx.maxSpeed = Math.trunc(ctx.maxSpeed * 1.35);
          ctx.accel = Math.trunc(ctx.accel * 1.4);
        }
      }
    });

    // 10. Weapon Fire Stats (main-gun profile, cooldown, damage/pierce, shell speed)
    api.on('computeFireStats', (ctx) => {
      if (!ctx.tank.isPlayer) return;
      const run = getRunState(engine);
      if (!run.active) return;
      const b = getPlayerBuild(run, ctx.tank.playerNum as 1 | 2);
      const stats = computeEffectiveBuildStats(run, b, engine, ctx.tank, ctx.weapon);

      ctx.cooldownDelta = Math.max(50, Math.trunc(ctx.cooldownDelta * stats.fireCooldownMult));
      ctx.bulletLife = Math.max(1, ctx.bulletLife + stats.bulletLifeBonus);
      ctx.bulletSpeed = Math.trunc(ctx.bulletSpeed * stats.bulletSpeedMult);
      ctx.bulletMaxSpeed = Math.trunc(ctx.bulletMaxSpeed * stats.bulletSpeedMult);
      // Bullet slots are an engine detail: give multi-shot main guns room for their extra shells
      if (ctx.weapon === WeaponType.Normal) {
        ctx.maxSlots += (getMainGunProfile(b.mainGun, b.mainLevel).shells - 1) * 16;
      } else if (ctx.weapon === WeaponType.Rapid && b.subLevel >= 3) {
        ctx.maxSlots += 16;
      }
    });

    // 11. Multi-Shot & Tracers on Bullet Spawn
    api.on('afterBulletSpawn', (ctx) => {
      const run = getRunState(engine);
      if (!run.active) return;
      handleAfterBulletSpawn(engine, run, ctx.tank, ctx.bullet.id, ctx.weapon);
    });

    // 12. Ricochet main cannon on Wall Hit
    api.on('onBulletHitWall', (ctx) => {
      const run = getRunState(engine);
      if (!run.active) return;
      if (handleBulletHitWall(engine, run, ctx.bullet)) {
        ctx.cancel = true;
      }
    });

    // 13. Impact effects (Incendiary Tip, Lv3 sub-weapon impacts)
    api.on('onBulletKill', (ctx) => {
      const run = getRunState(engine);
      if (!run.active) return;
      handleBulletKill(engine, run, ctx.bullet);
    });

    // 14. Custom Boss AI
    api.on('beforeEnemyAiControl', (ctx) => {
      const run = getRunState(engine);
      if (!run.active || run.bosses.length === 0) return;
      if (runBossAiControl(engine, run, ctx.tank)) {
        ctx.cancel = true;
      }
    });

    // 15. Damage Pipeline (fire immunity, Shield, Hull, integer bonus damage, boss cap)
    api.on('beforeTankDamage', (ctx) => {
      const run = getRunState(engine);
      if (!run.active) return;

      if (ctx.tank.isPlayer) {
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

        ctx.damage = Math.min(PLAYER_MAX_DAMAGE_PER_HIT, ctx.damage);
        b.shieldRegenTimerMs = 0;

        // Shield absorbs whole hits first
        if (b.shield > 0) {
          b.shield -= 1;
          ctx.cancel = true;
          engine.playSfx('HitTank2');
          ctx.tank.invulnMs = Math.max(ctx.tank.invulnMs, b.shield === 0 ? SHIELD_BREAK_INVULN_MS : SHIELD_ABSORB_INVULN_MS);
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
        ctx.tank.invulnMs = Math.max(ctx.tank.invulnMs, HULL_HIT_INVULN_MS);
        return;
      }

      // Enemy taking damage from a Player
      if (ctx.attackerTeam === 1 || ctx.attackerTeam === 2) {
        const b = getPlayerBuild(run, ctx.attackerTeam);
        let dmg = ctx.damage;
        if (hasRelic(b, 'static_sniper') && b.stillTimerMs >= 1000) {
          dmg += 2;
          b.stillTimerMs = 0;
        }
        if (run.bosses.some((bm) => bm.tankId === ctx.tank.id)) {
          dmg = Math.min(BOSS_MAX_DAMAGE_PER_HIT, dmg);
        }
        ctx.damage = Math.max(1, dmg);
        run.stats.damageDealt += ctx.damage;
      }
    });

    // 16. Memory of Sea: survive one fatal hit per run, then the core shatters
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
        if (ctx.tank.auxItem === AuxItem.MemoryOfSea) ctx.tank.auxItem = b.auxCores[0] ?? AuxItem.None;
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
      if (!run.flagAutoGuardUsed && anyPlayerHasRelic(engine, run, 'flag_auto_iron')) {
        run.flagAutoGuardUsed = true;
        engine.guardFlag(false);
      }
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

    // 20. Battlefield drops: gold, ammo and short tactical tools (never Hull)
    api.on('beforeEnemyDrop', (ctx) => {
      const run = getRunState(engine);
      if (!run.active) return;
      ctx.cookieType = rollRoguelikeDrop(engine.rng);
      ctx.lifeMs = 15000;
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
      updateRoguelikeTick(engine, run, ctx.dt);
    });

    // 22. Playfield & Full Custom Roguelike HUD (completely replaces vanilla HUD layout!)
    api.on('afterRenderPlayfield', (ctx) => {
      const run = getRunState(engine);
      if (!run.active) return;
      renderRoguelikePlayfield(engine, ctx.ctx, run, api.getLang());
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
      api.ui.closeAllOverlays();
    };
  },
};
