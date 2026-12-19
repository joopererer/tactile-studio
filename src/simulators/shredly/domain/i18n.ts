import type { CutMode, JobErrorCode, JobState, Language, MaterialPreference } from './types';

export interface CopyDictionary {
  appName: string;
  appSubtitle: string;
  milestoneBadge: string;
  modeSimulation: string;
  modeSimulationDesc: string;
  modeTrashLocked: string;
  modeTrashActive: string;
  modeTrashMock: string;
  modeTrashDesc: string;
  modeTrashMockDesc: string;
  trashConfirmTitle: string;
  trashConfirmBody: string;
  trashConfirmMockNote: string;
  trashConfirmProceed: string;
  trashConfirmCancel: string;
  undoCountdownPrefix: string;
  undoCancelDeleteBtn: string;
  undoCommittingLabel: string;
  undoMockBadge: string;
  trashCompletedTitle: string;
  trashCompletedSub: string;
  trashUnknownTitle: string;
  trashUnknownSub: string;
  crashRecoveryBanner: string;
  dropHintTitle: string;
  dropHintSub: string;
  dropActiveTitle: string;
  selectFileBtn: string;
  sampleBtn: string;
  clearPreviewBtn: string;
  shredBtn: string;
  shredAllBtn: string;
  addMoreBtn: string;
  resumeBatchBtn: string;
  pauseQueueBtn: string;
  resumeQueueBtn: string;
  stopBatchBtn: string;
  queueDetailsBtn: string;
  queueDetailsTitle: string;
  queueDetailsEmpty: string;
  queueRemoveCardLabel: string;
  queueClearAllBtn: string;
  queuePileLabel: string;
  queueMoreCount: string;
  queueExtractingLabel: string;
  queueAlignedLabel: string;
  queuePausedNote: string;
  queueBinFullNote: string;
  queueProgressLabel: string;
  pauseAnimBtn: string;
  resumeAnimBtn: string;
  cancelCurrentBtn: string;
  cancelShredBtn: string;
  pauseShredBtn: string;
  resumeShredBtn: string;
  shreddingLabel: string;
  pausedLabel: string;
  shredCompletedTitle: string;
  shredCompletedSub: string;
  binEmptyTitle: string;
  binPendingNote: string;
  binCountLabel: string;
  binCapacityLabel: string;
  binGroupSuffix: string;
  binShakeBtn: string;
  binShakeTooltip: string;
  binCompactBtn: string;
  binCompactTooltip: string;
  emptyBinBtn: string;
  emptyBinAccessibleLabel: string;
  emptyBinTooltip: string;
  binDetailsTitle: string;
  binDetailsCloseLabel: string;
  binDetailsFragments: string;
  binDetailsPaperEq: string;
  binDetailsPaperUnit: string;
  binDetailsCompacted: string;
  binDetailsStatusLabel: string;
  binDetailsStatusHealthy: string;
  binDetailsStatusNearFull: string;
  binDetailsStatusFull: string;
  binDetailsStatusClog: string;
  binDetailsStatusResource: string;
  binDetailsStatusMaxCompacted: string;
  volumeLabel: string;
  muteToggleLabel: string;
  unmuteToggleLabel: string;
  settingsBtnLabel: string;
  settingsTitle: string;
  settingsCloseLabel: string;
  settingsModeLabel: string;
  settingsSpeedLabel: string;
  settingsCutModeLabel: string;
  settingsMaterialLabel: string;
  settingsMaterialAutoDesc: string;
  settingsFreezeNote: string;
  settingsReducedMotionLabel: string;
  settingsAlwaysOnTopLabel: string;
  settingsAlwaysOnTopDesktopOnly: string;
  settingsLanguageLabel: string;
  settingsStatsLabel: string;
  settingsResetStatsBtn: string;
  settingsTestAudioLabel: string;
  settingsTestAudioBtn: string;
  settingsTestAudioNote: string;
  settingsAudioBlocked: string;
  settingsM3Notice: string;
  settingsM4MockNotice: string;
  settingsPortableEditionLabel: string;
  settingsStandardEditionLabel: string;
  portableReadOnlyNotice: string;
  cutModes: Record<CutMode, { label: string; desc: string }>;
  materials: Record<MaterialPreference, { label: string; desc: string }>;
  statusReady: string;
  statusPreviewLoaded: string;
  statusShredding: string;
  statusPaused: string;
  statusCompleted: string;
  statusPendingUndo: string;
  statusCommitting: string;
  statusError: string;
  statusRecycled: string;
  statusSimulated: string;
  keyboardHints: string;
  sampleNames: {
    receipt: string;
    dialog: string;
    wireframe: string;
  };
  jobStates: Record<JobState, string>;
  errors: Record<JobErrorCode, string>;
}

const ZH_CN: CopyDictionary = {
  appName: 'Shredly',
  appSubtitle: '碎碎 · 桌面碎纸机',
  milestoneBadge: '纯模拟运行',
  modeSimulation: '纯模拟模式',
  modeSimulationDesc: '当前仅在内存中预览与切割，绝不移动、修改或删除真实文件',
  modeTrashLocked: '清理模式（暂未开放）',
  modeTrashActive: '清理模式',
  modeTrashMock: '清理模式 (Mock 模拟验收)',
  modeTrashDesc: '拖入或选择的本地图片将在动画结束后倒计时 8 秒并移入系统回收站（示例图仍仅模拟）',
  modeTrashMockDesc: '当前运行于 Mock 模拟验收适配器：演示 8 秒撤销与提交锁定，绝不触碰真实文件或增加真实回收统计',
  trashConfirmTitle: '确认切换到清理模式？',
  trashConfirmBody: '启用后，本次会话中新导入的本地图片在碎纸动画结束并经过 8 秒撤销倒计时后将被移入系统回收站。示例图片仍仅模拟；重启软件会自动恢复为纯模拟模式。',
  trashConfirmMockNote: 'Mock 模拟提示：当前为隔离 Mock 验收模式，倒计时结束仅触发模拟提交，不会真正删除或移动任何文件。',
  trashConfirmProceed: '确认启用清理模式',
  trashConfirmCancel: '保持纯模拟',
  undoCountdownPrefix: '即将移入回收站',
  undoCancelDeleteBtn: '取消删除',
  undoCommittingLabel: '正在移入回收站…',
  undoMockBadge: '模拟验收 Mock',
  trashCompletedTitle: '已移入系统回收站',
  trashCompletedSub: '如需恢复，请前往系统回收站手动放回原处（本软件不执行永久删除）',
  trashUnknownTitle: '回收结果未知',
  trashUnknownSub: '系统回收调用状态未明确，为防误删已禁止自动重试。请手动检查原位置或系统回收站',
  crashRecoveryBanner: '检测到上次提交中断（未知状态，未自动重试），请检查原文件与系统回收站。',
  dropHintTitle: '拖入截图，或点击下方按钮',
  dropHintSub: '支持多图拖入（PNG / JPEG / WebP · 最多 10 张待处理）',
  dropActiveTitle: '松开鼠标，放入进纸托盘',
  selectFileBtn: '选择图片',
  sampleBtn: '示例图片',
  clearPreviewBtn: '移出纸张',
  shredBtn: '开始碎纸',
  shredAllBtn: '全部碎纸',
  addMoreBtn: '追加图片',
  resumeBatchBtn: '继续全部',
  pauseQueueBtn: '暂停队列',
  resumeQueueBtn: '继续队列',
  stopBatchBtn: '停止批次',
  queueDetailsBtn: '队列详情',
  queueDetailsTitle: '待处理队列详情',
  queueDetailsEmpty: '当前没有待处理卡片',
  queueRemoveCardLabel: '移除',
  queueClearAllBtn: '清空队列',
  queuePileLabel: '待处理照片卡堆',
  queueMoreCount: '另有',
  queueExtractingLabel: '正从卡堆抽出纸张…',
  queueAlignedLabel: '对齐进纸口准备切割…',
  queuePausedNote: '队列已暂停，待当前任务或继续指令',
  queueBinFullNote: '收集箱已达到容量或资源限制，保留待处理卡堆，可抖动、压实或清空后继续',
  queueProgressLabel: '批次进度',
  pauseAnimBtn: '暂停当前',
  resumeAnimBtn: '继续当前',
  cancelCurrentBtn: '取消当前',
  cancelShredBtn: '取消碎纸',
  pauseShredBtn: '暂停',
  resumeShredBtn: '继续',
  shreddingLabel: '正在进纸切割…',
  pausedLabel: '已暂停',
  shredCompletedTitle: '碎纸完成（纯模拟）',
  shredCompletedSub: '纸条已落入收集箱，可继续拖入或选择下一张截图',
  binEmptyTitle: '透明收集箱 · 待机中',
  binPendingNote: '纸屑将在透明箱内自然堆积',
  binCountLabel: '碎屑',
  binCapacityLabel: '容量',
  binGroupSuffix: '组代理',
  binShakeBtn: '抖一抖',
  binShakeTooltip: '轻晃收集箱让倾斜卡住的纸屑自然滑落并填平空隙',
  binCompactBtn: '压一压',
  binCompactTooltip: '降下虚拟机械压板将纸堆压实，释放更多可用空间',
  emptyBinBtn: '清空',
  emptyBinAccessibleLabel: '清空箱体',
  emptyBinTooltip: '仅清空虚拟收集箱中的纸条，不影响真实文件或系统回收站',
  binDetailsTitle: '收集箱容量详情',
  binDetailsCloseLabel: '收起',
  binDetailsFragments: '总视觉碎屑',
  binDetailsPaperEq: '等效原纸量',
  binDetailsPaperUnit: '标准箱占比',
  binDetailsCompacted: '已压实幅度',
  binDetailsStatusLabel: '箱体状态',
  binDetailsStatusHealthy: '空间充足 · 可继续',
  binDetailsStatusNearFull: '接近满箱 · 建议抖动或压实',
  binDetailsStatusFull: '物理已满 · 请压实或清空',
  binDetailsStatusClog: '出口局部堆高 · 请抖一抖散平',
  binDetailsStatusResource: '工程预算暂限 · 请稍候或清空',
  binDetailsStatusMaxCompacted: '已达材质压实极限',
  volumeLabel: '音量',
  muteToggleLabel: '静音 (M)',
  unmuteToggleLabel: '取消静音 (M)',
  settingsBtnLabel: '设置',
  settingsTitle: '机器设置',
  settingsCloseLabel: '关闭设置',
  settingsModeLabel: '运行模式',
  settingsSpeedLabel: '进纸速度',
  settingsCutModeLabel: '切割模式',
  settingsMaterialLabel: '纸张材质',
  settingsMaterialAutoDesc: '本地缩放纹理特征自动匹配（可在下方手动覆盖，不上传或持久化特征数据）',
  settingsFreezeNote: '每张图片开始处理时冻结当前切割模式、材质与速度；修改设置仅影响后续任务。',
  settingsReducedMotionLabel: '减少动态效果',
  settingsAlwaysOnTopLabel: '窗口置顶',
  settingsAlwaysOnTopDesktopOnly: '（仅桌面端可用）',
  settingsLanguageLabel: '界面语言',
  settingsStatsLabel: '本地统计（仅统计已确认操作）',
  settingsResetStatsBtn: '重置统计',
  settingsTestAudioLabel: '音效试听',
  settingsTestAudioBtn: '试听机械样本',
  settingsTestAudioNote: '播放一段本地机械与纸张合成样本，不创建任务或修改统计。',
  settingsAudioBlocked: '系统或浏览器限制音频输出，视觉碎纸继续正常运行。',
  settingsM3Notice: '安全说明：当前版本锁定纯模拟模式，所有图片预览与碎纸效果仅在本地内存处理，绝不修改或删除真实文件。',
  settingsM4MockNotice: '当前运行于隔离 Mock 验收适配器：可完整演示清理模式确认、8 秒撤销与状态竞争，但不会修改任何真实文件。',
  settingsPortableEditionLabel: '便携模式（数据保存在程序目录 ./data）',
  settingsStandardEditionLabel: '桌面标准模式（纯模拟）',
  portableReadOnlyNotice: '当前便携目录不可写，设置与统计仅在本次会话内存中生效；请解压至有写权限的目录以保留设置。',
  cutModes: {
    strip: { label: '经典条状', desc: '18–30 条竖直长纸条，经典顺滑碎纸手感' },
    cross: { label: '交叉段切', desc: '60–96 片纵横短纸段，逐行渐进释放' },
    micro: { label: '微粒碎纸', desc: '160–240 片细密微粒（分组刚体代理近似模拟）' },
  },
  materials: {
    auto: { label: '自动匹配', desc: '根据透明度、长宽比与色彩分布本地推测' },
    plain_paper: { label: '普通纸', desc: '经典韧性与干纸摩擦，默认平衡手感' },
    photo_paper: { label: '照片纸', desc: '较硬、高光涂布与清脆切片声' },
    thermal_paper: { label: '热敏纸', desc: '轻薄易卷曲、柔和沙沙声' },
    kraft_paper: { label: '牛皮纸', desc: '粗糙厚重、暖棕纸背与深沉撕裂声' },
    film: { label: '塑料薄膜', desc: '轻柔飘逸、反光表面与高弹性脆响' },
  },
  statusReady: '就绪 · 等待进纸',
  statusPreviewLoaded: '已装入进纸口',
  statusShredding: '正在进纸切割',
  statusPaused: '任务已暂停',
  statusCompleted: '模拟碎纸完成',
  statusPendingUndo: '8 秒撤销期',
  statusCommitting: '正在移入回收站',
  statusError: '操作未通过 / 已中止',
  statusRecycled: '已回收',
  statusSimulated: '模拟碎纸',
  keyboardHints: '快捷键：Enter 碎纸 · O 选图 · S 示例 · M 静音 · Esc 取消/清除',
  sampleNames: {
    receipt: '示例_消费小票.png',
    dialog: '示例_系统提醒截图.png',
    wireframe: '示例_界面草图.png',
  },
  jobStates: {
    queued: '已就绪',
    feeding: '咬合进纸中',
    shredding: '切割释放中',
    pending_undo: '等待撤销',
    committing: '移入回收站中',
    completed: '已完成',
    cancelled: '已取消',
    failed: '失败',
    unknown: '状态未知',
  },
  errors: {
    INVALID_FILE_TYPE: '仅支持 PNG、JPEG 或 WebP 格式的本地图片文件（扩展名、魔数与解码必须一致）。',
    FILE_TOO_LARGE: '图片体积超过 50 MiB 上限，已拒绝读取。',
    EMPTY_FILE: '文件为空，无法作为图片加载。',
    IMAGE_DECODE_FAILED: '图片解码失败或文件已损坏，原文件未被改动。',
    DIMENSIONS_TOO_LARGE: '图片像素总数超过 40 MP 上限，已拒绝解码。',
    QUEUE_FULL: '待处理队列已满（最多 10 张待处理图片），超出部分已保留在原位未导入。',
    BIN_FULL: '虚拟收集箱已满，请先压实、抖动或清空收集箱后再继续；清空不会影响历史统计或真实文件。',
    BIN_PHYSICALLY_FULL: '虚拟收集箱物理空间已满（已达 95% 占用或出口净空不足），可点击「压一压」「抖一抖」释放空间，或「清空」。',
    LOCAL_THROAT_CLOG: '出纸口下方局部纸屑堆高阻挡，箱体角落仍有空隙，请点击「抖一抖」或「压一压」散平纸堆后再继续。',
    RESOURCE_LIMIT: '已达当前单批动态物理或缓存内存安全上限（非物理满箱），请稍候纸屑沉降、或压实/清空后继续；原文件不受影响。',
    NO_COMPACT_HEADROOM: '纸堆已接近当前材质极限密度，无法继续压出更多物理空间，请清空收集箱。',
    DUPLICATE_IMAGE: '该图片已在当前任务中，已自动跳过重复导入。',
    TRASH_NOT_AVAILABLE: '当前环境或构建未启用真实回收站权限，已锁定为纯模拟模式。',
    INVALID_STATE_TRANSITION: '无效的任务状态转换。',
    CANCELLED_BY_USER: '已取消当前任务并保持原文件完整，已释放预览资源。',
    COMMIT_IN_PROGRESS: '正在移入系统回收站，当前阶段不可取消。',
    FILE_IDENTITY_CHANGED: '授权后原文件身份、属性或内容发生变化，已安全中止回收。',
    UNSAFE_FILE_LOCATION: '拒绝非普通本地文件（符号链接、重解析点、硬链接、网络盘、云占位或设备路径）。',
    TRASH_MOVE_FAILED: '移入系统回收站失败，原文件未被永久删除，请检查目标状态。',
    TRASH_OUTCOME_UNKNOWN: '系统回收结果未知，未自动重试。请检查原位置与系统回收站。',
    UNAUTHORIZED_JOB: '未授权或会话不匹配的任务请求，已被后端拒绝。',
    PREVIEW_TOO_EARLY: '动画尚未完成最短机械时长，拒绝提前触发结束状态。',
    IPC_ERROR: '桌面端后端通信异常，原文件未被改动。',
    UNKNOWN_ERROR: '发生未预期错误，原文件未受影响。',
  },
};

const EN: CopyDictionary = {
  appName: 'Shredly',
  appSubtitle: 'Tactile Screenshot Shredder',
  milestoneBadge: 'Simulation',
  modeSimulation: 'Simulation Only',
  modeSimulationDesc: 'In-memory preview and slicing only. Never modifies, moves, or deletes files.',
  modeTrashLocked: 'Trash Mode (Locked)',
  modeTrashActive: 'Trash Mode',
  modeTrashMock: 'Trash Mode (Mock Harness)',
  modeTrashDesc: 'Local files enter an 8s undo countdown after shredding before moving to OS Trash (samples stay simulation).',
  modeTrashMockDesc: 'Running on isolated Mock harness: demonstrates 8s undo and commit locking without touching real files or real stats.',
  trashConfirmTitle: 'Enable Trash Mode for this session?',
  trashConfirmBody: 'Newly imported local images will move to the OS Recycle Bin / Trash after shredding plus an 8-second undo countdown. Samples stay simulation-only, and restarting resets to Simulation.',
  trashConfirmMockNote: 'Mock Harness Note: Commits run against the in-memory mock adapter only—no real files are moved or deleted.',
  trashConfirmProceed: 'Enable Trash Mode',
  trashConfirmCancel: 'Stay in Simulation',
  undoCountdownPrefix: 'Moving to Trash in',
  undoCancelDeleteBtn: 'Cancel Delete',
  undoCommittingLabel: 'Moving to Recycle Bin…',
  undoMockBadge: 'Mock Harness',
  trashCompletedTitle: 'Moved to OS Recycle Bin',
  trashCompletedSub: 'To restore, recover the file manually from your OS Trash / Recycle Bin (never permanently deleted).',
  trashUnknownTitle: 'Trash Outcome Unknown',
  trashUnknownSub: 'System trash outcome could not be confirmed; auto-retry is blocked. Check the original folder and OS Trash.',
  crashRecoveryBanner: 'Previous commit was interrupted (unknown outcome, not retried). Please check original folder and OS Trash.',
  dropHintTitle: 'Drop a screenshot or pick a file',
  dropHintSub: 'Supports batch drop (PNG / JPEG / WebP · up to 10 pending)',
  dropActiveTitle: 'Release to place photos onto feed tray',
  selectFileBtn: 'Choose Images',
  sampleBtn: 'Sample',
  clearPreviewBtn: 'Eject',
  shredBtn: 'Shred',
  shredAllBtn: 'Shred All',
  addMoreBtn: 'Add More',
  resumeBatchBtn: 'Resume All',
  pauseQueueBtn: 'Pause Queue',
  resumeQueueBtn: 'Resume Queue',
  stopBatchBtn: 'Stop Batch',
  queueDetailsBtn: 'Queue',
  queueDetailsTitle: 'Pending Card Stack Queue',
  queueDetailsEmpty: 'No pending cards remaining',
  queueRemoveCardLabel: 'Remove',
  queueClearAllBtn: 'Clear Queue',
  queuePileLabel: 'Pending Photo Stack',
  queueMoreCount: 'more',
  queueExtractingLabel: 'Drawing card from stack…',
  queueAlignedLabel: 'Aligning with feed throat…',
  queuePausedNote: 'Queue paused after current card',
  queueBinFullNote: 'Collector bin hit capacity or resource cap—pending stack preserved until space is freed',
  queueProgressLabel: 'Batch',
  pauseAnimBtn: 'Pause Anim',
  resumeAnimBtn: 'Resume Anim',
  cancelCurrentBtn: 'Cancel Job',
  cancelShredBtn: 'Cancel',
  pauseShredBtn: 'Pause',
  resumeShredBtn: 'Resume',
  shreddingLabel: 'Feeding & shredding…',
  pausedLabel: 'Paused',
  shredCompletedTitle: 'Shred Completed (Simulation)',
  shredCompletedSub: 'Strips settled in bin. Drop or pick another screenshot.',
  binEmptyTitle: 'Clear Collector Bin · Standby',
  binPendingNote: 'Shredded strips settle inside the clear bin',
  binCountLabel: 'Shreds',
  binCapacityLabel: 'Cap',
  binGroupSuffix: 'groups',
  binShakeBtn: 'Shake',
  binShakeTooltip: 'Gently shake the bin so bridged strips slide and settle into pockets',
  binCompactBtn: 'Compact',
  binCompactTooltip: 'Lower the virtual press plate to compact paper layers and free room',
  emptyBinBtn: 'Empty',
  emptyBinAccessibleLabel: 'Empty Bin',
  emptyBinTooltip: 'Clears virtual strips in the collector bin only. Never touches real files or OS Trash.',
  binDetailsTitle: 'Bin Capacity Details',
  binDetailsCloseLabel: 'Close',
  binDetailsFragments: 'Visual pieces',
  binDetailsPaperEq: 'Conserved paper',
  binDetailsPaperUnit: 'bin eq.',
  binDetailsCompacted: 'Compacted',
  binDetailsStatusLabel: 'Status',
  binDetailsStatusHealthy: 'Ready',
  binDetailsStatusNearFull: 'Near full · Shake or Compact suggested',
  binDetailsStatusFull: 'Physically full · Compact or Empty',
  binDetailsStatusClog: 'Local throat pile-up · Shake to level',
  binDetailsStatusResource: 'Safety resource cap · Wait or Empty',
  binDetailsStatusMaxCompacted: 'Max compaction reached',
  volumeLabel: 'Volume',
  muteToggleLabel: 'Mute (M)',
  unmuteToggleLabel: 'Unmute (M)',
  settingsBtnLabel: 'Settings',
  settingsTitle: 'Shredder Settings',
  settingsCloseLabel: 'Close Settings',
  settingsModeLabel: 'Operation Mode',
  settingsSpeedLabel: 'Feed Speed',
  settingsCutModeLabel: 'Cut Pattern',
  settingsMaterialLabel: 'Paper Material',
  settingsMaterialAutoDesc: 'Local scaled-texture heuristic matching (never uploaded or persisted; manual override supported)',
  settingsFreezeNote: 'Cut pattern, material, and speed freeze when each card starts shredding; changes apply to subsequent jobs.',
  settingsReducedMotionLabel: 'Reduced Motion',
  settingsAlwaysOnTopLabel: 'Always on Top',
  settingsAlwaysOnTopDesktopOnly: '(Desktop App Only)',
  settingsLanguageLabel: 'Language',
  settingsStatsLabel: 'Local Stats (Counters Only)',
  settingsResetStatsBtn: 'Reset Stats',
  settingsTestAudioLabel: 'Sound Preview',
  settingsTestAudioBtn: 'Test Shredder Sound',
  settingsTestAudioNote: 'Plays a short local synthesized shredder sample without creating jobs or stats.',
  settingsAudioBlocked: 'Web Audio blocked or unavailable. Visual shredding continues without sound.',
  settingsM3Notice: 'Safety Notice: This build stays locked in Simulation Mode. Previews and shredding run strictly in local memory and never touch real files.',
  settingsM4MockNotice: 'Isolated Mock Harness active: exercises Trash confirmation, 8s undo, and race locks without modifying real files.',
  settingsPortableEditionLabel: 'Portable Edition (data stored under ./data)',
  settingsStandardEditionLabel: 'Desktop Edition (Simulation Only)',
  portableReadOnlyNotice: 'Portable directory is read-only; preferences and counters stay in memory for this session.',
  cutModes: {
    strip: { label: 'Strip Cut', desc: '18–30 classic vertical strips' },
    cross: { label: 'Cross Cut', desc: '60–96 short segments released row by row' },
    micro: { label: 'Micro Cut', desc: '160–240 fine chips (grouped rigid-body proxy approximation)' },
  },
  materials: {
    auto: { label: 'Auto Match', desc: 'Local aspect, alpha & tone heuristic' },
    plain_paper: { label: 'Plain Paper', desc: 'Balanced dry-paper flex and sound' },
    photo_paper: { label: 'Photo Paper', desc: 'Stiff, glossy sheen, crisp cut' },
    thermal_paper: { label: 'Thermal Paper', desc: 'Thin, curly receipt stock, soft rustle' },
    kraft_paper: { label: 'Kraft Paper', desc: 'Coarse, heavy brown backing, deep tear' },
    film: { label: 'Plastic Film', desc: 'Light, specular crinkle, bouncy settle' },
  },
  statusReady: 'Ready · Idle',
  statusPreviewLoaded: 'Loaded at slot',
  statusShredding: 'Shredding',
  statusPaused: 'Paused',
  statusCompleted: 'Simulation complete',
  statusPendingUndo: '8s Undo window',
  statusCommitting: 'Moving to Trash',
  statusError: 'Blocked / Failed',
  statusRecycled: 'Recycled',
  statusSimulated: 'Shredded',
  keyboardHints: 'Keys: Enter Shred · O Open · S Sample · M Mute · Esc Cancel/Eject',
  sampleNames: {
    receipt: 'sample_receipt.png',
    dialog: 'sample_system_alert.png',
    wireframe: 'sample_ui_sketch.png',
  },
  jobStates: {
    queued: 'Queued',
    feeding: 'Feeding',
    shredding: 'Shredding',
    pending_undo: 'Pending Undo',
    committing: 'Moving to Trash',
    completed: 'Completed',
    cancelled: 'Cancelled',
    failed: 'Failed',
    unknown: 'Unknown',
  },
  errors: {
    INVALID_FILE_TYPE: 'Only local PNG, JPEG, or WebP images are supported (extension, magic bytes & decode must match).',
    FILE_TOO_LARGE: 'Image exceeds the 50 MiB safety limit.',
    EMPTY_FILE: 'File is empty and cannot be decoded.',
    IMAGE_DECODE_FAILED: 'Image failed to decode or is corrupted. Original file untouched.',
    DIMENSIONS_TOO_LARGE: 'Image exceeds the 40 MP pixel budget.',
    QUEUE_FULL: 'Pending queue limit reached (max 10 pending images). Excess items were left untouched.',
    BIN_FULL: 'Collector bin is full. Compact, Shake, or Empty the virtual bin to continue; stats and real files are unaffected.',
    BIN_PHYSICALLY_FULL: 'Collector bin is physically full (95%+ occupancy or zero throat clearance). Click Compact, Shake, or Empty to continue.',
    LOCAL_THROAT_CLOG: 'Paper piled high beneath the cutter slot while bin space remains. Click Shake or Compact to level the heap.',
    RESOURCE_LIMIT: 'Runtime reached an engineering physics or texture/cache budget limit (not physically full). Wait briefly for settling, or Compact/Empty to continue.',
    NO_COMPACT_HEADROOM: 'Paper layers reached maximum realistic compaction density for this material. Please Empty the bin.',
    DUPLICATE_IMAGE: 'This image is already active in the queue.',
    TRASH_NOT_AVAILABLE: 'Trash mode is locked in this runtime; simulation mode only.',
    INVALID_STATE_TRANSITION: 'Invalid job state transition.',
    CANCELLED_BY_USER: 'Cancelled active job, kept original file intact, and released preview memory.',
    COMMIT_IN_PROGRESS: 'Move to Recycle Bin is already committing and cannot be cancelled.',
    FILE_IDENTITY_CHANGED: 'Target file identity, attributes, or content changed after authorization; aborted safely.',
    UNSAFE_FILE_LOCATION: 'Rejected non-ordinary local file (symlink, junction/reparse point, hardlink, network share, cloud placeholder, or device).',
    TRASH_MOVE_FAILED: 'Moving file to OS Trash failed. No permanent deletion occurred; original file remains untouched.',
    TRASH_OUTCOME_UNKNOWN: 'OS Trash outcome is unknown; auto-retry is blocked. Check original path and Recycle Bin.',
    UNAUTHORIZED_JOB: 'Unauthorized job ID or stale window session rejected.',
    PREVIEW_TOO_EARLY: 'Completion arrived before minimum mechanical shred duration.',
    IPC_ERROR: 'Desktop IPC error; original file untouched.',
    UNKNOWN_ERROR: 'Unexpected error. Original file untouched.',
  },
};

export function getCopy(language: Language): CopyDictionary {
  return language === 'en' ? EN : ZH_CN;
}
