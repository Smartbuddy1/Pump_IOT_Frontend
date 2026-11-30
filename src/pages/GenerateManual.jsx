import React, { useEffect, useMemo, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { toast } from 'react-toastify';
import {
  BookOpen, QrCode, FileDown, Sparkles, Search, Trash2, CheckCircle2,
  Clock, ShieldAlert, X, Copy, Cpu, RefreshCw
} from 'lucide-react';
import api from '../services/api';
import { useAuth } from '../context/AuthContext';
import { exportMachineManualPDF } from '../utils/exportUtils';

const DEFAULT_DESCRIPTION =
  'SmartBuddy Petroleum IoT Unit monitors restroom sanitation, air quality, and visitor footfall in real time with automated MQTT telemetry and daily usage analytics.';

const GenerateManual = () => {
  const { user } = useAuth();
  const isSuperAdmin = user?.role === 'Super Admin';

  const [manuals, setManuals] = useState([]);
  const [existingMachines, setExistingMachines] = useState([]);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);

  const [machineId, setMachineId] = useState('');
  const [description, setDescription] = useState(DEFAULT_DESCRIPTION);
  const [searchTerm, setSearchTerm] = useState('');
  const [prefix, setPrefix] = useState('SBE');
  const [previewManual, setPreviewManual] = useState(null);

  const [loadError, setLoadError] = useState(false);

  const fetchData = async () => {
    try {
      setLoading(true);
      setLoadError(false);
      const [mRes, macRes] = await Promise.all([
        api.get('/manuals'),
        api.get('/machines')
      ]);
      setManuals(Array.isArray(mRes.data?.data) ? mRes.data.data : []);
      setExistingMachines(Array.isArray(macRes.data?.data) ? macRes.data.data : []);
    } catch (err) {
      console.error('Error loading generated manuals:', err);
      setLoadError(true);
      toast.error(err.response?.data?.message || 'Unable to load manuals/machines list.', {
        toastId: 'manuals-load-error'
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isSuperAdmin) {
      fetchData();
    } else {
      setLoading(false);
    }
  }, [isSuperAdmin]);

  const computeNextUniqueId = (chosenPrefix = prefix) => {
    if (loadError) {
      toast.error('Refresh manual registry first before auto-generating a Machine ID.');
      return;
    }
    const cleanPfx = chosenPrefix.toUpperCase();
    const allIds = new Set([
      ...manuals.map(m => String(m.machine_id || '').toUpperCase()),
      ...existingMachines.map(m => String(m.name || m.id || '').toUpperCase())
    ]);
    let seq = cleanPfx === 'SBE' ? 20002 : 104;
    if (cleanPfx === 'SBE') {
      allIds.forEach(id => {
        const m = id.match(/^SBE(\d+)$/i);
        if (m) seq = Math.max(seq, parseInt(m[1], 10) + 1);
      });
    } else {
      allIds.forEach(id => {
        const m = id.match(/^SBP2T(\d+)$/i);
        if (m) seq = Math.max(seq, parseInt(m[1], 10) + 1);
      });
    }
    let candidate = `${cleanPfx}${seq}`;
    while (allIds.has(candidate)) {
      seq += 1;
      candidate = `${cleanPfx}${seq}`;
    }
    setMachineId(candidate);
  };

  const buildQrUrl = (mId, token) => {
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const baseUrl = import.meta.env.BASE_URL || '/p2t/';
    const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
    const qs = token
      ? `machineId=${encodeURIComponent(mId)}&token=${encodeURIComponent(token)}`
      : `machineId=${encodeURIComponent(mId)}`;
    return origin ? `${origin}${normalizedBase}scan?${qs}` : qs;
  };

  const handleGenerateAndDownload = async (e) => {
    e.preventDefault();
    const cleanId = String(machineId || '').trim();
    if (!cleanId) {
      toast.error('Please enter or auto-generate a Machine ID.');
      return;
    }

    try {
      setGenerating(true);
      const res = await api.post('/manuals', {
        machineId: cleanId,
        description: String(description || '').trim() || DEFAULT_DESCRIPTION
      });
      const created = res.data?.data;
      if (!created) {
        toast.error('Unexpected response while generating manual.');
        return;
      }

      const pdfOk = await exportMachineManualPDF(created, {
        qrToken: created.qr_token,
        description: created.description
      });

      if (pdfOk === false) {
        toast.warn(`Manual created for ${created.machine_id}, but PDF download failed. Use Download PDF from the table below.`);
      } else {
        toast.success(`1-Page Manual PDF generated for ${created.machine_id}!`);
      }
      setMachineId('');
      await fetchData();
    } catch (err) {
      const msg = err.response?.data?.message || err.message || 'Failed to generate manual';
      toast.error(msg);
    } finally {
      setGenerating(false);
    }
  };

  const handleDownloadExisting = async (manual) => {
    if (!manual) return;
    await exportMachineManualPDF(manual, {
      qrToken: manual.qr_token,
      roName: manual.assigned_ro_name || 'Unassigned / Ready for Scan',
      omcName: manual.assigned_omc_name || 'OMC Network',
      description: manual.description
    });
  };

  const handleDeleteUnused = async (manual) => {
    if (!manual || manual.is_used) return;
    if (!window.confirm(`Delete unused manual for "${manual.machine_id}"?`)) return;
    try {
      await api.delete(`/manuals/${manual.id}`);
      toast.success(`Deleted manual ${manual.machine_id}`);
      await fetchData();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not delete manual');
    }
  };

  const filteredManuals = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return manuals;
    return manuals.filter(m =>
      String(m.machine_id || '').toLowerCase().includes(q) ||
      String(m.qr_token || '').toLowerCase().includes(q) ||
      String(m.assigned_ro_name || '').toLowerCase().includes(q) ||
      String(m.assigned_omc_name || '').toLowerCase().includes(q) ||
      (m.is_used ? 'assigned used' : 'unused pending').includes(q)
    );
  }, [manuals, searchTerm]);

  if (!isSuperAdmin) {
    return (
      <div style={{ padding: '3rem 2rem', maxWidth: '720px', margin: '0 auto', textAlign: 'center', color: 'var(--text-primary)' }}>
        <ShieldAlert size={48} color="#ef4444" style={{ marginBottom: '1rem' }} />
        <h2 style={{ margin: '0 0 0.5rem 0' }}>Super Admin Access Only</h2>
        <p style={{ color: 'var(--text-secondary)' }}>Only Super Admins can generate new machine manuals and unique QR codes.</p>
      </div>
    );
  }

  return (
    <div className="responsive-page" style={{ padding: '0.5rem 2rem 2rem 2rem', maxWidth: '1400px', margin: '0 auto', color: 'var(--text-primary)', animation: 'fadeIn 0.35s ease-in' }}>
      {/* Header */}
      <div className="page-header-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem', marginBottom: '1.5rem' }}>
        <div style={{ minWidth: 0 }}>
          <h1 style={{ fontSize: '1.75rem', fontWeight: '800', margin: 0, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: '0.65rem', flexWrap: 'wrap' }}>
            <BookOpen size={28} color="#059669" style={{ flexShrink: 0 }} />
            <span>Generate Machine Manual &amp; Unique QR</span>
          </h1>
          <p style={{ margin: '0.3rem 0 0 0', color: 'var(--text-secondary)', fontSize: '0.9rem' }}>
            Create a 1-page machine manual with a unique single-use QR code for each Machine ID. Once scanned by an RO Manager, the QR locks to prevent reuse.
          </p>
        </div>

        <button
          type="button"
          onClick={fetchData}
          style={{
            display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.45rem',
            padding: '0.55rem 1rem', borderRadius: '8px',
            border: '1px solid var(--border-color)', background: 'var(--surface-bg)',
            color: 'var(--text-primary)', fontWeight: '600', cursor: 'pointer', flexShrink: 0
          }}
        >
          <RefreshCw size={15} /> Refresh
        </button>
      </div>

      {/* Generator Form + Live Preview Grid */}
      <div className="responsive-split-2" style={{ marginBottom: '2rem', alignItems: 'stretch' }}>
        {/* Left: Form */}
        <form
          onSubmit={handleGenerateAndDownload}
          className="glass-panel"
          style={{
            background: 'var(--surface-bg)', border: '1px solid var(--border-color)',
            borderRadius: '14px', padding: '1.5rem', display: 'flex', flexDirection: 'column', gap: '1rem', minWidth: 0
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.65rem', borderBottom: '1px solid var(--border-color)', paddingBottom: '0.65rem' }}>
            <h2 style={{ margin: 0, fontSize: '1.05rem', fontWeight: '800', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <Cpu size={18} color="#059669" /> New Machine Manual Specification
            </h2>
            <div style={{ display: 'flex', gap: '0.4rem', flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={() => { setPrefix('SBE'); computeNextUniqueId('SBE'); }}
                style={{ padding: '0.3rem 0.65rem', borderRadius: '6px', border: '1px solid rgba(5,150,105,0.35)', background: 'rgba(5,150,105,0.08)', color: '#059669', fontSize: '0.75rem', fontWeight: '700', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '4px' }}
              >
                <Sparkles size={13} /> Auto SBE ID
              </button>
              <button
                type="button"
                onClick={() => { setPrefix('SBP2T'); computeNextUniqueId('SBP2T'); }}
                style={{ padding: '0.3rem 0.65rem', borderRadius: '6px', border: '1px solid rgba(139,92,246,0.35)', background: 'rgba(139,92,246,0.08)', color: '#8b5cf6', fontSize: '0.75rem', fontWeight: '700', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '4px' }}
              >
                <Sparkles size={13} /> Auto SBP2T ID
              </button>
            </div>
          </div>

          <div>
            <label style={{ display: 'block', marginBottom: '0.4rem', fontSize: '0.82rem', fontWeight: '700', color: 'var(--text-secondary)' }}>
              Machine ID <span style={{ color: '#ef4444' }}>*</span>
            </label>
            <input
              type="text"
              value={machineId}
              onChange={(e) => setMachineId(e.target.value.trim().toUpperCase())}
              placeholder="e.g. SBE20099"
              required
              style={{
                width: '100%', height: '42px', boxSizing: 'border-box', padding: '0.6rem 0.85rem',
                borderRadius: '8px', border: '1px solid var(--border-color)',
                background: 'var(--bg-color)', color: 'var(--text-primary)', fontWeight: '800', letterSpacing: '0.5px'
              }}
            />
          </div>

          <div>
            <label style={{ display: 'block', marginBottom: '0.4rem', fontSize: '0.82rem', fontWeight: '700', color: 'var(--text-secondary)' }}>
              Machine Description (Included on 1-Page Manual)
            </label>
            <textarea
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              style={{
                width: '100%', boxSizing: 'border-box', padding: '0.7rem 0.85rem',
                borderRadius: '8px', border: '1px solid var(--border-color)',
                background: 'var(--bg-color)', color: 'var(--text-primary)',
                fontFamily: 'inherit', fontSize: '0.86rem', resize: 'vertical'
              }}
            />
          </div>

          <button
            type="submit"
            disabled={generating}
            style={{
              marginTop: 'auto',
              padding: '0.8rem 1.25rem',
              borderRadius: '10px',
              border: 'none',
              background: '#059669',
              color: '#ffffff',
              fontWeight: '700',
              fontSize: '0.95rem',
              cursor: generating ? 'wait' : 'pointer',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '0.5rem',
              opacity: generating ? 0.75 : 1
            }}
          >
            <FileDown size={18} />
            {generating ? 'Generating Manual & QR...' : 'Generate Unique QR & Download 1-Page Manual PDF'}
          </button>
        </form>

        {/* Right: Live Manual Preview Card */}
        <div className="glass-panel" style={{
          background: 'var(--surface-bg)', border: '1px solid var(--border-color)',
          borderRadius: '14px', padding: '1.5rem', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', minWidth: 0
        }}>
          <div style={{ borderBottom: '1px solid var(--border-color)', paddingBottom: '0.65rem', marginBottom: '1rem' }}>
            <h2 style={{ margin: 0, fontSize: '1.05rem', fontWeight: '800', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <QrCode size={18} color="#2563eb" /> 1-Page Manual QR Preview
            </h2>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '1.25rem', flexWrap: 'wrap' }}>
            <div style={{
              background: '#ffffff', padding: '0.85rem', borderRadius: '12px',
              border: '1px solid #cbd5e1', display: 'flex', flexDirection: 'column', alignItems: 'center'
            }}>
              <QRCodeSVG
                value={buildQrUrl(machineId || 'SBE20099', 'PREVIEW-UNIQUE-TOKEN')}
                size={140}
                level="M"
                includeMargin={true}
                fgColor="#000000"
              />
              <span style={{ marginTop: '0.25rem', fontSize: '0.78rem', fontWeight: '800', color: '#0f172a' }}>
                {machineId || 'MACHINE-ID'}
              </span>
              <span style={{ fontSize: '0.68rem', color: '#64748b', fontWeight: '600' }}>
                Preview Only (Generate first)
              </span>
            </div>

            <div style={{ flex: 1, minWidth: 'min(100%, 180px)', fontSize: '0.84rem', color: 'var(--text-secondary)', lineHeight: 1.55 }}>
              <div style={{ fontWeight: '700', color: 'var(--text-primary)', marginBottom: '0.35rem' }}>
                One-Time QR Security Active
              </div>
              <div>1. Each Machine ID gets a cryptographically unique QR token stored in the database.</div>
              <div>2. RO Manager scans it once to auto-fill Machine ID, OMC &amp; RO and register the unit.</div>
              <div>3. Any 2nd scan immediately blocks duplicate onboarding with an <strong style={{ color: '#ef4444' }}>&quot;Existing QR&quot;</strong> alert.</div>
            </div>
          </div>

          <div style={{
            marginTop: '1rem', padding: '0.65rem 0.85rem', borderRadius: '8px',
            background: 'rgba(5, 150, 105, 0.08)', border: '1px solid rgba(5, 150, 105, 0.25)',
            fontSize: '0.8rem', color: '#059669', fontWeight: '600'
          }}>
            Stats: <strong>{manuals.length}</strong> Manuals Generated &bull;{' '}
            <strong>{manuals.filter(m => !m.is_used).length}</strong> Pending Scan &bull;{' '}
            <strong>{manuals.filter(m => m.is_used).length}</strong> Assigned to ROs
          </div>
        </div>
      </div>

      {/* Manuals Registry Table */}
      <div style={{ background: 'var(--surface-bg)', border: '1px solid var(--border-color)', borderRadius: '14px', overflow: 'hidden' }}>
        <div className="filter-bar-responsive" style={{ padding: '1rem 1.25rem', borderBottom: '1px solid var(--border-color)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem' }}>
          <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: '800' }}>
            Generated Machine Manuals &amp; Unique QR Registry ({filteredManuals.length})
          </h3>
          <div style={{ position: 'relative', width: '320px', maxWidth: '100%' }}>
            <Search size={16} color="var(--text-secondary)" style={{ position: 'absolute', left: '0.8rem', top: '50%', transform: 'translateY(-50%)' }} />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Search Machine ID, QR Token, RO..."
              style={{
                width: '100%', boxSizing: 'border-box', padding: '0.55rem 0.85rem 0.55rem 2.3rem',
                borderRadius: '8px', border: '1px solid var(--border-color)',
                background: 'var(--bg-color)', color: 'var(--text-primary)', fontSize: '0.85rem'
              }}
            />
          </div>
        </div>

        <div className="table-scroll-wrap">
          <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
            <thead>
              <tr style={{ borderBottom: '1px solid var(--border-color)', fontSize: '0.75rem', color: 'var(--text-secondary)', textTransform: 'uppercase', background: 'rgba(0,0,0,0.02)' }}>
                <th style={{ padding: '1rem 1.25rem' }}>Machine ID</th>
                <th style={{ padding: '1rem 1.25rem' }}>Unique QR Token</th>
                <th style={{ padding: '1rem 1.25rem' }}>Description</th>
                <th style={{ padding: '1rem 1.25rem', textAlign: 'center' }}>Scan Status / Assigned RO</th>
                <th style={{ padding: '1rem 1.25rem', textAlign: 'center' }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan="5" style={{ padding: '2rem', textAlign: 'center', color: 'var(--text-secondary)' }}>Loading manuals...</td></tr>
              ) : filteredManuals.length === 0 ? (
                <tr><td colSpan="5" style={{ padding: '2.5rem', textAlign: 'center', color: 'var(--text-secondary)' }}>No generated manuals yet. Enter a Machine ID above to generate one.</td></tr>
              ) : filteredManuals.map((m) => (
                <tr key={m.id} style={{ borderBottom: '1px solid var(--border-color)' }}>
                  <td style={{ padding: '1rem 1.25rem', fontWeight: '800', color: 'var(--text-primary)' }}>
                    <div>{m.machine_id}</div>
                  </td>
                  <td style={{ padding: '1rem 1.25rem' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                      <div style={{ background: '#ffffff', padding: '4px', borderRadius: '6px', border: '1px solid #e2e8f0', lineHeight: 0 }}>
                        <QRCodeSVG value={buildQrUrl(m.machine_id, m.qr_token)} size={36} level="M" />
                      </div>
                      <code style={{ fontSize: '0.78rem', background: 'rgba(37,99,235,0.08)', color: '#2563eb', padding: '0.2rem 0.5rem', borderRadius: '6px', fontWeight: '700' }}>
                        {m.qr_token}
                      </code>
                    </div>
                  </td>
                  <td style={{ padding: '1rem 1.25rem', maxWidth: '300px', fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
                    <div style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
                      {m.description || DEFAULT_DESCRIPTION}
                    </div>
                  </td>
                  <td style={{ padding: '1rem 1.25rem', textAlign: 'center' }}>
                    {m.is_used ? (
                      <div style={{ display: 'inline-flex', flexDirection: 'column', alignItems: 'center', gap: '2px' }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', padding: '0.25rem 0.7rem', borderRadius: '999px', background: 'rgba(16,185,129,0.12)', color: '#059669', fontSize: '0.76rem', fontWeight: '700', border: '1px solid rgba(16,185,129,0.3)' }}>
                          <CheckCircle2 size={13} /> Scanned &amp; Assigned
                        </span>
                        <span style={{ fontSize: '0.74rem', color: 'var(--text-secondary)', fontWeight: '600' }}>
                          {m.assigned_ro_name || 'RO'} {m.assigned_omc_name ? `(${m.assigned_omc_name})` : ''}
                        </span>
                      </div>
                    ) : (
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', padding: '0.25rem 0.7rem', borderRadius: '999px', background: 'rgba(245,158,11,0.12)', color: '#d97706', fontSize: '0.76rem', fontWeight: '700', border: '1px solid rgba(245,158,11,0.3)' }}>
                        <Clock size={13} /> Ready for Scan
                      </span>
                    )}
                  </td>
                  <td style={{ padding: '1rem 1.25rem', textAlign: 'center' }}>
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: '0.5rem' }}>
                      <button
                        type="button"
                        onClick={() => handleDownloadExisting(m)}
                        title="Download 1-Page Manual PDF"
                        style={{ padding: '0.4rem 0.65rem', borderRadius: '6px', border: '1px solid rgba(37,99,235,0.35)', background: 'rgba(37,99,235,0.08)', color: '#2563eb', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '4px', fontSize: '0.78rem', fontWeight: '700' }}
                      >
                        <FileDown size={15} /> PDF
                      </button>
                      <button
                        type="button"
                        onClick={() => setPreviewManual(m)}
                        title="View QR Code"
                        style={{ padding: '0.4rem', borderRadius: '6px', border: '1px solid var(--border-color)', background: 'var(--surface-bg)', color: '#059669', cursor: 'pointer', display: 'flex', alignItems: 'center' }}
                      >
                        <QrCode size={15} />
                      </button>
                      {!m.is_used && (
                        <button
                          type="button"
                          onClick={() => handleDeleteUnused(m)}
                          title="Delete Unused Manual"
                          style={{ padding: '0.4rem', borderRadius: '6px', border: 'none', background: '#ef4444', color: '#ffffff', cursor: 'pointer', display: 'flex', alignItems: 'center' }}
                        >
                          <Trash2 size={15} />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Preview QR Modal */}
      {previewManual && (
        <div className="modal-overlay" style={{ position: 'fixed', inset: 0, background: 'rgba(15,23,42,0.75)', backdropFilter: 'blur(6px)', zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }}>
          <div className="modal-content modal-scroll-body" style={{ background: 'var(--surface-bg)', borderRadius: '16px', padding: '1.5rem', width: '100%', maxWidth: '420px', border: '1px solid var(--border-color)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
              <h3 style={{ margin: 0, fontWeight: '800' }}>Unique QR - {previewManual.machine_id}</h3>
              <button onClick={() => setPreviewManual(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-secondary)' }}><X size={20} /></button>
            </div>
            <div style={{ background: '#ffffff', padding: '1.25rem', borderRadius: '12px', border: '1px solid #e2e8f0', textAlign: 'center', marginBottom: '1rem' }}>
              <QRCodeSVG value={buildQrUrl(previewManual.machine_id, previewManual.qr_token)} size={220} level="M" includeMargin={true} fgColor="#000000" style={{ maxWidth: '100%', height: 'auto' }} />
              <div style={{ marginTop: '0.6rem', fontWeight: '800', color: '#0f172a' }}>{previewManual.machine_id}</div>
              <div style={{ fontSize: '0.78rem', color: '#475569', wordBreak: 'break-all' }}>{previewManual.qr_token}</div>
            </div>
            <div className="modal-actions-row" style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
              <button
                type="button"
                onClick={async () => {
                  const url = buildQrUrl(previewManual.machine_id, previewManual.qr_token);
                  try {
                    if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
                    await navigator.clipboard.writeText(url);
                    toast.success('QR Scan URL copied!');
                  } catch {
                    toast.info(`Copy this link manually: ${url}`);
                  }
                }}
                style={{ flex: 1, padding: '0.65rem', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'var(--surface-bg)', color: 'var(--text-primary)', fontWeight: '600', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.4rem' }}
              >
                <Copy size={15} /> Copy QR Link
              </button>
              <button
                type="button"
                onClick={() => handleDownloadExisting(previewManual)}
                style={{ flex: 1, padding: '0.65rem', borderRadius: '8px', border: 'none', background: '#059669', color: '#ffffff', fontWeight: '700', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.4rem' }}
              >
                <FileDown size={15} /> Download PDF
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default GenerateManual;
