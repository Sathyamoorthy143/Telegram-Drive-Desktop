import { useEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import {
  BarChart3, ChevronDown, Files, FolderSync, History, LayoutGrid,
  Lightbulb, Trash2,
} from 'lucide-react';
import { NotificationCenter } from './NotificationCenter';
import { SuggestionDialog, type SuggestionInput } from './SuggestionButton';

export interface HeaderActionsProps {
  onOpenInsights?: () => void;
  onOpenDuplicates?: () => void;
  onOpenAutoSync?: () => void;
  onOpenHistory?: () => void;
  /** Sends a user suggestion. Shows the suggestion item when set. */
  onSubmitSuggestion?: (input: SuggestionInput) => Promise<void>;
  /** Opens Trash. Shows the trash item when set (desktop app). */
  onOpenTrash?: () => void;
  /** Label for the history item. */
  historyLabel?: string;
  /** Highlights the Tools button while Auto Sync is open. */
  autoSyncActive?: boolean;
  className?: string;
}

export const headerIconButton =
  'inline-flex h-8 w-8 items-center justify-center rounded-lg text-telegram-subtext hover:text-telegram-text hover:bg-telegram-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-telegram-primary/60 transition-colors';

const menuItemClass =
  'flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left hover:bg-telegram-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-telegram-primary/60 transition-colors';
const menuIconClass =
  'flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-telegram-primary/10 text-telegram-primary';
const menuTitleClass = 'block text-sm font-medium text-telegram-text';
const menuHintClass = 'block truncate text-[11px] text-telegram-subtext';

interface ToolItem {
  key: string;
  label: string;
  hint: string;
  icon: ReactNode;
  onClick: () => void;
  active?: boolean;
}

/**
 * Clean workspace tools group shown in the top bar on every platform.
 * A single "Tools" button opens a labeled menu, so the top bar stays calm
 * and each tool is easy to find. Notifications stay next to it.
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
  const [menuOpen, setMenuOpen] = useState(false);
  const [suggestionOpen, setSuggestionOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [menuPos, setMenuPos] = useState<{ top: number; left: number } | null>(null);

  const hasAny = onOpenInsights || onOpenDuplicates || onOpenAutoSync || onOpenHistory || onSubmitSuggestion || onOpenTrash;
  const hasMenu = !!(onOpenInsights || onOpenDuplicates || onOpenAutoSync || onOpenHistory || onSubmitSuggestion || onOpenTrash);

  const openMenu = () => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (rect) {
      const width = 272;
      const left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8));
      const maxTop = Math.max(8, window.innerHeight - 360);
      const top = Math.min(rect.bottom + 6, maxTop);
      setMenuPos({ top, left });
    }
    setMenuOpen(true);
  };

  const closeMenu = () => setMenuOpen(false);

  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeMenu();
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('scroll', closeMenu, true);
    window.addEventListener('resize', closeMenu);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', closeMenu, true);
      window.removeEventListener('resize', closeMenu);
    };
  }, [menuOpen]);

  if (!hasAny && !hasMenu) {
    // NotificationCenter always shows, even when no tools are wired.
  }

  const run = (fn: () => void) => () => {
    closeMenu();
    fn();
  };

  const items: ToolItem[] = [];
  if (onOpenInsights) {
    items.push({
      key: 'insights',
      label: 'Storage Insights',
      hint: 'Full storage dashboard',
      icon: <BarChart3 className="h-4 w-4" aria-hidden="true" />,
      onClick: run(onOpenInsights),
    });
  }
  if (onOpenDuplicates) {
    items.push({
      key: 'duplicates',
      label: 'Duplicate Finder',
      hint: 'Find repeated files',
      icon: <Files className="h-4 w-4" aria-hidden="true" />,
      onClick: run(onOpenDuplicates),
    });
  }
  if (onOpenAutoSync) {
    items.push({
      key: 'autosync',
      label: 'Auto Sync',
      hint: autoSyncActive ? 'Running now' : 'Keep folders in sync',
      icon: <FolderSync className="h-4 w-4" aria-hidden="true" />,
      onClick: run(onOpenAutoSync),
      active: autoSyncActive,
    });
  }
  if (onOpenTrash) {
    items.push({
      key: 'trash',
      label: 'Trash',
      hint: 'Restore deleted files',
      icon: <Trash2 className="h-4 w-4" aria-hidden="true" />,
      onClick: run(onOpenTrash),
    });
  }
  if (onOpenHistory) {
    items.push({
      key: 'history',
      label: historyLabel,
      hint: 'Recent transfers and logs',
      icon: <History className="h-4 w-4" aria-hidden="true" />,
      onClick: run(onOpenHistory),
    });
  }

  return (
    <div className={`inline-flex shrink-0 items-center gap-1 ${className}`}>
      <div className="inline-flex items-center gap-0.5 rounded-xl border border-telegram-border bg-telegram-surface/70 p-0.5 backdrop-blur-sm">
        <button
          ref={triggerRef}
          type="button"
          onClick={() => (menuOpen ? closeMenu() : openMenu())}
          className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-telegram-primary/60 ${
            menuOpen || autoSyncActive
              ? 'bg-telegram-primary/15 text-telegram-primary'
              : 'text-telegram-subtext hover:bg-telegram-hover hover:text-telegram-text'
          }`}
          title="Workspace tools"
          aria-label="Open tools menu"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
        >
          <span className="relative inline-flex">
            <LayoutGrid className="h-4 w-4" aria-hidden="true" />
            {autoSyncActive && (
              <span className="absolute -right-1 -top-1 h-1.5 w-1.5 rounded-full bg-telegram-primary" aria-hidden="true" />
            )}
          </span>
          <span className="hidden sm:inline">Tools</span>
          <ChevronDown className={`h-3 w-3 transition-transform ${menuOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
        </button>
        <NotificationCenter className={`${headerIconButton} relative`} />
      </div>

      {menuOpen && menuPos && createPortal(
        <>
          <div className="fixed inset-0 z-[190]" onClick={closeMenu} aria-hidden="true" />
          <div
            role="menu"
            aria-label="Workspace tools"
            className="fixed z-[200] w-[272px] rounded-xl border border-telegram-border bg-telegram-surface p-1.5 shadow-2xl animate-pop-in"
            style={{ top: menuPos.top, left: menuPos.left }}
          >
            <p className="px-2.5 pb-1 pt-1.5 text-[10px] font-bold uppercase tracking-widest text-telegram-subtext">
              Workspace
            </p>
            {items.map((item) => (
              <button
                key={item.key}
                type="button"
                role="menuitem"
                onClick={item.onClick}
                className={`${menuItemClass} ${item.active ? 'bg-telegram-primary/10' : ''}`}
              >
                <span className={menuIconClass}>{item.icon}</span>
                <span className="min-w-0 flex-1">
                  <span className={menuTitleClass}>{item.label}</span>
                  <span className={menuHintClass}>{item.hint}</span>
                </span>
                {item.active && (
                  <span className="h-2 w-2 shrink-0 rounded-full bg-telegram-primary" aria-label="Active" />
                )}
              </button>
            ))}

            {onSubmitSuggestion && (
              <>
                <div className="my-1.5 h-px bg-telegram-border" />
                <p className="px-2.5 pb-1 pt-1 text-[10px] font-bold uppercase tracking-widest text-telegram-subtext">
                  Feedback
                </p>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => { closeMenu(); setSuggestionOpen(true); }}
                  className={menuItemClass}
                >
                  <span className={menuIconClass}>
                    <Lightbulb className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className={menuTitleClass}>Send Suggestion</span>
                    <span className={menuHintClass}>Tell us an idea or a bug</span>
                  </span>
                </button>
              </>
            )}
          </div>
        </>,
        document.body,
      )}

      {onSubmitSuggestion && (
        <SuggestionDialog
          open={suggestionOpen}
          onClose={() => setSuggestionOpen(false)}
          onSubmit={onSubmitSuggestion}
        />
      )}
    </div>
  );
}
