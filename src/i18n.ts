export type Lang = 'en' | 'zh';

export interface Translations {
  // Page / Loading
  pageTitle: string;
  loadingText: string;

  // Start Menu
  menuContinue: string;
  menu1P: string;
  menu2P: string;
  menuLoad: string;
  menuStages: string;
  menuHiscore: string;
  menuHelp: string;
  menuSettings: string;

  // Pause Menu
  pauseTitle: string;
  pauseResume: string;
  pauseSaveLoad: string;
  pauseRestart: string;
  pauseHelp: string;
  pauseSettings: string;
  pauseQuit: string;

  // Common Buttons
  btnClose: string;
  btnCancel: string;
  btnSave: string;
  btnApply: string;
  btnLoad: string;
  btnDelete: string;

  // Settings
  settingsTitle: string;
  optTabGame: string;
  optTabAV: string;
  optTabKeys: string;
  optLanguage: string;
  optDifficulty: string;
  optCredits: string;
  optSpeed: string;
  optStartStage: string;
  optP1Name: string;
  optP2Name: string;
  optFriendlyFire: string;
  optRandomStages: string;
  optVolume: string;
  optMute: string;
  optShadow: string;
  optCrisp: string;
  optShowFps: string;
  optFullscreen: string;
  optFullscreenToggle: string;
  optResetHiscore: string;
  difficulties: readonly string[];
  speeds: readonly string[];
  creditsZero: string;
  creditsUnlimited: string;

  // Save / Load
  saveLoadTitle: string;
  slotAuto: string;
  slotPrefix: string;
  slotEmpty: string;
  slotStage: (stageNum: number) => string;
  slotCredits: (n: number) => string;
  slotLives: (n: number) => string;
  slotArmor: (n: number) => string;
  btnExport: string;
  btnImport: string;

  // Stage Select
  stageSelectTitle: string;
  stagePackOfficial: string;
  stageMapNum: (n: number) => string;
  btnLoadDat: string;
  btnRandomStage: string;

  // Help
  helpTitle: string;
  helpTabItems: string;
  helpTabScreen: string;
  helpTabControls: string;
  helpP1Title: string;
  helpP2Title: string;
  helpSysTitle: string;
  helpMove: string;
  helpFireNormal: string;
  helpFireSpecial: string;
  helpPauseMenu: string;
  helpQuickPause: string;
  helpFullscreen: string;
  helpFps: string;

  // Weapons & Aux (for Save Slot summary)
  weapons: readonly string[];
  auxItems: readonly string[];
}

export const I18N: Record<Lang, Translations> = {
  en: {
    pageTitle: 'Battle Tank v1.2.2',
    loadingText: 'Loading...',

    menuContinue: 'Continue',
    menu1P: '1P Start',
    menu2P: '2P Co-op',
    menuLoad: 'Load Game',
    menuStages: 'Stage Select',
    menuHiscore: 'High Scores',
    menuHelp: 'Help',
    menuSettings: 'Settings',

    pauseTitle: 'PAUSED',
    pauseResume: 'Resume',
    pauseSaveLoad: 'Save / Load',
    pauseRestart: 'Restart Stage',
    pauseHelp: 'Help',
    pauseSettings: 'Settings',
    pauseQuit: 'Title Screen',

    btnClose: 'Close',
    btnCancel: 'Cancel',
    btnSave: 'Save',
    btnApply: 'Apply',
    btnLoad: 'Load',
    btnDelete: 'Del',

    settingsTitle: 'Settings',
    optTabGame: 'Game',
    optTabAV: 'Audio & Video',
    optTabKeys: 'Controls',
    optLanguage: 'Language',
    optDifficulty: 'Difficulty',
    optCredits: 'Credits',
    optSpeed: 'Game Speed',
    optStartStage: 'Start Stage',
    optP1Name: 'P1 Name',
    optP2Name: 'P2 Name',
    optFriendlyFire: 'Friendly Fire',
    optRandomStages: 'Random Stages',
    optVolume: 'Volume',
    optMute: 'Mute Audio',
    optShadow: 'Shadow Opacity',
    optCrisp: 'Crisp Pixels',
    optShowFps: 'Show FPS',
    optFullscreen: 'Display',
    optFullscreenToggle: 'Toggle Fullscreen (F4)',
    optResetHiscore: 'Reset High Scores',
    difficulties: ['Very Easy', 'Easy', 'Normal', 'Hard', 'Evil', 'Hell'],
    speeds: ['83% (Slow)', '100% (Normal)', '117% (Fast)', '133% (V.Fast)', '150% (Turbo)'],
    creditsZero: '0 (None)',
    creditsUnlimited: '99 (Free Play)',

    saveLoadTitle: 'Save / Load',
    slotAuto: 'AUTO',
    slotPrefix: 'SLOT',
    slotEmpty: 'Empty',
    slotStage: (n) => `Stage ${n}`,
    slotCredits: (n) => `Cr:${n}`,
    slotLives: (n) => `L:${n}`,
    slotArmor: (n) => `HP:${n}`,
    btnExport: 'Export',
    btnImport: 'Import',

    stageSelectTitle: 'Stage Select',
    stagePackOfficial: 'Official',
    stageMapNum: (n) => `Map ${n}`,
    btnLoadDat: 'Load Stage.dat',
    btnRandomStage: 'Random Stage',

    helpTitle: 'Help',
    helpTabItems: 'Items',
    helpTabScreen: 'HUD',
    helpTabControls: 'Controls',
    helpP1Title: 'Player 1',
    helpP2Title: 'Player 2',
    helpSysTitle: 'System',
    helpMove: 'Move',
    helpFireNormal: 'Normal Fire',
    helpFireSpecial: 'Special Fire',
    helpPauseMenu: 'Pause Menu',
    helpQuickPause: 'Quick Pause',
    helpFullscreen: 'Fullscreen',
    helpFps: 'FPS Display',

    weapons: ['Normal', 'Rapid', 'Fire', 'AP', 'Explose', 'Mine'],
    auxItems: ['', 'AmphiTank', 'AntiSkid', 'Shield', 'Memory'],
  },

  zh: {
    pageTitle: '决战坦克 v1.2.2',
    loadingText: '正在加载...',

    menuContinue: '继续游戏',
    menu1P: '单人游戏',
    menu2P: '双人合作',
    menuLoad: '读取存档',
    menuStages: '选择关卡',
    menuHiscore: '高分榜',
    menuHelp: '游戏帮助',
    menuSettings: '游戏设置',

    pauseTitle: '游戏暂停',
    pauseResume: '继续游戏',
    pauseSaveLoad: '存档 / 读档',
    pauseRestart: '重玩本关',
    pauseHelp: '游戏帮助',
    pauseSettings: '游戏设置',
    pauseQuit: '返回标题',

    btnClose: '关闭',
    btnCancel: '取消',
    btnSave: '保存',
    btnApply: '确定',
    btnLoad: '读取',
    btnDelete: '删除',

    settingsTitle: '游戏设置',
    optTabGame: '游戏选项',
    optTabAV: '影音显示',
    optTabKeys: '按键说明',
    optLanguage: '界面语言',
    optDifficulty: '游戏难度',
    optCredits: '续关次数',
    optSpeed: '游戏速度',
    optStartStage: '起始关卡',
    optP1Name: '1P 名称',
    optP2Name: '2P 名称',
    optFriendlyFire: '友军伤害',
    optRandomStages: '随机地图',
    optVolume: '音效音量',
    optMute: '静音',
    optShadow: '阴影浓度',
    optCrisp: '像素锐化',
    optShowFps: '显示 FPS',
    optFullscreen: '画面模式',
    optFullscreenToggle: '切换全屏 (F4)',
    optResetHiscore: '清除高分榜',
    difficulties: ['极简单', '简单', '普通', '困难', '极困难', '地狱'],
    speeds: ['83% (慢)', '100% (正常)', '117% (快)', '133% (极快)', '150% (狂飙)'],
    creditsZero: '0 (不可续关)',
    creditsUnlimited: '99 (无限续关)',

    saveLoadTitle: '存档 / 读档',
    slotAuto: '自动',
    slotPrefix: '存档',
    slotEmpty: '空',
    slotStage: (n) => `第 ${n} 关`,
    slotCredits: (n) => `续关:${n}`,
    slotLives: (n) => `命:${n}`,
    slotArmor: (n) => `甲:${n}`,
    btnExport: '导出存档',
    btnImport: '导入存档',

    stageSelectTitle: '选择关卡',
    stagePackOfficial: '官方关卡',
    stageMapNum: (n) => `地图 ${n}`,
    btnLoadDat: '加载 Stage.dat',
    btnRandomStage: '随机关卡',

    helpTitle: '游戏帮助',
    helpTabItems: '宝物说明',
    helpTabScreen: '界面说明',
    helpTabControls: '按键说明',
    helpP1Title: '玩家 1 (P1)',
    helpP2Title: '玩家 2 (P2)',
    helpSysTitle: '系统快捷键',
    helpMove: '移动',
    helpFireNormal: '普通射击',
    helpFireSpecial: '加强射击',
    helpPauseMenu: '暂停菜单',
    helpQuickPause: '快速暂停',
    helpFullscreen: '切换全屏',
    helpFps: '显示帧率',

    weapons: ['普通', '连发', '火焰', '穿甲', '爆破', '地雷'],
    auxItems: ['', '两栖', '防滑', '月盾', '海忆'],
  },
};
