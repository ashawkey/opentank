import { CookieType } from '../../../../data/constants';
import { ModApi, resolveLocalizedText } from '../../../modHost';
import { getChassisDef } from '../content/chassis';
import { FIELD_EVENT_MAP } from '../content/events';
import { FLAG_MODULE_MAP, getRelicDef } from '../content/relics';
import { getWeaponModDef } from '../content/weaponMods';
import { hydrateNativeSpriteIcons, spriteImgTag } from '../render/spriteIcons';
import {
  CHASSIS_TANK_SPRITE_COL,
  RARITY_COLORS,
  WEAPON_COOKIE_ICON,
  WEAPON_MOD_COOKIE_ICON,
  getLocalizedWeaponName,
} from '../render/visualRegistry';
import {
  getInstalledMod,
  grantRelicToBuild,
  installWeaponMod,
  removeWeaponMod,
  switchSpecialWeapon,
  upgradeWeaponMod,
} from '../state';
import {
  generateDraftOptions,
  generateShopStock,
  resolveFieldEventChoice,
} from '../systems/lootSystem';
import { recordRunCompletion } from '../systems/metaProgression';
import type { DraftOption, RunState, WeaponModSlotKind } from '../types';
import { buildConsoleStatusHtml } from './chassisAndMapUi';
import { ensureRoguelikeStyles } from './styles';

/** Full-Screen StageScore-Style Post-Battle 3-Choice Reward Draft */
export function openDraftOverlay(
  api: ModApi,
  run: RunState,
  onDone: () => void,
  targetPlayerNum: 1 | 2 = 1
): void {
  ensureRoguelikeStyles();
  const lang = api.getLang();
  let pendingReplaceModId: string | null = null;
  const pTag = api.engine.twoPlayerMode ? `[P${targetPlayerNum}] ` : '';

  api.ui.openOverlay(
    'reward_draft',
    (root, close) => {
      const render = () => {
        const b = run.players[targetPlayerNum === 2 ? '2' : '1'];
        const options = run.activeDraft ?? [];

        if (pendingReplaceModId) {
          const def = getWeaponModDef(pendingReplaceModId)!;
          const slot: WeaponModSlotKind = def.slot;
          const list = slot === 'normal' ? b.normalMods : b.specialMods;
          root.innerHTML = `
            <div class="rl-screen rl-bg-win">
              <div class="rl-hero">
                <div class="rl-eyebrow">${lang === 'zh' ? '武器模组槽位已满' : 'WEAPON MOD SLOTS FULL'}</div>
                <h1 class="rl-hero-title">${lang === 'zh' ? '选择要替换的旧模组' : 'SELECT MOD TO REPLACE'}</h1>
              </div>
              <div class="rl-stage-main">
                <div class="rl-gold-frame" style="flex:1;min-height:0;">
                  <div class="rl-section-head">
                    <span class="rl-lavender-title">${lang === 'zh' ? `即将装入：${resolveLocalizedText(def.name, lang)}` : `INSTALLING: ${resolveLocalizedText(def.name, lang)}`}</span>
                  </div>
                  <div class="rl-scroll" style="display:flex;flex-direction:column;justify-content:center;">
                    <div class="rl-grid-3" id="rl-replace-grid"></div>
                  </div>
                </div>
              </div>
              <div class="rl-console-bar">
                ${buildConsoleStatusHtml(run, lang)}
                <button class="rl-btn" id="rl-replace-back">${lang === 'zh' ? '← 返回重选' : '← Back'}</button>
              </div>
            </div>
          `;
          const grid = root.querySelector('#rl-replace-grid') as HTMLElement;
          list.forEach((inst, idx) => {
            const oldDef = getWeaponModDef(inst.id);
            if (!oldDef) return;
            const card = document.createElement('div');
            card.className = 'rl-card showcase-card';
            card.innerHTML = `
              <div class="rl-card-top">
                <div class="rl-icon-well lg">${spriteImgTag('Cookie', WEAPON_MOD_COOKIE_ICON[oldDef.id] ?? 2, 36)}</div>
                <div class="rl-card-title">${resolveLocalizedText(oldDef.name, lang)}${inst.upgraded ? ' +' : ''}</div>
              </div>
              <div class="rl-orange-bar"></div>
              <div class="rl-card-desc">${resolveLocalizedText(inst.upgraded ? oldDef.descLv2 : oldDef.descLv1, lang)}</div>
              <div class="rl-card-cta" style="color:#fca5a5;border-color:rgba(248,113,113,0.5);background:rgba(248,113,113,0.14);">
                ${lang === 'zh' ? '▶ 点击替换此槽位' : '▶ REPLACE THIS SLOT'}
              </div>
            `;
            card.addEventListener('click', () => {
              api.engine.playSfx('Reware');
              installWeaponMod(b, pendingReplaceModId!, idx);
              pendingReplaceModId = null;
              close();
              onDone();
            });
            grid.appendChild(card);
          });
          hydrateNativeSpriteIcons(root);
          root.querySelector('#rl-replace-back')?.addEventListener('click', () => {
            pendingReplaceModId = null;
            render();
          });
          return;
        }

        const slotStatus =
          lang === 'zh'
            ? `主炮 ${b.normalMods.length}/${b.normalSlotsMax} · 特武 ${b.specialMods.length}/${b.specialSlotsMax} · 遗物 ${Object.keys(b.relics).length}`
            : `NRM ${b.normalMods.length}/${b.normalSlotsMax} · SPC ${b.specialMods.length}/${b.specialSlotsMax} · RELICS ${Object.keys(b.relics).length}`;

        root.innerHTML = `
          <div class="rl-screen rl-bg-win">
            <div class="rl-hero">
              <div class="rl-eyebrow">
                <span>${lang === 'zh' ? `第 ${run.act} 战区 · 战斗胜利` : `ACT ${run.act} · VICTORY SPOILS`}</span>
              </div>
              <div class="rl-hero-title-wrap">
                ${run.draftIsBoss ? spriteImgTag('Flag', 0, 28) : ''}
                <h1 class="rl-hero-title">
                  ${pTag}${run.draftIsBoss
                    ? lang === 'zh' ? '首领战利品抉择' : 'BOSS RELIC SPOILS'
                    : lang === 'zh' ? '战利品三选一强化' : 'CHOOSE YOUR UPGRADE'}
                </h1>
              </div>
            </div>

            <div class="rl-stage-main">
              <div class="rl-gold-frame" style="flex:1;min-height:0;">
                <div class="rl-section-head">
                  <span class="rl-lavender-title">${lang === 'zh' ? '选取 1 项战备强化构筑' : 'SELECT 1 REWARD TO EMPOWER YOUR TANK'}</span>
                  <span class="rl-head-badge" style="color:#cbd5e1;">${slotStatus}</span>
                </div>
                <div class="rl-scroll" style="display:flex;flex-direction:column;justify-content:center;">
                  <div class="rl-grid-3" id="rl-draft-grid"></div>
                </div>
              </div>
            </div>

            <div class="rl-console-bar">
              ${buildConsoleStatusHtml(run, lang)}
              <div style="display:flex;gap:7px;flex-shrink:0;">
                <button class="rl-btn" id="rl-draft-reroll" ${run.draftRerollsLeft <= 0 || run.draftIsBoss ? 'disabled' : ''}>
                  ${lang === 'zh' ? `刷新选项 (${run.draftRerollsLeft})` : `Reroll (${run.draftRerollsLeft})`}
                </button>
                <button class="rl-btn" id="rl-draft-skip">
                  ${lang === 'zh' ? '跳过 (+35G)' : 'Skip (+35G)'}
                </button>
              </div>
            </div>
          </div>
        `;

        const grid = root.querySelector('#rl-draft-grid') as HTMLElement;
        const applyChoice = (opt: DraftOption) => {
          if (opt.kind === 'relic') {
            grantRelicToBuild(b, opt.refId, true, run);
            api.engine.playSfx('Reware');
            close();
            onDone();
          } else if (opt.kind === 'weapon_mod') {
            const def = getWeaponModDef(opt.refId);
            if (!def) return;
            const list = def.slot === 'normal' ? b.normalMods : b.specialMods;
            const maxSlots = def.slot === 'normal' ? b.normalSlotsMax : b.specialSlotsMax;
            const existing = getInstalledMod(b, opt.refId);
            if (!existing && list.length >= maxSlots) {
              pendingReplaceModId = opt.refId;
              render();
              return;
            }
            installWeaponMod(b, opt.refId);
            api.engine.playSfx('Reware');
            close();
            onDone();
          } else if (opt.kind === 'gold_pack') {
            const amt = opt.goldAmount ?? 60;
            run.gold += amt;
            run.stats.goldEarned += amt;
            api.engine.playSfx('GetCookie');
            close();
            onDone();
          }
        };

        for (const opt of options) {
          const card = document.createElement('div');
          card.className = 'rl-card showcase-card';

          if (opt.kind === 'relic') {
            const def = getRelicDef(opt.refId);
            if (!def) continue;
            const col = RARITY_COLORS[def.rarity];
            card.style.borderColor = col.border;
            card.innerHTML = `
              <div class="rl-card-top">
                <div class="rl-icon-well lg" style="border-color:${col.border};">${spriteImgTag('Cookie', def.cookieIcon ?? 3, 38)}</div>
                <div style="flex:1;min-width:0;">
                  <div class="rl-card-title" style="color:${col.text};font-size:16px;">${resolveLocalizedText(def.name, lang)}</div>
                  <span class="rl-tag" style="background:${col.bg};color:${col.text};border:1px solid ${col.border};margin-top:4px;">
                    ${lang === 'zh' ? `${col.labelZh} · 遗物核心` : `${col.labelEn} · RELIC`}
                  </span>
                </div>
              </div>
              <div class="rl-orange-bar"></div>
              <div class="rl-card-desc" style="font-size:13.5px;">${resolveLocalizedText(def.description, lang)}</div>
              <div class="rl-card-cta">${lang === 'zh' ? '▶ 装配此遗物核心' : '▶ EQUIP RELIC'}</div>
            `;
          } else if (opt.kind === 'weapon_mod') {
            const def = getWeaponModDef(opt.refId);
            if (!def) continue;
            const col = RARITY_COLORS[def.rarity];
            const existing = getInstalledMod(b, def.id);
            const slotLabel =
              def.slot === 'normal'
                ? lang === 'zh' ? '主炮模组' : 'Normal Mod'
                : lang === 'zh' ? '特武模组' : 'Special Mod';
            card.style.borderColor = col.border;
            card.innerHTML = `
              <div class="rl-card-top">
                <div class="rl-icon-well lg" style="border-color:${col.border};">${spriteImgTag('Cookie', WEAPON_MOD_COOKIE_ICON[def.id] ?? 2, 38)}</div>
                <div style="flex:1;min-width:0;">
                  <div class="rl-card-title" style="color:${col.text};font-size:16px;">
                    ${resolveLocalizedText(def.name, lang)}${existing ? ' → +' : ''}
                  </div>
                  <span class="rl-tag" style="background:rgba(250,204,21,0.16);color:#fde047;border:1px solid rgba(250,204,21,0.45);margin-top:4px;">${slotLabel}</span>
                </div>
              </div>
              <div class="rl-orange-bar"></div>
              <div class="rl-card-desc" style="font-size:13.5px;">${resolveLocalizedText(existing ? def.descLv2 : def.descLv1, lang)}</div>
              <div class="rl-card-meta" style="margin-top:4px;border-top:none;padding-top:0;color:#94a3b8;">
                ${existing
                  ? lang === 'zh' ? '★ 已有此模组：直接锻造升级为 (+)' : '★ Owned: Forges directly to (+)'
                  : `${lang === 'zh' ? '槽位占用' : 'Slots'}: ${def.slot === 'normal' ? `${b.normalMods.length}/${b.normalSlotsMax}` : `${b.specialMods.length}/${b.specialSlotsMax}`}`}
              </div>
              <div class="rl-card-cta">${lang === 'zh' ? '▶ 安装此武器模组' : '▶ INSTALL MOD'}</div>
            `;
          } else {
            card.innerHTML = `
              <div class="rl-card-top">
                <div class="rl-icon-well lg">${spriteImgTag('Cookie', CookieType.Score2000, 38)}</div>
                <div class="rl-card-title" style="color:#fde047;font-size:17px;">+${opt.goldAmount ?? 60}G</div>
              </div>
              <div class="rl-orange-bar"></div>
              <div class="rl-card-desc" style="font-size:13.5px;">${lang === 'zh' ? '直接领取一箱战地废铁军费，可在黑市自由采购。' : 'Claim a crate of Scrap Gold for Black Market shopping.'}</div>
              <div class="rl-card-cta">${lang === 'zh' ? '▶ 领取废铁军费' : '▶ CLAIM GOLD'}</div>
            `;
          }

          card.addEventListener('click', () => applyChoice(opt));
          grid.appendChild(card);
        }

        hydrateNativeSpriteIcons(root);

        root.querySelector('#rl-draft-reroll')?.addEventListener('click', () => {
          if (run.draftRerollsLeft <= 0) return;
          api.engine.playSfx('Select');
          run.draftRerollsLeft -= 1;
          run.activeDraft = generateDraftOptions(run, run.draftIsBoss, run.battleNodeType === 'elite', api.engine.rng);
          render();
        });

        root.querySelector('#rl-draft-skip')?.addEventListener('click', () => {
          api.engine.playSfx('Select');
          run.gold += 35;
          run.stats.goldEarned += 35;
          close();
          onDone();
        });
      };

      render();
    },
    { pauseGame: true, fullscreen: true }
  );
}

/** Full-Screen Native Art Repair Depot (Repair Hull / Forge Weapon Mod+ / Fortify Base) */
export function openDepotOverlay(
  api: ModApi,
  run: RunState,
  onDone: () => void
): void {
  ensureRoguelikeStyles();
  const lang = api.getLang();
  let mode: 'menu' | 'forge' = 'menu';

  api.ui.openOverlay(
    'repair_depot',
    (root, close) => {
      const render = () => {
        const b = run.players['1'];
        const healPct = run.protocol >= 8 ? 0.3 : 0.4;
        const healAmt = Math.max(2, Math.round(b.maxArmor * healPct));
        const upgradable = [
          ...b.normalMods.map((m, idx) => ({ slot: 'normal' as const, idx, m })),
          ...b.specialMods.map((m, idx) => ({ slot: 'special' as const, idx, m })),
        ].filter((x) => !x.m.upgraded);

        if (mode === 'forge') {
          root.innerHTML = `
            <div class="rl-screen rl-bg-depot">
              <div class="rl-hero">
                <div class="rl-eyebrow">${lang === 'zh' ? '战地修理厂 · 武器锻炉' : 'FIELD REPAIR DEPOT · FORGE'}</div>
                <h1 class="rl-hero-title">${lang === 'zh' ? '选择要锻造升级 (+) 的模组' : 'SELECT MOD TO FORGE (+)'}</h1>
              </div>
              <div class="rl-stage-main">
                <div class="rl-gold-frame" style="flex:1;min-height:0;">
                  <div class="rl-section-head">
                    <span class="rl-lavender-title">${lang === 'zh' ? '可升级武器模组' : 'ELIGIBLE WEAPON MODS'}</span>
                  </div>
                  <div class="rl-scroll" style="display:flex;flex-direction:column;justify-content:center;">
                    <div class="rl-grid-2" id="rl-forge-grid"></div>
                  </div>
                </div>
              </div>
              <div class="rl-console-bar">
                ${buildConsoleStatusHtml(run, lang)}
                <button class="rl-btn" id="rl-forge-back">${lang === 'zh' ? '← 返回整备' : '← Back'}</button>
              </div>
            </div>
          `;
          const grid = root.querySelector('#rl-forge-grid') as HTMLElement;
          for (const item of upgradable) {
            const def = getWeaponModDef(item.m.id);
            if (!def) continue;
            const card = document.createElement('div');
            card.className = 'rl-card showcase-card';
            card.style.minHeight = '210px';
            card.innerHTML = `
              <div class="rl-card-top">
                <div class="rl-icon-well lg">${spriteImgTag('Cookie', WEAPON_MOD_COOKIE_ICON[def.id] ?? 2, 36)}</div>
                <div class="rl-card-title" style="color:#fde047;font-size:16px;">${resolveLocalizedText(def.name, lang)} → +</div>
              </div>
              <div class="rl-orange-bar"></div>
              <div class="rl-card-desc" style="font-size:13.5px;">${resolveLocalizedText(def.descLv2, lang)}</div>
              <div class="rl-card-cta">${lang === 'zh' ? '▶ 立即锻造强化' : '▶ FORGE NOW'}</div>
            `;
            card.addEventListener('click', () => {
              upgradeWeaponMod(b, item.slot, item.idx);
              api.engine.playSfx('Reware');
              close();
              onDone();
            });
            grid.appendChild(card);
          }
          hydrateNativeSpriteIcons(root);
          root.querySelector('#rl-forge-back')?.addEventListener('click', () => {
            mode = 'menu';
            render();
          });
          return;
        }

        root.innerHTML = `
          <div class="rl-screen rl-bg-depot">
            <div class="rl-hero">
              <div class="rl-eyebrow">${lang === 'zh' ? `第 ${run.act} 战区 · 休整据点` : `ACT ${run.act} · FIELD OUTPOST`}</div>
              <h1 class="rl-hero-title">${lang === 'zh' ? '战地修理厂' : 'FIELD REPAIR DEPOT'}</h1>
            </div>
            <div class="rl-stage-main">
              <div class="rl-gold-frame" style="flex:1;min-height:0;">
                <div class="rl-section-head">
                  <span class="rl-jade-title">${lang === 'zh' ? '选择 1 项战前整备操作' : 'CHOOSE 1 TACTICAL ACTION'}</span>
                  <span class="rl-head-badge" style="color:#86efac;">${lang === 'zh' ? `当前装甲 ${b.armor}/${b.maxArmor} · 基地 ${run.flagHp}/${run.flagMaxHp}` : `HP ${b.armor}/${b.maxArmor} · BASE ${run.flagHp}/${run.flagMaxHp}`}</span>
                </div>
                <div class="rl-scroll" style="display:flex;flex-direction:column;justify-content:center;">
                  <div class="rl-grid-3">
                    <div class="rl-card showcase-card" id="rl-depot-heal" style="border-color:#4ade80;">
                      <div class="rl-card-top">
                        <div class="rl-icon-well lg" style="border-color:#4ade80;">${spriteImgTag('Cookie', CookieType.ArmorUp, 38)}</div>
                        <div>
                          <div class="rl-card-title" style="color:#4ade80;font-size:16.5px;">${lang === 'zh' ? '抢修车体' : 'Repair Hull'}</div>
                          <span class="rl-tag" style="background:rgba(74,222,128,0.16);color:#86efac;margin-top:4px;">+${healAmt} ${lang === 'zh' ? '装甲' : 'HP'}</span>
                        </div>
                      </div>
                      <div class="rl-orange-bar"></div>
                      <div class="rl-card-desc" style="font-size:13.5px;">${lang === 'zh' ? `恢复 ${healAmt} 点装甲（${Math.round(healPct * 100)}% 上限）并全面补给特武弹药。` : `Restore +${healAmt} Armor (${Math.round(healPct * 100)}% max) & top up Special ammo.`}</div>
                      <div class="rl-card-cta" style="color:#86efac;border-color:rgba(74,222,128,0.45);background:rgba(74,222,128,0.12);">${lang === 'zh' ? '▶ 执行车体抢修' : '▶ REPAIR HULL'}</div>
                    </div>

                    <div class="rl-card showcase-card${upgradable.length === 0 ? ' locked-readable' : ''}" id="rl-depot-forge" style="border-color:#fde047;">
                      <div class="rl-card-top">
                        <div class="rl-icon-well lg" style="border-color:#fde047;">${spriteImgTag('Cookie', CookieType.LevelUp, 38)}</div>
                        <div>
                          <div class="rl-card-title" style="color:#fde047;font-size:16.5px;">${lang === 'zh' ? '锻造模组 (+)' : 'Forge Mod (+)'}</div>
                          <span class="rl-tag" style="background:rgba(250,204,21,0.16);color:#fde047;margin-top:4px;">${lang === 'zh' ? `可升级 ${upgradable.length} 个` : `${upgradable.length} ELIGIBLE`}</span>
                        </div>
                      </div>
                      <div class="rl-orange-bar"></div>
                      <div class="rl-card-desc" style="font-size:13.5px;">${lang === 'zh' ? `将 1 个已安装的武器模组升级至强力锻造形态 (+)，大幅提升词条数值。` : `Upgrade 1 installed Weapon Mod to its Forged+ form for major scaling.`}</div>
                      <div class="rl-card-cta">${upgradable.length > 0 ? (lang === 'zh' ? '▶ 进入武器锻炉' : '▶ OPEN FORGE') : (lang === 'zh' ? '无可升级模组' : 'NO ELIGIBLE MODS')}</div>
                    </div>

                    <div class="rl-card showcase-card" id="rl-depot-base" style="border-color:#38bdf8;">
                      <div class="rl-card-top">
                        <div class="rl-icon-well lg" style="border-color:#38bdf8;">${spriteImgTag('Flag', 0, 38)}</div>
                        <div>
                          <div class="rl-card-title" style="color:#38bdf8;font-size:16.5px;">${lang === 'zh' ? '加固基地' : 'Fortify Base'}</div>
                          <span class="rl-tag" style="background:rgba(56,189,248,0.16);color:#7dd3fc;margin-top:4px;">${lang === 'zh' ? '上限+2 / 修+4' : 'MAX+2 / +4'}</span>
                        </div>
                      </div>
                      <div class="rl-orange-bar"></div>
                      <div class="rl-card-desc" style="font-size:13.5px;">${lang === 'zh' ? '基地耐久上限永久 +2，并立即修复 4 点基地耐久，稳固后方防线。' : 'Base Flag Max HP +2 and repair +4 Base HP immediately.'}</div>
                      <div class="rl-card-cta" style="color:#7dd3fc;border-color:rgba(56,189,248,0.45);background:rgba(56,189,248,0.12);">${lang === 'zh' ? '▶ 执行基地加固' : '▶ FORTIFY BASE'}</div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
            <div class="rl-console-bar">
              ${buildConsoleStatusHtml(run, lang)}
            </div>
          </div>
        `;

        hydrateNativeSpriteIcons(root);

        root.querySelector('#rl-depot-heal')?.addEventListener('click', () => {
          b.armor = Math.min(b.maxArmor, b.armor + healAmt);
          if (api.engine.twoPlayerMode) {
            const b2 = run.players['2'];
            b2.armor = Math.min(b2.maxArmor, b2.armor + Math.max(2, Math.round(b2.maxArmor * healPct)));
          }
          api.engine.playSfx('UpRest');
          close();
          onDone();
        });
        if (upgradable.length > 0) {
          root.querySelector('#rl-depot-forge')?.addEventListener('click', () => {
            api.engine.playSfx('Select');
            mode = 'forge';
            render();
          });
        }
        root.querySelector('#rl-depot-base')?.addEventListener('click', () => {
          run.flagMaxHp += 2;
          run.flagHp = Math.min(run.flagMaxHp, run.flagHp + 4);
          api.engine.playSfx('Reware');
          close();
          onDone();
        });
      };

      render();
    },
    { pauseGame: true, fullscreen: true }
  );
}

/** Full-Screen Native Art Black Market Shop Overlay */
export function openShopOverlay(
  api: ModApi,
  run: RunState,
  onDone: () => void
): void {
  ensureRoguelikeStyles();
  const lang = api.getLang();
  let showRemove = false;
  let pendingBuyMod: { itemIdx: number; modId: string; price: number } | null = null;
  let activeBuyer: 1 | 2 = 1;

  api.ui.openOverlay(
    'black_market',
    (root, close) => {
      const render = () => {
        const b = run.players[activeBuyer === 2 ? '2' : '1'];
        const stock = run.activeShop ?? [];
        const removeCost = 40;

        if (pendingBuyMod) {
          const def = getWeaponModDef(pendingBuyMod.modId)!;
          const list = def.slot === 'normal' ? b.normalMods : b.specialMods;
          root.innerHTML = `
            <div class="rl-screen rl-bg-hiscore">
              <div class="rl-hero">
                <div class="rl-eyebrow">${lang === 'zh' ? '战地黑市 · 槽位替换' : 'BLACK MARKET · SLOT REPLACE'}</div>
                <h1 class="rl-hero-title">${lang === 'zh' ? '选择替换旧模组' : 'SELECT MOD TO REPLACE'}</h1>
              </div>
              <div class="rl-stage-main">
                <div class="rl-gold-frame" style="flex:1;min-height:0;">
                  <div class="rl-section-head">
                    <span class="rl-lavender-title">${resolveLocalizedText(def.name, lang)} (${pendingBuyMod.price}G)</span>
                  </div>
                  <div class="rl-scroll" style="display:flex;flex-direction:column;justify-content:center;">
                    <div class="rl-grid-3" id="rl-shop-rep-grid"></div>
                  </div>
                </div>
              </div>
              <div class="rl-console-bar">
                ${buildConsoleStatusHtml(run, lang)}
                <button class="rl-btn" id="rl-shop-rep-back">${lang === 'zh' ? '取消购买' : 'Cancel'}</button>
              </div>
            </div>
          `;
          const grid = root.querySelector('#rl-shop-rep-grid') as HTMLElement;
          list.forEach((inst, idx) => {
            const oldDef = getWeaponModDef(inst.id);
            if (!oldDef) return;
            const card = document.createElement('div');
            card.className = 'rl-card showcase-card';
            card.innerHTML = `
              <div class="rl-card-top">
                <div class="rl-icon-well lg">${spriteImgTag('Cookie', WEAPON_MOD_COOKIE_ICON[oldDef.id] ?? 2, 36)}</div>
                <div class="rl-card-title">${resolveLocalizedText(oldDef.name, lang)}${inst.upgraded ? ' +' : ''}</div>
              </div>
              <div class="rl-orange-bar"></div>
              <div class="rl-card-desc">${resolveLocalizedText(inst.upgraded ? oldDef.descLv2 : oldDef.descLv1, lang)}</div>
              <div class="rl-card-cta" style="color:#fca5a5;">${lang === 'zh' ? '▶ 点击替换并购买' : '▶ REPLACE & BUY'}</div>
            `;
            card.addEventListener('click', () => {
              const target = stock[pendingBuyMod!.itemIdx];
              if (target && !target.sold && run.gold >= pendingBuyMod!.price) {
                installWeaponMod(b, pendingBuyMod!.modId, idx);
                run.gold -= pendingBuyMod!.price;
                target.sold = true;
                api.engine.playSfx('GetCookie');
              }
              pendingBuyMod = null;
              render();
            });
            grid.appendChild(card);
          });
          hydrateNativeSpriteIcons(root);
          root.querySelector('#rl-shop-rep-back')?.addEventListener('click', () => {
            pendingBuyMod = null;
            render();
          });
          return;
        }

        if (showRemove) {
          const allMods = [
            ...b.normalMods.map((m, idx) => ({ slot: 'normal' as const, idx, m })),
            ...b.specialMods.map((m, idx) => ({ slot: 'special' as const, idx, m })),
          ];
          root.innerHTML = `
            <div class="rl-screen rl-bg-hiscore">
              <div class="rl-hero">
                <div class="rl-eyebrow">${lang === 'zh' ? '战地黑市 · 拆解服务' : 'BLACK MARKET · DISMANTLE'}</div>
                <h1 class="rl-hero-title">${lang === 'zh' ? `拆卸模组 (${removeCost}G)` : `REMOVE MOD (${removeCost}G)`}</h1>
              </div>
              <div class="rl-stage-main">
                <div class="rl-gold-frame" style="flex:1;min-height:0;">
                  <div class="rl-section-head">
                    <span class="rl-lavender-title">${lang === 'zh' ? '选择要卸载的武器模组' : 'SELECT MOD TO UNINSTALL'}</span>
                  </div>
                  <div class="rl-scroll"><div class="rl-grid-3" id="rl-rem-grid"></div></div>
                </div>
              </div>
              <div class="rl-console-bar">
                ${buildConsoleStatusHtml(run, lang)}
                <button class="rl-btn" id="rl-rem-back">${lang === 'zh' ? '← 返回黑市' : '← Back'}</button>
              </div>
            </div>
          `;
          const grid = root.querySelector('#rl-rem-grid') as HTMLElement;
          for (const item of allMods) {
            const def = getWeaponModDef(item.m.id);
            if (!def) continue;
            const card = document.createElement('div');
            card.className = 'rl-card';
            card.innerHTML = `
              <div class="rl-card-top">
                <div class="rl-icon-well">${spriteImgTag('Cookie', WEAPON_MOD_COOKIE_ICON[def.id] ?? 2, 30)}</div>
                <div class="rl-card-title">${resolveLocalizedText(def.name, lang)}${item.m.upgraded ? ' +' : ''}</div>
              </div>
              <div class="rl-card-meta" style="color:#f87171">${lang === 'zh' ? `花费 ${removeCost}G 拆卸腾出槽位` : `Pay ${removeCost}G to uninstall`}</div>
            `;
            card.addEventListener('click', () => {
              if (run.gold < removeCost) return;
              run.gold -= removeCost;
              removeWeaponMod(b, item.slot, item.idx);
              api.engine.playSfx('Select');
              showRemove = false;
              render();
            });
            grid.appendChild(card);
          }
          hydrateNativeSpriteIcons(root);
          root.querySelector('#rl-rem-back')?.addEventListener('click', () => {
            showRemove = false;
            render();
          });
          return;
        }

        root.innerHTML = `
          <div class="rl-screen rl-bg-hiscore">
            <div class="rl-hero">
              <div class="rl-eyebrow">${lang === 'zh' ? `第 ${run.act} 战区 · 地下军火交易` : `ACT ${run.act} · UNDERGROUND ARMORY`}</div>
              <h1 class="rl-hero-title">${lang === 'zh' ? '战地黑市' : 'BLACK MARKET'}</h1>
            </div>
            <div class="rl-stage-main">
              <div class="rl-gold-frame" style="flex:1;min-height:0;">
                <div class="rl-section-head">
                  <span class="rl-lavender-title">${lang === 'zh' ? '军火货架 · 点击直接采购' : 'ARMORY STOCK · CLICK TO BUY'}</span>
                  ${api.engine.twoPlayerMode
                    ? `<div class="rl-tabs">
                        <button class="rl-tab${activeBuyer === 1 ? ' active' : ''}" id="rl-shop-p1">P1</button>
                        <button class="rl-tab${activeBuyer === 2 ? ' active' : ''}" id="rl-shop-p2">P2</button>
                      </div>`
                    : `<span class="rl-head-badge"><span class="rl-gold-coin"></span> <span>${run.gold}G</span></span>`}
                </div>
                <div class="rl-scroll"><div class="rl-grid-3" id="rl-shop-grid"></div></div>
              </div>
            </div>
            <div class="rl-console-bar">
              ${buildConsoleStatusHtml(run, lang)}
              <div style="display:flex;gap:7px;flex-shrink:0;">
                <button class="rl-btn" id="rl-shop-reroll" ${run.gold < run.shopRerollCost ? 'disabled' : ''}>
                  ${lang === 'zh' ? `刷新货架 (${run.shopRerollCost}G)` : `Reroll (${run.shopRerollCost}G)`}
                </button>
                <button class="rl-btn" id="rl-shop-remove" ${run.gold < removeCost || (b.normalMods.length + b.specialMods.length === 0) ? 'disabled' : ''}>
                  ${lang === 'zh' ? `拆模组 (${removeCost}G)` : `Remove (${removeCost}G)`}
                </button>
                <button class="rl-btn rl-btn-gold" id="rl-shop-leave">${lang === 'zh' ? '离开黑市 →' : 'LEAVE →'}</button>
              </div>
            </div>
          </div>
        `;

        root.querySelector('#rl-shop-p1')?.addEventListener('click', () => {
          activeBuyer = 1;
          render();
        });
        root.querySelector('#rl-shop-p2')?.addEventListener('click', () => {
          activeBuyer = 2;
          render();
        });

        const grid = root.querySelector('#rl-shop-grid') as HTMLElement;
        stock.forEach((item, itemIdx) => {
          const canAfford = !item.sold && run.gold >= item.price;
          const isRepairBanner = item.kind === 'repair' && stock.length === 7;
          const card = document.createElement('div');
          card.className = `rl-card${isRepairBanner ? ' rl-shop-banner' : ''}${item.sold || !canAfford ? ' disabled' : ''}`;

          let title = '';
          let desc = '';
          let tag = '';
          let iconHtml = spriteImgTag('Cookie', CookieType.Score1000, 32);

          if (item.kind === 'relic') {
            const def = getRelicDef(item.refId);
            if (!def) return;
            title = resolveLocalizedText(def.name, lang);
            desc = resolveLocalizedText(def.description, lang);
            tag = lang === 'zh' ? `${RARITY_COLORS[def.rarity].labelZh} · 遗物` : `${RARITY_COLORS[def.rarity].labelEn} · RELIC`;
            iconHtml = spriteImgTag('Cookie', def.cookieIcon ?? 3, 32);
            card.style.borderColor = RARITY_COLORS[def.rarity].border;
          } else if (item.kind === 'weapon_mod') {
            const def = getWeaponModDef(item.refId);
            if (!def) return;
            title = resolveLocalizedText(def.name, lang);
            desc = resolveLocalizedText(def.descLv1, lang);
            tag = def.slot === 'normal' ? (lang === 'zh' ? '主炮模组' : 'NORMAL MOD') : (lang === 'zh' ? '特武模组' : 'SPECIAL MOD');
            iconHtml = spriteImgTag('Cookie', WEAPON_MOD_COOKIE_ICON[def.id] ?? 2, 32);
            card.style.borderColor = RARITY_COLORS[def.rarity].border;
          } else if (item.kind === 'flag_module') {
            const fm = FLAG_MODULE_MAP[item.refId];
            if (!fm) return;
            title = resolveLocalizedText(fm.name, lang);
            desc = resolveLocalizedText(fm.description, lang);
            tag = lang === 'zh' ? '基地防御模块' : 'BASE MODULE';
            iconHtml = spriteImgTag('Flag', 0, 32);
            card.style.borderColor = '#fde047';
          } else if (item.kind === 'weapon_switch' && item.weaponType !== undefined) {
            title = `${lang === 'zh' ? '换装：' : 'Refit: '}${getLocalizedWeaponName(item.weaponType, lang)}`;
            desc = lang === 'zh' ? '切换主力特殊武器并补给 1.5x 弹药。' : 'Switch active Special Weapon with 1.5x ammo.';
            tag = lang === 'zh' ? '特武改装' : 'WEAPON REFIT';
            iconHtml = spriteImgTag('Cookie', WEAPON_COOKIE_ICON[item.weaponType] ?? CookieType.Caisson, 32);
          } else {
            title = lang === 'zh' ? '战地急救维修包' : 'Field Repair Kit';
            desc = lang === 'zh' ? '立即回复 4 点战车装甲与 2 点基地耐久。' : 'Repair +4 Armor and +2 Base Flag HP immediately.';
            tag = lang === 'zh' ? '战地维修服务' : 'REPAIR SERVICE';
            iconHtml = spriteImgTag('Cookie', CookieType.ArmorUp, 32);
            card.style.borderColor = '#4ade80';
          }

          if (isRepairBanner) {
            card.innerHTML = `
              <div style="display:flex;align-items:center;gap:12px;flex:1;min-width:0;">
                <div class="rl-icon-well" style="border-color:#4ade80;">${iconHtml}</div>
                <div style="min-width:0;">
                  <div class="rl-card-title" style="color:#86efac;">${title} <span class="rl-tag" style="background:rgba(74,222,128,0.16);color:#86efac;margin-left:6px;">${tag}</span></div>
                  <div class="rl-card-desc">${desc}</div>
                </div>
              </div>
              <div class="rl-head-badge" style="font-size:14px;padding:6px 14px;flex-shrink:0;">
                ${item.sold ? (lang === 'zh' ? '已售罄' : 'SOLD') : `${item.price}G`}
              </div>
            `;
          } else {
            card.innerHTML = `
              <div class="rl-card-top">
                <div class="rl-icon-well">${iconHtml}</div>
                <div style="flex:1;min-width:0;">
                  <div class="rl-card-title">${title}</div>
                  <span class="rl-tag" style="background:rgba(250,204,21,0.18);color:#fde047;margin-top:3px;">
                    ${item.sold ? (lang === 'zh' ? '已售罄' : 'SOLD') : `${item.price}G`}
                  </span>
                </div>
              </div>
              <div class="rl-card-desc">${desc}</div>
              <div class="rl-card-meta">${tag}</div>
            `;
          }

          if (canAfford) {
            card.addEventListener('click', () => {
              if (item.kind === 'weapon_mod') {
                const def = getWeaponModDef(item.refId);
                if (!def) return;
                const list = def.slot === 'normal' ? b.normalMods : b.specialMods;
                const maxSlots = def.slot === 'normal' ? b.normalSlotsMax : b.specialSlotsMax;
                const existing = getInstalledMod(b, item.refId);
                if (!existing && list.length >= maxSlots) {
                  pendingBuyMod = { itemIdx, modId: item.refId, price: item.price };
                  render();
                  return;
                }
                const res = installWeaponMod(b, item.refId);
                if (!res.ok) return;
              } else if (item.kind === 'relic') {
                grantRelicToBuild(b, item.refId, true, run);
              } else if (item.kind === 'flag_module') {
                if (!run.flagModules.includes(item.refId)) run.flagModules.push(item.refId);
                if (item.refId === 'flag_reinforced_core') {
                  run.flagMaxHp += 4;
                  run.flagHp = run.flagMaxHp;
                }
              } else if (item.kind === 'weapon_switch' && item.weaponType !== undefined) {
                switchSpecialWeapon(b, item.weaponType);
              } else if (item.kind === 'repair') {
                b.armor = Math.min(b.maxArmor, b.armor + 4);
                run.flagHp = Math.min(run.flagMaxHp, run.flagHp + 2);
              }
              run.gold -= item.price;
              item.sold = true;
              api.engine.playSfx('GetCookie');
              render();
            });
          }
          grid.appendChild(card);
        });

        hydrateNativeSpriteIcons(root);

        root.querySelector('#rl-shop-reroll')?.addEventListener('click', () => {
          if (run.gold < run.shopRerollCost) return;
          run.gold -= run.shopRerollCost;
          run.shopRerollCost += 15;
          run.activeShop = generateShopStock(run, api.engine.rng);
          api.engine.playSfx('Select');
          render();
        });
        root.querySelector('#rl-shop-remove')?.addEventListener('click', () => {
          api.engine.playSfx('Select');
          showRemove = true;
          render();
        });
        root.querySelector('#rl-shop-leave')?.addEventListener('click', () => {
          api.engine.playSfx('Select');
          close();
          onDone();
        });
      };

      render();
    },
    { pauseGame: true, fullscreen: true }
  );
}

/** Full-Screen Native Art Field Event Narrative Overlay */
export function openEventOverlay(
  api: ModApi,
  run: RunState,
  eventId: string,
  onDone: () => void
): void {
  ensureRoguelikeStyles();
  const lang = api.getLang();
  const ev = FIELD_EVENT_MAP[eventId];
  if (!ev) {
    onDone();
    return;
  }

  let outcomeText: string | null = null;

  api.ui.openOverlay(
    'field_event',
    (root, close) => {
      const render = () => {
        root.innerHTML = `
          <div class="rl-screen rl-bg-act2">
            <div class="rl-hero">
              <div class="rl-eyebrow">${lang === 'zh' ? `第 ${run.act} 战区 · 未知遭遇` : `ACT ${run.act} · FIELD ENCOUNTER`}</div>
              <h1 class="rl-hero-title">${resolveLocalizedText(ev.title, lang)}</h1>
            </div>
            <div class="rl-stage-main">
              <div class="rl-gold-frame" style="flex:1;min-height:0;">
                <div class="rl-section-head">
                  <span class="rl-lavender-title">${lang === 'zh' ? '战场情报档案' : 'TACTICAL INTELLIGENCE'}</span>
                  <span class="rl-head-badge" style="color:${ev.accentColor};border-color:${ev.accentColor}66;">${lang === 'zh' ? '决策节点' : 'DECISION'}</span>
                </div>
                <div class="rl-scroll" style="display:flex;flex-direction:column;justify-content:center;padding:18px 24px;">
                  <div class="rl-event-dossier" style="border-left-color:${ev.accentColor};">${resolveLocalizedText(ev.body, lang)}</div>
                  <div id="rl-event-area"></div>
                </div>
              </div>
            </div>
            <div class="rl-console-bar">
              ${buildConsoleStatusHtml(run, lang)}
            </div>
          </div>
        `;

        const area = root.querySelector('#rl-event-area') as HTMLElement;
        if (outcomeText !== null) {
          area.innerHTML = `
            <div style="padding:14px 16px;border-radius:8px;background:rgba(34,197,94,0.16);border:1.5px solid #4ade80;color:#dcfce7;font-size:15px;font-weight:700;margin-bottom:16px;">
              ★ ${outcomeText}
            </div>
            <button class="rl-btn rl-btn-gold" id="rl-ev-continue">${lang === 'zh' ? '继续推进 → 路线图' : 'CONTINUE → SECTOR MAP'}</button>
          `;
          area.querySelector('#rl-ev-continue')?.addEventListener('click', () => {
            api.engine.playSfx('Select');
            close();
            onDone();
          });
          hydrateNativeSpriteIcons(root);
          return;
        }

        const list = document.createElement('div');
        list.className = 'rl-choice-list';
        for (const ch of ev.choices) {
          const card = document.createElement('div');
          card.className = 'rl-card';
          card.style.padding = '13px 16px';
          card.innerHTML = `
            <div class="rl-card-title" style="color:#fde047;font-size:15px;">▶ ${resolveLocalizedText(ch.label, lang)}</div>
            <div class="rl-card-desc" style="font-size:13.5px;">${resolveLocalizedText(ch.hint, lang)}</div>
          `;
          card.addEventListener('click', () => {
            api.engine.playSfx('Reware');
            const res = resolveFieldEventChoice(run, ev.id, ch.id, api.engine.rng);
            outcomeText = lang === 'zh' ? res.zh : res.en;
            render();
          });
          list.appendChild(card);
        }
        area.appendChild(list);
        hydrateNativeSpriteIcons(root);
      };

      render();
    },
    { pauseGame: true, fullscreen: true }
  );
}

/** Full-Screen StageScore-Style Victory / Defeat Run Summary */
export function openRunSummaryOverlay(
  api: ModApi,
  run: RunState,
  won: boolean,
  onEndless?: () => void,
  onReturnTitle?: () => void
): void {
  ensureRoguelikeStyles();
  const lang = api.getLang();

  let newUnlocks: string[] = [];
  let earnedPoints = 0;
  if (!run.metaRecorded) {
    run.metaRecorded = true;
    const res = recordRunCompletion(run, won);
    newUnlocks = res.newUnlocks;
    earnedPoints = res.earnedPoints;
  } else {
    earnedPoints = Math.max(
      10,
      run.stats.floorsCleared * 10 + run.stats.elitesKilled * 20 + run.stats.bossesKilled * 60 + (won ? 150 : 0)
    );
  }

  api.ui.openOverlay(
    'run_summary',
    (root, close) => {
      const p1 = run.players['1'];
      const chassis = getChassisDef(p1.chassisId);
      const modsHtml = [...p1.normalMods, ...p1.specialMods]
        .map((m) => {
          const def = getWeaponModDef(m.id);
          if (!def) return '';
          return `<span class="rl-relic-tile" style="border-color:${RARITY_COLORS[def.rarity].border};">
            ${spriteImgTag('Cookie', WEAPON_MOD_COOKIE_ICON[def.id] ?? 2, 22)}
            <span style="font-size:12.5px;font-weight:700;color:${m.upgraded ? '#fde047' : '#f1f5f9'};">${resolveLocalizedText(def.name, lang)}${m.upgraded ? '+' : ''}</span>
          </span>`;
        })
        .join('');

      const relicsHtml = Object.entries(p1.relics)
        .filter(([, s]) => s > 0)
        .map(([id, s]) => {
          const def = getRelicDef(id);
          if (!def) return '';
          return `<span class="rl-relic-tile" style="border-color:${RARITY_COLORS[def.rarity].border};">
            ${spriteImgTag('Cookie', def.cookieIcon ?? 3, 22)}
            <span style="font-size:12.5px;font-weight:700;color:${RARITY_COLORS[def.rarity].text};">${resolveLocalizedText(def.name, lang)}${s > 1 ? ` ×${s}` : ''}</span>
          </span>`;
        })
        .join('');

      const unlockHtml =
        newUnlocks.length > 0
          ? `<div style="margin-top:12px;padding:10px 14px;border-radius:8px;background:rgba(250,204,21,0.18);border:1.5px solid #fde047;color:#fef08a;font-size:13.5px;font-weight:700;">
               ★ ${lang === 'zh' ? '黑匣子新解锁：' : 'NEW BLACK-BOX UNLOCKS: '}${newUnlocks.join(', ')}
             </div>`
          : '';

      root.innerHTML = `
        <div class="rl-screen ${won ? 'rl-bg-win' : 'rl-bg-lose'}">
          <div class="rl-hero">
            <div class="rl-eyebrow">${lang === 'zh' ? `铁血轮回 · 协议 P${run.protocol}` : `IRON PROTOCOL · P${run.protocol}`}</div>
            <div class="rl-hero-title-wrap">
              ${spriteImgTag('Flag', won ? 0 : 1, 30)}
              <h1 class="rl-hero-title${won ? '' : ' danger'}">
                ${won
                  ? lang === 'zh' ? '战役胜利 · 铁血凯旋' : 'MISSION COMPLETE'
                  : lang === 'zh' ? '战车损毁 · 战役终结' : 'MISSION FAILED'}
              </h1>
            </div>
          </div>
          <div class="rl-stage-main">
            <div class="rl-gold-frame" style="flex:1;min-height:0;">
              <div class="rl-section-head">
                <span class="rl-lavender-title">${lang === 'zh' ? '最终战斗成绩单' : 'FINAL BATTLE REPORT'}</span>
                <span class="rl-jade-title">+${earnedPoints} ${lang === 'zh' ? '黑匣子积分' : 'PTS'}</span>
              </div>
              <div class="rl-scroll">
                <div class="rl-grid-2" style="margin-bottom:12px;">
                  <div class="rl-card static-card">
                    <div class="rl-card-title" style="color:#fde047">${lang === 'zh' ? '战绩统计' : 'Combat Statistics'}</div>
                    <div class="rl-orange-bar" style="margin:3px 0;"></div>
                    <div class="rl-tally-row"><span>${lang === 'zh' ? '抵达战区' : 'Act Reached'}</span><span class="rl-tally-val">Act ${run.act}</span></div>
                    <div class="rl-tally-row"><span>${lang === 'zh' ? '攻克节点' : 'Floors Cleared'}</span><span class="rl-tally-val">${run.stats.floorsCleared}</span></div>
                    <div class="rl-tally-row"><span>${lang === 'zh' ? '击毁敌军' : 'Enemies Destroyed'}</span><span class="rl-tally-val">${run.stats.kills}</span></div>
                    <div class="rl-tally-row"><span>${lang === 'zh' ? '精英 / 首领' : 'Elites / Bosses'}</span><span class="rl-tally-val">${run.stats.elitesKilled} / ${run.stats.bossesKilled}</span></div>
                  </div>
                  <div class="rl-card static-card">
                    <div class="rl-card-title" style="color:#7dd3fc">${lang === 'zh' ? '军火与战果' : 'Build & Salvage'}</div>
                    <div class="rl-orange-bar" style="margin:3px 0;"></div>
                    <div class="rl-tally-row"><span>${lang === 'zh' ? '累计废铁金币' : 'Total Gold'}</span><span class="rl-tally-val">${run.stats.goldEarned}G</span></div>
                    <div class="rl-tally-row"><span>${lang === 'zh' ? '造成总伤害' : 'Total Damage'}</span><span class="rl-tally-val">${run.stats.damageDealt}</span></div>
                    <div class="rl-tally-row"><span>${lang === 'zh' ? '收集遗物数' : 'Relics Held'}</span><span class="rl-tally-val">${Object.keys(p1.relics).length}</span></div>
                    <div class="rl-tally-row"><span>${lang === 'zh' ? '黑匣子积分' : 'Black-Box Salvage'}</span><span class="rl-tally-val" style="color:#86efac;">+${earnedPoints}</span></div>
                  </div>
                </div>

                <div class="rl-card static-card" style="border-color:rgba(250,204,21,0.5);">
                  <div style="display:flex;align-items:center;gap:10px;margin-bottom:4px;">
                    ${spriteImgTag('Tank', CHASSIS_TANK_SPRITE_COL[p1.chassisId] ?? 0, 32)}
                    <div>
                      <div class="rl-card-title" style="color:${chassis.accentColor};">
                        ${lang === 'zh' ? `终局战车档案 · ${resolveLocalizedText(chassis.name, lang)}` : `FINAL LOADOUT · ${resolveLocalizedText(chassis.name, lang)}`}
                      </div>
                      <div style="font-size:12.5px;color:#94a3b8;">
                        ${lang === 'zh' ? `装甲 ${p1.armor}/${p1.maxArmor} · 护盾 ${p1.shield}/${p1.maxShield} · 主力特武：${getLocalizedWeaponName(p1.specialWeapon, lang)}` : `HP ${p1.armor}/${p1.maxArmor} · SH ${p1.shield}/${p1.maxShield} · ${getLocalizedWeaponName(p1.specialWeapon, lang)}`}
                      </div>
                    </div>
                  </div>
                  <div class="rl-orange-bar" style="margin:4px 0;"></div>
                  <div style="font-size:12.5px;font-weight:700;color:#fde047;margin-bottom:5px;">${lang === 'zh' ? '已装武器模组' : 'Weapon Mods'}</div>
                  <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px;">${modsHtml || `<span style="color:#64748b;font-size:12.5px;">-</span>`}</div>
                  <div style="font-size:12.5px;font-weight:700;color:#7dd3fc;margin-bottom:5px;">${lang === 'zh' ? '已收集遗物与核心' : 'Relics & Cores'}</div>
                  <div style="display:flex;flex-wrap:wrap;gap:6px;">${relicsHtml || `<span style="color:#64748b;font-size:12.5px;">-</span>`}</div>
                </div>
                ${unlockHtml}
              </div>
            </div>
          </div>
          <div class="rl-console-bar">
            <button class="rl-btn" id="rl-sum-title">${lang === 'zh' ? '返回主菜单' : 'Return to Title'}</button>
            ${won && onEndless
              ? `<button class="rl-btn rl-btn-gold" id="rl-sum-endless">${lang === 'zh' ? '进入无尽深渊 (Act 4+) →' : 'ENTER ENDLESS ABYSS →'}</button>`
              : ''}
          </div>
        </div>
      `;

      hydrateNativeSpriteIcons(root);

      root.querySelector('#rl-sum-title')?.addEventListener('click', () => {
        api.engine.playSfx('Select');
        close();
        onReturnTitle?.();
      });
      root.querySelector('#rl-sum-endless')?.addEventListener('click', () => {
        api.engine.playSfx('SignIn');
        close();
        onEndless?.();
      });
    },
    { pauseGame: true, fullscreen: true }
  );
}
