import { BarChart3, Files, FolderSync, History, Trash2 } from 'lucide-react';
import { NotificationCenter } from './NotificationCenter';
import { SuggestionButton, type SuggestionInput } from './SuggestionButton';

export interface HeaderActionsProps {
  onOpenInsights?: () => void;
  onOpenDuplicates?: () => void;
  onOpenAutoSync?: () => void;
  onOpenHistory?: () => void;
  /** Sends a user suggestion. Shows the suggestion button when set. */
  onSubmitSuggestion?: (input: SuggestionInput) => Promise<void>;
  /** Opens Trash. Shows the trash button when set (desktop app). */
  onOpenTrash?: () => void;
  /** Tooltip for the history button. */
  historyLabel?: string;
  /** Highlights Auto Sync while it is open. */
  autoSyncActive?: boolean;
  className?: string;
}

export const headerIconButton =
  'inline-flex h-8 w-8 items-center justify-center rounded-lg text-telegram-subtext hover:text-telegram-text hover:bg-telegram-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-telegram-primary/60 transition-colors';

/**
 * Compact group of workspace tools shown in the top bar:
 * Storage Insights, Duplicate Finder, Auto Sync, Recent activity, Notifications.
 */
export function HeaderActions({
  onOpenInsights,
  onOpenDuplicates,
  onOpenAutoSync,
  onOpenHistory,
  onSubmitSuggestion,
  onOpenTrash,
  historyLabel = 'Recent activity',
  autoSyncActive = false,
  className = '',
}: HeaderActionsProps) {
  const hasAny = onOpenInsights || onOpenDuplicates || onOpenAutoSync || onOpenHistory || onSubmitSuggestion || onOpenTrash;
  if (!hasAny) return null;

  return (
    <div
      className={`inline-flex shrink-0 items-center gap-0.5 rounded-xl border border-telegram-border bg-telegram-surface/70 p-0.5 backdrop-blur-sm ${className}`}
    >
      {onOpenInsights && (
        <button
          type="button"
          onClick={onOpenInsights}
          className={headerIconButton}
          title="Storage Insights"
          aria-label="Open Storage Insights"
        >
          <BarChart3 className="h-4 w-4" aria-hidden="true" />
        </button>
      )}
      {onOpenDuplicates && (
        <button
          type="button"
          onClick={onOpenDuplicates}
          className={headerIconButton}
          title="Duplicate Finder"
          aria-label="Open Duplicate Finder"
        >
          <Files className="h-4 w-4" aria-hidden="true" />
        </button>
      )}
      {onOpenAutoSync && (
        <button
          type="button"
          onClick={onOpenAutoSync}
          className={`${headerIconButton} ${autoSyncActive ? 'bg-telegram-primary/20 text-telegram-primary' : ''}`}
          title="Auto Sync"
          aria-label="Open Auto Sync"
          aria-pressed={autoSyncActive}
        >
          <FolderSync className="h-4 w-4" aria-hidden="true" />
        </button>
      )}
      {onOpenHistory && (
        <button
          type="button"
          onClick={onOpenHistory}
          className={headerIconButton}
          title={historyLabel}
          aria-label={`Open ${historyLabel}`}
        >
          <History className="h-4 w-4" aria-hidden="true" />
        </button>
      )}
      {onOpenTrash && (
        <button
          type="button"
          onClick={onOpenTrash}
          className={headerIconButton}
          title="Trash"
          aria-label="Open Trash"
        >
          <Trash2 className="h-4 w-4" aria-hidden="true" />
        </button>
      )}
      {onSubmitSuggestion && (
        <SuggestionButton onSubmit={onSubmitSuggestion} className={headerIconButton} />
      )}
      <NotificationCenter className={`${headerIconButton} relative`} />
    </div>
  );
}
