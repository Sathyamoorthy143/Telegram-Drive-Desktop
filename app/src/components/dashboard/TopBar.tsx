import {
    HardDrive, Sun, Moon, ChevronDown,
    SlidersHorizontal, PanelRightClose, PanelRightOpen, FilePlus,
    FolderPlus, ArrowUpDown, Check, List, Grid2X2,     Search, X, Bookmark,
    Clipboard, Scissors, Copy, Trash2
} from 'lucide-react';
import { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useTheme } from '../../context/ThemeContext';
import { HeaderActions, headerIconButton } from '@shared/ui/HeaderActions';
import type { SuggestionInput } from '@shared/ui/SuggestionButton';
import { ViewSettings, SortField, GroupBy } from '../../types';

export interface SearchFilters { file_type: string; min_size_mb: string; max_size_mb: string; }
export interface SavedSearch { id: number; label: string; term: string; filters: SearchFilters; }
export const emptySearchFilters: SearchFilters = { file_type: '', min_size_mb: '', max_size_mb: '' };

interface TopBarProps {
    selectedIds: number[];
    onShowMoveModal: () => void;
    onBulkDownload: () => void;
    onBulkDelete: () => void;
    onManualUpload: () => void;
    onFolderUpload: () => void;
    onCreateFolder: () => void;
    onPaste: () => void;
    onCut: (ids: number[]) => void;
    onCopy: (ids: number[]) => void;
    canPaste: boolean;
    viewSettings: ViewSettings;
    onUpdateViewSettings: (settings: Partial<ViewSettings>) => void;
    searchTerm: string;
    onSearchChange: (term: string) => void;
    onOpenInsights?: () => void;
    onOpenDuplicates?: () => void;
    onOpenAutoSync?: () => void;
    onOpenHistory?: () => void;
    autoSyncActive?: boolean;
    onSubmitSuggestion?: (input: SuggestionInput) => Promise<void>;
    onOpenTrash?: () => void;
    searchFilters?: SearchFilters;
    onSearchFiltersChange?: (filters: SearchFilters) => void;
    savedSearches?: SavedSearch[];
    onSaveSearch?: () => void;
    onDeleteSavedSearch?: (id: number) => void;
    onApplySavedSearch?: (s: SavedSearch) => void;
}

export function TopBar({
    selectedIds, onShowMoveModal, onBulkDownload, onBulkDelete,
    onManualUpload, onFolderUpload, onCreateFolder, onPaste, onCut, onCopy, canPaste,
    viewSettings, onUpdateViewSettings, searchTerm, onSearchChange,
    onOpenInsights, onOpenDuplicates, onOpenAutoSync, onOpenHistory, autoSyncActive, onSubmitSuggestion, onOpenTrash,
    searchFilters = emptySearchFilters, onSearchFiltersChange,
    savedSearches = [], onSaveSearch, onDeleteSavedSearch, onApplySavedSearch,
}: TopBarProps) {
    const { theme, toggleTheme } = useTheme();
    const [activeDropdown, setActiveDropdown] = useState<'new' | 'sort' | 'view' | null>(null);
    const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null);

    const closeMenus = () => { setActiveDropdown(null); setAnchorRect(null); };

    const openDropdown = (name: 'new' | 'sort' | 'view', e: React.MouseEvent<HTMLElement>) => {
        e.stopPropagation();
        if (activeDropdown === name) { closeMenus(); return; }
        setActiveDropdown(name);
        setAnchorRect(e.currentTarget.getBoundingClientRect());
    };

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
                    className="fixed z-50 bg-telegram-surface border border-telegram-border rounded-lg shadow-2xl p-1 animate-in fade-in zoom-in-95 duration-100"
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
        <header className="h-12 border-b border-telegram-border flex items-center px-4 justify-between gap-2 glass-strong sticky top-0 z-30 select-none" onClick={closeMenus}>
            <div className="flex items-center gap-1 overflow-hidden min-w-0">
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
                                <span>Copy</span>
                            </button>
                            <button onClick={() => onCut(selectedIds)} className="flex items-center gap-1.5 px-2.5 py-1.5 hover:bg-telegram-hover rounded-md text-orange-400 transition text-sm" title="Cut Selected">
                                <Scissors className="w-4 h-4" />
                                <span>Cut</span>
                            </button>
                            <button onClick={onBulkDownload} className="flex items-center gap-1.5 px-2.5 py-1.5 hover:bg-telegram-hover rounded-md text-telegram-text transition text-sm" title="Download Selected">
                                <HardDrive className="w-4 h-4" />
                                <span>Download</span>
                            </button>
                            <button onClick={onShowMoveModal} className="flex items-center gap-1.5 px-2.5 py-1.5 hover:bg-telegram-hover rounded-md text-telegram-text transition text-sm" title="Move Selected">
                                <SlidersHorizontal className="w-4 h-4" />
                                <span>Move</span>
                            </button>
                            <button onClick={onBulkDelete} className="flex items-center gap-1.5 px-2.5 py-1.5 hover:bg-telegram-hover rounded-md text-red-400 transition text-sm" title="Delete Selected">
                                <Trash2 className="w-4 h-4" />
                                <span>Delete</span>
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
                        {viewSettings.viewMode === 'grid' ? <Grid2X2 className="w-4 h-4" /> : <List className="w-4 h-4" />}
                        <span>{viewSettings.viewMode === 'grid' ? 'Tiles' : 'Details'}</span>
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
                    <Search className="w-4 h-4 absolute left-3 text-telegram-subtext group-focus-within:text-telegram-primary transition-colors" aria-hidden="true" />
                    <input
                        type="search"
                        name="folder-search"
                        aria-label="Search current folder"
                        placeholder="Search current folder…"
                        className="bg-telegram-hover/50 border border-telegram-border rounded-full pl-9 pr-4 py-1.5 text-sm text-telegram-text placeholder:text-telegram-subtext focus:outline-none focus:border-telegram-primary/60 focus:bg-telegram-surface focus:ring-2 focus:ring-telegram-primary/20 transition-all w-44 focus:w-64"
                        value={searchTerm}
                        onChange={(e) => onSearchChange(e.target.value)}
                    />
                    <div className="absolute top-full right-0 mt-1 w-64 bg-telegram-surface border border-telegram-border rounded-xl shadow-2xl p-3 z-50 hidden group-focus-within:block hover:block">
                        <p className="text-[10px] uppercase tracking-widest text-telegram-subtext font-bold mb-2">Filters</p>
                        <label htmlFor="desktop-filter-type" className="text-[10px] text-telegram-subtext">Type</label>
                        <select
                            id="desktop-filter-type"
                            value={searchFilters.file_type}
                            onChange={e => onSearchFiltersChange?.({ ...searchFilters, file_type: e.target.value })}
                            className="w-full mb-2 bg-black/20 border border-telegram-border rounded-lg px-2 py-1.5 text-xs text-telegram-text"
                        >
                            <option value="">All</option>
                            <option value="pdf">PDF</option>
                            <option value="image">Images</option>
                            <option value="video">Video</option>
                            <option value="audio">Audio</option>
                            <option value="doc">Docs</option>
                            <option value="archive">Archives</option>
                        </select>
                        <div className="flex gap-2 mb-2">
                            <div className="flex-1">
                                <label htmlFor="desktop-filter-min" className="text-[10px] text-telegram-subtext">Min MB</label>
                                <input
                                    id="desktop-filter-min"
                                    inputMode="numeric"
                                    value={searchFilters.min_size_mb}
                                    onChange={e => onSearchFiltersChange?.({ ...searchFilters, min_size_mb: e.target.value.replace(/[^0-9.]/g, '') })}
                                    placeholder="0"
                                    className="w-full bg-black/20 border border-telegram-border rounded-lg px-2 py-1.5 text-xs text-telegram-text"
                                />
                            </div>
                            <div className="flex-1">
                                <label htmlFor="desktop-filter-max" className="text-[10px] text-telegram-subtext">Max MB</label>
                                <input
                                    id="desktop-filter-max"
                                    inputMode="numeric"
                                    value={searchFilters.max_size_mb}
                                    onChange={e => onSearchFiltersChange?.({ ...searchFilters, max_size_mb: e.target.value.replace(/[^0-9.]/g, '') })}
                                    placeholder="500"
                                    className="w-full bg-black/20 border border-telegram-border rounded-lg px-2 py-1.5 text-xs text-telegram-text"
                                />
                            </div>
                        </div>
                        {onSearchFiltersChange && (searchFilters.file_type || searchFilters.min_size_mb || searchFilters.max_size_mb || searchTerm) && (
                            <div className="flex items-center justify-between gap-2 mb-2">
                                <button
                                    type="button"
                                    onClick={() => onSearchFiltersChange(emptySearchFilters)}
                                    className="inline-flex items-center gap-1 text-[11px] text-telegram-subtext hover:text-telegram-text"
                                >
                                    <X className="h-3 w-3" aria-hidden="true" /> Clear filters
                                </button>
                                {onSaveSearch && (
                                    <button
                                        type="button"
                                        onClick={onSaveSearch}
                                        className="inline-flex items-center gap-1 rounded-lg bg-telegram-hover px-2 py-1 text-[11px] text-telegram-text hover:bg-telegram-primary/20"
                                    >
                                        <Bookmark className="h-3 w-3" aria-hidden="true" /> Save search
                                    </button>
                                )}
                            </div>
                        )}
                        {savedSearches.length > 0 && (
                            <div className="border-t border-telegram-border pt-2">
                                <p className="text-[10px] uppercase tracking-widest text-telegram-subtext font-bold mb-1.5">Saved searches</p>
                                <ul className="space-y-0.5 max-h-32 overflow-y-auto">
                                    {savedSearches.map((s) => (
                                        <li key={s.id} className="flex items-center gap-1">
                                            <button
                                                type="button"
                                                onClick={() => onApplySavedSearch?.(s)}
                                                className="flex-1 text-left truncate rounded-md px-2 py-1 text-xs text-telegram-text hover:bg-telegram-hover"
                                                title={`Apply "${s.label}"`}
                                            >
                                                {s.label}
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => onDeleteSavedSearch?.(s.id)}
                                                className="p-1 rounded-md text-telegram-subtext hover:bg-telegram-hover hover:text-telegram-text"
                                                title={`Remove "${s.label}"`}
                                                aria-label={`Remove saved search ${s.label}`}
                                            >
                                                <X className="h-3 w-3" aria-hidden="true" />
                                            </button>
                                        </li>
                                    ))}
                                </ul>
                            </div>
                        )}
                    </div>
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
                    onOpenTrash={onOpenTrash}
                    historyLabel="Recent transfers"
                    autoSyncActive={autoSyncActive}
                />
            </div>
        </header>
    );
}
