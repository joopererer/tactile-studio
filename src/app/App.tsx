import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useState,
} from 'react';
import { getPlayableSimulator } from '../studio/registry';
import {
  type AppRoute,
  parseRouteFromPathname,
  toAppUrl,
} from './router';
import { StudioHome } from './StudioHome';

const LazyShredly = lazy(() => import('../simulators/shredly/ui/ShredlyPlanD'));
const LazyLabHub = __TACTILE_LAB_ROUTES__
  ? lazy(() => import('../prototypes/w1_1a/W11aLabHub'))
  : null;
const LazyHmiLab = __TACTILE_LAB_ROUTES__
  ? lazy(() => import('../prototypes/w1_1a/ShredlyHmiLab'))
  : null;
const LazyPhysicsLab = __TACTILE_LAB_ROUTES__
  ? lazy(() => import('../prototypes/w1_1a/PaperPhysicsLab'))
  : null;

export function App() {
  const [route, setRoute] = useState<AppRoute>(() =>
    parseRouteFromPathname(window.location.pathname),
  );

  useEffect(() => {
    const onPopState = () => {
      setRoute(parseRouteFromPathname(window.location.pathname));
    };
    window.addEventListener('popstate', onPopState);
    return () => {
      window.removeEventListener('popstate', onPopState);
    };
  }, []);

  const navigate = useCallback((routePath: string) => {
    const url = toAppUrl(routePath);
    if (window.location.pathname !== url) {
      window.history.pushState(null, '', url);
    }
    setRoute(parseRouteFromPathname(url));
  }, []);

  const handleLaunchSimulator = useCallback(
    (simulatorId: string) => {
      const entry = getPlayableSimulator(simulatorId);
      if (!entry) return;
      navigate(entry.routePath);
    },
    [navigate],
  );

  const handleBackHome = useCallback(() => {
    navigate('/');
  }, [navigate]);

  if (
    typeof __TACTILE_LAB_ROUTES__ !== 'undefined' &&
    __TACTILE_LAB_ROUTES__ &&
    route.kind === 'lab'
  ) {
    return (
      <Suspense
        fallback={
          <div className="ts-loading-shell" role="status">
            <span>Loading W1.1a Lab...</span>
          </div>
        }
      >
        {route.labId === 'hub' && LazyLabHub ? (
          <LazyLabHub onNavigate={navigate} />
        ) : route.labId === 'hmi-a' && LazyHmiLab ? (
          <LazyHmiLab variant="hmi-a" onNavigate={navigate} />
        ) : route.labId === 'hmi-b' && LazyHmiLab ? (
          <LazyHmiLab variant="hmi-b" onNavigate={navigate} />
        ) : LazyPhysicsLab ? (
          <LazyPhysicsLab onNavigate={navigate} />
        ) : null}
      </Suspense>
    );
  }

  const activeEntry =
    route.kind === 'simulator' ? getPlayableSimulator(route.simulatorId) : null;

  if (activeEntry?.id === 'shredly') {
    return (
      <Suspense
        fallback={
          <div className="ts-loading-shell" role="status">
            <span>Loading {activeEntry.id}...</span>
          </div>
        }
      >
        <LazyShredly onBackHome={handleBackHome} />
      </Suspense>
    );
  }

  return <StudioHome onLaunchSimulator={handleLaunchSimulator} />;
}
