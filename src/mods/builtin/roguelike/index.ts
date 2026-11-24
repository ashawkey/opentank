import { AuxItem, CookieType, WeaponType } from '../../../data/constants';
import type { ModApi, ModPlugin } from '../../modHost';
import { FIELD_EVENTS } from './content/events';
import { advanceToNextAct, findSectorNode, generateSectorMap } from './core/runDirector';
import { computeEffectiveBuildStats } from './core/statPipeline';
import { renderRoguelikeHud } from './render/hudOverlay';
import { renderRoguelikePlayfield } from './render/playfieldOverlay';
import {
  createFreshRunState,
  createPlayerBuildFromChassis,
  getPlayerBuild,
  getRunState,
  hasInstalledMod,
  hasRelic,
  isModUpgraded,
} from './state';
import {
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
    version: '1.0.0',
    author: 'Official Built-in',
    description: {
      en: 'Full Roguelike overhaul: 3-Act 12-floor branching map, 5 tank chassis, upgradable weapon mod slots, 30+ relics, stackable Aux cores, elite affixes, field events & multi-phase Act Bosses.',
      zh: '大型内置 Roguelike 玩法重制：三幕 12 层分支路线图、5 款坦克底盘、可锻造武器模组槽、30+ 遗物与可叠加四大核心、精英词缀、奇遇事件与多阶段战区首领。',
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
        run.shopRerollCost = 35;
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

      const bonusRerolls = run.players['1'].relics['tactical_blueprint'] ?? 0;
      run.phase = wasBoss ? 'boss_reward' : 'reward_draft';
      run.draftIsBoss = wasBoss;
      run.draftRerollsLeft = wasBoss ? 0 : 1 + bonusRerolls;
      run.activeDraft = generateDraftOptions(run, wasBoss, wasElite, engine.rng);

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
              run.activeDraft = generateDraftOptions(run, wasBoss, wasElite, engine.rng);
              run.draftRerollsLeft = wasBoss ? 0 : 1 + (run.players['2'].relics['tactical_blueprint'] ?? 0);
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
        ctx.accel = Math.trunc(ctx.accel * stats.accelMult);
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

    // 10. Weapon Fire Stats (Cooldown, Bullet Life, Velocity, Slots, Free-Shot Chance)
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
      ctx.maxSlots += stats.maxSlotsBonus;

      if (ctx.weapon !== WeaponType.Normal && hasInstalledMod(b, 'overclock_mag')) {
        const freePct = isModUpgraded(b, 'overclock_mag') ? 45 : 25;
        if (engine.rng.random(100) < freePct) {
          ctx.consumeAmmo = false;
        }
      }
    });

    // 11. Multi-Shot & Tracers on Bullet Spawn
    api.on('afterBulletSpawn', (ctx) => {
      const run = getRunState(engine);
      if (!run.active) return;
      handleAfterBulletSpawn(engine, run, ctx.tank, ctx.bullet.id, ctx.weapon);
    });

    // 12. Ricochet Rifling on Wall Hit
    api.on('onBulletHitWall', (ctx) => {
      const run = getRunState(engine);
      if (!run.active) return;
      if (handleBulletHitWall(engine, run, ctx.bullet)) {
        ctx.cancel = true;
      }
    });

    // 13. Incendiary / Forged HE / Cluster / Napalm on Bullet Kill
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

    // 15. Damage Pipeline (Crits, Dodge, Fire Immunity, Energy Shield, No Hit-Downgrade!)
    api.on('beforeTankDamage', (ctx) => {
      const run = getRunState(engine);
      if (!run.active) return;

      if (ctx.tank.isPlayer) {
        const b = getPlayerBuild(run, ctx.tank.playerNum as 1 | 2);
        const stats = computeEffectiveBuildStats(run, b, engine, ctx.tank);

        // Remove vanilla hit-downgrade / aux-strip punishment in Roguelike mode!
        ctx.skipGroundSideEffects = true;

        // Fire immunity for Pyromancer / Thermal Insulation (updateFires sets fireDmgCooldownMs to 1500 or 750 right before damageTank)
        if (
          (b.chassisId === 'pyromancer' || hasRelic(b, 'asbestos_plating')) &&
          ctx.damage === 1 &&
          (ctx.tank.fireDmgCooldownMs === 1500 || ctx.tank.fireDmgCooldownMs === 750)
        ) {
          ctx.cancel = true;
          return;
        }

        // Dodge roll
        if (stats.dodgeChancePct > 0 && engine.rng.random(100) < stats.dodgeChancePct) {
          ctx.cancel = true;
          ctx.tank.invulnMs = Math.max(ctx.tank.invulnMs, 400);
          engine.spawnFloatingText('DODGE!', ctx.tank.x, ctx.tank.y - 10, 'Text2', {
            kind: 'localized',
            en: 'DODGE!',
            zh: '闪避!',
          });
          return;
        }

        // Energy Shield absorbs damage before Armor!
        if (b.shield > 0) {
          const absorbed = Math.min(b.shield, ctx.damage);
          b.shield -= absorbed;
          ctx.damage -= absorbed;

          // Bastion Aegis Counterfire
          if (b.chassisId === 'bastion' && b.shieldCounterCdMs <= 0) {
            b.shieldCounterCdMs = 1500;
            engine.spawnBullet({
              weapon: WeaponType.Armor,
              dir: ctx.tank.dir,
              team: ctx.tank.team,
              ownerId: ctx.tank.id,
              x: ctx.tank.x + 8,
              y: ctx.tank.y + 8,
              life: 4,
              speed: 10500,
              maxSpeed: 10500,
            });
            engine.playSfx('S_Armor');
          }

          // Thorn Aegis Matrix: fire 2 rapid retaliation shots forward on shield absorb
          if (hasRelic(b, 'thorn_aegis')) {
            for (const sp of [-1, 1]) {
              engine.spawnBullet({
                weapon: WeaponType.Rapid,
                dir: ctx.tank.dir,
                team: ctx.tank.team,
                ownerId: ctx.tank.id,
                x: ctx.tank.x + 8,
                y: ctx.tank.y + 8,
                perpSpread: sp,
                speed: 10000,
              });
            }
          }

          // EMP Shield Capacitor on shield break
          if (b.shield === 0 && hasRelic(b, 'shield_discharge')) {
            engine.holdEnemyMs = Math.max(engine.holdEnemyMs, 4000);
            engine.spawnExplosion(ctx.tank.x + 16, ctx.tank.y + 16, ctx.tank.team, ctx.tank.id, 2);
            engine.spawnFloatingText('EMP BURST!', ctx.tank.x - 10, ctx.tank.y - 14, 'Text2', {
              kind: 'localized',
              en: 'EMP BURST!',
              zh: '电磁震荡!',
            });
          }

          if (ctx.damage <= 0) {
            ctx.cancel = true;
            ctx.tank.invulnMs = Math.max(ctx.tank.invulnMs, 650);
            engine.playSfx('HitTank2');
            engine.spawnFloatingText('SHIELD', ctx.tank.x, ctx.tank.y - 10, 'Text2', {
              kind: 'localized',
              en: 'SHIELD',
              zh: '护盾格挡',
            });
            return;
          }
        }

        // Brief i-frames after armor hit
        ctx.tank.invulnMs = Math.max(ctx.tank.invulnMs, 650);
        return;
      }

      // Enemy taking damage from Player: apply damage mults & Critical Hits!
      if (ctx.attackerTeam === 1 || ctx.attackerTeam === 2) {
        const b = getPlayerBuild(run, ctx.attackerTeam);
        const attackerTank = engine.tanks.find((t) => t.id === ctx.attackerId && !t.dead);
        const stats = computeEffectiveBuildStats(run, b, engine, attackerTank);

        let dmg = Math.max(1, Math.round((ctx.damage + stats.damageFlat) * stats.damageMult));

        // Crit check (+ Stabilized Bipod guaranteed crit)
        const staticGuaranteed = hasRelic(b, 'static_sniper') && b.stillTimerMs >= 600;
        const isCrit = staticGuaranteed || engine.rng.random(100) < stats.critChancePct;
        if (isCrit) {
          dmg = Math.max(dmg + 1, Math.round(dmg * stats.critDamageMult));
          if (staticGuaranteed) b.stillTimerMs = 0;
          engine.spawnFloatingText(`CRIT ${dmg}!`, ctx.tank.x, ctx.tank.y - 12, 'Text2', {
            kind: 'localized',
            en: `CRIT ${dmg}!`,
            zh: `暴击 ${dmg}!`,
          });

          // Quantum Trigger: crit refunds +1 special ammo
          if (hasRelic(b, 'epic_crit_overload') && attackerTank) {
            attackerTank.specialAmmo += 1;
            b.specialAmmo = attackerTank.specialAmmo;
          }
        }

        // Armored Elite resists unboosted 1-dmg frontal chip slightly
        const elite = run.elites.find((e) => e.tankId === ctx.tank.id);
        if (elite?.affixes.includes('armored') && !isCrit && dmg > 1) {
          dmg = Math.max(1, dmg - 1);
        }

        ctx.damage = dmg;
        run.stats.damageDealt += dmg;
      }
    });

    // 16. Death Defy (Memory of Sea Core)
    api.on('onPlayerDeath', (ctx) => {
      const run = getRunState(engine);
      if (!run.active) return;
      const b = getPlayerBuild(run, ctx.profile.playerNum);
      if (
        !b.deathDefyUsedThisStage &&
        (b.auxCores.includes(AuxItem.MemoryOfSea) || hasRelic(b, 'aux_memory_sea'))
      ) {
        b.deathDefyUsedThisStage = true;
        ctx.tank.dead = false;
        ctx.tank.armor = 1;
        b.armor = 1;
        b.shield = b.maxShield;
        ctx.tank.invulnMs = 3000;
        engine.playSfx('UpRest');
        engine.spawnFloatingText('MEMORY SAVED!', ctx.tank.x - 16, ctx.tank.y - 16, 'Text', {
          kind: 'localized',
          en: 'MEMORY SAVED!',
          zh: '沧海锁血!',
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
      engine.playSfx('ExploseShort1');
      if (run.flagModules.includes('flag_auto_iron') && !run.flagAutoGuardUsed) {
        run.flagAutoGuardUsed = true;
        engine.guardFlag(false);
      }
      if (run.flagHp > 0) {
        ctx.flag.invulnMs = 2500;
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
        // Clear remaining enemies with celebratory FX!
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

    // 20. Reworked Battlefield Tactical Cookies (with fair enemy stealing!)
    api.on('beforeEnemyDrop', (ctx) => {
      const run = getRunState(engine);
      if (!run.active) return;
      // Bias drops toward tactical items & gold caches rather than vanilla stat upgrades
      const r = engine.rng.random(100);
      if (r < 28) ctx.cookieType = CookieType.Score1000;
      else if (r < 48) ctx.cookieType = CookieType.ArmorUp;
      else if (r < 64) ctx.cookieType = CookieType.Caisson;
      else if (r < 76) ctx.cookieType = CookieType.Helmet;
      else if (r < 86) ctx.cookieType = CookieType.HoldEnemy;
      else if (r < 94) ctx.cookieType = CookieType.FlagGuard;
      else ctx.cookieType = CookieType.Bomb;
      ctx.lifeMs = 22000;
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
