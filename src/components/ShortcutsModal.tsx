import { X } from 'lucide-react';
import { useApp } from '@/context/AppContext';

const GROUPS = [
  {
    title: 'Navigation',
    items: [
      ['← / →  or  A / D', 'Previous / Next page (respects RTL/LTR)'],
      ['Space / Shift+Space', 'Next / Previous page'],
      ['Home / End', 'First / Last page'],
      ['[ / ]', 'Previous / Next chapter'],
      ['Alt + ←', 'Navigate back in library'],
    ],
  },
  {
    title: 'Reader Modes & View',
    items: [
      ['1 / 2 / 3', 'Single page / Double spread / Webtoon'],
      ['R', 'Toggle Manga (RTL) / Comic (LTR)'],
      ['F  or  F11', 'Toggle fullscreen'],
      ['+ / -  or  Ctrl+Wheel', 'Zoom in / out'],
      ['0', 'Reset zoom & pan'],
      ['H', 'Show / hide reader HUD'],
    ],
  },
  {
    title: 'Actions',
    items: [
      ['B', 'Bookmark current page'],
      ['T', 'Toggle page thumbnail strip'],
      ['C', 'Open chapter list drawer'],
      ['S', 'Open reader display settings'],
      ['P', 'Toggle Auto-Slide / Auto-Scroll'],
      ['`  (or Panic Key)', 'Panic toggle: hide NSFW & jump to your last SFW read (press again to restore)'],
      ['?', 'Toggle this shortcuts sheet'],
      ['Esc', 'Close drawer, modal, or reader'],
    ],
  },
];

export function ShortcutsModal() {
  const { showShortcuts, setShowShortcuts } = useApp();
  if (!showShortcuts) return null;

  return (
    <div className="modal-backdrop" onClick={() => setShowShortcuts(false)}>
      <div className="modal-panel" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 540 }}>
        <div className="modal-header">
          <h2 className="modal-title">Keyboard Shortcuts</h2>
          <button
            className="icon-btn icon-btn-sm"
            onClick={() => setShowShortcuts(false)}
            aria-label="Close"
          >
            <X size={16} />
          </button>
        </div>
        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          {GROUPS.map((g) => (
            <div key={g.title}>
              <h3
                style={{
                  margin: '0 0 8px',
                  fontSize: 12,
                  fontWeight: 650,
                  textTransform: 'uppercase',
                  letterSpacing: '0.06em',
                  color: 'var(--text-tertiary)',
                }}
              >
                {g.title}
              </h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {g.items.map(([keys, desc]) => (
                  <div
                    key={keys}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '6px 10px',
                      borderRadius: 6,
                      background: 'var(--bg-subtle)',
                      fontSize: 13,
                    }}
                  >
                    <span style={{ color: 'var(--text-secondary)' }}>{desc}</span>
                    <kbd
                      style={{
                        fontFamily: 'var(--font-mono)',
                        fontSize: 11.5,
                        padding: '2px 8px',
                        borderRadius: 5,
                        background: 'var(--bg-surface)',
                        border: '1px solid var(--border-strong)',
                        color: 'var(--text-primary)',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {keys}
                    </kbd>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
        <div className="modal-footer">
          <button className="btn btn-primary" onClick={() => setShowShortcuts(false)}>
            Got it
          </button>
        </div>
      </div>
    </div>
  );
}
