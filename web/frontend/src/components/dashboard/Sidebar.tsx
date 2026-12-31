import { useState, useEffect, useRef } from 'react';
import { HardDrive, Folder, Plus, RefreshCw, LogOut, Settings, ChevronRight, ChevronDown, Edit2, Scissors, Copy, Trash2, Info, Clipboard, Star, Clock, History, Building2, Users, Activity, LayoutDashboard } from 'lucide-react';
import { SidebarItem } from './SidebarItem';
import { BandwidthWidget } from './BandwidthWidget';
import { ResizeHandle } from './ResizeHandle';
import { usePanelSize } from '../../hooks/usePanelSize';
import { FolderMetadata, BandwidthStats, UserInfo } from '../../types';
import { buildFolderTree, FolderNode } from '../../utils/treeUtils';
import { getFileTypeCategory } from '../../utils';
import './SidebarStats.css';

interface SidebarProps {
    folders: FolderMetadata[];
    activeFolderId: number | null;
    userInfo: UserInfo | null;
    setActiveFolderId: (id: number | null) => void;
    onDrop: (e: React.DragEvent, folderId: number | null) => void;
    onDelete: (id: number, name: string) => void;
    onRename: (id: number, name: string) => void;
    onCut: (id: number) => void;
    onCopy: (id: number) => void;
    onPaste: (targetFolderId: number | null) => void;
    canPaste: boolean;
    onProperties: (id: number | null) => void;
    onCreate: (name: string, parentId?: number) => Promise<void>;
    onSettings: () => void;
    isSyncing: boolean;
    isConnected: boolean;
    onSync: () => void;
    onRefresh: () => void;
    onLogout: () => void;
    onSwitchOrganization?: () => void;
    bandwidth: BandwidthStats | null;
    stats?: { count: number; fileCount: number; folderCount: number; bytes: number; byType?: Record<string, number> } | null;
    onActivityLog: () => void;
    onAllVersions: () => void;
    /** Opens the full storage dashboard page. */
    onOpenDashboard?: () => void;
    dashboardActive?: boolean;
    /** Prefetch a folder's file list (hover-to-load). */
    onPrefetchFolder?: (id: number | null) => void;
    orgHeader?: { name: string; detail: string };
    adminViews?: { id: 'members' | 'activity' | 'settings'; label: string }[];
    activeAdminView?: 'members' | 'activity' | 'settings' | null;
    onSelectAdminView?: (id: 'members' | 'activity' | 'settings') => void;
}

function RecursiveTree({
    nodes, activeId, setActiveId, onDrop, onDelete, onRename, onCut, onCopy, onPaste, canPaste, onProperties, onCreate, onPrefetch, depth = 0
}: {
    nodes: FolderNode[];
    activeId: number | null;
    setActiveId: (id: number | null) => void;
    onDrop: (e: React.DragEvent, folderId: number | null) => void;
    onDelete: (id: number, name: string) => void;
    onRename: (id: number, name: string) => void;
    onCut: (id: number) => void;
    onCopy: (id: number) => void;
    onPaste: (targetFolderId: number | null) => void;
    canPaste: boolean;
    onProperties: (id: number) => void;
    onCreate: (name: string, parentId?: number) => Promise<void>;
    onPrefetch?: (id: number) => void;
    depth?: number;
}) {
    const [expanded, setExpanded] = useState<Record<number, boolean>>({});
    const [showSubInput, setShowSubInput] = useState<number | null>(null);
    const [subName, setSubName] = useState("");
    const [contextMenu, setContextMenu] = useState<{ x: number; y: number; folderId: number; folderName: string } | null>(null);

    const toggle = (id: number) => {
        setExpanded(prev => ({ ...prev, [id]: !prev[id] }));
    };

    const submitSub = async (parentId: number) => {
        if (!subName.trim()) return;
        await onCreate(subName, parentId);
        setSubName("");
        setShowSubInput(null);
        setExpanded(prev => ({ ...prev, [parentId]: true }));
    };

    const handleContextMenu = (e: React.MouseEvent, folderId: number, folderName: string) => {
        e.preventDefault();
        e.stopPropagation();
        setContextMenu({ x: e.clientX, y: e.clientY, folderId, folderName });
    };

    useEffect(() => {
        if (!contextMenu) return;
        const handleKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') setContextMenu(null);
        };
        window.addEventListener('keydown', handleKey);
        return () => window.removeEventListener('keydown', handleKey);
    }, [contextMenu]);

    return (
        <div className="space-y-0.5">
            {nodes.map(node => (
                <div key={node.id}>
                    <div className="group flex items-center pr-2">
                        {node.children.length > 0 ? (
                            <button onClick={() => toggle(node.id)} className="p-1 hover:bg-white/5 rounded text-telegram-subtext transition-colors">
                                {expanded[node.id] ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                            </button>
                        ) : (
                            <div className="w-5" />
                        )}
                        <div className="flex-1 min-w-0">
                            <SidebarItem
                                icon={Folder}
                                label={node.name}
                                active={activeId === node.id}
                                onClick={() => setActiveId(node.id)}
                                onDrop={(e: React.DragEvent) => onDrop(e, node.id)}
                                onContextMenu={(e) => handleContextMenu(e, node.id, node.name)}
                                onPrefetch={() => onPrefetch?.(node.id)}
                                folderId={node.id}
                            />
                        </div>
                        <button
                            onClick={() => setShowSubInput(node.id)}
                            className="p-1 opacity-0 group-hover:opacity-100 hover:bg-white/10 rounded text-telegram-subtext hover:text-telegram-primary transition-all"
                            title="Create subfolder"
                        >
                            <Plus className="w-3.5 h-3.5" />
                        </button>
                    </div>

                    {showSubInput === node.id && (
                        <div className="ml-6 mt-1 pr-2">
                            <input
                                autoFocus
                                type="text"
                                className="w-full bg-white/5 rounded px-2 py-1 text-xs text-white focus:outline-none focus:ring-1 focus:ring-telegram-primary"
                                placeholder="Subfolder name..."
                                value={subName}
                                onChange={e => setSubName(e.target.value)}
                                onKeyDown={e => e.key === 'Enter' && submitSub(node.id)}
                                onBlur={() => !subName && setShowSubInput(null)}
                            />
                        </div>
                    )}

                    {node.children.length > 0 && expanded[node.id] && (
                        <div className="ml-3 border-l border-telegram-border/30 pl-1">
                            <RecursiveTree
                                nodes={node.children}
                                activeId={activeId}
                                setActiveId={setActiveId}
                                onDrop={onDrop}
                                onDelete={onDelete}
                                onRename={onRename}
                                onCut={onCut}
                                onCopy={onCopy}
                                onPaste={onPaste}
                                canPaste={canPaste}
                                onProperties={onProperties}
                                onCreate={onCreate}
                                onPrefetch={onPrefetch}
                                depth={depth + 1}
                            />
                        </div>
                    )}
                </div>
            ))}

            {contextMenu && (
                <div
                    className="fixed z-50 min-w-[160px] bg-telegram-surface/95 backdrop-blur-xl border border-telegram-border rounded-lg shadow-2xl p-1.5 animate-in fade-in zoom-in-95 duration-100 flex flex-col gap-0.5"
                    style={{ left: contextMenu.x, top: contextMenu.y }}
                    onClick={(e) => e.stopPropagation()}
                >
                    <button onClick={() => { onRename(contextMenu.folderId, contextMenu.folderName); setContextMenu(null); }} className="flex items-center gap-2 px-2 py-1.5 text-sm text-telegram-text hover:bg-telegram-hover rounded transition-colors text-left w-full">
                        <Edit2 className="w-4 h-4 text-purple-400" /> Rename
                    </button>
                    <button onClick={() => { onCut(contextMenu.folderId); setContextMenu(null); }} className="flex items-center gap-2 px-2 py-1.5 text-sm text-telegram-text hover:bg-telegram-hover rounded transition-colors text-left w-full">
                        <Scissors className="w-4 h-4 text-orange-400" /> Cut
                    </button>
                    <button onClick={() => { onCopy(contextMenu.folderId); setContextMenu(null); }} className="flex items-center gap-2 px-2 py-1.5 text-sm text-telegram-text hover:bg-telegram-hover rounded transition-colors text-left w-full">
                        <Copy className="w-4 h-4 text-blue-400" /> Copy
                    </button>
                    <button onClick={() => { onProperties(contextMenu.folderId); setContextMenu(null); }} className="flex items-center gap-2 px-2 py-1.5 text-sm text-telegram-text hover:bg-telegram-hover rounded transition-colors text-left w-full">
                        <Info className="w-4 h-4 text-blue-300" /> Properties
                    </button>
                    {canPaste && (
                        <button onClick={() => { onPaste(contextMenu.folderId); setContextMenu(null); }} className="flex items-center gap-2 px-2 py-1.5 text-sm text-telegram-text hover:bg-telegram-hover rounded transition-colors text-left w-full">
                            <Clipboard className="w-4 h-4 text-green-400" /> Paste
                        </button>
                    )}
                    <div className="h-px bg-telegram-border my-1" />
                    <button onClick={() => { onDelete(contextMenu.folderId, contextMenu.folderName); setContextMenu(null); }} className="flex items-center gap-2 px-2 py-1.5 text-sm text-red-500 hover:bg-red-500/10 rounded transition-colors text-left w-full">
                        <Trash2 className="w-4 h-4" /> Delete
                    </button>
                    <div className="fixed inset-0 -z-10" onClick={() => setContextMenu(null)} onContextMenu={(e) => { e.preventDefault(); setContextMenu(null); }} />
                </div>
            )}
        </div>
    );
}

function formatBytesShort(n: number): string {
    if (!n) return '0 B';
    const u = ['B', 'KB', 'MB', 'GB', 'TB'];
    let i = 0; let v = n;
    while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
    return `${v.toFixed(v >= 100 ? 0 : 1)} ${u[i]}`;
}

export function Sidebar({
    folders, activeFolderId, setActiveFolderId, onDrop, onDelete, onRename, onCut, onCopy, onPaste, canPaste, onProperties, onCreate,
    isSyncing, isConnected, onSync, onRefresh, onLogout, onSwitchOrganization, onSettings, bandwidth, userInfo, stats, onActivityLog, onAllVersions, onPrefetchFolder,
    orgHeader, adminViews, activeAdminView, onSelectAdminView, onOpenDashboard, dashboardActive = false,
}: SidebarProps) {
    const [showNewFolderInput, setShowNewFolderInput] = useState(false);
    const [newFolderName, setNewFolderName] = useState("");
    const [rootContextMenu, setRootContextMenu] = useState<{ x: number; y: number } | null>(null);
    // Resizable navigation width (drag right edge, double-click resets).
    const panel = usePanelSize('td_sidebar_w', 256, 200, 480);
    const dragStart = useRef(panel.size);

    const folderTree = buildFolderTree(folders);

    const submitCreate = async () => {
        if (!newFolderName.trim()) return;
        try {
            await onCreate(newFolderName);
            setNewFolderName("");
            setShowNewFolderInput(false);
        } catch {
            // handled by parent
        }
    };

    const handleRootContextMenu = (e: React.MouseEvent) => {
        e.preventDefault();
        setRootContextMenu({ x: e.clientX, y: e.clientY });
    };

    useEffect(() => {
        if (!rootContextMenu) return;
        const handleKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') setRootContextMenu(null);
        };
        window.addEventListener('keydown', handleKey);
        return () => window.removeEventListener('keydown', handleKey);
    }, [rootContextMenu]);

    return (
        <aside style={{ width: panel.size }} className="relative h-full shrink-0 bg-telegram-surface border-r border-telegram-border flex flex-col overflow-x-hidden" onClick={e => e.stopPropagation()}>
            <ResizeHandle
                axis="x"
                label="Sidebar width"
                onDragStart={() => { dragStart.current = panel.size; }}
                onDelta={(dx) => panel.setSize(dragStart.current + dx)}
                onReset={panel.reset}
            />
            <div className="p-4 flex items-center gap-3">
                <div className="relative">
                    {userInfo ? (
                        <div className="w-10 h-10 rounded-full bg-blue-900 flex items-center justify-center text-amber-50 font-bold border border-blue-800">
                            {userInfo.first_name.charAt(0).toUpperCase()}
                        </div>
                    ) : (
                        <div className="w-10 h-10 rounded-xl bg-blue-900 flex items-center justify-center">
                            <HardDrive className="w-5 h-5 text-amber-50" />
                        </div>
                    )}
                    <div className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-telegram-surface ${isConnected ? 'bg-green-500' : 'bg-red-500'}`}></div>
                </div>
                <div className="flex flex-col min-w-0">
                    <span className="font-bold text-sm text-telegram-text truncate">
                        {orgHeader ? orgHeader.name : (userInfo ? `${userInfo.first_name} ${userInfo.last_name || ''}` : 'Cloudsphere Space')}
                    </span>
                    <span className="text-[10px] text-telegram-subtext truncate">
                        {orgHeader ? orgHeader.detail : (userInfo?.username ? `@${userInfo.username}` : (isConnected ? 'Online' : 'Offline'))}
                    </span>
                </div>
            </div>

            <nav className="flex-1 px-2 py-4 space-y-1 overflow-y-auto min-h-0 custom-scrollbar">
                {onOpenDashboard && (
                    <SidebarItem
                        icon={LayoutDashboard}
                        label="Storage Dashboard"
                        active={dashboardActive}
                        onClick={onOpenDashboard}
                        onDrop={(e: React.DragEvent) => e.preventDefault()}
                        onContextMenu={(e) => e.preventDefault()}
                        folderId={null}
                    />
                )}
                <SidebarItem
                    icon={HardDrive}
                    label="Saved Messages"
                    active={activeFolderId === null && !dashboardActive}
                    onClick={() => setActiveFolderId(null)}
                    onDrop={(e: React.DragEvent) => onDrop(e, null)}
                    onContextMenu={handleRootContextMenu}
                    folderId={null}
                />
                <SidebarItem
                    icon={Star}
                    label="Starred"
                    active={activeFolderId === -2}
                    onClick={() => setActiveFolderId(-2)}
                    onDrop={(e: React.DragEvent) => e.preventDefault()}
                    onContextMenu={(e) => e.preventDefault()}
                    folderId={-2}
                />
                <SidebarItem
                    icon={Clock}
                    label="Recent"
                    active={activeFolderId === -3}
                    onClick={() => setActiveFolderId(-3)}
                    onDrop={(e: React.DragEvent) => e.preventDefault()}
                    onContextMenu={(e) => e.preventDefault()}
                    folderId={-3}
                />
<SidebarItem
                     icon={Trash2}
                     label="Trash"
                     active={activeFolderId === -1}
                     onClick={() => setActiveFolderId(-1)}
                     onDrop={(e: React.DragEvent) => e.preventDefault()}
                     onContextMenu={(e) => e.preventDefault()}
                     folderId={-1}
                 />
                 <SidebarItem
                      icon={History}
                      label="Activity Log"
                      active={false}
                      onClick={onActivityLog}
                      onDrop={(e: React.DragEvent) => e.preventDefault()}
                      onContextMenu={(e) => e.preventDefault()}
                      folderId={null}
                  />
                  <SidebarItem
                      icon={History}
                      label="Versions"
                      active={false}
                      onClick={onAllVersions}
                      onDrop={(e: React.DragEvent) => e.preventDefault()}
                      onContextMenu={(e) => e.preventDefault()}
                      folderId={null}
                  />
                  {(adminViews ?? []).map((v) => (
                      <SidebarItem
                          key={v.id}
                          icon={v.id === 'members' ? Users : v.id === 'activity' ? Activity : Settings}
                          label={v.label}
                          active={activeAdminView === v.id}
                          onClick={() => onSelectAdminView?.(v.id)}
                          onDrop={(e: React.DragEvent) => e.preventDefault()}
                          onContextMenu={(e) => e.preventDefault()}
                          folderId={null}
                      />
                  ))}

                {rootContextMenu && (
                    <div
                        className="fixed z-50 min-w-[160px] bg-telegram-surface/95 backdrop-blur-xl border border-telegram-border rounded-lg shadow-2xl p-1.5 animate-in fade-in zoom-in-95 duration-100 flex flex-col gap-0.5"
                        style={{ left: rootContextMenu.x, top: rootContextMenu.y }}
                        onClick={(e) => e.stopPropagation()}
                    >
                        {canPaste && (
                            <button onClick={() => { onPaste(null); setRootContextMenu(null); }} className="flex items-center gap-2 px-2 py-1.5 text-sm text-telegram-text hover:bg-telegram-hover rounded transition-colors text-left w-full">
                                <Clipboard className="w-4 h-4 text-green-400" /> Paste
                            </button>
                        )}
                        <button onClick={() => { onProperties(null); setRootContextMenu(null); }} className="flex items-center gap-2 px-2 py-1.5 text-sm text-telegram-text hover:bg-telegram-hover rounded transition-colors text-left w-full">
                            <Info className="w-4 h-4 text-blue-300" /> Properties
                        </button>
                        <div className="fixed inset-0 -z-10" onClick={() => setRootContextMenu(null)} onContextMenu={(e) => { e.preventDefault(); setRootContextMenu(null); }} />
                    </div>
                )}

                <RecursiveTree
                    nodes={folderTree}
                    activeId={activeFolderId}
                    setActiveId={setActiveFolderId}
                    onDrop={onDrop}
                    onDelete={onDelete}
                    onRename={onRename}
                    onCut={onCut}
                    onCopy={onCopy}
                    onPaste={onPaste}
                    canPaste={canPaste}
                    onProperties={onProperties}
                    onCreate={onCreate}
                    onPrefetch={(id) => onPrefetchFolder?.(id)}
                />
            </nav>

            <div className="px-2 pb-2 border-b border-telegram-border">
                {showNewFolderInput ? (
                    <div className="px-3 py-2">
                        <input
                            autoFocus
                            type="text"
                            className="w-full bg-white/10 rounded px-2 py-1 text-sm text-white focus:outline-none focus:ring-1 focus:ring-telegram-primary"
                            placeholder="Folder Name"
                            value={newFolderName}
                            onChange={e => setNewFolderName(e.target.value)}
                            onKeyDown={e => e.key === 'Enter' && submitCreate()}
                            onBlur={() => !newFolderName && setShowNewFolderInput(false)}
                        />
                    </div>
                ) : (
                    <button
                        onClick={() => setShowNewFolderInput(true)}
                        className="w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium text-telegram-subtext hover:bg-telegram-hover hover:text-telegram-text transition-colors border border-dashed border-telegram-border"
                    >
                        <Plus className="w-4 h-4" />
                        Create Folder
                    </button>
                )}
            </div>

            <div className="p-4 border-t border-telegram-border">
                <div className="flex items-center gap-2 text-telegram-subtext text-xs">
                    <div className={`w-2 h-2 rounded-full flex-shrink-0 ${isConnected ? 'bg-green-500 animate-pulse' : 'bg-red-500'}`}></div>
                    <span className="truncate">{isConnected ? 'Connected to Telegram' : 'Disconnected'}</span>
                </div>

                <div className="grid grid-cols-2 gap-2 mt-4">
                    <button
                        onClick={onSync}
                        disabled={isSyncing}
                        className={`flex items-center justify-center gap-1.5 px-2 py-2 text-xs font-medium text-blue-500 hover:text-blue-600 bg-blue-500/10 hover:bg-blue-500/20 rounded-lg transition-colors ${isSyncing ? 'opacity-50 cursor-not-allowed' : ''}`}
                        title="Scan for existing folders"
                    >
                        <RefreshCw className={`w-3 h-3 flex-shrink-0 ${isSyncing ? 'animate-spin' : ''}`} />
                        <span className="truncate">{isSyncing ? 'Syncing...' : 'Sync'}</span>
                    </button>
                    <button
                        onClick={onRefresh}
                        className="flex items-center justify-center gap-1.5 px-2 py-2 text-xs font-medium text-telegram-text hover:bg-white/10 rounded-lg transition-colors border border-telegram-border"
                        title="Refresh current folder"
                    >
                        <RefreshCw className="w-3 h-3 flex-shrink-0 text-telegram-subtext" />
                        <span className="truncate">Refresh</span>
                    </button>
                    <button
                        onClick={onSettings}
                        className="flex items-center justify-center gap-1.5 px-2 py-2 text-xs font-medium text-telegram-text hover:bg-white/10 rounded-lg transition-colors border border-telegram-border"
                        title="App Settings"
                    >
                        <Settings className="w-3 h-3 flex-shrink-0 text-telegram-subtext" />
                        <span className="truncate">Settings</span>
                    </button>
                    {onSwitchOrganization && (
                        <button
                            onClick={onSwitchOrganization}
                            className="col-span-2 flex items-center justify-center gap-1.5 px-2 py-2 text-xs font-medium text-telegram-text hover:bg-white/10 rounded-lg transition-colors border border-telegram-border"
                            title="Switch organization"
                        >
                            <Building2 className="w-3 h-3 flex-shrink-0 text-telegram-subtext" />
                            <span>Switch organization</span>
                        </button>
                    )}
                    <button
                        onClick={onLogout}
                        className="col-span-2 flex items-center justify-center gap-1.5 px-2 py-2 text-xs font-medium text-red-500 hover:text-red-600 bg-red-500/10 hover:bg-red-500/20 rounded-lg transition-colors"
                        title="Sign Out"
                    >
                        <LogOut className="w-3 h-3 flex-shrink-0" />
                        <span>Logout</span>
                    </button>
                </div>

                {stats && (
                    <div className="mt-3 px-3 py-2 bg-white/5 border border-telegram-border rounded-xl sidebar-stats-card-animate">
                        <p className="text-[10px] uppercase tracking-widest text-telegram-subtext font-bold mb-1">This folder</p>
                        <p className="text-sm font-bold text-telegram-text">{formatBytesShort(stats.bytes)}</p>
                        <p className="text-[11px] text-telegram-subtext">{stats.fileCount} file(s) • {stats.folderCount} folder(s)</p>
                        {stats.byType && Object.keys(stats.byType).length > 0 && (
                            <div className="mt-2 pt-2 border-t border-telegram-border/50">
                                <div className="flex flex-wrap gap-x-2 gap-y-0.5">
                                    {Object.entries(stats.byType)
                                        .filter(([, count]) => count > 0)
                                        .sort((a, b) => b[1] - a[1])
                                        .map(([type, count], idx) => (
                                            <span key={type} className="text-[10px] text-telegram-subtext sidebar-type-item-animate" style={{ animationDelay: `${idx * 52 + 30}ms` }}>
                                                <span className="capitalize">{type}</span> - {count}
                                            </span>
                                        ))}
                                </div>
                            </div>
                        )}
                    </div>
                )}

                {bandwidth && <BandwidthWidget bandwidth={bandwidth} />}
            </div>
        </aside>
    );
}
