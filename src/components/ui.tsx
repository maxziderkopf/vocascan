/** Wiederverwendbare UI-Bausteine. */
import type { ReactNode } from 'react';
import type { SetProgress } from '../srs/scheduler';

export function TopBar({
  title,
  onBack,
  action,
}: {
  title: string;
  onBack?: () => void;
  action?: ReactNode;
}) {
  return (
    <header className="topbar">
      {onBack && (
        <button className="icon-btn" onClick={onBack} aria-label="Zurück">
          ←
        </button>
      )}
      <h1>{title}</h1>
      {action}
    </header>
  );
}

export function ProgressBar({ progress }: { progress: SetProgress }) {
  const total = Math.max(1, progress.total);
  const pct = (n: number) => `${(n / total) * 100}%`;
  return (
    <div className="progress-track" role="img" aria-label={`${progress.known} von ${progress.total} gelernt`}>
      <span className="bar-known" style={{ width: pct(progress.known) }} />
      <span className="bar-learning" style={{ width: pct(progress.learning + progress.shaky) }} />
      <span className="bar-difficult" style={{ width: pct(progress.difficult) }} />
    </div>
  );
}

export function Stat({ value, name }: { value: ReactNode; name: string }) {
  return (
    <div className="stat">
      <div className="value">{value}</div>
      <div className="name">{name}</div>
    </div>
  );
}

export function Notice({
  kind = 'warn',
  children,
}: {
  kind?: 'warn' | 'info' | 'bad';
  children: ReactNode;
}) {
  const icon = kind === 'bad' ? '⛔' : kind === 'info' ? 'ℹ️' : '⚠️';
  return (
    <div className={`notice ${kind === 'warn' ? '' : kind}`}>
      <span aria-hidden>{icon}</span>
      <div>{children}</div>
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  text,
  action,
}: {
  icon: string;
  title: string;
  text: string;
  action?: ReactNode;
}) {
  return (
    <div className="center-empty">
      <div className="big" aria-hidden>
        {icon}
      </div>
      <h2>{title}</h2>
      <p className="muted">{text}</p>
      {action}
    </div>
  );
}

export function Loading({ label, progress }: { label: string; progress?: number }) {
  return (
    <div className="center-empty">
      <div className="spinner" />
      <p style={{ fontWeight: 600 }}>{label}</p>
      {typeof progress === 'number' && (
        <div className="progress-track" style={{ width: '70%' }}>
          <span className="bar-learning" style={{ width: `${Math.round(progress * 100)}%` }} />
        </div>
      )}
    </div>
  );
}
