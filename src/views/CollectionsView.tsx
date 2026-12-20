import { useState } from 'react';
import { ArrowLeft, Layers, Plus, Trash2, X } from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { coverUrl } from '@/lib/api';
import { SeriesCard } from '@/components/SeriesCard';
import { EmptyState } from '@/components/EmptyState';

const PALETTE = ['#3B82F6', '#8B5CF6', '#EC4899', '#F43F5E', '#F59E0B', '#10B981', '#06B6D4', '#64748B'];

export function CollectionsView() {
  const {
    collections,
    series,
    selectedCollectionId,
    openCollection,
    refreshAll,
    toast,
  } = useApp();

  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [color, setColor] = useState(PALETTE[0]);

  const activeCollection = collections.find((c) => c.id === selectedCollectionId) ?? null;

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    try {
      await window.akasha.createCollection(name.trim(), description.trim(), color);
      setName('');
      setDescription('');
      setShowCreate(false);
      await refreshAll();
      toast('Collection created', 'success');
    } catch {
      toast('Collection name already exists', 'error');
    }
  };

  if (activeCollection) {
    const members = series.filter((s) => s.collectionIds.includes(activeCollection.id));
    return (
      <div className="view-container">
        <div className="page-header">
          <div>
            <button
              className="btn btn-subtle btn-sm"
              style={{ marginBottom: 8, marginLeft: -8 }}
              onClick={() => openCollection(null)}
            >
              <ArrowLeft size={14} /> All Collections
            </button>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <span
                style={{
                  width: 14,
                  height: 14,
                  borderRadius: '50%',
                  background: activeCollection.accentColor,
                }}
              />
              <h1 className="page-title">{activeCollection.name}</h1>
            </div>
            <p className="page-subtitle">
              {activeCollection.description || `${members.length} series in this collection`}
            </p>
          </div>
          <button
            className="btn btn-danger"
            onClick={async () => {
              await window.akasha.deleteCollection(activeCollection.id);
              openCollection(null);
              await refreshAll();
              toast(`Deleted "${activeCollection.name}"`, 'info');
            }}
          >
            <Trash2 size={14} />
            Delete Collection
          </button>
        </div>

        {members.length === 0 ? (
          <EmptyState
            icon={<Layers size={28} />}
            title="Collection is empty"
            description="Right-click any series in your Library and choose 'Add to collection...' to include it here."
          />
        ) : (
          <div className="series-grid size-medium">
            {members.map((s) => (
              <SeriesCard key={s.id} series={s} />
            ))}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="view-container">
      <div className="page-header">
        <div>
          <h1 className="page-title">Collections</h1>
          <p className="page-subtitle">Organize manga and comics into curated shelves</p>
        </div>
        <button className="btn btn-primary" onClick={() => setShowCreate(true)}>
          <Plus size={15} />
          New Collection
        </button>
      </div>

      {collections.length === 0 ? (
        <EmptyState
          icon={<Layers size={28} />}
          title="No collections yet"
          description="Create custom shelves like 'Weekend Reads', 'Favorites', or 'Cyberpunk Manga'."
          action={
            <button className="btn btn-primary" onClick={() => setShowCreate(true)}>
              <Plus size={15} /> Create Collection
            </button>
          }
        />
      ) : (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))',
            gap: 18,
          }}
        >
          {collections.map((c) => (
            <div
              key={c.id}
              onClick={() => openCollection(c.id)}
              style={{
                borderRadius: 12,
                background: 'var(--bg-card)',
                border: '1px solid var(--border-card)',
                overflow: 'hidden',
                cursor: 'pointer',
                transition: 'transform 180ms var(--ease-fluent), box-shadow 180ms var(--ease-fluent)',
                boxShadow: 'var(--shadow-card)',
              }}
              onMouseEnter={(e) => {
                e.currentTarget.style.transform = 'translateY(-3px)';
                e.currentTarget.style.boxShadow = 'var(--shadow-card-hover)';
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.transform = '';
                e.currentTarget.style.boxShadow = 'var(--shadow-card)';
              }}
            >
              {/* Mosaic cover preview */}
              <div
                style={{
                  height: 156,
                  display: 'grid',
                  gridTemplateColumns: c.coverPaths.length >= 2 ? 'repeat(2, 1fr)' : '1fr',
                  gap: 2,
                  background: `linear-gradient(135deg, ${c.accentColor}40, var(--bg-subtle))`,
                  overflow: 'hidden',
                }}
              >
                {c.coverPaths.length > 0 ? (
                  c.coverPaths.slice(0, 4).map((p, i) => (
                    <img
                      key={i}
                      src={coverUrl(p) ?? ''}
                      alt=""
                      style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                    />
                  ))
                ) : (
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      color: c.accentColor,
                    }}
                  >
                    <Layers size={34} />
                  </div>
                )}
              </div>

              <div style={{ padding: '14px 16px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span
                    style={{
                      width: 9,
                      height: 9,
                      borderRadius: '50%',
                      background: c.accentColor,
                      flexShrink: 0,
                    }}
                  />
                  <span style={{ fontWeight: 600, fontSize: 15 }}>{c.name}</span>
                  <span
                    style={{
                      marginLeft: 'auto',
                      fontSize: 12,
                      color: 'var(--text-tertiary)',
                    }}
                  >
                    {c.seriesCount}
                  </span>
                </div>
                {c.description && (
                  <p
                    style={{
                      margin: '6px 0 0',
                      fontSize: 12.5,
                      color: 'var(--text-secondary)',
                      display: '-webkit-box',
                      WebkitLineClamp: 2,
                      WebkitBoxOrient: 'vertical',
                      overflow: 'hidden',
                    }}
                  >
                    {c.description}
                  </p>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {showCreate && (
        <div className="modal-backdrop" onClick={() => setShowCreate(false)}>
          <form
            className="modal-panel"
            style={{ maxWidth: 440 }}
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleCreate}
          >
            <div className="modal-header">
              <h2 className="modal-title">Create Collection</h2>
              <button
                type="button"
                className="icon-btn icon-btn-sm"
                onClick={() => setShowCreate(false)}
              >
                <X size={16} />
              </button>
            </div>
            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div>
                <label className="field-label">Name</label>
                <input
                  className="input"
                  autoFocus
                  placeholder="e.g., Must-Read Classics"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                />
              </div>
              <div>
                <label className="field-label">Description (optional)</label>
                <textarea
                  className="textarea"
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                />
              </div>
              <div>
                <label className="field-label">Accent Color</label>
                <div style={{ display: 'flex', gap: 8 }}>
                  {PALETTE.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      onClick={() => setColor(hex)}
                      style={{
                        width: 24,
                        height: 24,
                        borderRadius: '50%',
                        background: hex,
                        outline: color === hex ? '2px solid var(--text-primary)' : 'none',
                        outlineOffset: 2,
                      }}
                    />
                  ))}
                </div>
              </div>
            </div>
            <div className="modal-footer">
              <button type="button" className="btn btn-secondary" onClick={() => setShowCreate(false)}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" disabled={!name.trim()}>
                Create
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
