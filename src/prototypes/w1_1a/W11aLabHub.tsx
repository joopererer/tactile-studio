import '../../simulators/shredly/ui/planD.css';
import './w11aLab.css';

export interface W11aLabHubProps {
  onNavigate: (path: string) => void;
}

export default function W11aLabHub({ onNavigate }: W11aLabHubProps) {
  return (
    <div className="lab-hub-root" data-testid="w11a-lab-hub">
      <header className="lab-topbar">
        <div className="lab-topbar-left">
          <button
            type="button"
            className="pd-icon-btn"
            onClick={() => {
              onNavigate('/');
            }}
          >
            ← Tactile Studio
          </button>
          <span className="lab-proto-pill">W1.1a 评审实验室（仅开发/评审预览可见）</span>
        </div>
      </header>

      <main className="lab-hub-main">
        <div>
          <h1 style={{ margin: '0 0 8px', fontSize: 28 }}>
            Shredly W1.1a · HMI 与柔性纸张对照实验台
          </h1>
          <p style={{ margin: 0, color: 'rgba(243,237,227,0.74)', lineHeight: 1.6 }}>
            以下入口均运行在 100% 浏览器本地纯模拟模式下（零上传、零真实删除），共享已修复的 P0 多图显示队列。
            请负责人体验后确认 HMI 方向（A / B / 融合）与柔性纸张方案（P1 / P2），再进入 W1.1b 正式集成。
          </p>
        </div>

        <div className="lab-hub-grid">
          <article className="lab-hub-card">
            <span className="lab-proto-pill" style={{ alignSelf: 'flex-start' }}>
              HMI 原型 A
            </span>
            <h2>顶部独立纸堆 + 狭长真实进纸槽</h2>
            <p>
              去掉顶部大白框，改用狭长真实金属槽口；多图以扇形纸堆悬浮在槽口上方。配备连续拖动音量旋钮、三档切法黑白图标，以及手机端零滚动底部控制坞。
            </p>
            <button
              type="button"
              className="pd-btn pd-btn-accent"
              data-testid="open-hmi-a"
              onClick={() => {
                onNavigate('/lab/hmi-a');
              }}
            >
              体验 HMI A (/lab/hmi-a) →
            </button>
          </article>

          <article className="lab-hub-card">
            <span className="lab-proto-pill" style={{ alignSelf: 'flex-start' }}>
              HMI 原型 B（桌面推荐）
            </span>
            <h2>外部侧边纸堆 + 更大机器主体</h2>
            <p>
              桌面/宽屏下把待碎纸堆移至机身外侧独立托盘，让狭长进纸口与透明收集箱获得更大视野；手机竖屏自动切为顶部紧凑纸条 + 底部零滚动操作坞。
            </p>
            <button
              type="button"
              className="pd-btn pd-btn-accent"
              data-testid="open-hmi-b"
              onClick={() => {
                onNavigate('/lab/hmi-b');
              }}
            >
              体验 HMI B (/lab/hmi-b) →
            </button>
          </article>

          <article className="lab-hub-card">
            <span className="lab-proto-pill" style={{ alignSelf: 'flex-start' }}>
              物理实验 P0 / P1 / P2
            </span>
            <h2>柔性纸张同种子同屏对比</h2>
            <p>
              同一固定种子、同一小票纹理、同一材质下并排对比 P0（W1.0 基线）、P1（轻量柔性连续中心线+螺旋扭转）与 P2（局部 5 节点 PBD 弹性链），支持同步抖动/压实与 5 种材质切换。
            </p>
            <button
              type="button"
              className="pd-btn pd-btn-accent"
              data-testid="open-paper-physics"
              onClick={() => {
                onNavigate('/lab/paper-physics');
              }}
            >
              进入物理实验 (/lab/paper-physics) →
            </button>
          </article>

          <article className="lab-hub-card">
            <span className="pd-mode-chip" style={{ alignSelf: 'flex-start' }}>
              现有主入口（已含 P0 修复）
            </span>
            <h2>W1.0 方案 D 正式入口</h2>
            <p>
              保留现有 /play/shredly 布局不变，已优先修复 P0 多张图片载入后无法显示故障，并补齐单张移除与清空队列能力。
            </p>
            <button
              type="button"
              className="pd-btn"
              onClick={() => {
                onNavigate('/play/shredly');
              }}
            >
              打开 /play/shredly →
            </button>
          </article>
        </div>
      </main>
    </div>
  );
}
