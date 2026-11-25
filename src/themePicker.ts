// Temporary UI theme preview switcher. Remove once a final theme is chosen.
const STORAGE_UI_THEME = 'tank1d22_ui_theme_v1';

export const UI_THEMES = [
  { id: 'classic', label: '原版 Classic' },
  { id: 'arcade', label: '金框街机 Arcade' },
  { id: 'tactical', label: '战术蓝图 Tactical' },
  { id: 'steel', label: '钢铁装甲 Steel' },
  { id: 'pixel', label: '像素复古 Pixel' },
] as const;

function applyTheme(id: string): void {
  document.documentElement.dataset.uiTheme = id;
}

export function initThemePicker(): void {
  const params = new URLSearchParams(location.search);
  const valid = (id: string | null) => UI_THEMES.some((t) => t.id === id);
  const fromUrl = params.get('theme');
  const saved = localStorage.getItem(STORAGE_UI_THEME);
  const current = valid(fromUrl) ? fromUrl! : valid(saved) ? saved! : 'classic';
  applyTheme(current);

  if (params.get('picker') === '0') return;

  const bar = document.createElement('div');
  bar.className = 'theme-picker';
  bar.innerHTML = `<span class="theme-picker-label">UI 模板</span>`;
  for (const t of UI_THEMES) {
    const btn = document.createElement('button');
    btn.textContent = t.label;
    btn.dataset.themeId = t.id;
    btn.classList.toggle('active', t.id === current);
    btn.addEventListener('click', () => {
      applyTheme(t.id);
      localStorage.setItem(STORAGE_UI_THEME, t.id);
      bar.querySelectorAll('button').forEach((b) => b.classList.toggle('active', b === btn));
      (document.getElementById('game-canvas') as HTMLCanvasElement | null)?.focus();
    });
    bar.appendChild(btn);
  }
  document.body.appendChild(bar);
}
