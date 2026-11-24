import { describe, expect, it } from 'vitest';
import { COOKIE_NAMES, CookieType } from '../../data/constants';
import { I18N } from '../../i18n';
import { formatFloatingText } from '../renderer';

describe('In-Game UI Localization', () => {
  it('provides complete EN and ZH translations for all 25 cookies', () => {
    expect(I18N.en.cookieNames.length).toBe(COOKIE_NAMES.length);
    expect(I18N.zh.cookieNames.length).toBe(COOKIE_NAMES.length);
    for (let i = 0; i < COOKIE_NAMES.length; i++) {
      expect(I18N.en.cookieNames[i]).toBe(COOKIE_NAMES[i]);
      expect(I18N.zh.cookieNames[i].length).toBeGreaterThan(0);
    }
  });

  it('localizes floating text payloads cleanly in EN and ZH', () => {
    const cookieFt = {
      text: COOKIE_NAMES[CookieType.WeaponExplose],
      payload: { kind: 'cookie' as const, cookie: CookieType.WeaponExplose },
    };
    expect(formatFloatingText(cookieFt, 'en')).toBe('[ Explosion Gun ]');
    expect(formatFloatingText(cookieFt, 'zh')).toBe('[ 爆破弹 ]');

    const hitsFt = {
      text: '4 Hits\n+50',
      payload: { kind: 'hits' as const, hits: 4, bonus: 50 },
    };
    expect(formatFloatingText(hitsFt, 'en')).toBe('4 Hits\n+50');
    expect(formatFloatingText(hitsFt, 'zh')).toBe('4 连击\n+50');

    const comboFt = {
      text: '3 Combos\n+120 x150%',
      payload: { kind: 'combo' as const, combos: 3, pts: 120, pct: 150 },
    };
    expect(formatFloatingText(comboFt, 'en')).toBe('3 Combos\n+120 x150%');
    expect(formatFloatingText(comboFt, 'zh')).toBe('3 连杀\n+120 x150%');

    const extraLifeFt = {
      text: '1 UP!',
      payload: { kind: 'extra_life' as const },
    };
    expect(formatFloatingText(extraLifeFt, 'en')).toBe('1 UP!');
    expect(formatFloatingText(extraLifeFt, 'zh')).toBe('生命 +1!');

    const plainFt = { text: '+80' };
    expect(formatFloatingText(plainFt, 'en')).toBe('+80');
    expect(formatFloatingText(plainFt, 'zh')).toBe('+80');

    const localizedFt = {
      text: 'EMP FREEZE',
      payload: { kind: 'localized' as const, en: 'EMP FREEZE', zh: '电磁冻结' },
    };
    expect(formatFloatingText(localizedFt, 'en')).toBe('EMP FREEZE');
    expect(formatFloatingText(localizedFt, 'zh')).toBe('电磁冻结');
  });
});
