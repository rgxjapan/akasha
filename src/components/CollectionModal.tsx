import { useState } from 'react';
import { Check, Plus, X } from 'lucide-react';
import { useApp } from '@/context/AppContext';

const PALETTE = ['#3B82F6', '#8B5CF6', '#EC4899', '#F43F5E', '#F59E0B', '#10B981', '#06B6D4', '#64748B'];

export function CollectionModal() {
  const { collectionModalSeries, setCollectionModalSeries, collections, series, refreshAll, toast } = useApp();
  const [newName, setNewName] = useState('');
  const [newColor, setNewColor] = useState(PALETTE[0]);

  if (!collectionModalSeries) return null;

  const s = collectionModalSeries;
  const freshSeries = series.find((x) => x.id === s.id) ?? s;

  const handleToggle = async (collectionId: number) => {
    const added = await window.akasha.toggleSeriesInCollection(collectionId, s.id);
    await refreshAll();
    const col = collections.find((c) => c.id === collectionId);
    toast(
      added ? `Added to "${col?.name ?? 'collection'}"` : `Removed from "${col?.name ?? 'collection'}"`,
      'info'
    );
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    try {
      const col = await window.akasha.createCollection(newName.trim(), '', newColor);
      await window.akasha.toggleSeriesInCollection(col.id, s.id);
      setNewName('');
      await refreshAll();
      toast(`Created "${col.name}" and added series`, 'success');
    } catch {
      toast('A collection with that name already exists', 'error');
    }
  };

  return (
    <div className="modal-backdrop" onClick={() => setCollectionModalSeries(null)}>
      <div className="modal-panel" onClick={(e) => e.stopPropagation()} style={{ maxWidth: 440 }}>
        <div className="modal-header">
          <div>
            <h2 className="modal-title">Collections</h2>
            <p style={{ margin: '2px 0 0', fontSize: 12, color: 'var(--text-tertiary)' }}>
              {s.title}
            </p>
          </div>
          <button
            className="icon-btn icon-btn-sm"
            onClick={() => setCollectionModalSeries(null)}
            aria-label="Close"
          >
            <X size={16} />
          </button>
        </div>

        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {collections.length === 0 ? (
            <p style={{ margin: 0, fontSize: 13, color: 'var(--text-secondary)' }}>
              No collections yet. Create one below to organize your library.
            </p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {collections.map((c) => {
                const active = freshSeries.collectionIds.includes(c.id);
                return (
                  <button
                    key={c.id}
                    type="button"
                    className="chapter-row"
                    style={{ padding: '10px 12px', justifyContent: 'space-between' }}
                    onClick={() => handleToggle(c.id)}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <span
                        style={{
                          width: 10,
                          height: 10,
                          borderRadius: '50%',
                          background: c.accentColor,
                        }}
                      />
                      <span style={{ fontWeight: 500 }}>{c.name}</span>
                      <span style={{ fontSize: 11.5, color: 'var(--text-tertiary)' }}>
                        {c.seriesCount}
                      </span>
                    </div>
                    <div
                      style={{
                        width: 20,
                        height: 20,
                        borderRadius: 6,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        background: active ? 'var(--accent)' : 'var(--bg-subtle-hover)',
                        color: active ? '#fff' : 'transparent',
                      }}
                    >
                      <Check size={13} strokeWidth={3} />
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          <form
            onSubmit={handleCreate}
            style={{
              marginTop: 8,
              paddingTop: 14,
              borderTop: '1px solid var(--border-subtle)',
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
            }}
          >
            <label className="field-label" style={{ marginBottom: 0 }}>
              New collection
            </label>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                className="input"
                placeholder="e.g., Weekend Binge"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
              />
              <button type="submit" className="btn btn-primary" disabled={!newName.trim()}>
                <Plus size={14} />
                Create
              </button>
            </div>
            <div style={{ display: 'flex', gap: 7 }}>
              {PALETTE.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  onClick={() => setNewColor(hex)}
                  style={{
                    width: 20,
                    height: 20,
                    borderRadius: '50%',
                    background: hex,
                    outline: newColor === hex ? '2px solid var(--text-primary)' : 'none',
                    outlineOffset: 2,
                  }}
                />
              ))}
            </div>
          </form>
        </div>

        <div className="modal-footer">
          <button className="btn btn-primary" onClick={() => setCollectionModalSeries(null)}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
