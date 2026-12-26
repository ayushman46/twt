import { TriangleAlert } from 'lucide-react';
import { Component, type ReactNode } from 'react';
import { t } from '@/i18n/core';
import { Button, EmptyState, Page } from './ui/primitives';

interface Props {
  children: ReactNode;
  /** Changing this (for example the current screen) clears a previous error. */
  resetKey: string;
}

/**
 * Keeps one crashing screen from blanking the whole dashboard. The library data
 * lives in IndexedDB, so "Try again" re-mounts the screen without losing anything.
 */
export class ScreenErrorBoundary extends Component<Props, { error: Error | null }> {
  override state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  override componentDidCatch(error: Error) {
    console.error('[twtdash] screen crashed', error);
  }

  override componentDidUpdate(prev: Props) {
    if (prev.resetKey !== this.props.resetKey && this.state.error) this.setState({ error: null });
  }

  override render() {
    if (!this.state.error) return this.props.children;
    return (
      <Page>
        <div role="alert">
          <EmptyState
            icon={<TriangleAlert />}
            title={t('app.screenError')}
            action={
              <Button variant="secondary" onClick={() => this.setState({ error: null })}>
                {t('app.screenErrorRetry')}
              </Button>
            }
          >
            {t('app.screenErrorBody')}
          </EmptyState>
        </div>
      </Page>
    );
  }
}

/** The library database could not be opened or read (blocked, full disk, damaged). Dexie does not open it again on this page, so trying again loads the page anew. */
export function LibraryFailed() {
  return (
    <Page>
      <div role="alert">
        <EmptyState
          icon={<TriangleAlert />}
          title={t('app.libraryFailed')}
          action={
            <Button variant="secondary" onClick={() => location.reload()}>
              {t('app.screenErrorRetry')}
            </Button>
          }
        >
          {t('app.libraryFailedBody')}
        </EmptyState>
      </div>
    </Page>
  );
}
