import type { SimulatorEntry } from './types';

export const SIMULATOR_REGISTRY: readonly SimulatorEntry[] = [
  {
    id: 'shredly',
    titleKey: 'sim.shredly',
    routePath: '/play/shredly',
    status: 'playable',
    name: {
      'zh-CN': 'Shredly · 触感碎纸机',
      en: 'Shredly · Tactile Shredder',
    },
    tagline: {
      'zh-CN': '原图进纸、柔性切割、真实落堆与箱体互动',
      en: 'Real image feed, flexible cuts, physical pile & bin interactions',
    },
    description: {
      'zh-CN':
        '将本地图片或合成示例送入滚轮，感受条状/段切/微粒切割与同步机械声。纯浏览器内存模拟，绝不修改或删除原图。',
      en: 'Feed local images or synthetic samples into real rollers with strip, cross, or micro cuts and synchronized mechanical sound. 100% local simulation — never modifies or deletes files.',
    },
    load: () => import('../simulators/shredly/ui/ShredlyPlanD'),
  },
  {
    id: 'printly',
    titleKey: 'sim.printly',
    routePath: '/play/printly',
    status: 'planned',
    name: {
      'zh-CN': 'Printly · 逐层创造',
      en: 'Printly · Layered Creation',
    },
    tagline: {
      'zh-CN': '规划中 · 原创桌面 FDM 逐层成型',
      en: 'Planned · Original desktop FDM layer-by-layer printing',
    },
    description: {
      'zh-CN': '将在 Shredly 正式体验验收后进入 D0 参考研究与原型阶段。',
      en: 'Scheduled for D0 reference research and prototyping after Shredly verification.',
    },
  },
  {
    id: 'crushly',
    titleKey: 'sim.crushly',
    routePath: '/play/crushly',
    status: 'planned',
    name: {
      'zh-CN': 'Crushly · 挤压与断裂',
      en: 'Crushly · Press & Fracture',
    },
    tagline: {
      'zh-CN': '规划中 · 受力形变与脆裂反馈',
      en: 'Planned · Tactile compression and fracture physics',
    },
    description: {
      'zh-CN': '将在后续阶段按 D0–D5 门禁独立验证。',
      en: 'Will follow the D0–D5 validation gate in a future phase.',
    },
  },
  {
    id: 'airly',
    titleKey: 'sim.airly',
    routePath: '/play/airly',
    status: 'planned',
    name: {
      'zh-CN': 'Airly · 风场与柔体',
      en: 'Airly · Wind & Ribbons',
    },
    tagline: {
      'zh-CN': '规划中 · 可控风场、丝带与风噪',
      en: 'Planned · Interactive wind field, strands & airflow acoustics',
    },
    description: {
      'zh-CN': '将在后续阶段按 D0–D5 门禁独立验证。',
      en: 'Will follow the D0–D5 validation gate in a future phase.',
    },
  },
] as const;

export function getPlayableSimulator(id: string): SimulatorEntry | null {
  const found = SIMULATOR_REGISTRY.find(
    (entry) => entry.id === id && entry.status === 'playable' && typeof entry.load === 'function',
  );
  return found ?? null;
}
