import React, { useEffect, useState } from 'react';
import { X, Copy, Check } from 'lucide-react';
import QRCode from 'qrcode';

export const ShareResultModal: React.FC<{ url: string; onClose: () => void }> = ({ url, onClose }) => {
  const [qr, setQr] = useState<string>('');
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    QRCode.toDataURL(url, { width: 220, margin: 1 }).then(setQr).catch(() => {});
  }, [url]);
  const copy = async () => {
    await navigator.clipboard.writeText(url);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
      <div className="bg-telegram-surface border border-telegram-border rounded-2xl p-6 w-full max-w-sm text-center">
        <div className="flex justify-between items-center mb-4">
          <h2 className="text-lg font-semibold text-telegram-text">Share link</h2>
          <button onClick={onClose} className="text-telegram-subtext hover:text-telegram-text"><X className="w-5 h-5" /></button>
        </div>
        {qr && <img src={qr} alt="QR code" className="mx-auto mb-4 rounded-lg" />}
        <div className="text-xs text-telegram-subtext break-all mb-4">{url}</div>
        <button onClick={copy} className="inline-flex items-center gap-2 px-4 py-2 bg-telegram-primary text-black rounded-lg font-medium">
          {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />} {copied ? 'Copied' : 'Copy link'}
        </button>
      </div>
    </div>
  );
};