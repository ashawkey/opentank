export type Lang = 'en' | 'zh';

export interface Translations {
  // Page / Loading
  pageTitle: string;
  loadingText: string;

  // Start Menu
  menuContinue: string;
  menuLocal: string;
  menuOnline: string;
  menuLoad: string;
  menuStages: string;
  menuMods: string;
  menuHiscore: string;
  menuDemo: string;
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
  optFriendlyFlagDamage: string;
  optRandomStages: string;
  optVolume: string;
  optMute: string;
  optShadow: string;
  optCrisp: string;
  optShowFps: string;
  optFullscreen: string;
  optFullscreenToggle: string;
  optResetHiscore: string;
  optGameMode: string;
  optModeSolo: string;
  optModeCoop: string;
  optModeNone: string;
  optDropToSingle: string;
  optDropSoloDone: string;
  optDropOnlineBlocked: string;
  optDropRogueBlocked: string;
  optDropNoRun: string;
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

  // Stage Select / Battles
  stageSelectTitle: string;
  stagePackOfficial: string;
  stageMapNum: (n: number) => string;
  btnLoadDat: string;
  btnRandomStage: string;

  // Battles & Save Creation
  battlesTitle: string;
  battleOfficialName: string;
  battleOfficialDesc: string;
  battleRandomName: string;
  battleRandomDesc: string;
  battleRoguelikeName: string;
  battleRoguelikeDesc: string;
  battleEndlessTag: string;
  battleRoguelikeTag: string;
  battleStageCount: (n: number) => string;
  btnNewSlot: string;
  newGameTitle: string;
  newGameBattleLabel: string;
  newGameSlotLabel: string;
  newGameSlotAutoOnly: string;
  newGameSlotOverwrite: (label: string) => string;
  newGamePlayersLabel: string;
  newGame1P: string;
  newGame2P: string;
  newGameSeedLabel: string;
  newGameSeedPlaceholder: string;
  btnStartBattle: string;
  stageProgressHint: string;
  stageEndlessHint: string;
  stageLocked: string;
  stageUnlocked: string;
  stageCurrent: string;
  slotUnlocked: (unlocked: number, total: number) => string;
  battleMissing: string;
  onlineBattleLabel: string;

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

  // Online Co-op (Serverless WebRTC)
  onlineTitle: string;
  onlineYourName: string;
  onlineHostBtn: string;
  onlineJoinBtn: string;
  onlineModeHint: string;
  onlineStep1Host: string;
  onlineStep2Host: string;
  onlineStep1Join: string;
  onlineStep2Join: string;
  onlineGathering: string;
  onlineCopy: string;
  onlineCopied: string;
  onlinePasteReplyPlaceholder: string;
  onlinePasteOfferPlaceholder: string;
  onlineConnectBtn: string;
  onlineGenerateReplyBtn: string;
  onlineConnecting: string;
  onlineWaitingHostConnect: string;
  onlineBack: string;
  onlineDisconnect: string;
  onlineLobbyTitle: string;
  onlineRoleHost: string;
  onlineRoleGuest: string;
  onlineRoleYou: string;
  onlineHostOnlyNote: string;
  onlineGuestSyncNote: string;
  onlineInputDelay: string;
  onlineStartMatch: string;
  onlineWaitingHostStart: string;
  onlineControlsHint: string;
  onlineErrInvalidCode: string;
  onlineErrWrongType: string;
  onlineErrFailed: string;
  onlineErrTimeout: string;
  onlineErrClosed: string;
  onlineErrUnsupported: string;
  onlineErrHandshakeUsed: string;
  onlineErrProtocolMismatch: string;
  onlineWarnLocalOnly: string;
  onlineStageMismatch: string;
  onlineModMismatch: string;
  onlineRequiredModMismatch: (mod: string, mine: string, theirs: string) => string;
  onlineBattleMissingGuest: string;
  onlineWaitingPartner: string;
  onlineReconnectingBanner: string;
  onlinePausedBy: (playerNum: 1 | 2) => string;
  onlineDesyncWarn: string;
  onlineDesyncWarnTick: (tick: number) => string;
  onlineDisconnectedBanner: string;
  onlineDisconnectReasonTimeout: string;
  onlineDisconnectReasonProtocol: string;
  onlineDisconnectReasonIce: string;
  onlineContinueSoloBtn: string;
  onlineReturnTitleBtn: string;
  onlineStartModeLabel: string;
  onlineNewGameOpt: string;
  onlineAutoSaveLabel: string;
  onlineLocalAutoLabel: string;
  onlineResumeBtn: string;

  // In-Game Canvas UI (HUD, Floating Text, Stage Intro/Out, Settlement, Game Over, High Scores)
  cookieNames: readonly string[];
  floatingHits: (hits: number, bonus: number) => string;
  floatingCombos: (combos: number, pts: number, pct: number) => string;
  floatingExtraLife: string;

  hudEnemy: (count: number) => string;
  hudCredit: (count: number) => string;
  hudHoldEnemy: (sec: string) => string;
  hudHoldPlayer: (sec: string) => string;
  hudScoreLabel: string;
  hudPressFire: string;
  hudContinuePrompt: string;
  hudGameOver: string;
  hudCombos: (count: number) => string;

  stageIntroTitle: (stageNum: number) => string;
  stageIntroDifficulty: (diffName: string) => string;
  pauseBannerTitle: string;
  pauseBannerHint: string;

  missionComplete: string;
  missionFail: string;
  stageScoreCardTitle: string;
  stageScoreMaxHits: string;
  stageScoreMaxCombos: string;
  stageScoreTotal: string;
  stageScoreBonus: (bonus: number) => string;
  stageScoreContinueHint: string;

  gameOverTitle: string;
  gameOverFinalStage: (stageNum: number) => string;
  gameOverPlayerScore: (playerNum: 1 | 2, score: number) => string;
  gameOverContinueHint: string;

  hiscoreTitle: string;
  hiscoreEmpty: string;
  hiscoreStageShort: (stageNum: number) => string;
  hiscoreReturnHint: string;

  // Mod Manager
  modsTitle: string;
  modsHint: string;
  modsActiveSummary: (active: number, total: number) => string;
  modsEmpty: string;
  modsSourceBuiltin: string;
  modsSourceCustom: string;
  modsDisableAll: string;
  modsMoveUp: string;
  modsMoveDown: string;
  modsDepsLabel: (deps: string) => string;
}

export const I18N: Record<Lang, Translations> = {
  en: {
    pageTitle: 'Battle Tank · Web Remake',
    loadingText: 'Loading...',

    menuContinue: 'Continue',
    menuLocal: 'Local Game',
    menuOnline: 'Online Co-op',
    menuLoad: 'Load Game',
    menuStages: 'Battles',
    menuMods: 'Mods',
    menuHiscore: 'High Scores',
    menuDemo: 'Demo Play',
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
    optFriendlyFlagDamage: 'Friendly Flag Damage',
    optRandomStages: 'Random Stages',
    optVolume: 'Volume',
    optMute: 'Mute Audio',
    optShadow: 'Shadow Opacity',
    optCrisp: 'Crisp Pixels',
    optShowFps: 'Show FPS',
    optFullscreen: 'Display',
    optFullscreenToggle: 'Toggle Fullscreen (F4)',
    optResetHiscore: 'Reset High Scores',
    optGameMode: 'Game Mode',
    optModeSolo: 'Single Player',
    optModeCoop: '2 Players (Co-op)',
    optModeNone: 'No Active Run',
    optDropToSingle: 'Switch to Single Player',
    optDropSoloDone: 'Already Single Player',
    optDropOnlineBlocked: 'Unavailable During Online Match',
    optDropRogueBlocked: 'Fixed at Run Start in Iron Protocol',
    optDropNoRun: 'Start a Game First',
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

    stageSelectTitle: 'Battles',
    stagePackOfficial: 'Official',
    stageMapNum: (n) => `Stage ${n}`,
    btnLoadDat: 'Import .dat',
    btnRandomStage: 'Random Stage',

    battlesTitle: 'Battles',
    battleOfficialName: 'Official Campaign',
    battleOfficialDesc: 'Classic 51-level campaign from Battle Tank v1.2.2.',
    battleRandomName: 'Endless Random',
    battleRandomDesc: 'Infinite procedurally generated battlefields.',
    battleRoguelikeName: 'Iron Protocol',
    battleRoguelikeDesc: '3-Act branching strategy Roguelike with tank chassis, swappable weapons, relics, elites, events & bosses.',
    battleEndlessTag: 'Endless',
    battleRoguelikeTag: 'Roguelike',
    battleStageCount: (n) => `${n} Stages`,
    btnNewSlot: 'New',
    newGameTitle: 'New Battle',
    newGameBattleLabel: 'Battle',
    newGameSlotLabel: 'Save Slot',
    newGameSlotAutoOnly: 'Auto-Save Only',
    newGameSlotOverwrite: (label) => `${label} (Overwrite)`,
    newGamePlayersLabel: 'Players',
    newGame1P: '1P Solo',
    newGame2P: '2P Co-op',
    newGameSeedLabel: 'Random Seed',
    newGameSeedPlaceholder: 'Random if empty',
    btnStartBattle: 'Start Battle',
    stageProgressHint: 'Levels unlock one-by-one as you clear them in game.',
    stageEndlessHint: 'Generates an endless sequence of randomized maps.',
    stageLocked: 'Locked',
    stageUnlocked: 'Unlocked',
    stageCurrent: 'Current',
    slotUnlocked: (u, t) => `${u}/${t}`,
    battleMissing: 'Missing Battle',
    onlineBattleLabel: 'Battle',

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

    onlineTitle: 'Online 2P Co-op (P2P)',
    onlineYourName: 'Your Name',
    onlineHostBtn: 'Host Game (P1)',
    onlineJoinBtn: 'Join Game (P2)',
    onlineModeHint: 'Direct P2P via WebRTC — no server needed. Exchange Invite & Reply codes via chat.',
    onlineStep1Host: '1. Copy this Invite Code and send it to P2:',
    onlineStep2Host: '2. Paste P2’s Reply Code below and connect:',
    onlineStep1Join: '1. Paste P1’s Invite Code below:',
    onlineStep2Join: '2. Copy this Reply Code and send it back to P1:',
    onlineGathering: 'Generating code...',
    onlineCopy: 'Copy',
    onlineCopied: 'Copied!',
    onlinePasteReplyPlaceholder: 'Paste Reply Code (T2:...) here',
    onlinePasteOfferPlaceholder: 'Paste Invite Code (T1:...) here',
    onlineConnectBtn: 'Connect',
    onlineGenerateReplyBtn: 'Generate Reply',
    onlineConnecting: 'Connecting P2P...',
    onlineWaitingHostConnect: 'Waiting for Host (P1) to paste your Reply Code...',
    onlineBack: 'Back',
    onlineDisconnect: 'Disconnect',
    onlineLobbyTitle: 'P2P Connected — Lobby',
    onlineRoleHost: 'HOST',
    onlineRoleGuest: 'GUEST',
    onlineRoleYou: 'YOU',
    onlineHostOnlyNote: 'You are the Host — settings sync live to your partner.',
    onlineGuestSyncNote: 'Synced live with Host (read-only).',
    onlineInputDelay: 'Input Delay',
    onlineStartMatch: 'Start Co-op Match',
    onlineWaitingHostStart: 'Waiting for Host to start the match...',
    onlineControlsHint: 'Both P1 and P2 use WASD + U / I (or J / Space / K).',
    onlineErrInvalidCode: 'Invalid or incomplete code. Please copy the entire code.',
    onlineErrWrongType: 'Wrong code type! Invite codes start with T1:, Reply codes start with T2:.',
    onlineErrFailed: 'P2P connection failed (may be blocked by strict NAT/firewall).',
    onlineErrTimeout: 'Connection timed out. Make sure both peers pasted the latest code and are online.',
    onlineErrClosed: 'Connection was closed before opening. Please go back and generate a new code.',
    onlineErrUnsupported: 'Your browser does not support WebRTC or CompressionStream.',
    onlineErrHandshakeUsed: 'This Invite Code was already used or expired. Go back and create a new room.',
    onlineErrProtocolMismatch: 'Game version mismatch with partner. Please refresh both clients to the latest version.',
    onlineWarnLocalOnly: 'Note: Only LAN addresses were gathered (STUN unreachable). Cross-network P2P may fail.',
    onlineStageMismatch: 'Warning: stage packs differ between peers. Use identical battles to avoid desync.',
    onlineModMismatch: 'Warning: active mods or load order differ between peers (may cause desync).',
    onlineRequiredModMismatch: (mod, mine, theirs) => `This battle needs the same "${mod}" on both sides (you: ${mine}, partner: ${theirs}).`,
    onlineBattleMissingGuest: 'Warning: Host selected a battle you do not have installed (missing mod?).',
    onlineWaitingPartner: 'Waiting for partner...',
    onlineReconnectingBanner: 'Network unstable — trying to reconnect...',
    onlinePausedBy: (n) => `Paused by P${n}`,
    onlineDesyncWarn: 'Sync mismatch detected!',
    onlineDesyncWarnTick: (tick) => `Sync mismatch detected at tick #${tick}!`,
    onlineDisconnectedBanner: 'Partner disconnected (progress auto-saved).',
    onlineDisconnectReasonTimeout: 'Partner timed out (no response). Progress auto-saved.',
    onlineDisconnectReasonProtocol: 'Disconnected: game protocol version mismatch.',
    onlineDisconnectReasonIce: 'P2P link lost (network changed or interrupted). Progress auto-saved.',
    onlineContinueSoloBtn: 'Continue Solo',
    onlineReturnTitleBtn: 'Return to Title',
    onlineStartModeLabel: 'Start / Resume Save',
    onlineNewGameOpt: 'New Game',
    onlineAutoSaveLabel: 'Online Auto',
    onlineLocalAutoLabel: 'Local Auto',
    onlineResumeBtn: 'Resume Saved Match',

    cookieNames: [
      'Speed Up',
      'Armor Up',
      'Power Up',
      'LEVEL UP',
      'MAX Speed & Power',
      '[ AmphiTank ]',
      '[ AntiSkid ]',
      '[ Shield of Moon ]',
      '[ Memory of Sea ]',
      '+ 200',
      '+ 500',
      '+1000',
      '+2000',
      'Who PA Who',
      'Flag On Guard',
      'Hold Enemy',
      'Bomb !!',
      '+1 UP !!!',
      'MAX Caisson & Armor',
      'Caisson',
      '[ Rapid Gun ]',
      '[ Fire Gun ]',
      '[ AP Gun ]',
      '[ Explosion Gun ]',
      '[ Mine ]',
    ],
    floatingHits: (hits, bonus) => `${hits} Hits\n+${bonus}`,
    floatingCombos: (combos, pts, pct) => `${combos} Combos\n+${pts} x${pct}%`,
    floatingExtraLife: '1 UP!',

    hudEnemy: (count) => `Enemy ${String(count).padStart(2, '0')}`,
    hudCredit: (count) => `Credit ${count}`,
    hudHoldEnemy: (sec) => `HOLD ENEMY ${sec}s`,
    hudHoldPlayer: (sec) => `HOLD PLAYER ${sec}s`,
    hudScoreLabel: 'Sc',
    hudPressFire: 'PRESS FIRE',
    hudContinuePrompt: 'CONTINUE?',
    hudGameOver: 'GAME OVER',
    hudCombos: (count) => `${count} Combos`,

    stageIntroTitle: (n) => `STAGE ${String(n).padStart(2, '0')}`,
    stageIntroDifficulty: (diff) => `DIFFICULTY: ${diff.toUpperCase()}`,
    pauseBannerTitle: 'PAUSED',
    pauseBannerHint: 'PRESS P TO RESUME',

    missionComplete: 'Mission Complete',
    missionFail: 'Mission Fail',
    stageScoreCardTitle: 'BATTLE RESULTS',
    stageScoreMaxHits: 'MAX HITS',
    stageScoreMaxCombos: 'MAX COMBOS',
    stageScoreTotal: 'TOTAL',
    stageScoreBonus: (bonus) => `STAGE BONUS +${bonus}`,
    stageScoreContinueHint: 'PRESS FIRE TO CONTINUE',

    gameOverTitle: 'GAME OVER',
    gameOverFinalStage: (n) => `FINAL STAGE: ${n}`,
    gameOverPlayerScore: (playerNum, score) => `P${playerNum} SCORE: ${score}`,
    gameOverContinueHint: 'PRESS FIRE TO CONTINUE',

    hiscoreTitle: 'HIGH SCORES',
    hiscoreEmpty: 'NO RECORDS YET',
    hiscoreStageShort: (n) => `S${String(n).padStart(2, '0')}`,
    hiscoreReturnHint: 'PRESS ENTER OR ESC TO RETURN',

    modsTitle: 'Mods',
    modsHint: 'Enable, disable, or reorder mods. Load order determines hook execution priority.',
    modsActiveSummary: (active, total) => `${active}/${total} Active`,
    modsEmpty: 'No mods installed.',
    modsSourceBuiltin: 'Built-in',
    modsSourceCustom: 'External',
    modsDisableAll: 'Disable All',
    modsMoveUp: 'Move Up',
    modsMoveDown: 'Move Down',
    modsDepsLabel: (deps) => `Requires: ${deps}`,
  },

  zh: {
    pageTitle: '决战坦克 · Web Remake',
    loadingText: '正在加载...',

    menuContinue: '继续游戏',
    menuLocal: '本地游戏',
    menuOnline: '在线联机',
    menuLoad: '读取存档',
    menuStages: '战役列表',
    menuMods: '模组管理',
    menuHiscore: '高分榜',
    menuDemo: '演示模式',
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
    optFriendlyFlagDamage: '友军伤害旗帜',
    optRandomStages: '随机地图',
    optVolume: '音效音量',
    optMute: '静音',
    optShadow: '阴影浓度',
    optCrisp: '像素锐化',
    optShowFps: '显示 FPS',
    optFullscreen: '画面模式',
    optFullscreenToggle: '切换全屏 (F4)',
    optResetHiscore: '清除高分榜',
    optGameMode: '游戏模式',
    optModeSolo: '单人模式',
    optModeCoop: '双人合作',
    optModeNone: '当前无进行中的游戏',
    optDropToSingle: '切换为单人模式',
    optDropSoloDone: '当前已是单人模式',
    optDropOnlineBlocked: '在线对战中不可切换',
    optDropRogueBlocked: '铁律协议中玩家数固定',
    optDropNoRun: '请先开始游戏',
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

    stageSelectTitle: '战役管理',
    stagePackOfficial: '官方战役',
    stageMapNum: (n) => `第 ${n} 关`,
    btnLoadDat: '导入 .dat',
    btnRandomStage: '随机关卡',

    battlesTitle: '战役管理',
    battleOfficialName: '官方战役',
    battleOfficialDesc: '决战坦克 v1.2.2 经典 51 关官方战役。',
    battleRandomName: '无尽随机',
    battleRandomDesc: '无限程序化随机生成的战场。',
    battleRoguelikeName: '铁血轮回',
    battleRoguelikeDesc: '三幕分支策略肉鸽模式：坦克底盘、可换装主副武器、遗物构筑、精英词缀、奇遇事件与战区首领。',
    battleEndlessTag: '无尽',
    battleRoguelikeTag: '肉鸽',
    battleStageCount: (n) => `${n} 关`,
    btnNewSlot: '新建',
    newGameTitle: '创建新战役',
    newGameBattleLabel: '选择战役',
    newGameSlotLabel: '绑定存档',
    newGameSlotAutoOnly: '仅自动存档',
    newGameSlotOverwrite: (label) => `${label} (覆盖)`,
    newGamePlayersLabel: '游戏模式',
    newGame1P: '单人模式',
    newGame2P: '双人合作',
    newGameSeedLabel: '随机种子',
    newGameSeedPlaceholder: '留空为随机',
    btnStartBattle: '开始战役',
    stageProgressHint: '关卡将在游戏中逐关解锁（已禁用自由选关）。',
    stageEndlessHint: '每次过关都会程序化生成新的随机战场。',
    stageLocked: '未解锁',
    stageUnlocked: '已解锁',
    stageCurrent: '当前',
    slotUnlocked: (u, t) => `${u}/${t}`,
    battleMissing: '战役已删除',
    onlineBattleLabel: '联机战役',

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

    onlineTitle: '在线双人联机 (P2P)',
    onlineYourName: '你的昵称',
    onlineHostBtn: '创建房间 (P1 房主)',
    onlineJoinBtn: '加入房间 (P2 客机)',
    onlineModeHint: '无服务器 WebRTC 直连 — 通过聊天软件互发邀请码与回复码即可联机。',
    onlineStep1Host: '1. 复制下方邀请码发送给 P2：',
    onlineStep2Host: '2. 粘贴 P2 发回的回复码并连接：',
    onlineStep1Join: '1. 粘贴 P1 发来的邀请码：',
    onlineStep2Join: '2. 复制下方回复码发回给 P1：',
    onlineGathering: '正在生成联机码...',
    onlineCopy: '复制',
    onlineCopied: '已复制!',
    onlinePasteReplyPlaceholder: '在此粘贴回复码 (T2:...)',
    onlinePasteOfferPlaceholder: '在此粘贴邀请码 (T1:...)',
    onlineConnectBtn: '建立连接',
    onlineGenerateReplyBtn: '生成回复码',
    onlineConnecting: '正在建立 P2P 连接...',
    onlineWaitingHostConnect: '等待房主 (P1) 粘贴你的回复码...',
    onlineBack: '返回',
    onlineDisconnect: '断开连接',
    onlineLobbyTitle: 'P2P 已连接 — 联机大厅',
    onlineRoleHost: '房主',
    onlineRoleGuest: '客机',
    onlineRoleYou: '你',
    onlineHostOnlyNote: '当前为房主 — 所有设置实时同步给队友',
    onlineGuestSyncNote: '已与房主实时同步 · 仅房主可修改',
    onlineInputDelay: '输入延迟缓冲',
    onlineStartMatch: '开始联机游戏',
    onlineWaitingHostStart: '等待房主开始游戏...',
    onlineControlsHint: '在线模式下 P1 与 P2 均使用标准 P1 按键 (WASD + U / I / J / 空格)。',
    onlineErrInvalidCode: '联机码无效或不完整，请确认已完整复制。',
    onlineErrWrongType: '联机码类型错误！邀请码以 T1: 开头，回复码以 T2: 开头。',
    onlineErrFailed: 'P2P 连接失败（可能受严格 NAT/防火墙限制）。',
    onlineErrTimeout: '连接超时，请确认双方已粘贴最新的联机码且网络正常。',
    onlineErrClosed: '连接在建立前已关闭，请返回重新生成联机码。',
    onlineErrUnsupported: '当前浏览器不支持 WebRTC 或数据解压接口，请更换新版浏览器。',
    onlineErrHandshakeUsed: '当前邀请码已使用或已失效，请返回重新创建房间。',
    onlineErrProtocolMismatch: '双方游戏联机协议版本不一致，请刷新页面至最新版本。',
    onlineWarnLocalOnly: '提示：仅收集到局域网地址（STUN 暂不可达），跨公网联机可能失败。',
    onlineStageMismatch: '注意：双方关卡包数据不一致，请切换为相同战役以防不同步。',
    onlineModMismatch: '注意：双方启用的模组或加载顺序不一致，开局可能导致不同步。',
    onlineRequiredModMismatch: (mod, mine, theirs) => `该战役要求双方安装相同版本的「${mod}」（你：${mine}，队友：${theirs}）。`,
    onlineBattleMissingGuest: '注意：房主选择了你本地没有的战役（可能缺少对应模组），开局将会不同步。',
    onlineWaitingPartner: '正在等待队友响应...',
    onlineReconnectingBanner: '网络波动，正在尝试自动恢复连接...',
    onlinePausedBy: (n) => `P${n} 暂停了游戏`,
    onlineDesyncWarn: '检测到联机状态不同步！',
    onlineDesyncWarnTick: (tick) => `检测到联机状态不同步（第 ${tick} 帧）！`,
    onlineDisconnectedBanner: '队友已断开连接（进度已自动保存）。',
    onlineDisconnectReasonTimeout: '队友响应超时已断开（进度已自动保存）。',
    onlineDisconnectReasonProtocol: '连接已断开：双方联机协议版本不一致。',
    onlineDisconnectReasonIce: 'P2P 连接中断（网络切换或受阻），进度已自动保存。',
    onlineContinueSoloBtn: '单人继续',
    onlineReturnTitleBtn: '返回标题',
    onlineStartModeLabel: '开局 / 读取存档',
    onlineNewGameOpt: '开始新游戏',
    onlineAutoSaveLabel: '联机自动存档',
    onlineLocalAutoLabel: '本地自动存档',
    onlineResumeBtn: '从存档继续联机',

    cookieNames: [
      '速度提升',
      '护甲提升',
      '火力提升',
      '全面升级',
      '速度火力满级',
      '[ 两栖坦克 ]',
      '[ 防滑履带 ]',
      '[ 月之护盾 ]',
      '[ 海洋记忆 ]',
      '+ 200',
      '+ 500',
      '+1000',
      '+2000',
      '无敌护盾',
      '金鹰保护',
      '天网锁定',
      '超级炸弹 !!',
      '生命 +1 !!!',
      '弹药护甲满级',
      '弹药箱',
      '[ 密集火力 ]',
      '[ 燃烧弹 ]',
      '[ 穿甲弹 ]',
      '[ 爆破弹 ]',
      '[ 地雷 ]',
    ],
    floatingHits: (hits, bonus) => `${hits} 连击\n+${bonus}`,
    floatingCombos: (combos, pts, pct) => `${combos} 连杀\n+${pts} x${pct}%`,
    floatingExtraLife: '生命 +1!',

    hudEnemy: (count) => `敌军 ${String(count).padStart(2, '0')}`,
    hudCredit: (count) => `续关 ${count}`,
    hudHoldEnemy: (sec) => `天网锁定敌军 ${sec}s`,
    hudHoldPlayer: (sec) => `玩家行动受限 ${sec}s`,
    hudScoreLabel: '分数',
    hudPressFire: '按射击加入',
    hudContinuePrompt: '是否续关?',
    hudGameOver: '已阵亡',
    hudCombos: (count) => `${count} 连杀`,

    stageIntroTitle: (n) => `第 ${String(n).padStart(2, '0')} 关`,
    stageIntroDifficulty: (diff) => `难度：${diff}`,
    pauseBannerTitle: '游戏暂停',
    pauseBannerHint: '按 P 键继续游戏',

    missionComplete: '任务完成',
    missionFail: '任务失败',
    stageScoreCardTitle: '战斗成绩',
    stageScoreMaxHits: '最高连击',
    stageScoreMaxCombos: '最高连杀',
    stageScoreTotal: '总计',
    stageScoreBonus: (bonus) => `过关奖励 +${bonus}`,
    stageScoreContinueHint: '按射击键继续',

    gameOverTitle: '游戏结束',
    gameOverFinalStage: (n) => `最终关卡：第 ${n} 关`,
    gameOverPlayerScore: (playerNum, score) => `P${playerNum} 得分：${score}`,
    gameOverContinueHint: '按射击键继续',

    hiscoreTitle: '高分榜',
    hiscoreEmpty: '暂无记录',
    hiscoreStageShort: (n) => `第${String(n).padStart(2, '0')}关`,
    hiscoreReturnHint: '按回车或 ESC 键返回',

    modsTitle: '模组管理',
    modsHint: '启用、禁用或调整模组加载顺序。排序靠前的模组 Hook 会优先执行。',
    modsActiveSummary: (active, total) => `已启用 ${active}/${total}`,
    modsEmpty: '暂无已安装的模组。',
    modsSourceBuiltin: '内置',
    modsSourceCustom: '外部',
    modsDisableAll: '全部禁用',
    modsMoveUp: '上移',
    modsMoveDown: '下移',
    modsDepsLabel: (deps) => `依赖：${deps}`,
  },
};
