import { useState } from 'react';
import { Plus, type LucideIcon } from 'lucide-react';
import { motion } from 'framer-motion';

interface SidebarItemProps {
    icon: LucideIcon;
    label: string;
    active: boolean;
    onClick: () => void;
    onDrop: (e: React.DragEvent) => void;
    onDelete?: () => void;
    onContextMenu?: (e: React.MouseEvent) => void;
    folderId: number | null;
    /** Fire-and-forget data prefetch (e.g. folder contents on hover). */
    onPrefetch?: () => void;
}

export function SidebarItem({ icon: Icon, label, active = false, onClick, onDrop, onDelete, onContextMenu, onPrefetch }: SidebarItemProps) {
    const [isOver, setIsOver] = useState(false);

    return (
        <div className="relative group">
        <motion.button
            type="button"
            whileHover={{ x: 2 }}
            whileTap={{ scale: 0.98 }}
            onClick={onClick}
            onMouseEnter={onPrefetch}
            onFocus={onPrefetch}
            onDragEnter={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setIsOver(true);
            }}
            onDragOver={(e) => {
                e.preventDefault();
                e.stopPropagation();
                e.dataTransfer.dropEffect = 'move';
            }}
            onDragLeave={(e) => {
                e.preventDefault();
                e.stopPropagation();
                const rect = e.currentTarget.getBoundingClientRect();
                const x = e.clientX;
                const y = e.clientY;
                if (x < rect.left || x > rect.right || y < rect.top || y > rect.bottom) {
                    setIsOver(false);
                }
            }}
            onDrop={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setIsOver(false);
                if (onDrop) onDrop(e);
            }}
            onContextMenu={(e) => {
                if (onContextMenu) {
                    e.preventDefault();
                    e.stopPropagation();
                    onContextMenu(e);
                } else if (onDelete) {
                    e.preventDefault();
                    onDelete();
                }
            }}
            className={`relative w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm font-medium transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-telegram-primary/60 ${active
                ? 'text-telegram-primary'
                : isOver
                    ? 'text-telegram-text ring-2 ring-telegram-primary scale-[1.02] shadow-lg'
                    : 'text-telegram-subtext hover:bg-telegram-hover hover:text-telegram-text'
                }`}
        >
            {active && (
                <motion.span
                    layoutId="sidebar-active-pill"
                    className="absolute inset-0 rounded-lg bg-telegram-primary/10"
                    transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                />
            )}
            {isOver && !active && (
                <span className="absolute inset-0 rounded-lg bg-telegram-primary/30" />
            )}
            <Icon className={`w-4 h-4 flex-shrink-0 relative z-10 ${isOver ? 'text-telegram-primary' : ''}`} aria-hidden="true" />
            <span className="flex-1 text-left truncate min-w-0 relative z-10">{label}</span>
        </motion.button>
        {onDelete && (
            <button
                type="button"
                onClick={(e) => { e.stopPropagation(); onDelete(); }}
                className="absolute right-1 top-1/2 -translate-y-1/2 z-20 p-1.5 rounded-md opacity-0 group-hover:opacity-100 focus-visible:opacity-100 text-telegram-subtext hover:text-red-400 hover:bg-telegram-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-telegram-primary/60 transition-opacity"
                title={`Remove ${label}`}
                aria-label={`Remove ${label}`}
            >
                <Plus className="w-3.5 h-3.5 rotate-45" aria-hidden="true" />
            </button>
        )}
        </div>
    )
}
