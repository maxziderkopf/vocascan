/**
 * App-Shell: eigene, sehr schlanke Navigation (kein Router nötig) plus Tab-Leiste.
 * Der Bildschirm-Zustand ist ein einfacher Stack, damit „Zurück" immer funktioniert.
 */
import { useEffect, useState } from 'react';
import { initStore, useStore } from './lib/store';
import { Home } from './screens/Home';
import { Scan, type ScanOutcome } from './screens/Scan';
import { Review } from './screens/Review';
import { Sets } from './screens/Sets';
import { SetDetail } from './screens/SetDetail';
import { Learn } from './screens/Learn';
import { Progress } from './screens/Progress';
import { Settings } from './screens/Settings';
import { Loading } from './components/ui';

export type LearnMode = 'write' | 'choice' | 'flash' | 'reverse';

export type Screen =
  | { name: 'home' }
  | { name: 'scan'; addToSetId?: string }
  | { name: 'review' }
  | { name: 'sets' }
  | { name: 'setDetail'; setId: string; flash?: string }
  // nonce identifiziert eine konkrete Lernrunde; wird beim Navigieren gesetzt.
  | { name: 'learn'; setId: string; mode: LearnMode; nonce?: number }
  | { name: 'progress' }
  | { name: 'settings' };

export function App() {
  const { ready } = useStore();
  const [screen, setScreen] = useState<Screen>({ name: 'home' });
  const [outcome, setOutcome] = useState<ScanOutcome | null>(null);

  useEffect(() => {
    void initStore();
  }, []);

  // Hardware-Zurück-Taste (Android) sinnvoll behandeln.
  useEffect(() => {
    history.replaceState({ screen: 'root' }, '');
    const onPop = () => {
      setScreen((current) => (current.name === 'home' ? current : { name: 'home' }));
      history.pushState({ screen: 'app' }, '');
    };
    history.pushState({ screen: 'app' }, '');
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  function go(next: Screen) {
    // Jede Lernrunde bekommt eine eigene Kennung. Sie muss beim Navigieren
    // entstehen – nicht beim Rendern, sonst würde die laufende Runde bei jeder
    // gespeicherten Antwort neu starten.
    setScreen(
      next.name === 'learn' && next.nonce === undefined ? { ...next, nonce: Date.now() } : next,
    );
    window.scrollTo({ top: 0 });
  }

  if (!ready) {
    return (
      <div className="app">
        <Loading label="VocaScan wird geladen …" />
      </div>
    );
  }

  const showTabs = ['home', 'sets', 'progress', 'settings'].includes(screen.name);

  return (
    <div className="app">
      {screen.name === 'home' && <Home go={go} />}

      {screen.name === 'scan' && (
        <Scan
          go={go}
          addToSetId={screen.addToSetId}
          onDone={(result) => {
            setOutcome(result);
            go({ name: 'review' });
          }}
        />
      )}

      {screen.name === 'review' &&
        (outcome ? (
          <Review outcome={outcome} go={go} />
        ) : (
          <Scan go={go} onDone={(r) => { setOutcome(r); go({ name: 'review' }); }} />
        ))}

      {screen.name === 'sets' && <Sets go={go} />}
      {screen.name === 'setDetail' && (
        <SetDetail setId={screen.setId} flash={screen.flash} go={go} />
      )}
      {screen.name === 'learn' && (
        // key erzwingt eine frische Runde, wenn derselbe Modus erneut gestartet wird.
        <Learn
          key={`${screen.setId}-${screen.mode}-${screen.nonce ?? 0}`}
          setId={screen.setId}
          mode={screen.mode}
          go={go}
        />
      )}
      {screen.name === 'progress' && <Progress go={go} />}
      {screen.name === 'settings' && <Settings go={go} />}

      {showTabs && (
        <nav className="tabbar">
          <TabButton active={screen.name === 'home'} icon="🏠" label="Start" onClick={() => go({ name: 'home' })} />
          <TabButton active={false} icon="📷" label="Scannen" onClick={() => go({ name: 'scan' })} />
          <TabButton active={screen.name === 'sets'} icon="📚" label="Lernsets" onClick={() => go({ name: 'sets' })} />
          <TabButton
            active={screen.name === 'progress'}
            icon="📊"
            label="Fortschritt"
            onClick={() => go({ name: 'progress' })}
          />
          <TabButton
            active={screen.name === 'settings'}
            icon="⚙️"
            label="Mehr"
            onClick={() => go({ name: 'settings' })}
          />
        </nav>
      )}
    </div>
  );
}

function TabButton({
  active,
  icon,
  label,
  onClick,
}: {
  active: boolean;
  icon: string;
  label: string;
  onClick: () => void;
}) {
  return (
    <button className={active ? 'active' : ''} onClick={onClick}>
      <span className="ico" aria-hidden>
        {icon}
      </span>
      <span>{label}</span>
    </button>
  );
}
