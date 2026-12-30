import { motion, useMotionValue, useSpring, useTransform } from 'framer-motion';
import { useState, useEffect, useRef } from 'react';
import { Folder, Eye, Trash2 } from 'lucide-react';
import * as api from '../../api';
import { TelegramFile } from '../../types';
import { FileTypeIcon } from '../FileTypeIcon';
import { fileAccent } from '../../accents';
import { getCachedThumb, loadThumb, storeCachedThumb, thumbKey } from '../../lib/thumbnailCache';

interface FileCardProps {
    file: TelegramFile;
    onDelete: () => void;
    onDownload: () => void;
    onPreview?: () => void;
    isSelected: boolean;
    onClick?: (e: React.MouseEvent) => void;
    onContextMenu?: (e: React.MouseEvent) => void;
    onDrop?: (e: React.DragEvent, folderId: number) => void;
    onDragStart?: (fileId: number) => void;
    onDragEnd?: () => void;
    activeFolderId?: number | null;
    height?: number;
    onToggleSelection?: () => void;
    onDoubleClick?: () => void;
}

// Check if file is an image type that can have a thumbnail
function isImageFile(filename: string): boolean {
    const ext = (filename || '').split('.').pop()?.toLowerCase() || '';
    return ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp'].includes(ext);
}

export function FileCard({ file, onDelete, onDownload, onPreview, isSelected, onClick, onContextMenu, onDrop, onDragStart, onDragEnd, activeFolderId, height, onToggleSelection, onDoubleClick }: FileCardProps) {
    const isFolder = file.type === 'folder';
    const accent = fileAccent(file.name, isFolder);
    // 3D tilt driven by pointer position (springs for buttery return).
    const cardRef = useRef<HTMLDivElement>(null);
    const px = useMotionValue(0.5);
    const py = useMotionValue(0.5);
    const rotateX = useSpring(useTransform(py, [0, 1], [7, -7]), { stiffness: 260, damping: 22 });
    const rotateY = useSpring(useTransform(px, [0, 1], [-7, 7]), { stiffness: 260, damping: 22 });

    const handleTilt = (e: React.MouseEvent) => {
        const rect = cardRef.current?.getBoundingClientRect();
        if (!rect) return;
        px.set((e.clientX - rect.left) / rect.width);
        py.set((e.clientY - rect.top) / rect.height);
    };
    const resetTilt = () => {
        px.set(0.5);
        py.set(0.5);
    };
    const [isDragOver, setIsDragOver] = useState(false);
    const longPressTimer = useRef<any>(null);
    const touchStart = useRef<{ x: number; y: number } | null>(null);
    const handleLongPressStart = (e: React.TouchEvent) => {
        const t = e.touches[0];
        if (!t) return;
        touchStart.current = { x: t.clientX, y: t.clientY };
        longPressTimer.current = setTimeout(() => {
            if (onContextMenu) {
                onContextMenu({ preventDefault() {}, stopPropagation() {}, clientX: t.clientX, clientY: t.clientY } as any);
            }
        }, 500);
    };
    const handleLongPressMove = (e: React.TouchEvent) => {
        const t = e.touches[0];
        if (!t || !touchStart.current) return;
        if (Math.abs(t.clientX - touchStart.current.x) > 10 || Math.abs(t.clientY - touchStart.current.y) > 10) {
            if (longPressTimer.current) { clearTimeout(longPressTimer.current); longPressTimer.current = null; }
        }
    };
    const handleLongPressEnd = () => {
        if (longPressTimer.current) { clearTimeout(longPressTimer.current); longPressTimer.current = null; }
        touchStart.current = null;
    };
    const [thumbnail, setThumbnail] = useState<string | null>(null);
    const [thumbnailLoading, setThumbnailLoading] = useState(false);
    // Viewport gating: only cards near the viewport may fetch thumbnails,
    // so opening a big image folder no longer fires N requests at once.
    const wrapRef = useRef<HTMLDivElement | null>(null);
    const [visible, setVisible] = useState(false);
    useEffect(() => {
        const el = wrapRef.current;
        if (!el || visible) return;
        if (typeof IntersectionObserver === 'undefined') { setVisible(true); return; }
        const io = new IntersectionObserver(
            (entries) => {
                if (entries.some((e) => e.isIntersecting)) {
                    setVisible(true);
                    io.disconnect();
                }
            },
            { rootMargin: '200px' },
        );
        io.observe(el);
        return () => io.disconnect();
    }, [visible]);

    // Lazy load thumbnail for image files (cached across folder visits)
    useEffect(() => {
        if (!visible || isFolder || !isImageFile(file.name)) return;

        let cancelled = false;
        // Org files live in the org channel under org auth: the master
        // thumbnail URL would 404 (wrong channel, no token), so fetch the
        // org thumbnail to a blob URL instead. Key is org-scoped — file ids
        // collide across orgs.
        const orgId = api.getOrgContext();
        const folderId = (file as any).folder_id ?? activeFolderId ?? undefined;
        const key = orgId ? `org:${orgId}:${folderId ?? 'home'}:${file.id}` : thumbKey(activeFolderId, file.id);
        const cached = getCachedThumb(key);
        if (cached) {
            setThumbnail(cached);
            return;
        }

        setThumbnailLoading(true);
        if (orgId) {
            api.getOrgThumbnailUrl(orgId, folderId, file.id)
                .then((url) => { if (!cancelled) { storeCachedThumb(key, url); setThumbnail(url); } })
                .catch(() => { /* silently fail */ })
                .finally(() => { if (!cancelled) setThumbnailLoading(false); });
        } else {
            loadThumb(key, api.getThumbnailUrl(activeFolderId ?? 'home', file.id))
                .then((url) => { if (!cancelled) setThumbnail(url); })
                .catch(() => { /* silently fail */ })
                .finally(() => { if (!cancelled) setThumbnailLoading(false); });
        }

        return () => { cancelled = true; };
    }, [visible, file.id, file.name, activeFolderId, isFolder]);

    return (
        <div
            ref={wrapRef}
            className="relative"
            onContextMenu={onContextMenu}
            onClick={onClick}
            onTouchStart={handleLongPressStart}
            onTouchMove={handleLongPressMove}
            onTouchEnd={handleLongPressEnd}
            onTouchCancel={handleLongPressEnd}
            onDoubleClick={(e) => {
                e.stopPropagation();
                if (onDoubleClick) onDoubleClick();
            }}
            onDragOver={(e) => {
                if (isFolder) {
                    e.preventDefault();
                    e.stopPropagation();
                    if (!isDragOver) setIsDragOver(true);
                }
            }}
            onDragLeave={(e) => {
                if (isFolder) {
                    e.preventDefault();
                    e.stopPropagation();
                    setIsDragOver(false);
                }
            }}
            onDrop={(e) => {
                if (isFolder && onDrop) {
                    e.preventDefault();
                    e.stopPropagation();
                    setIsDragOver(false);
                    onDrop(e, file.id);
                }
            }}
        >
            <motion.div
                ref={cardRef}
                layout
                initial={{ opacity: 0, scale: 0.95 }}
                animate={{ opacity: 1, scale: 1 }}
                exit={{ opacity: 0, scale: 0.92 }}
                transition={{ type: 'spring', stiffness: 380, damping: 30 }}
                style={{
                    rotateX,
                    rotateY,
                    transformPerspective: 800,
                    ...(height ? { height: `${height}px` } : { aspectRatio: '4/3' }),
                }}
                onMouseMove={handleTilt}
                onMouseLeave={resetTilt}
                draggable={!isFolder}
                onDragStart={(e: any) => {
                    if (onDragStart) onDragStart(file.id);
                    e.dataTransfer.setData("application/x-telegram-file-id", file.id.toString());
                    e.dataTransfer.effectAllowed = 'move';
                }}
                onDragEnd={() => {
                    if (onDragEnd) onDragEnd();
                }}
                whileHover={{ y: -5, scale: 1.015 }}
                whileTap={{ scale: 0.97 }}
                className={`group cursor-pointer glass-strong sheen rounded-xl overflow-hidden border hover:shadow-[0_4px_20px_rgba(0,0,0,0.2)] transition-all relative
                ${isSelected ? 'border-telegram-primary bg-telegram-primary/5 ring-1 ring-telegram-primary' : 'border-telegram-border hover:border-telegram-primary/50'}
                ${isDragOver ? 'ring-2 ring-telegram-primary bg-telegram-primary/20 scale-105' : ''}`}
            >
                {/* File-type accent glow bar */}
                <div className={`absolute top-0 left-4 right-4 h-[3px] rounded-full ${accent.bar} ${accent.glow} z-10`} />
                {/* Thumbnail or Icon */}
                {thumbnail ? (
                    <div className="absolute inset-0">
                        <img
                            src={thumbnail}
                            alt={file.name}
                            loading="lazy"
                            decoding="async"
                            className="w-full h-full object-cover"
                        />
                        {/* Gradient overlay for text readability */}
                        <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-transparent" />
                    </div>
                ) : (
                    <div className="absolute inset-0 flex items-center justify-center p-4">
                        {isFolder ? (
                            <Folder className="w-12 h-12 text-telegram-primary" />
                        ) : thumbnailLoading && isImageFile(file.name) ? (
                            <div className="w-8 h-8 border-2 border-telegram-primary/30 border-t-telegram-primary rounded-full animate-spin" />
                        ) : (
                            <FileTypeIcon filename={file.name} size="lg" />
                        )}
                    </div>
                )}

                {/* Selection Checkmark */}
                <div
                    onClick={(e) => {
                        e.stopPropagation();
                        if (onToggleSelection) onToggleSelection();
                    }}
                    className={`absolute top-2 left-2 w-5 h-5 rounded-full border flex items-center justify-center transition-all z-10 cursor-pointer ${isSelected ? 'bg-telegram-primary border-telegram-primary' : 'border-white/50 bg-black/30 opacity-0 group-hover:opacity-100'}`}
                >
                    {isSelected && <div className="w-1.5 h-1.5 bg-white rounded-full" />}
                </div>

                {/* File info overlay at bottom */}
                <div className={`absolute bottom-0 left-0 right-0 p-3 ${thumbnail ? 'text-white' : 'text-telegram-text'}`}>
                    <h3 className="text-sm font-medium truncate w-full" title={file.name}>{file.name}</h3>
                    <p className={`text-xs mt-0.5 ${thumbnail ? 'text-white/70' : 'text-telegram-subtext'}`}>{file.sizeStr}</p>
                </div>

                {/* Quick actions on hover */}
                <div className="absolute top-2 right-2 opacity-0 group-hover:opacity-100 transition-opacity flex gap-1 z-10">
                    <button onClick={(e) => { e.stopPropagation(); if (onPreview) onPreview() }} className="file-action-btn p-1 bg-black/50 rounded-full hover:bg-telegram-primary hover:text-white text-white/70" title="Preview">
                        <Eye className="w-3 h-3" />
                    </button>
                    <button onClick={(e) => { e.stopPropagation(); onDownload() }} className="file-action-btn p-1 bg-black/50 rounded-full hover:bg-green-500 hover:text-white text-white/70" title="Download">
                        <svg xmlns="http://www.w3.org/2000/svg" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="w-3 h-3"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>
                    </button>
                    <button onClick={(e) => { e.stopPropagation(); onDelete() }} className="file-action-btn p-1 bg-black/50 rounded-full hover:bg-red-500 hover:text-white text-white/70" title="Delete">
                        <Trash2 className="w-3 h-3" />
                    </button>
                </div>
            </motion.div>
        </div>
    )
}
