'use client';

import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, Eye, X } from 'lucide-react';

// "Preview" opens the PDF in a full-screen viewer before anyone downloads or
// prints it; "Export" downloads it as before. The PDF routes serve the file
// inline when ?inline=1 is passed.
export default function PdfButtons({ href, label, title }: { href: string; label: string; title: string }) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!open) return;
    setLoading(true);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [open]);

  const previewUrl = `${href}${href.includes('?') ? '&' : '?'}inline=1`;

  return (
    <>
      <button className="btn btn-secondary" type="button" onClick={() => setOpen(true)}>
        <Eye size={16} aria-hidden="true" /> Preview
      </button>
      <a className="btn btn-secondary" href={href} target="_blank" rel="noreferrer">
        <Download size={16} aria-hidden="true" /> {label}
      </a>
      {open &&
        createPortal(
          <div className="pdf-modal" role="dialog" aria-modal="true" aria-label={`${title} preview`} onClick={() => setOpen(false)}>
            <div className="pdf-modal-panel" onClick={(e) => e.stopPropagation()}>
              <div className="pdf-modal-head">
                <strong>{title}</strong>
                <span style={{ display: 'flex', gap: 8 }}>
                  <a className="btn btn-primary" href={href} target="_blank" rel="noreferrer">
                    <Download size={16} aria-hidden="true" /> Download
                  </a>
                  <button className="icon-btn" type="button" aria-label="Close preview" onClick={() => setOpen(false)}>
                    <X size={16} />
                  </button>
                </span>
              </div>
              <div className="pdf-modal-body">
                {loading && <div className="pdf-modal-loading">Preparing the PDF…</div>}
                <iframe src={previewUrl} title={`${title} preview`} onLoad={() => setLoading(false)} />
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
