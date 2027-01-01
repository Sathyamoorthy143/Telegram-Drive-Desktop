import { HardDrive, Sun, Moon, ChevronDown,
    FolderInput, PanelRightClose, PanelRightOpen, FilePlus,
    FolderPlus, ArrowUpDown, Check, List, Grid2X2, Search, X, Bookmark,
    Clipboard, Scissors, Copy, Camera, Star, Tag, Pencil, ListTree,
    Lock, Unlock, Bell
} from 'lucide-react';
import { useEffect, useState, useRef } from 'react';
import { createPortal } from 'react-dom';
import { HeaderActions, headerIconButton } from '@shared/ui/HeaderActions';
import type { SuggestionInput } from '@shared/ui/SuggestionButton';
import { useTheme } from '../../context/ThemeContext';
import { useLock } from '../../context/LockContext';
import { TierBadge } from './TierBadge';
import { ResizeHandle } from './ResizeHandle';
import { usePanelSize } from '../../hooks/usePanelSize';
import { ViewSettings, SortField, GroupBy } from '../../types';

export interface SearchFilters { file_type: string; min_size_mb: string; max_size_mb: string; }
export interface SavedSearch { id: number; label: string; term: string; filters: SearchFilters; }
export const emptySearchFilters: SearchFilters = { file_type: '', min_size_mb: '', max_size_mb: '' };
interface TopBarProps {
    selectedIds: number[];
    onShowMoveModal: () => void;
    onBulkDownload: () => void;
    onBulkDelete: () => void;
    onBulkStar?: (starred: boolean) => void;
    onBulkTag?: () => void;
    onBulkRename?: () => void;
    onManualUpload: () => void;
    onFolderUpload: () => void;
    onCameraUpload?: () => void;
    onCreateFolder: () => void;
    onPaste: () => void;
    onCut: (ids: number[]) => void;
    onCopy: (ids: number[]) => void;
    canPaste: boolean;
    viewSettings: ViewSettings;
    onUpdateViewSettings: (settings: Partial<ViewSettings>) => void;
    searchTerm: string;
    onSearchChange: (term: string) => void;
    searchFilters?: SearchFilters;
    onSearchFiltersChange?: (f: SearchFilters) => void;
    savedSearches?: SavedSearch[];
    onSaveSearch?: () => void;
    onDeleteSavedSearch?: (id: number) => void;
    onApplySavedSearch?: (s: SavedSearch) => void;
    onToggleLock?: () => void;
    isLocked?: boolean;
    hasPin?: boolean;
    alertCount?: number;
    onOpenAlerts?: () => void;
    onOpenInsights?: () => void;
    onOpenDuplicates?: () => void;
    onOpenHistory?: () => void;
    onOpenAutoSync?: () => void;
    autoSyncActive?: boolean;
    onSubmitSuggestion?: (input: SuggestionInput) => Promise<void>;
}

export function TopBar({
    selectedIds, onShowMoveModal, onBulkDownload, onBulkDelete, onBulkStar, onBulkTag, onBulkRename,
    onManualUpload, onFolderUpload, onCameraUpload, onCreateFolder, onPaste, onCut, onCopy, canPaste,
    viewSettings, onUpdateViewSettings, searchTerm, onSearchChange, searchFilters = emptySearchFilters, onSearchFiltersChange,
    savedSearches = [], onSaveSearch, onDeleteSavedSearch, onApplySavedSearch,
    onToggleLock, isLocked, hasPin,
    alertCount = 0, onOpenAlerts, onOpenInsights, onOpenDuplicates,
    onOpenHistory, onOpenAutoSync, autoSyncActive, onSubmitSuggestion,
}: TopBarProps) {
    const { theme, toggleTheme } = useTheme();
    const [activeDropdown, setActiveDropdown] = useState<'new' | 'sort' | 'view' | null>(null);
    // Resizable top bar height (drag bottom edge, double-click resets).
    // Expanded mode wraps the toolbar so hidden buttons show instead of
    // being clipped in the horizontal scroll.
    const panel = usePanelSize('td_topbar_h', 48, 48, 132);
    const dragStart = useRef(panel.size);
    const expanded = panel.size > 56;
    // Anchor rect of the button that opened the menu. Menus are portalled to
    // document.body with fixed positioning because the topbar's horizontal
    // scroll container (overflow-x-auto) clips absolutely-positioned children,
    // which made the New/Sort/View menus invisible when opened.
    const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null);

    const closeMenus = () => { setActiveDropdown(null); setAnchorRect(null); };

    const openDropdown = (name: 'new' | 'sort' | 'view', e: React.MouseEvent<HTMLElement>) => {
        e.stopPropagation();
        if (activeDropdown === name) { closeMenus(); return; }
        setActiveDropdown(name);
        setAnchorRect(e.currentTarget.getBoundingClientRect());
    };

    // Dismiss portalled menus on scroll/resize so they never float detached.
    useEffect(() => {
        if (!activeDropdown) return;
        window.addEventListener('scroll', closeMenus, true);
        window.addEventListener('resize', closeMenus);
        return () => {
            window.removeEventListener('scroll', closeMenus, true);
            window.removeEventListener('resize', closeMenus);
        };
    }, [activeDropdown]);

    const renderMenu = (body: React.ReactNode, menuWidth = 192) => {
        if (!anchorRect) return null;
        const left = Math.max(8, Math.min(anchorRect.left, window.innerWidth - menuWidth - 8));
        return createPortal(
            <>
                <div className="fixed inset-0 z-40" onClick={closeMenus} />
                <div
                    className="fixed z-50 glass-strong rounded-xl shadow-2xl p-1 animate-pop-in"
                    style={{ top: anchorRect.bottom + 6, left, width: menuWidth }}
                >
                    {body}
                </div>
            </>,
            document.body
        );
    };
    const closeAnd = (fn: () => void) => () => { fn(); closeMenus(); };

    const showActions = canPaste || selectedIds.length > 0;

    return (
        <header style={{ height: panel.size }} className={`relative border-b border-telegram-border flex items-center px-4 justify-between gap-2 glass-strong sticky top-0 z-30 select-none${expanded ? ' flex-wrap content-center overflow-y-auto py-1' : ''}`} onClick={closeMenus}>
            <ResizeHandle
                axis="y"
                label="Top bar height"
                onDragStart={() => { dragStart.current = panel.size; }}
                onDelta={(_dx, dy) => panel.setSize(dragStart.current + dy)}
                onReset={panel.reset}
            />
            <div className={expanded
                ? "flex items-center gap-1 flex-wrap overflow-y-auto min-w-0 max-h-full py-1"
                : "flex items-center gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden min-w-0"}>
                {/* New Menu */}
                <div className="shrink-0">
                    <button
                        onClick={(e) => openDropdown('new', e)}
                        className={`flex items-center gap-2 px-3 py-1.5 rounded-md text-sm font-medium transition-colors ${activeDropdown === 'new' ? 'bg-telegram-hover text-telegram-primary' : 'hover:bg-telegram-hover text-telegram-text'}`}
                    >
                        <FilePlus className="w-4 h-4 text-telegram-primary" />
                        <span>New</span>
                        <ChevronDown className={`w-3 h-3 transition-transform ${activeDropdown === 'new' ? 'rotate-180' : ''}`} />
                    </button>
                    {activeDropdown === 'new' && renderMenu(<>
                        <button onClick={closeAnd(onCreateFolder)} className="flex items-center gap-2 w-full px-3 py-2 text-sm hover:bg-telegram-hover rounded-md transition-colors text-telegram-text">
                            <FolderPlus className="w-4 h-4 text-telegram-primary" /> Create Folder
                        </button>
                        <div className="h-px bg-telegram-border my-1"></div>
                        <button onClick={closeAnd(onManualUpload)} className="flex items-center gap-2 w-full px-3 py-2 text-sm hover:bg-telegram-hover rounded-md transition-colors text-telegram-text">
                            <FilePlus className="w-4 h-4 text-blue-400" /> Upload File
                        </button>
                        <button onClick={closeAnd(onFolderUpload)} className="flex items-center gap-2 w-full px-3 py-2 text-sm hover:bg-telegram-hover rounded-md transition-colors text-telegram-text">
                            <HardDrive className="w-4 h-4 text-yellow-500" /> Upload Folder
                        </button>
                        {onCameraUpload && (
                            <button onClick={closeAnd(onCameraUpload)} className="flex items-center gap-2 w-full px-3 py-2 text-sm hover:bg-telegram-hover rounded-md transition-colors text-telegram-text">
                                <Camera className="w-4 h-4 text-green-400" /> Camera Upload
                            </button>
                        )}
                    </>)}
                </div>

                {showActions && <div className="w-px h-6 bg-telegram-border mx-1 shrink-0"></div>}

                {/* Action Buttons */}
                <div className="flex items-center gap-1 shrink-0">
                    {canPaste && (
                        <button onClick={onPaste} className="flex items-center gap-1.5 px-2.5 py-1.5 hover:bg-telegram-hover rounded-md text-green-500 transition text-sm font-medium" title="Paste">
                            <Clipboard className="w-4 h-4" />
                            <span>Paste</span>
                        </button>
                    )}

                    {selectedIds.length > 0 && (
                        <>
                            <button onClick={() => onCopy(selectedIds)} className="flex items-center gap-1.5 px-2.5 py-1.5 hover:bg-telegram-hover rounded-md text-blue-400 transition text-sm" title="Copy Selected">
                                <Copy className="w-4 h-4" />
                                <span className="hidden sm:inline">Copy</span>
                            </button>
                            <button onClick={() => onCut(selectedIds)} className="flex items-center gap-1.5 px-2.5 py-1.5 hover:bg-telegram-hover rounded-md text-orange-400 transition text-sm" title="Cut Selected">
                                <Scissors className="w-4 h-4" />
                                <span className="hidden sm:inline">Cut</span>
                            </button>
                            <button onClick={onBulkDownload} className="flex items-center gap-1.5 px-2.5 py-1.5 hover:bg-telegram-hover rounded-md text-telegram-text transition text-sm" title="Download Selected">
                                <HardDrive className="w-4 h-4" />
                                <span className="hidden sm:inline">Download</span>
                            </button>
                            <button onClick={onShowMoveModal} className="flex items-center gap-1.5 px-2.5 py-1.5 hover:bg-telegram-hover rounded-md text-telegram-text transition text-sm" title="Move Selected">
                                <FolderInput className="w-4 h-4" />
                                <span className="hidden sm:inline">Move</span>
                            </button>
                            {onBulkStar && (
                                <button onClick={() => onBulkStar(true)} className="flex items-center gap-1.5 px-2.5 py-1.5 hover:bg-telegram-hover rounded-md text-yellow-400 transition text-sm" title="Star Selected">
                                    <Star className="w-4 h-4" />
                                    <span className="hidden sm:inline">Star</span>
                                </button>
                            )}
                            {onBulkTag && (
                                <button onClick={onBulkTag} className="flex items-center gap-1.5 px-2.5 py-1.5 hover:bg-telegram-hover rounded-md text-purple-400 transition text-sm" title="Tag Selected">
                                    <Tag className="w-4 h-4" />
                                    <span className="hidden sm:inline">Tag</span>
                                </button>
                            )}
                            {onBulkRename && (
                                <button onClick={onBulkRename} className="flex items-center gap-1.5 px-2.5 py-1.5 hover:bg-telegram-hover rounded-md text-telegram-text transition text-sm" title="Rename Selected Folders">
                                    <Pencil className="w-4 h-4" />
                                    <span className="hidden sm:inline">Rename</span>
                                </button>
                            )}
                            <button onClick={onBulkDelete} className="flex items-center gap-1.5 px-2.5 py-1.5 hover:bg-telegram-hover rounded-md text-red-400 transition text-sm" title="Delete Selected">
                                <Check className="w-4 h-4 rotate-45" />
                                <span className="hidden sm:inline">Delete</span>
                            </button>
                        </>
                    )}
                </div>

                {showActions && <div className="w-px h-6 bg-telegram-border mx-1 shrink-0"></div>}

                {/* Sort Menu */}
                <div className="shrink-0">
                    <button
                        onClick={(e) => openDropdown('sort', e)}
                        className={`flex items-center gap-2 px-3 py-1.5 rounded-md text-sm font-medium transition-colors ${activeDropdown === 'sort' ? 'bg-telegram-hover text-telegram-primary' : 'hover:bg-telegram-hover text-telegram-text'}`}
                    >
                        <ArrowUpDown className="w-4 h-4" />
                        <span className="capitalize">{viewSettings.sortField}</span>
                        <ChevronDown className={`w-3 h-3 transition-transform ${activeDropdown === 'sort' ? 'rotate-180' : ''}`} />
                    </button>
                    {activeDropdown === 'sort' && renderMenu(<>
                        {(['name', 'date', 'type', 'size'] as SortField[]).map(field => (
                            <button
                                key={field}
                                onClick={closeAnd(() => onUpdateViewSettings({ sortField: field }))}
                                className="flex items-center justify-between w-full px-3 py-2 text-sm hover:bg-telegram-hover rounded-md transition-colors capitalize text-telegram-text"
                            >
                                {field}
                                {viewSettings.sortField === field && <Check className="w-3 h-3 text-telegram-primary" />}
                            </button>
                        ))}
                        <div className="h-px bg-telegram-border my-1"></div>
                        <button
                            onClick={closeAnd(() => onUpdateViewSettings({ sortDirection: 'asc' }))}
                            className="flex items-center justify-between w-full px-3 py-2 text-sm hover:bg-telegram-hover rounded-md transition-colors text-telegram-text"
                        >
                            Ascending
                            {viewSettings.sortDirection === 'asc' && <Check className="w-3 h-3 text-telegram-primary" />}
                        </button>
                        <button
                            onClick={closeAnd(() => onUpdateViewSettings({ sortDirection: 'desc' }))}
                            className="flex items-center justify-between w-full px-3 py-2 text-sm hover:bg-telegram-hover rounded-md transition-colors text-telegram-text"
                        >
                            Descending
                            {viewSettings.sortDirection === 'desc' && <Check className="w-3 h-3 text-telegram-primary" />}
                        </button>
                    </>)}
                </div>

                {/* View Menu */}
                <div className="shrink-0">
                    <button
                        onClick={(e) => openDropdown('view', e)}
                        className={`flex items-center gap-2 px-3 py-1.5 rounded-md text-sm font-medium transition-colors ${activeDropdown === 'view' ? 'bg-telegram-hover text-telegram-primary' : 'hover:bg-telegram-hover text-telegram-text'}`}
                    >
                        {viewSettings.viewMode === 'grid' ? <Grid2X2 className="w-4 h-4" /> : viewSettings.viewMode === 'tree' ? <ListTree className="w-4 h-4" /> : <List className="w-4 h-4" />}
                        <span>{viewSettings.viewMode === 'grid' ? 'Tiles' : viewSettings.viewMode === 'tree' ? 'Tree' : 'Details'}</span>
                        <ChevronDown className={`w-3 h-3 transition-transform ${activeDropdown === 'view' ? 'rotate-180' : ''}`} />
                    </button>
                    {activeDropdown === 'view' && renderMenu(<>
                        <button onClick={closeAnd(() => onUpdateViewSettings({ viewMode: 'list' }))} className="flex items-center gap-2 w-full px-3 py-2 text-sm hover:bg-telegram-hover rounded-md transition-colors text-telegram-text">
                            <List className="w-4 h-4" /> Details
                            {viewSettings.viewMode === 'list' && <Check className="w-3 h-3 ml-auto text-telegram-primary" />}
                        </button>
                        <button onClick={closeAnd(() => onUpdateViewSettings({ viewMode: 'grid' }))} className="flex items-center gap-2 w-full px-3 py-2 text-sm hover:bg-telegram-hover rounded-md transition-colors text-telegram-text">
                            <Grid2X2 className="w-4 h-4" /> Tiles
                            {viewSettings.viewMode === 'grid' && <Check className="w-3 h-3 ml-auto text-telegram-primary" />}
                        </button>
                        <button onClick={closeAnd(() => onUpdateViewSettings({ viewMode: 'tree' }))} className="flex items-center gap-2 w-full px-3 py-2 text-sm hover:bg-telegram-hover rounded-md transition-colors text-telegram-text">
                            <ListTree className="w-4 h-4" /> Tree
                            {viewSettings.viewMode === 'tree' && <Check className="w-3 h-3 ml-auto text-telegram-primary" />}
                        </button>
                        <div className="h-px bg-telegram-border my-1"></div>
                        <div className="px-3 py-1 text-[10px] uppercase tracking-wider text-telegram-subtext font-bold">Group by</div>
                        {(['none', 'type', 'date'] as GroupBy[]).map(group => (
                            <button
                                key={group}
                                onClick={closeAnd(() => onUpdateViewSettings({ groupBy: group }))}
                                className="flex items-center justify-between w-full px-3 py-2 text-sm hover:bg-telegram-hover rounded-md transition-colors capitalize text-telegram-text"
                            >
                                {group}
                                {viewSettings.groupBy === group && <Check className="w-3 h-3 text-telegram-primary" />}
                            </button>
                        ))}
                    </>)}
                </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
                <div className="relative group flex items-center">
                    <Search className="w-4 h-4 absolute left-3 text-telegram-subtext group-focus-within:text-telegram-primary transition-colors" />
                    <input
                        type="text"
                        placeholder="Search (type:pdf size>10MB)..."
                        className="bg-telegram-hover/50 border border-telegram-border rounded-full pl-9 pr-4 py-1.5 text-sm text-telegram-text placeholder:text-telegram-subtext focus:outline-none focus:border-telegram-primary/50 focus:bg-telegram-surface transition-all w-32 sm:w-48 sm:focus:w-64"
                        value={searchTerm}
                        onChange={(e) => onSearchChange(e.target.value)}
                    />
                    {onSearchFiltersChange && (
                        <>
                        <div className="absolute top-full right-0 mt-1 w-56 bg-telegram-surface border border-telegram-border rounded-xl shadow-2xl p-3 z-50 hidden group-focus-within:block hover:block">
                            <p className="text-[10px] uppercase tracking-widest text-telegram-subtext font-bold mb-2">Filters</p>
                            <label className="text-[10px] text-telegram-subtext">Type</label>
                            <select value={searchFilters?.file_type || ''} onChange={e=>onSearchFiltersChange({...searchFilters!, file_type: e.target.value, min_size_mb: searchFilters?.min_size_mb||'', max_size_mb: searchFilters?.max_size_mb||''})} className="w-full mb-2 bg-black/20 border border-telegram-border rounded-lg px-2 py-1.5 text-xs text-telegram-text">
                                <option value="">All</option>
                                <option value="pdf">PDF</option>
                                <option value="image">Images</option>
                                <option value="video">Video</option>
                                <option value="audio">Audio</option>
                                <option value="doc">Docs</option>
                                <option value="archive">Archives</option>
                            </select>
                            <div className="flex gap-2">
                                <div className="flex-1"><label className="text-[10px] text-telegram-subtext">Min MB</label>
                                <input value={searchFilters?.min_size_mb||''} onChange={e=>onSearchFiltersChange({...searchFilters!, file_type: searchFilters?.file_type||'', min_size_mb: e.target.value, max_size_mb: searchFilters?.max_size_mb||''})} placeholder="0" className="w-full bg-black/20 border border-telegram-border rounded-lg px-2 py-1.5 text-xs text-telegram-text" /></div>
                                <div className="flex-1"><label className="text-[10px] text-telegram-subtext">Max MB</label>
                                <input value={searchFilters?.max_size_mb||''} onChange={e=>onSearchFiltersChange({...searchFilters!, file_type: searchFilters?.file_type||'', min_size_mb: searchFilters?.min_size_mb||'', max_size_mb: e.target.value})} placeholder="500" className="w-full bg-black/20 border border-telegram-border rounded-lg px-2 py-1.5 text-xs text-telegram-text" /></div>
                            </div>
                        </div>
                        {(searchFilters?.file_type || searchFilters?.min_size_mb || searchFilters?.max_size_mb || searchTerm) && onSaveSearch && (
                            <div className="flex items-center justify-end mt-2">
                                <button type="button" onClick={onSaveSearch} className="inline-flex items-center gap-1 rounded-lg bg-telegram-hover px-2 py-1 text-[11px] text-telegram-text hover:bg-telegram-primary/20">
                                    <Bookmark className="h-3 w-3" aria-hidden="true" /> Save search
                                </button>
                            </div>
                        )}
                        {savedSearches && savedSearches.length > 0 && (
                            <div className="border-t border-telegram-border pt-2 mt-2">
                                <p className="text-[10px] uppercase tracking-widest text-telegram-subtext font-bold mb-1.5">Saved searches</p>
                                <ul className="space-y-0.5 max-h-32 overflow-y-auto">
                                    {savedSearches.map((s) => (
                                        <li key={s.id} className="flex items-center gap-1">
                                            <button type="button" onClick={() => onApplySavedSearch?.(s)} className="flex-1 text-left truncate rounded-md px-2 py-1 text-xs text-telegram-text hover:bg-telegram-hover">{s.label}</button>
                                            <button type="button" onClick={() => onDeleteSavedSearch?.(s.id)} className="p-1 rounded-md text-telegram-subtext hover:bg-telegram-hover hover:text-telegram-text" aria-label={`Remove saved search ${s.label}`}>
                                                <X className="h-3 w-3" aria-hidden="true" />
                                            </button>
                                        </li>
                                    ))}
                                </ul>
                            </div>
                        )}
                        </>
                    )}
                </div>

                <div className="w-px h-6 bg-telegram-border mx-1"></div>

                <button
                    type="button"
                    onClick={() => onUpdateViewSettings({ showPreviewPane: !viewSettings.showPreviewPane })}
                    className={`${headerIconButton} ${viewSettings.showPreviewPane ? 'bg-telegram-primary/20 text-telegram-primary' : ''}`}
                    title="Toggle Preview Pane"
                    aria-label="Toggle preview pane"
                    aria-pressed={viewSettings.showPreviewPane}
                >
                    {viewSettings.showPreviewPane ? <PanelRightClose className="h-5 w-5" aria-hidden="true" /> : <PanelRightOpen className="h-5 w-5" aria-hidden="true" />}
                </button>

                <button
                    type="button"
                    onClick={toggleTheme}
                    className={headerIconButton}
                    title={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
                    aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
                >
                    {theme === 'dark' ? <Sun className="h-5 w-5" aria-hidden="true" /> : <Moon className="h-5 w-5" aria-hidden="true" />}
                </button>

                <HeaderActions
                    onOpenInsights={onOpenInsights}
                    onOpenDuplicates={onOpenDuplicates}
                    onOpenAutoSync={onOpenAutoSync}
                    onOpenHistory={onOpenHistory}
                    onSubmitSuggestion={onSubmitSuggestion}
                    historyLabel="Recent activity"
                    autoSyncActive={autoSyncActive}
                />

                {onToggleLock && (
                <button
                    type="button"
                    onClick={onToggleLock}
                    className={`${headerIconButton} ${isLocked ? 'bg-red-500/20 text-red-400' : hasPin ? 'bg-green-500/20 text-green-400 hover:bg-green-500/30' : 'bg-telegram-hover/50'}`}
                    title={isLocked ? 'Unlock' : hasPin ? 'Lock Dashboard' : 'Lock not enabled - click to configure'}
                    aria-label={isLocked ? 'Unlock dashboard' : hasPin ? 'Lock dashboard' : 'Set up dashboard lock'}
                >
                    {isLocked ? <Lock className="h-5 w-5" aria-hidden="true" /> : hasPin ? <Lock className="h-5 w-5" aria-hidden="true" /> : <Unlock className="h-5 w-5" aria-hidden="true" />}
                </button>
                )}

                <TierBadge />
                {onOpenAlerts && (
                    <button
                        type="button"
                        onClick={onOpenAlerts}
                        className={`relative inline-flex h-8 w-8 items-center justify-center rounded-lg transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-telegram-primary/60 ${alertCount > 0 ? 'bg-telegram-primary/20 text-telegram-primary hover:bg-telegram-primary/30' : 'hover:bg-telegram-hover text-telegram-subtext'}`}
                        title={alertCount > 0 ? `${alertCount} new alert${alertCount > 1 ? 's' : ''}` : 'Org alerts'}
                        aria-label={alertCount > 0 ? `${alertCount} new org alerts` : 'Org alerts'}
                    >
                        <Bell className="h-5 w-5" aria-hidden="true" />
                        {alertCount > 0 && (
                            <span className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-red-500 text-white text-[10px] font-bold flex items-center justify-center">
                                {alertCount > 9 ? '9+' : alertCount}
                            </span>
                        )}
                    </button>
                )}
            </div>
        </header>
    );
}
