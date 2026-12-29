import { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Download, X, RefreshCw, Sparkles, ChevronDown, ChevronUp } from 'lucide-react';

interface UpdateBannerProps {
    available: boolean;
    version: string | null;
    notes: string | null;
    downloading: boolean;
    progress: number;
    onUpdate: () => void;
    onDismiss: () => void;
}

export function UpdateBanner({
    available,
    version,
    notes,
    downloading,
    progress,
    onUpdate,
    onDismiss
}: UpdateBannerProps) {
    const [showNotes, setShowNotes] = useState(false);

    return (
        <AnimatePresence>
            {available && (
                <motion.div
                    initial={{ opacity: 0, y: -50 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -50 }}
                    className="fixed top-0 left-0 right-0 z-50 p-3 bg-gradient-to-r from-telegram-primary/90 via-blue-500/90 to-purple-500/90 backdrop-blur-sm shadow-lg"
                >
                    <div className="flex flex-col gap-2 max-w-screen-lg mx-auto">
                        <div className="flex items-center justify-center gap-4 flex-wrap">
                            <Sparkles className="w-5 h-5 text-yellow-300 animate-pulse" />

                            <span className="text-white font-medium">
                                {downloading ? (
                                    <>Downloading update... {progress}%</>
                                ) : (
                                    <>A new version ({version}) is available!</>
                                )}
                            </span>

                            {!downloading && notes && (
                                <button
                                    onClick={() => setShowNotes(v => !v)}
                                    className="flex items-center gap-1 px-3 py-1 text-sm text-white/90 hover:text-white bg-white/15 hover:bg-white/25 rounded-full transition-colors"
                                >
                                    What's new
                                    {showNotes ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                                </button>
                            )}

                            {downloading ? (
                                <div className="flex items-center gap-2">
                                    <RefreshCw className="w-4 h-4 text-white animate-spin" />
                                    <div className="w-32 h-2 bg-white/30 rounded-full overflow-hidden">
                                        <motion.div
                                            className="h-full bg-white rounded-full"
                                            initial={{ width: 0 }}
                                            animate={{ width: `${progress}%` }}
                                        />
                                    </div>
                                </div>
                            ) : (
                                <button
                                    onClick={onUpdate}
                                    className="flex items-center gap-2 px-4 py-1.5 bg-white text-telegram-primary font-semibold rounded-full hover:bg-white/90 transition-colors shadow-md"
                                >
                                    <Download className="w-4 h-4" />
                                    Update Now
                                </button>
                            )}

                            {!downloading && (
                                <button
                                    onClick={onDismiss}
                                    className="flex items-center gap-1 px-3 py-1.5 text-sm text-white/90 hover:text-white bg-white/10 hover:bg-white/20 rounded-full transition-colors"
                                    title="Skip this update"
                                >
                                    <X className="w-4 h-4" />
                                    Skip
                                </button>
                            )}
                        </div>

                        <AnimatePresence>
                            {showNotes && notes && !downloading && (
                                <motion.div
                                    initial={{ opacity: 0, height: 0 }}
                                    animate={{ opacity: 1, height: 'auto' }}
                                    exit={{ opacity: 0, height: 0 }}
                                    className="overflow-hidden"
                                >
                                    <div className="max-h-48 overflow-y-auto rounded-lg bg-black/25 p-3 text-sm text-white whitespace-pre-wrap leading-relaxed">
                                        {notes}
                                    </div>
                                </motion.div>
                            )}
                        </AnimatePresence>
                    </div>
                </motion.div>
            )}
        </AnimatePresence>
    );
}
