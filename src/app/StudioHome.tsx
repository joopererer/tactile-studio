import { usePwaController } from '../shared/pwa/usePwaController';
import { useSettingsStore } from '../simulators/shredly/stores/settingsStore';
import { SIMULATOR_REGISTRY } from '../studio/registry';

interface StudioHomeProps {
  onLaunchSimulator: (simulatorId: string) => void;
}

export function StudioHome({ onLaunchSimulator }: StudioHomeProps) {
  const language = useSettingsStore((s) => s.language);
  const setLanguage = useSettingsStore((s) => s.setLanguage);
  const pwa = usePwaController();
  const isEn = language === 'en';

  const playable = SIMULATOR_REGISTRY.filter((s) => s.status === 'playable');
  const planned = SIMULATOR_REGISTRY.filter((s) => s.status === 'planned');

  return (
    <div className="ts-home-root" data-testid="studio-home">
      <header className="ts-home-header">
        <div className="ts-home-brand">
          <span className="ts-brand-dot" aria-hidden="true" />
          <span className="ts-brand-wordmark">TACTILE STUDIO</span>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {pwa.canInstall ? (
            <button
              type="button"
              className="ts-home-lang-btn"
              data-testid="pwa-install-btn"
              style={{
                background: 'rgba(217, 93, 57, 0.2)',
                borderColor: 'rgba(217, 93, 57, 0.55)',
                color: '#ffd9cd',
              }}
              onClick={() => {
                void pwa.promptInstall();
              }}
            >
              {isEn ? 'Install App' : '安装应用'}
            </button>
          ) : null}
          <button
            type="button"
            className="ts-home-lang-btn"
            data-testid="home-lang-toggle"
            onClick={() => {
              setLanguage(isEn ? 'zh-CN' : 'en');
            }}
          >
            {isEn ? '中文' : 'EN'}
          </button>
        </div>
      </header>

      {pwa.updateAvailable ? (
        <div
          role="status"
          data-testid="pwa-update-banner"
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 10,
            padding: '8px 14px',
            background: 'rgba(217, 93, 57, 0.16)',
            borderBottom: '1px solid rgba(217, 93, 57, 0.35)',
            fontSize: 12,
            color: '#ffe2d8',
          }}
        >
          <span>
            {isEn
              ? 'New version ready. Close all open tabs and reopen to activate safely (current session is unaffected).'
              : '发现新版本，关闭所有已打开窗口并重新打开后将自动启用（当前会话不受影响）。'}
          </span>
        </div>
      ) : null}

      {pwa.isOffline ? (
        <div
          role="status"
          data-testid="pwa-offline-banner"
          style={{
            textAlign: 'center',
            padding: '6px 12px',
            background: 'rgba(73, 182, 117, 0.12)',
            borderBottom: '1px solid rgba(73, 182, 117, 0.3)',
            fontSize: 12,
            color: '#a9ecc3',
          }}
        >
          {isEn
            ? 'Offline mode active · Cached app runs 100% locally.'
            : '当前离线模式 · 已缓存应用可纯本地正常运行。'}
        </div>
      ) : null}

      <main className="ts-home-main">
        <section className="ts-hero">
          <p className="ts-hero-kicker">
            {isEn ? 'DIGITAL TACTILE WORKBENCH' : '数字触感工作室'}
          </p>
          <h1 className="ts-hero-title">Little simulations. Real satisfaction.</h1>
          <p className="ts-hero-sub">
            {isEn
              ? 'Hands-on mechanical and material simulations with authentic motion, texture, and sound. No login, no pressure, 100% local in your browser.'
              : '随时进入的数字触感工作室：亲手操作机器与材料，感受可信的物理运动、纹理与声音。无登录、无压力，全部处理留在本地浏览器内存。'}
          </p>
        </section>

        <section className="ts-playable-section" aria-label={isEn ? 'Available Simulators' : '可体验模拟器'}>
          {playable.map((sim) => (
            <article key={sim.id} className="ts-featured-card" data-testid={`sim-card-${sim.id}`}>
              <div className="ts-featured-badge-row">
                <span className="ts-status-pill is-live">
                  {isEn ? 'FLAGSHIP #1 · CORE FROZEN · PWA' : '一号模拟器 · 核心已冻结 · PWA'}
                </span>
                <span className="ts-privacy-pill">
                  {isEn ? 'Local Memory Only · Zero Deletion' : '纯本地模拟 · 不修改或删除原图'}
                </span>
              </div>

              <h2 className="ts-featured-name">{sim.name[language]}</h2>
              <p className="ts-featured-tagline">{sim.tagline[language]}</p>
              <p className="ts-featured-desc">{sim.description[language]}</p>

              <div className="ts-featured-footer">
                <button
                  type="button"
                  className="ts-launch-btn"
                  data-testid="launch-shredly"
                  onClick={() => {
                    onLaunchSimulator(sim.id);
                  }}
                >
                  {isEn ? 'Open Shredly →' : '进入 Shredly →'}
                </button>
                <span className="ts-route-hint">/play/shredly</span>
              </div>
            </article>
          ))}
        </section>

        <section className="ts-planned-section" aria-label={isEn ? 'Future Explorations' : '后续规划'}>
          <h3 className="ts-section-heading">
            {isEn ? 'Future Roadmap (Not Yet Built)' : '后续探索方向（尚未开放）'}
          </h3>
          <div className="ts-planned-grid">
            {planned.map((sim) => (
              <div key={sim.id} className="ts-planned-card" aria-disabled="true">
                <span className="ts-planned-tag">{isEn ? 'Planned' : '规划中'}</span>
                <strong>{sim.name[language]}</strong>
                <p>{sim.tagline[language]}</p>
              </div>
            ))}
          </div>
        </section>
      </main>

      {pwa.isIosSafari ? (
        <div
          data-testid="pwa-ios-hint"
          style={{
            textAlign: 'center',
            fontSize: 12,
            color: 'rgba(243, 237, 227, 0.72)',
            padding: '8px 16px 0',
          }}
        >
          {isEn
            ? 'Tip: On Safari, tap Share → Add to Home Screen for full-screen app mode.'
            : '提示：在 Safari 中点击“分享”→“添加到主屏幕”，即可全屏离线使用。'}
        </div>
      ) : null}

      <footer className="ts-home-footer">
        <span>
          {isEn
            ? `Tactile Studio v${__TACTILE_APP_VERSION__} · Pure Simulation · No Account · No Telemetry`
            : `Tactile Studio v${__TACTILE_APP_VERSION__} · 纯本地模拟 · 无账号 · 无遥测 · 不删除真实文件`}
        </span>
      </footer>
    </div>
  );
}
