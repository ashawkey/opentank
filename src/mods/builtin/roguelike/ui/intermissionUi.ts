import { CookieType } from '../../../../data/constants';
import { ModApi, resolveLocalizedText } from '../../../modHost';
import { getChassisDef } from '../content/chassis';
import { FIELD_EVENT_MAP } from '../content/events';
import { getRelicDef } from '../content/relics';
import { getMainGunDef } from '../content/weapons';
import {
  CHASSIS_TANK_SPRITE_COL,
  getLocalizedWeaponName,
} from '../render/visualRegistry';
import { canUpgradeWeapon, getWeaponLevel, hasRelic, maxAmmoFor, repairHull, upgradeWeapon } from '../state';
import {
  DRAFT_SKIP_GOLD,
  applyOffer,
  describeOffer,
  generateDraftOptions,
  generateShopStock,
  resolveFieldEventChoice,
  SHOP_PRICES,
} from '../systems/lootSystem';
import { recordRunCompletion } from '../systems/metaProgression';
import type { DraftOption, PlayerBuildState, RelicDef, RunState, ShopStockItem, WeaponSlot } from '../types';
import { buildConsoleStatusHtml, relicRowHtml } from './chassisAndMapUi';
import { RARITY_TONE, bmp, coin, glyph, pips, rarityLabel, sprite, weaponGlyphKey } from './pixelUi';
import { ensureRoguelikeStyles } from './styles';

/** Frameless glyph key (RlGlyphs.png) for any draft or shop offer */
function offerGlyphKey(build: PlayerBuildState, kind: DraftOption['kind'] | ShopStockItem['kind'], refId: string): string {
  switch (kind) {
    case 'relic':
      return refId;
    case 'upgrade':
      return refId === 'main' ? weaponGlyphKey(build.mainGun) : weaponGlyphKey(build.subWeapon);
    case 'main_swap':
      return `gun_${refId}`;
    case 'sub_swap':
      return weaponGlyphKey(Number(refId));
    case 'repair_hull':
      return 'repair_hull';
    case 'repair_base':
      return 'flag_auto_iron';
    default:
      return `cookie_${CookieType.Score2000}`;
  }
}

function offerIconHtml(build: PlayerBuildState, kind: DraftOption['kind'] | ShopStockItem['kind'], refId: string, scale: number): string {
  if (kind === 'repair_base') return sprite('Flag', 0, scale);
  return glyph(offerGlyphKey(build, kind, refId), scale);
}

type OfferTone = 'silver' | 'blue' | 'gold' | 'red' | 'jade';

function offerTone(kind: DraftOption['kind'] | ShopStockItem['kind'], rarity?: string): OfferTone {
  if (rarity) return RARITY_TONE[rarity as keyof typeof RARITY_TONE];
  if (kind === 'upgrade') return 'gold';
  if (kind === 'repair_hull' || kind === 'repair_base') return 'jade';
  return 'silver';
}

/**
 * Offer card body. `showcase` = large reward card (icon on top, centered), otherwise compact shop card.
 */
function offerCardHtml(
  build: PlayerBuildState,
  kind: DraftOption['kind'] | ShopStockItem['kind'],
  refId: string,
  lang: 'en' | 'zh',
  footer: string,
  goldAmount = 0,
  showcase = false
): { html: string; tone: OfferTone } {
  const d = describeOffer(build, kind, refId, lang, goldAmount);
  const tone = offerTone(kind, d.rarity);
  const tag = d.rarity ? `${rarityLabel(d.rarity, lang)} · ${d.tag}` : d.tag;
  const titleCls = tone === 'silver' ? '' : `c-${tone}`;
  const iconHtml = (scale: number) => offerIconHtml(build, kind, refId, scale);
  if (showcase) {
    return {
      tone,
      html: `
        <div style="display:flex;flex-direction:column;align-items:center;gap:4px;text-align:center;">
          <span class="rl-icon-well lg w-${tone}" style="width:56px;height:56px;">${iconHtml(2)}</span>
          <span class="rl-card-title ${titleCls}" style="font-size:13px;white-space:normal;">${d.title}</span>
          <span class="rl-tag g-${tone}" style="align-self:center;">${tag}</span>
        </div>
        <div class="rl-orange-bar"></div>
        <div class="rl-card-desc" style="text-align:center;font-size:11.5px;">${d.desc}</div>
        ${footer}
      `,
    };
  }
  return {
    tone,
    html: `
      <div class="rl-card-top">
        <span class="rl-icon-well w-${tone}">${iconHtml(1)}</span>
        <div class="rl-card-head">
          <span class="rl-card-title ${titleCls}">${d.title}</span>
          <span class="rl-tag g-${tone}">${tag}</span>
        </div>
      </div>
      <div class="rl-card-desc">${d.desc}</div>
      ${footer}
    `,
  };
}

/** Full-Screen Post-Battle 3-Choice Reward */
export function openDraftOverlay(
  api: ModApi,
  run: RunState,
  onDone: () => void,
  targetPlayerNum: 1 | 2 = 1
): void {
  ensureRoguelikeStyles();
  const lang = api.getLang();
  const pTag = api.engine.twoPlayerMode ? `[P${targetPlayerNum}] ` : '';

  api.ui.openOverlay(
    'reward_draft',
    (root, close) => {
      const render = () => {
        const b = run.players[targetPlayerNum === 2 ? '2' : '1'];
        const options = run.activeDraft ?? [];
        const zh = lang === 'zh';
        const perfectBadge = run.battlePerfect && !run.draftIsBoss
          ? `<span class="rl-head-badge">★ ${zh ? '完美战斗 · 保底稀有' : 'PERFECT · RARE GUARANTEED'}</span>`
          : '';

        root.innerHTML = `
          <div class="rl-screen ${run.draftIsBoss ? 'rl-bg-win' : 'rl-bg-win'}">
            <div class="rl-hero">
              <div class="rl-eyebrow"><span>${zh ? `第 ${run.act} 战区` : `ACT ${run.act}`}</span><span class="sep">◆</span><span>${zh ? '战斗胜利' : 'VICTORY'}</span></div>
              <div class="rl-hero-title-wrap">
                ${run.draftIsBoss ? sprite('Flag', 0, 0.75) : ''}
                <h1 class="rl-hero-title lav">${pTag}${run.draftIsBoss ? (zh ? '首领遗物' : 'BOSS RELIC') : zh ? '战利品' : 'SPOILS'}</h1>
                ${run.draftIsBoss ? sprite('Flag', 0, 0.75) : ''}
              </div>
            </div>
            <div class="rl-stage-main" style="padding:4px 28px 8px;">
              <div class="rl-gold-frame" style="flex:1;">
                <div class="rl-section-head">
                  <span class="rl-lavender-title">${zh ? '三选一' : 'CHOOSE ONE'}</span>
                  ${perfectBadge}
                </div>
                <div class="rl-scroll rl-center"><div class="rl-grid-3" id="rl-draft-grid"></div></div>
              </div>
            </div>
            <div class="rl-console-bar">
              ${buildConsoleStatusHtml(run, lang)}
              <div style="display:flex;gap:4px;flex-shrink:0;">
                <button class="rl-btn" id="rl-draft-reroll" ${run.draftRerollsLeft <= 0 || run.draftIsBoss ? 'disabled' : ''}>${zh ? '刷新' : 'REROLL'} ${bmp(String(run.draftRerollsLeft), 'Text2')}</button>
                <button class="rl-btn" id="rl-draft-skip">${zh ? '跳过' : 'SKIP'} ${coin()}+${DRAFT_SKIP_GOLD}</button>
              </div>
            </div>
          </div>
        `;

        const grid = root.querySelector('#rl-draft-grid') as HTMLElement;
        for (const opt of options) {
          const card = document.createElement('div');
          const cta = `<div class="rl-card-cta">${zh ? '选择' : 'TAKE'}</div>`;
          const { html, tone } = offerCardHtml(b, opt.kind, opt.refId, lang, cta, opt.goldAmount ?? 0, true);
          card.className = `rl-card showcase-card t-${tone}`;
          card.innerHTML = html;
          card.addEventListener('click', () => {
            if (!applyOffer(run, b, opt.kind, opt.refId, opt.goldAmount ?? 0)) return;
            api.engine.playSfx('Reware');
            close();
            onDone();
          });
          grid.appendChild(card);
        }

        root.querySelector('#rl-draft-reroll')?.addEventListener('click', () => {
          if (run.draftRerollsLeft <= 0) return;
          api.engine.playSfx('Select');
          run.draftRerollsLeft -= 1;
          run.activeDraft = generateDraftOptions(run, run.draftIsBoss, run.battleNodeType === 'elite', api.engine.rng, targetPlayerNum);
          render();
        });

        root.querySelector('#rl-draft-skip')?.addEventListener('click', () => {
          api.engine.playSfx('Select');
          run.gold += DRAFT_SKIP_GOLD;
          run.stats.goldEarned += DRAFT_SKIP_GOLD;
          close();
          onDone();
        });
      };

      render();
    },
    { pauseGame: true, fullscreen: true }
  );
}

/** Hull repaired by a Depot (30% of max, min 2; 20% at Protocol 8+). 0 with Chrono-Trigger Core. */
export function getDepotRepairAmount(run: RunState, b: PlayerBuildState): number {
  if (hasRelic(b, 'boss_hyper_overclock')) return 0;
  const pct = run.protocol >= 8 ? 0.2 : 0.3;
  return Math.max(2, Math.round(b.maxHull * pct));
}

/** Field Repair Depot: pick ONE of Repair Hull / Repair Base / Upgrade main / Upgrade sub */
export function openDepotOverlay(
  api: ModApi,
  run: RunState,
  onDone: () => void
): void {
  ensureRoguelikeStyles();
  const lang = api.getLang();
  const zh = lang === 'zh';

  api.ui.openOverlay(
    'repair_depot',
    (root, close) => {
      const b = run.players['1'];
      const healAmt = getDepotRepairAmount(run, b);
      const canHeal = healAmt > 0 && b.hull < b.maxHull;
      const canBase = run.flagHp < run.flagMaxHp;

      const actionCard = (id: string, ok: boolean, tone: OfferTone, icon: string, title: string, tag: string, desc: string, preview: string) => `
        <div class="rl-card showcase-card t-${tone}${ok ? '' : ' locked-readable'}" id="${id}" style="min-height:150px;">
          <div class="rl-card-top">
            <span class="rl-icon-well lg w-${tone}">${icon}</span>
            <div class="rl-card-head">
              <span class="rl-card-title c-${tone === 'silver' ? 'gold' : tone}" style="font-size:13px;">${title}</span>
              <span class="rl-tag g-${tone}">${tag}</span>
            </div>
          </div>
          <div class="rl-card-desc">${desc}</div>
          <div style="margin-top:auto;display:flex;align-items:center;gap:4px;">${preview}</div>
          <div class="rl-card-cta">${ok ? (zh ? '执行' : 'DO IT') : zh ? '不可用' : 'N/A'}</div>
        </div>`;

      const upgradeCard = (slot: WeaponSlot) => {
        const ok = canUpgradeWeapon(b, slot);
        const d = describeOffer(b, 'upgrade', slot, lang);
        const lvl = getWeaponLevel(b, slot);
        const name = slot === 'main' ? resolveLocalizedText(getMainGunDef(b.mainGun).name, lang) : getLocalizedWeaponName(b.subWeapon, lang);
        return actionCard(
          `rl-depot-up-${slot}`,
          ok,
          'gold',
          offerIconHtml(b, 'upgrade', slot, 1.5),
          ok ? d.title : `${name} Lv${lvl}`,
          d.tag,
          ok ? d.desc : zh ? '已满级。' : 'Already max level.',
          `${bmp(`L${lvl}`, 'Text2')}${ok ? ` <span style="color:#fde047">▶</span> ${bmp(`L${lvl + 1}`, 'Text2')}` : ''}`
        );
      };

      root.innerHTML = `
        <div class="rl-screen rl-bg-depot">
          <div class="rl-hero">
            <div class="rl-eyebrow"><span>${zh ? `第 ${run.act} 战区` : `ACT ${run.act}`}</span><span class="sep">◆</span><span>${zh ? '休整据点' : 'OUTPOST'}</span></div>
            <h1 class="rl-hero-title">${zh ? '战地修理厂' : 'REPAIR DEPOT'}</h1>
          </div>
          <div class="rl-stage-main" style="padding:4px 20px 8px;">
            <div class="rl-gold-frame jade" style="flex:1;">
              <div class="rl-section-head">
                <span class="rl-jade-title">${zh ? '只能选择 1 项' : 'CHOOSE ONLY ONE'}</span>
              </div>
              <div class="rl-scroll rl-center"><div class="rl-grid-2">
                ${actionCard(
                  'rl-depot-heal',
                  canHeal,
                  'jade',
                  glyph('repair_hull', 1.5),
                  zh ? '抢修船体' : 'Repair Hull',
                  `+${healAmt} ${zh ? '船体' : 'HULL'}`,
                  healAmt > 0
                    ? zh ? `修复 ${healAmt} 点船体，并补满副武器弹药。` : `Repair ${healAmt} Hull and refill sub-weapon ammo.`
                    : zh ? '「时序超频核心」使修理厂无法修复船体。' : 'Chrono-Trigger Core disables Hull repair.',
                  `${pips(b.hull, b.maxHull, 'hull')}${canHeal ? ` <span style="color:#a3e635">▶</span> ${pips(Math.min(b.maxHull, b.hull + healAmt), b.maxHull, 'hull')}` : ''}`
                )}
                ${actionCard(
                  'rl-depot-base',
                  canBase,
                  'blue',
                  sprite('Flag', 0, 1),
                  zh ? '修复基地' : 'Repair Base',
                  `+1 ${zh ? '基地' : 'BASE'}`,
                  zh ? '修复 1 点基地耐久。' : 'Repair 1 Base HP.',
                  `${pips(run.flagHp, run.flagMaxHp, 'hull')}${canBase ? ` <span style="color:#7dd3fc">▶</span> ${pips(run.flagHp + 1, run.flagMaxHp, 'hull')}` : ''}`
                )}
                ${upgradeCard('main')}
                ${upgradeCard('sub')}
              </div></div>
            </div>
          </div>
          <div class="rl-console-bar">
            ${buildConsoleStatusHtml(run, lang)}
            <button class="rl-btn" id="rl-depot-leave">${zh ? '离开' : 'LEAVE'} ▶</button>
          </div>
        </div>
      `;

      const finish = () => {
        close();
        onDone();
      };
      if (canHeal) {
        root.querySelector('#rl-depot-heal')?.addEventListener('click', () => {
          repairHull(b, healAmt);
          b.specialAmmo = Math.max(b.specialAmmo, maxAmmoFor(b.subWeapon));
          if (api.engine.twoPlayerMode) {
            const b2 = run.players['2'];
            repairHull(b2, getDepotRepairAmount(run, b2));
          }
          api.engine.playSfx('UpRest');
          finish();
        });
      }
      if (canBase) {
        root.querySelector('#rl-depot-base')?.addEventListener('click', () => {
          run.flagHp = Math.min(run.flagMaxHp, run.flagHp + 1);
          api.engine.playSfx('Reware');
          finish();
        });
      }
      for (const slot of ['main', 'sub'] as const) {
        if (!canUpgradeWeapon(b, slot)) continue;
        root.querySelector(`#rl-depot-up-${slot}`)?.addEventListener('click', () => {
          upgradeWeapon(b, slot);
          api.engine.playSfx('Reware');
          finish();
        });
      }
      root.querySelector('#rl-depot-leave')?.addEventListener('click', () => {
        api.engine.playSfx('Select');
        finish();
      });
    },
    { pauseGame: true, fullscreen: true }
  );
}

/** Black Market Shop */
export function openShopOverlay(
  api: ModApi,
  run: RunState,
  onDone: () => void
): void {
  ensureRoguelikeStyles();
  const lang = api.getLang();
  const zh = lang === 'zh';
  let activeBuyer: 1 | 2 = 1;

  api.ui.openOverlay(
    'black_market',
    (root, close) => {
      const render = () => {
        const b = run.players[activeBuyer === 2 ? '2' : '1'];
        const stock = run.activeShop ?? [];

        root.innerHTML = `
          <div class="rl-screen rl-bg-shop">
            <div class="rl-hero">
              <div class="rl-eyebrow"><span>${zh ? `第 ${run.act} 战区` : `ACT ${run.act}`}</span><span class="sep">◆</span><span>${zh ? '地下军火交易' : 'UNDERGROUND ARMORY'}</span></div>
              <h1 class="rl-hero-title">${zh ? '战地黑市' : 'BLACK MARKET'}</h1>
            </div>
            <div class="rl-stage-main">
              <div class="rl-gold-frame" style="flex:1;">
                <div class="rl-section-head">
                  <span class="rl-lavender-title">${zh ? '货架' : 'STOCK'}</span>
                  ${api.engine.twoPlayerMode
                    ? `<div class="rl-tabs">
                        <button class="rl-tab${activeBuyer === 1 ? ' active' : ''}" id="rl-shop-p1">P1</button>
                        <button class="rl-tab${activeBuyer === 2 ? ' active' : ''}" id="rl-shop-p2">P2</button>
                      </div>`
                    : `<span class="rl-head-badge">${coin()} ${bmp(String(run.gold), 'Text')}</span>`}
                </div>
                <div class="rl-scroll"><div class="rl-grid-3" id="rl-shop-grid"></div><div class="rl-orange-bar"></div><div class="rl-grid-2" id="rl-shop-services"></div></div>
              </div>
            </div>
            <div class="rl-console-bar">
              ${buildConsoleStatusHtml(run, lang)}
              <div style="display:flex;gap:4px;flex-shrink:0;">
                <button class="rl-btn" id="rl-shop-reroll" ${run.gold < run.shopRerollCost ? 'disabled' : ''}>${zh ? '刷新' : 'REROLL'} ${coin()}${run.shopRerollCost}</button>
                <button class="rl-btn rl-btn-gold" id="rl-shop-leave">${zh ? '离开' : 'LEAVE'} ▶</button>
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
        const services = root.querySelector('#rl-shop-services') as HTMLElement;
        for (const item of stock) {
          const isService = item.kind === 'repair_hull' || item.kind === 'repair_base';
          const canAfford = !item.sold && run.gold >= item.price;
          const card = document.createElement('div');
          const priceTag = item.sold
            ? `<div class="rl-card-meta rl-sold">${zh ? '已售出' : 'SOLD'}</div>`
            : `<div class="rl-card-meta"><span class="rl-price">${coin()}${bmp(String(item.price), 'Text', canAfford ? '' : 'rl-cant')}</span></div>`;
          const { html, tone } = offerCardHtml(b, item.kind, item.refId, lang, priceTag);
          card.className = `rl-card t-${tone}${isService ? ' rl-service' : ''}${item.sold || !canAfford ? ' disabled' : ''}`;
          card.innerHTML = html;
          if (canAfford) {
            card.addEventListener('click', () => {
              if (!applyOffer(run, b, item.kind, item.refId)) return;
              run.gold -= item.price;
              item.sold = true;
              api.engine.playSfx('GetCookie');
              render();
            });
          }
          (isService ? services : grid).appendChild(card);
        }

        root.querySelector('#rl-shop-reroll')?.addEventListener('click', () => {
          if (run.gold < run.shopRerollCost) return;
          run.gold -= run.shopRerollCost;
          run.shopRerollCost += SHOP_PRICES.rerollStep;
          run.activeShop = generateShopStock(run, api.engine.rng, activeBuyer);
          api.engine.playSfx('Select');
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

const EVENT_ART = ['SI01.jpg', 'SI02.jpg', 'SI03.jpg', 'SI05.jpg', 'SI06.jpg', 'SI07.jpg', 'SI08.jpg', 'SI09.jpg'];

/** Field Event: illustration + narrative + numbered choices */
export function openEventOverlay(
  api: ModApi,
  run: RunState,
  eventId: string,
  onDone: () => void
): void {
  ensureRoguelikeStyles();
  const lang = api.getLang();
  const zh = lang === 'zh';
  const ev = FIELD_EVENT_MAP[eventId];
  if (!ev) {
    onDone();
    return;
  }
  const evIdx = Math.max(0, Object.keys(FIELD_EVENT_MAP).indexOf(eventId));
  const art = EVENT_ART[evIdx % EVENT_ART.length];

  let outcomeText: string | null = null;

  api.ui.openOverlay(
    'field_event',
    (root, close) => {
      const render = () => {
        const choices =
          outcomeText !== null
            ? `<div class="rl-outcome">★ ${outcomeText}</div>
               <button class="rl-btn rl-btn-gold" id="rl-ev-continue" style="align-self:flex-end;">${zh ? '继续' : 'CONTINUE'} ▶</button>`
            : `<div class="rl-choice-list">${ev.choices
                .map(
                  (ch, i) => `<div class="rl-card t-silver" data-choice="${ch.id}">
                    <span class="rl-choice-key">${i + 1}</span>
                    <div class="rl-card-head">
                      <span class="rl-card-title c-gold">${resolveLocalizedText(ch.label, lang)}</span>
                      <span class="rl-row-desc">${resolveLocalizedText(ch.hint, lang)}</span>
                    </div>
                  </div>`
                )
                .join('')}</div>`;

        root.innerHTML = `
          <div class="rl-screen rl-bg-event">
            <div class="rl-hero">
              <div class="rl-eyebrow"><span>${zh ? `第 ${run.act} 战区` : `ACT ${run.act}`}</span><span class="sep">◆</span><span>${zh ? '战地奇遇' : 'FIELD EVENT'}</span></div>
              <h1 class="rl-hero-title lav">${resolveLocalizedText(ev.title, lang)}</h1>
            </div>
            <div class="rl-stage-main">
              <div class="rl-gold-frame" style="flex:1;">
                <div class="rl-event-layout">
                  <div class="rl-event-art" style="background-image:url('./assets/map/${art}')"></div>
                  <div class="rl-scroll" style="display:flex;flex-direction:column;">
                    <div class="rl-event-dossier">${resolveLocalizedText(ev.body, lang)}</div>
                    <div class="rl-orange-bar"></div>
                    ${choices}
                  </div>
                </div>
              </div>
            </div>
            <div class="rl-console-bar">${buildConsoleStatusHtml(run, lang)}</div>
          </div>
        `;

        root.querySelector('#rl-ev-continue')?.addEventListener('click', () => {
          api.engine.playSfx('Select');
          close();
          onDone();
        });
        root.querySelectorAll<HTMLElement>('[data-choice]').forEach((el) => {
          el.addEventListener('click', () => {
            api.engine.playSfx('Reware');
            const res = resolveFieldEventChoice(run, ev.id, el.dataset.choice!, api.engine.rng);
            outcomeText = zh ? res.zh : res.en;
            render();
          });
        });
      };

      render();
    },
    { pauseGame: true, fullscreen: true }
  );
}

/** Run Summary (victory / defeat) */
export function openRunSummaryOverlay(
  api: ModApi,
  run: RunState,
  won: boolean,
  onEndless?: () => void,
  onReturnTitle?: () => void
): void {
  ensureRoguelikeStyles();
  const lang = api.getLang();
  const zh = lang === 'zh';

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
      const relics = Object.keys(p1.relics).map((id) => getRelicDef(id)).filter((r): r is RelicDef => Boolean(r));
      const tally = (labelText: string, value: string) =>
        `<div class="rl-tally-row"><span>${labelText}</span><span class="rl-tally-val">${bmp(value, 'Text2')}</span></div>`;

      root.innerHTML = `
        <div class="rl-screen ${won ? 'rl-bg-win' : 'rl-bg-lose'}">
          <div class="rl-hero">
            <div class="rl-eyebrow"><span>${zh ? '铁血轮回' : 'IRON PROTOCOL'}</span><span class="sep">◆</span><span>${bmp(`P${run.protocol}`, 'Text2')}</span></div>
            <div class="rl-hero-title-wrap">
              ${sprite('Flag', won ? 0 : 8, 0.75)}
              <h1 class="rl-hero-title${won ? '' : ' danger'}">${won ? (zh ? '战役胜利' : 'MISSION COMPLETE') : zh ? '战车损毁' : 'MISSION FAILED'}</h1>
              ${sprite('Flag', won ? 0 : 8, 0.75)}
            </div>
          </div>
          <div class="rl-stage-main" style="padding:4px 40px 8px;">
            <div class="rl-gold-frame" style="flex:1;">
              <div class="rl-section-head">
                <span class="rl-lavender-title">${zh ? '战斗成绩' : 'BATTLE REPORT'}</span>
                <span class="rl-head-badge" style="color:#b7f07c">+${earnedPoints} ${zh ? '黑匣子' : 'PTS'}</span>
              </div>
              <div class="rl-scroll">
                <div class="rl-grid-2">
                  <div>
                    ${tally(zh ? '抵达战区' : 'Act Reached', `ACT ${run.act}`)}
                    ${tally(zh ? '攻克节点' : 'Floors', String(run.stats.floorsCleared))}
                    ${tally(zh ? '击毁敌军' : 'Kills', String(run.stats.kills))}
                    ${tally(zh ? '精英 / 首领' : 'Elites / Bosses', `${run.stats.elitesKilled}/${run.stats.bossesKilled}`)}
                  </div>
                  <div>
                    ${tally(zh ? '累计金币' : 'Gold Earned', String(run.stats.goldEarned))}
                    ${tally(zh ? '造成伤害' : 'Damage', String(run.stats.damageDealt))}
                    ${tally(zh ? '遗物数' : 'Relics', String(relics.length))}
                    ${tally(zh ? '黑匣子积分' : 'Black-Box', `+${earnedPoints}`)}
                  </div>
                </div>
                <div class="rl-orange-bar"></div>
                <div style="display:flex;align-items:center;gap:6px;margin-bottom:4px;">
                  ${sprite('Tank', CHASSIS_TANK_SPRITE_COL[p1.chassisId] ?? 0, 1)}
                  <span class="rl-card-title" style="color:${chassis.accentColor}">${resolveLocalizedText(chassis.name, lang)}</span>
                  <span class="rl-stat">${pips(p1.hull, p1.maxHull, 'hull')}</span>
                  <span class="rl-stat" style="margin-left:auto;">${glyph(`gun_${p1.mainGun}`, 1)}${bmp(`L${p1.mainLevel}`, 'Text2')}</span>
                  <span class="rl-stat">${glyph(weaponGlyphKey(p1.subWeapon), 1)}${bmp(`L${p1.subLevel}`, 'Text2')}</span>
                </div>
                <div class="rl-row-list">${relics.map((r) => relicRowHtml(r, lang)).join('')}</div>
                ${newUnlocks.length > 0 ? `<div class="rl-outcome" style="margin-top:6px;color:#fde047;border-left-color:#fde047;">★ ${zh ? '新解锁：' : 'UNLOCKED: '}${newUnlocks.join(', ')}</div>` : ''}
              </div>
            </div>
          </div>
          <div class="rl-console-bar">
            <button class="rl-btn" id="rl-sum-title">◀ ${zh ? '主菜单' : 'TITLE'}</button>
            ${won && onEndless ? `<button class="rl-btn rl-btn-gold" id="rl-sum-endless">${zh ? '无尽深渊' : 'ENDLESS ABYSS'} ▶</button>` : ''}
          </div>
        </div>
      `;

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
