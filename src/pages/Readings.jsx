import React, { useState, useEffect, useMemo, Component } from 'react';
import {
  Activity,
  Radio,
  Thermometer,
  Droplets,
  Wind,
  CloudRain,
  Waves,
  Flame,
  Search,
  Download,
  RefreshCw,
  Cpu,
  CheckCircle2,
  Clock,
  Calendar,
  Sparkles,
  FileSpreadsheet,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  ArrowUpCircle,
  AlertCircle
} from 'lucide-react';
import api from '../services/api';
import { socket } from '../hooks/useSocket';
import { exportToPDF } from '../utils/exportUtils';
import PrintHeader from '../components/PrintHeader';
import PrintFooter from '../components/PrintFooter';
import { useAuth } from '../context/AuthContext';
import { getGeneratedByLabel } from '../utils/roleUtils';

// Built-in Component Error Boundary for complete crash immunity
class SafeViewBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false, error: null };
  }
  static getDerivedStateFromError(error) {
    return { hasError: true, error };
  }
  componentDidCatch(error, errorInfo) {
    console.error('SafeViewBoundary caught an error in Readings:', error, errorInfo);
  }
  render() {
    if (this.state.hasError) {
      return (
        <div style={{ padding: '3rem', textAlign: 'center', background: 'var(--surface-bg)', borderRadius: '16px', border: '1px solid #ef4444' }}>
          <AlertCircle size={40} color="#ef4444" style={{ marginBottom: '1rem' }} />
          <h2 style={{ fontSize: '1.25rem', fontWeight: 'bold', color: '#ef4444' }}>Unable to display readings</h2>
          <p style={{ color: 'var(--text-secondary)' }}>A temporary rendering error occurred. Please refresh the page.</p>
          <button
            onClick={() => window.location.reload()}
            style={{ marginTop: '1rem', padding: '0.6rem 1.2rem', backgroundColor: '#10b981', color: 'white', border: 'none', borderRadius: '8px', cursor: 'pointer', fontWeight: '600' }}
          >
            Refresh Readings
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

const ReadingsContent = () => {
  const { user } = useAuth();
  const [readings, setReadings] = useState([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedMachine, setSelectedMachine] = useState('All');

  // Robust Pagination States
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(25);
  const [jumpPageInput, setJumpPageInput] = useState('');
  const [dayFilter, setDayFilter] = useState('All'); // 'All' | 'Today' | 'Yesterday'

  // Unread live packets indicator if user is viewing older pages
  const [unreadLiveCount, setUnreadLiveCount] = useState(0);

  // Track newly arrived reading IDs for glowing green animation
  const [newReadingIds, setNewReadingIds] = useState(new Set());
  const [secondsSinceLastPacket, setSecondsSinceLastPacket] = useState(0);

  // Fetch 2-day readings from backend API
  const [olderCursor, setOlderCursor] = useState(null);
  const fetchReadings = async (beforeId = null) => {
    try {
      setLoading(true);
      const res = await api.get('/analytics/readings', {
        params: { limit: 500, beforeId }
      });
      if (res.data?.success && Array.isArray(res.data.data)) {
        const rows = res.data.data;
        setReadings(prev => beforeId ? [...prev, ...rows] : rows);
        setOlderCursor(rows.length === 500 ? rows.at(-1).id : null);
      }
    } catch (err) {
      console.error('Failed to load readings history:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchReadings();
  }, []);

  // 30-Second timer countdown for PCB stream
  useEffect(() => {
    const timer = setInterval(() => {
      setSecondsSinceLastPacket(prev => prev + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  // Socket.IO real-time listener with deduplication & crash-proof number validation
  useEffect(() => {
    let lastKey = '';
    const handleNewTelemetry = (data) => {
      if (!data || !data.machineId) return;

      const dedupeKey = `${data.machineId}_${data.temperature}_${data.humidity}_${data.odour}_${data.nh3}_${data.h2s}_${data.smoke ?? 0}`;
      if (dedupeKey === lastKey) return;
      lastKey = dedupeKey;
      setTimeout(() => { if (lastKey === dedupeKey) lastKey = ''; }, 3000);

      const newId = `live-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`;
      const parsedTemp = parseFloat(String(data.temperature ?? '').replace(/[^0-9.-]/g, ''));
      const cleanTemp = !isNaN(parsedTemp) ? parsedTemp : null;

      const parsedHum = parseFloat(String(data.humidity ?? '').replace(/[^0-9.-]/g, ''));
      const cleanHum = !isNaN(parsedHum) ? parsedHum : null;

      const parsedVoc = parseFloat(String(data.odour ?? data.vocGas ?? '').replace(/[^0-9.-]/g, ''));
      const cleanVoc = !isNaN(parsedVoc) ? parsedVoc : null;

      const parsedNh3 = parseFloat(String(data.nh3 ?? '').replace(/[^0-9.-]/g, ''));
      const cleanNh3 = !isNaN(parsedNh3) ? parsedNh3 : null;

      const parsedH2s = parseFloat(String(data.h2s ?? '').replace(/[^0-9.-]/g, ''));
      const cleanH2s = !isNaN(parsedH2s) ? parsedH2s : null;

      const parsedSmoke = parseFloat(String(data.smoke ?? data.smoke_level ?? '').replace(/[^0-9.-]/g, ''));
      const cleanSmoke = !isNaN(parsedSmoke) ? parsedSmoke : null;

      const newEntry = {
        id: newId,
        machineId: String(data.machineId || 'Unknown'),
        temp: cleanTemp,
        humidity: cleanHum,
        vocGas: cleanVoc,
        nh3: cleanNh3,
        h2s: cleanH2s,
        smoke: cleanSmoke,
        water: (data.water === 1 || data.water === '1' || String(data.water).toLowerCase() === 'normal') ? 'Normal' : (data.water === 0 || data.water === '0' || String(data.water).toLowerCase() === 'low' ? 'Low' : (data.water ?? null)),
        timestamp: data.timestamp || new Date().toISOString(),
        isLiveStream: true
      };

      // Cap memory array to 2000 items so browser never runs out of memory or crashes
      setReadings(prev => {
        const live = prev.filter(row => row.isLiveStream).slice(0, 499);
        return [newEntry, ...live, ...prev.filter(row => !row.isLiveStream)];
      });
      setSecondsSinceLastPacket(0);

      // If user is on page > 1, notify them instead of abruptly moving their scroll
      setCurrentPage(current => {
        if (current > 1) {
          setUnreadLiveCount(cnt => cnt + 1);
        }
        return current;
      });

      // Highlight new row with green pulse
      setNewReadingIds(prev => new Set([...prev, newId]));
      setTimeout(() => {
        setNewReadingIds(prev => {
          const next = new Set(prev);
          next.delete(newId);
          return next;
        });
      }, 4000);
    };

    socket.on('new_reading', handleNewTelemetry);
    socket.on('live_data_update', handleNewTelemetry);

    return () => {
      socket.off('new_reading', handleNewTelemetry);
      socket.off('live_data_update', handleNewTelemetry);
    };
  }, []);

  // Safe unique machine list for filter
  const machineOptions = useMemo(() => {
    const set = new Set();
    if (Array.isArray(readings)) {
      readings.forEach(r => {
        if (r && r.machineId) set.add(String(r.machineId));
      });
    }
    return Array.from(set);
  }, [readings]);

  // Safe date-wise counts for Today and Yesterday
  const dateCounts = useMemo(() => {
    const today = new Date();
    const todayStr = today.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);
    const yesterdayStr = yesterday.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });

    let todayCount = 0;
    let yesterdayCount = 0;
    if (Array.isArray(readings)) {
      readings.forEach(r => {
        if (!r || !r.timestamp) return;
        const d = new Date(r.timestamp);
        if (isNaN(d.getTime())) return;
        const str = d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
        if (str === todayStr) todayCount++;
        else if (str === yesterdayStr) yesterdayCount++;
      });
    }
    return { todayStr, yesterdayStr, todayCount, yesterdayCount };
  }, [readings]);

  // Safe filtered readings
  const filteredReadings = useMemo(() => {
    if (!Array.isArray(readings)) return [];
    return readings.filter(r => {
      if (!r) return false;
      if (selectedMachine !== 'All' && String(r.machineId || '').toLowerCase() !== selectedMachine.toLowerCase()) {
        return false;
      }
      if (dayFilter === 'Today') {
        const d = new Date(r.timestamp);
        if (!isNaN(d.getTime()) && d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) !== dateCounts.todayStr) {
          return false;
        }
      } else if (dayFilter === 'Yesterday') {
        const d = new Date(r.timestamp);
        if (!isNaN(d.getTime()) && d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) !== dateCounts.yesterdayStr) {
          return false;
        }
      }
      if (searchTerm) {
        const q = searchTerm.toLowerCase();
        const m = String(r.machineId || '').toLowerCase();
        const t = String(r.temp ?? '');
        const h = String(r.humidity ?? '');
        const v = String(r.vocGas ?? '');
        const n = String(r.nh3 ?? '');
        const s = String(r.h2s ?? '');
        const sm = String(r.smoke ?? '');
        return m.includes(q) || t.includes(q) || h.includes(q) || v.includes(q) || n.includes(q) || s.includes(q) || sm.includes(q);
      }
      return true;
    });
  }, [readings, selectedMachine, dayFilter, dateCounts, searchTerm]);

  // Total pages calculation with safety check
  const totalPages = Math.max(1, Math.ceil(filteredReadings.length / itemsPerPage));

  // Reset current page if out of bounds
  useEffect(() => {
    if (currentPage > totalPages) {
      setCurrentPage(totalPages);
    }
  }, [totalPages, currentPage]);

  // Slice paginated items safely
  const paginatedReadings = useMemo(() => {
    const start = (currentPage - 1) * itemsPerPage;
    return filteredReadings.slice(start, start + itemsPerPage);
  }, [filteredReadings, currentPage, itemsPerPage]);

  // Jump to latest (page 1)
  const handleJumpToLatest = () => {
    setCurrentPage(1);
    setUnreadLiveCount(0);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // Handle jump page form submit
  const handleJumpPageSubmit = (e) => {
    e.preventDefault();
    const p = parseInt(jumpPageInput, 10);
    if (!isNaN(p) && p >= 1 && p <= totalPages) {
      setCurrentPage(p);
      setJumpPageInput('');
    }
  };

  // Safe Latest reading for KPI cards (strictly respects current filter/machine without fake fallback values)
  const latest = (filteredReadings && filteredReadings.length > 0) ? filteredReadings[0] : {
    machineId: selectedMachine !== 'All' ? selectedMachine : 'No Active Telemetry',
    temp: null,
    humidity: null,
    vocGas: null,
    nh3: null,
    h2s: null,
    smoke: null,
    timestamp: null
  };

  const hasReadingVal = (val) => val !== undefined && val !== null && String(val).trim() !== '';

  // Format date helper with robust fallback
  const formatDate = (isoStr) => {
    if (!isoStr) return { date: '-', time: '-' };
    try {
      const d = new Date(isoStr);
      if (isNaN(d.getTime())) return { date: String(isoStr), time: '' };
      return {
        date: d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }),
        time: d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true }).toUpperCase()
      };
    } catch (e) {
      return { date: String(isoStr), time: '' };
    }
  };

  // Generate smart pagination buttons
  const paginationRange = useMemo(() => {
    const range = [];
    const maxVisibleButtons = 5;

    let startPage = Math.max(1, currentPage - 2);
    let endPage = Math.min(totalPages, startPage + maxVisibleButtons - 1);

    if (endPage - startPage < maxVisibleButtons - 1) {
      startPage = Math.max(1, endPage - maxVisibleButtons + 1);
    }

    for (let i = startPage; i <= endPage; i++) {
      range.push(i);
    }
    return range;
  }, [currentPage, totalPages]);

  // Helper to normalize water level
  const getWaterLabel = (water) => {
    if (water == null || water === '') return 'Unavailable';
    const s = String(water).trim().toLowerCase();
    if (s === 'low' || s === '0' || s === 'refill' || s === 'danger') return 'Low';
    if (s === 'normal' || s === '1' || s === 'ok') return 'Normal';
    const num = Number(water);
    if (!isNaN(num)) {
      if (num === 0) return 'Low';
      if (num === 1) return 'Normal';
      return num <= 20 ? 'Low' : 'Normal';
    }
    return 'Normal';
  };

  // Export to PDF
  const handleExportPDF = () => {
    if (filteredReadings.length === 0) {
      alert('No readings available to export.');
      return;
    }
    const targetMachineId = (selectedMachine && selectedMachine !== 'All')
      ? selectedMachine
      : 'All Machines';

    const columns = ['#', 'MACHINE ID', 'TIMESTAMP', 'TEMP (°C)', 'HUMIDITY (%)', 'VOC GAS (PPM)', 'NH3 (PPM)', 'H2S (PPM)', 'SMOKE (PPM)', 'WATER LEVEL'];
    const rows = filteredReadings.map((r, i) => {
      const dt = formatDate(r.timestamp);
      return [
        i + 1,
        r.machineId || '—',
        `${dt.date} ${dt.time}`,
        hasReadingVal(r.temp) ? `${r.temp}°C` : '—',
        hasReadingVal(r.humidity) ? `${r.humidity}%` : '—',
        hasReadingVal(r.vocGas) ? `${r.vocGas} PPM` : '—',
        hasReadingVal(r.nh3) ? `${r.nh3} PPM` : '—',
        hasReadingVal(r.h2s) ? `${r.h2s} PPM` : '—',
        hasReadingVal(r.smoke) ? `${r.smoke} PPM` : '—',
        getWaterLabel(r.water)
      ];
    });

    exportToPDF(
      'PCB Live Sensor Readings',
      columns,
      rows,
      {
        machineId: targetMachineId,
        machineName: targetMachineId,
        generatedBy: getGeneratedByLabel(user)
      }
    );
  };

  // Export CSV
  const handleExportCSV = () => {
    if (filteredReadings.length === 0) {
      alert('No readings available to export.');
      return;
    }
    const safeCsvCell = (val) => {
      if (val == null) return '';
      let s = String(val);
      if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
      return `"${s.replace(/"/g, '""')}"`;
    };
    const headers = ['Index,Timestamp,MachineID,Temperature_C,Humidity_Percent,VOC_Gas_PPM,NH3_PPM,H2S_PPM,Smoke_PPM,Water_Level'];
    const csvRows = filteredReadings.map((r, i) => {
      const dt = formatDate(r.timestamp);
      return [
        i + 1,
        safeCsvCell(`${dt.date} ${dt.time}`),
        safeCsvCell(r.machineId || ''),
        r.temp ?? '',
        r.humidity ?? '',
        r.vocGas ?? '',
        r.nh3 ?? '',
        r.h2s ?? '',
        r.smoke ?? '',
        safeCsvCell(getWaterLabel(r.water))
      ].join(',');
    });
    const blob = new Blob([[headers, ...csvRows].join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const now = new Date();
    const localYmd = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    link.href = url;
    link.download = `PCB_Readings_2Days_${localYmd}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="responsive-page" style={{ padding: '0.5rem 2rem 2.5rem 2rem', animation: 'fadeIn 0.3s ease-in', maxWidth: '1400px', margin: '0 auto', color: 'var(--text-primary)' }}>
      {/* Live Pulse & Flash CSS */}
      <style>{`
        @keyframes greenPulse {
          0% { box-shadow: 0 0 0 0 rgba(16, 185, 129, 0.7); }
          70% { box-shadow: 0 0 0 10px rgba(16, 185, 129, 0); }
          100% { box-shadow: 0 0 0 0 rgba(16, 185, 129, 0); }
        }
        @keyframes rowFlash {
          0% { background-color: rgba(16, 185, 129, 0.38); }
          50% { background-color: rgba(16, 185, 129, 0.18); }
          100% { background-color: transparent; }
        }
        .live-dot {
          width: 10px;
          height: 10px;
          border-radius: 50%;
          background-color: #10b981;
          display: inline-block;
          animation: greenPulse 2s infinite;
        }
        .row-just-arrived {
          animation: rowFlash 3.5s ease-out;
        }
      `}</style>

      {/* Corporate Print Header */}
      <PrintHeader title="PCB LIVE TELEMETRY & 2-DAY SENSOR READINGS REPORT" />

      {/* Top Banner with Vibrant Green Theme */}
      <div className="no-print" style={{
        background: 'linear-gradient(135deg, rgba(16, 185, 129, 0.12) 0%, rgba(5, 150, 105, 0.05) 100%)',
        border: '1.5px solid rgba(16, 185, 129, 0.35)',
        borderRadius: '16px',
        padding: '1.5rem 1.75rem',
        marginBottom: '1.5rem',
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: '1rem',
        boxShadow: '0 8px 24px -6px rgba(16, 185, 129, 0.15)'
      }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
            <div style={{
              background: '#10b981',
              color: 'white',
              borderRadius: '10px',
              padding: '0.5rem',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              boxShadow: '0 4px 12px rgba(16, 185, 129, 0.35)'
            }}>
              <Radio size={24} />
            </div>
            {/* Green Heading requested by user */}
            <h1 style={{
              fontSize: '1.75rem',
              fontWeight: '800',
              margin: 0,
              color: '#059669',
              letterSpacing: '-0.02em',
              display: 'flex',
              alignItems: 'center',
              gap: '0.6rem'
            }}>
              PCB Live Sensor Readings
            </h1>
          </div>

        </div>

        {/* Live Packet Sync Counter */}
        <div style={{
          display: 'flex',
          alignItems: 'center',
          gap: '1rem',
          background: 'var(--surface-bg)',
          padding: '0.75rem 1.25rem',
          borderRadius: '12px',
          border: '1px solid rgba(16, 185, 129, 0.3)'
        }}>
          <Clock size={20} color="#10b981" />
          <div>
            <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', fontWeight: '600', textTransform: 'uppercase' }}>PCB Packet Stream</div>
            <div style={{ fontSize: '0.95rem', fontWeight: '800', color: '#10b981' }}>
              Every 30 Seconds
              <span style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', fontWeight: '500', marginLeft: '6px' }}>
                ({secondsSinceLastPacket}s ago)
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Floating Notice if New Readings Arrive while user is on Page 2+ */}
      {unreadLiveCount > 0 && currentPage > 1 && (
        <div style={{
          background: '#10b981',
          color: 'white',
          padding: '0.75rem 1.25rem',
          borderRadius: '10px',
          marginBottom: '1.25rem',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '0.75rem',
          boxShadow: '0 4px 14px rgba(16, 185, 129, 0.4)',
          animation: 'fadeIn 0.3s'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', fontWeight: '700', fontSize: '0.9rem' }}>
            <span className="live-dot" style={{ backgroundColor: 'white' }}></span>
            {unreadLiveCount} new 30-sec PCB reading(s) arrived at the top!
          </div>
          <button
            onClick={handleJumpToLatest}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '0.4rem',
              backgroundColor: 'white',
              color: '#047857',
              border: 'none',
              borderRadius: '6px',
              padding: '0.35rem 0.85rem',
              fontWeight: '700',
              cursor: 'pointer',
              fontSize: '0.82rem'
            }}
          >
            <ArrowUpCircle size={16} /> Jump to Latest (Page 1)
          </button>
        </div>
      )}

      {/* Top Metric Cards - Live Values */}
      <div className="no-print stat-cards-grid" style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 180px), 1fr))',
        gap: '1rem',
        marginBottom: '1.5rem'
      }}>
        {/* Machine ID */}
        <div style={{ background: 'var(--surface-bg)', padding: '1.1rem 1.25rem', borderRadius: '12px', border: '1px solid var(--border-color)', boxShadow: '0 2px 8px rgba(0,0,0,0.04)' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.5rem' }}>
            <span style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', fontWeight: '600' }}>Active PCB Device</span>
            <Cpu size={18} color="#8b5cf6" />
          </div>
          <div style={{ fontSize: '1.35rem', fontWeight: '800', color: 'var(--text-primary)' }}>{latest.machineId || 'No Active Telemetry'}</div>
          <span style={{ fontSize: '0.72rem', color: filteredReadings.length > 0 ? '#10b981' : '#94a3b8', fontWeight: '700' }}>
            {filteredReadings.length > 0 ? '● Connected & Active' : '● Inactive / No Telemetry Today'}
          </span>
        </div>

        {/* Temp */}
        <div style={{ background: 'var(--surface-bg)', padding: '1.1rem 1.25rem', borderRadius: '12px', border: '1px solid rgba(245, 158, 11, 0.3)', boxShadow: '0 2px 8px rgba(0,0,0,0.04)' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.5rem' }}>
            <span style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', fontWeight: '600' }}>Live Temperature</span>
            <Thermometer size={18} color="#f59e0b" />
          </div>
          <div style={{ fontSize: '1.35rem', fontWeight: '800', color: '#d97706' }}>
            {hasReadingVal(latest.temp) ? `${latest.temp}°C` : '—'}
          </div>
          <span style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>Baseline 20-35°C</span>
        </div>

        {/* Humidity */}
        <div style={{ background: 'var(--surface-bg)', padding: '1.1rem 1.25rem', borderRadius: '12px', border: '1px solid rgba(59, 130, 246, 0.3)', boxShadow: '0 2px 8px rgba(0,0,0,0.04)' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.5rem' }}>
            <span style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', fontWeight: '600' }}>Live Humidity</span>
            <Droplets size={18} color="#3b82f6" />
          </div>
          <div style={{ fontSize: '1.35rem', fontWeight: '800', color: '#2563eb' }}>
            {hasReadingVal(latest.humidity) ? `${latest.humidity}%` : '—'}
          </div>
          <span style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>Relative Humidity</span>
        </div>

        {/* VOC Gas */}
        <div style={{ background: 'var(--surface-bg)', padding: '1.1rem 1.25rem', borderRadius: '12px', border: '1px solid rgba(16, 185, 129, 0.3)', boxShadow: '0 2px 8px rgba(0,0,0,0.04)' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.5rem' }}>
            <span style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', fontWeight: '600' }}>Live VOC Gas</span>
            <Wind size={18} color="#10b981" />
          </div>
          <div style={{ fontSize: '1.35rem', fontWeight: '800', color: '#059669' }}>
            {hasReadingVal(latest.vocGas) ? <>{latest.vocGas} <span style={{ fontSize: '0.85rem' }}>PPM</span></> : '—'}
          </div>
          <span style={{ fontSize: '0.72rem', color: '#10b981', fontWeight: '600' }}>Odour / TVOC Sensor</span>
        </div>

        {/* NH3 */}
        <div style={{ background: 'var(--surface-bg)', padding: '1.1rem 1.25rem', borderRadius: '12px', border: '1px solid rgba(14, 165, 233, 0.3)', boxShadow: '0 2px 8px rgba(0,0,0,0.04)' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.5rem' }}>
            <span style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', fontWeight: '600' }}>Live NH3</span>
            <CloudRain size={18} color="#0ea5e9" />
          </div>
          <div style={{ fontSize: '1.35rem', fontWeight: '800', color: '#0284c7' }}>
            {hasReadingVal(latest.nh3) ? <>{latest.nh3} <span style={{ fontSize: '0.85rem' }}>PPM</span></> : '—'}
          </div>
          <span style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>Ammonia Level</span>
        </div>

        {/* H2S */}
        <div style={{ background: 'var(--surface-bg)', padding: '1.1rem 1.25rem', borderRadius: '12px', border: '1px solid rgba(139, 92, 246, 0.3)', boxShadow: '0 2px 8px rgba(0,0,0,0.04)' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.5rem' }}>
            <span style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', fontWeight: '600' }}>Live H2S</span>
            <Waves size={18} color="#8b5cf6" />
          </div>
          <div style={{ fontSize: '1.35rem', fontWeight: '800', color: '#7c3aed' }}>
            {hasReadingVal(latest.h2s) ? <>{latest.h2s} <span style={{ fontSize: '0.85rem' }}>PPM</span></> : '—'}
          </div>
          <span style={{ fontSize: '0.72rem', color: 'var(--text-secondary)' }}>Hydrogen Sulfide</span>
        </div>

        {/* Smoke Sensor */}
        <div style={{ background: 'var(--surface-bg)', padding: '1.1rem 1.25rem', borderRadius: '12px', border: '1px solid rgba(239, 68, 68, 0.3)', boxShadow: '0 2px 8px rgba(0,0,0,0.04)' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.5rem' }}>
            <span style={{ fontSize: '0.78rem', color: 'var(--text-secondary)', fontWeight: '600' }}>Live Smoke</span>
            <Flame size={18} color="#ef4444" />
          </div>
          <div style={{ fontSize: '1.35rem', fontWeight: '800', color: (hasReadingVal(latest.smoke) && Number(latest.smoke) >= 300) ? '#dc2626' : '#ea580c' }}>
            {hasReadingVal(latest.smoke) ? <>{latest.smoke} <span style={{ fontSize: '0.85rem' }}>PPM</span></> : '—'}
          </div>
          <span style={{ fontSize: '0.72rem', color: (hasReadingVal(latest.smoke) && Number(latest.smoke) >= 300) ? '#ef4444' : 'var(--text-secondary)', fontWeight: (hasReadingVal(latest.smoke) && Number(latest.smoke) >= 300) ? '700' : '400' }}>
            {(hasReadingVal(latest.smoke) && Number(latest.smoke) >= 300) ? 'Smoke Alert' : 'Smoke Particulate'}
          </span>
        </div>
      </div>

      {/* Action / Filter Bar */}
      <div className="no-print filter-bar-responsive" style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: '1rem',
        marginBottom: '1.25rem',
        padding: '1rem 1.25rem',
        background: 'var(--surface-bg)',
        borderRadius: '12px',
        border: '1px solid var(--border-color)'
      }}>
        {/* Left Filters */}
        <div className="filter-bar-responsive" style={{ display: 'flex', alignItems: 'center', gap: '0.85rem', flexWrap: 'wrap', flex: '1 1 260px', minWidth: 0 }}>
          <div style={{ position: 'relative', flex: '1 1 180px', minWidth: 0 }}>
            <Search size={18} style={{ position: 'absolute', left: '0.75rem', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-secondary)' }} />
            <input
              type="text"
              placeholder="Search by Machine, Temp, Gas..."
              value={searchTerm}
              onChange={(e) => {
                setSearchTerm(e.target.value);
                setCurrentPage(1);
              }}
              style={{
                width: '100%',
                padding: '0.55rem 0.75rem 0.55rem 2.25rem',
                borderRadius: '8px',
                border: '1px solid var(--border-color)',
                background: 'var(--input-bg)',
                color: 'var(--text-primary)',
                fontSize: '0.88rem'
              }}
            />
          </div>

          <select
            value={selectedMachine}
            onChange={(e) => {
              setSelectedMachine(e.target.value);
              setCurrentPage(1);
            }}
            style={{
              padding: '0.55rem 1rem',
              borderRadius: '8px',
              border: '1px solid var(--border-color)',
              background: 'var(--input-bg)',
              color: 'var(--text-primary)',
              fontSize: '0.88rem',
              fontWeight: '600',
              cursor: 'pointer'
            }}
          >
            <option value="All" style={{ background: 'var(--surface-bg)', color: 'var(--text-primary)' }}>All Machines ({machineOptions.length})</option>
            {machineOptions.map(m => (
              <option key={m} value={m} style={{ background: 'var(--surface-bg)', color: 'var(--text-primary)' }}>{m}</option>
            ))}
          </select>

          {/* Date Filter */}
          <select
            value={dayFilter}
            onChange={(e) => {
              setDayFilter(e.target.value);
              setCurrentPage(1);
            }}
            style={{
              padding: '0.55rem 0.85rem',
              borderRadius: '8px',
              border: '1px solid var(--border-color)',
              background: 'var(--input-bg)',
              color: 'var(--text-primary)',
              fontSize: '0.88rem',
              fontWeight: '600',
              cursor: 'pointer'
            }}
          >
            <option value="All" style={{ background: 'var(--surface-bg)', color: 'var(--text-primary)' }}>All Dates ({readings.length})</option>
            <option value="Today" style={{ background: 'var(--surface-bg)', color: 'var(--text-primary)' }}>Today ({dateCounts.todayCount})</option>
            <option value="Yesterday" style={{ background: 'var(--surface-bg)', color: 'var(--text-primary)' }}>Yesterday ({dateCounts.yesterdayCount})</option>
          </select>

          {/* Rows per page selector */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', fontSize: '0.82rem', color: 'var(--text-secondary)' }}>
            <span style={{ fontWeight: '600' }}>Show:</span>
            <select
              value={itemsPerPage}
              onChange={(e) => {
                setItemsPerPage(Number(e.target.value));
                setCurrentPage(1);
              }}
              style={{
                padding: '0.45rem 0.65rem',
                borderRadius: '6px',
                border: '1px solid var(--border-color)',
                background: 'var(--input-bg)',
                color: 'var(--text-primary)',
                fontSize: '0.82rem',
                fontWeight: '700',
                cursor: 'pointer'
              }}
            >
              <option value={10} style={{ background: 'var(--surface-bg)', color: 'var(--text-primary)' }}>10</option>
              <option value={25} style={{ background: 'var(--surface-bg)', color: 'var(--text-primary)' }}>25</option>
              <option value={50} style={{ background: 'var(--surface-bg)', color: 'var(--text-primary)' }}>50</option>
              <option value={100} style={{ background: 'var(--surface-bg)', color: 'var(--text-primary)' }}>100</option>
            </select>
          </div>
        </div>

        {/* Right Buttons */}
        <div className="page-header-actions" style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
          <button
            onClick={() => fetchReadings()}
            disabled={loading}
            title="Refresh 2-day readings"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '0.5rem',
              padding: '0.55rem 0.95rem',
              borderRadius: '8px',
              border: '1px solid var(--border-color)',
              background: 'var(--surface-bg)',
              color: 'var(--text-primary)',
              cursor: 'pointer',
              fontWeight: '600',
              fontSize: '0.85rem'
            }}
          >
            <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
            Refresh
          </button>

          <button
            onClick={handleExportCSV}
            title="Export CSV"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '0.5rem',
              padding: '0.55rem 0.95rem',
              borderRadius: '8px',
              border: '1px solid #10b981',
              background: 'rgba(16, 185, 129, 0.08)',
              color: '#059669',
              cursor: 'pointer',
              fontWeight: '600',
              fontSize: '0.85rem'
            }}
          >
            <FileSpreadsheet size={15} />
            CSV
          </button>

          <button
            onClick={handleExportPDF}
            title="Export PDF"
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '0.5rem',
              padding: '0.55rem 0.95rem',
              borderRadius: '8px',
              border: '1px solid #ef4444',
              background: 'rgba(239, 68, 68, 0.08)',
              color: '#dc2626',
              cursor: 'pointer',
              fontWeight: '600',
              fontSize: '0.85rem'
            }}
          >
            <Download size={15} />
            PDF
          </button>
        </div>
      </div>

      {/* Main Readings Table with Crash-Proof Guards */}
      <div style={{
        background: 'var(--surface-bg)',
        borderRadius: '16px',
        border: '1px solid var(--border-color)',
        overflow: 'hidden',
        boxShadow: '0 4px 20px rgba(0,0,0,0.06)'
      }}>
        <div className="table-scroll-wrap">
          <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.9rem' }}>
            <thead>
              <tr style={{
                background: 'linear-gradient(180deg, rgba(16, 185, 129, 0.1) 0%, rgba(16, 185, 129, 0.04) 100%)',
                borderBottom: '2px solid rgba(16, 185, 129, 0.3)'
              }}>
                <th style={{ padding: '1rem', fontWeight: '700', color: 'var(--text-secondary)', width: '60px' }}>#</th>
                <th style={{ padding: '1rem', fontWeight: '700', color: 'var(--text-secondary)' }}>TIMESTAMP</th>
                <th style={{ padding: '1rem', fontWeight: '700', color: 'var(--text-secondary)' }}>MACHINE ID</th>
                <th style={{ padding: '1rem', fontWeight: '700', color: '#d97706', textAlign: 'center' }}>TEMP (°C)</th>
                <th style={{ padding: '1rem', fontWeight: '700', color: '#2563eb', textAlign: 'center' }}>HUMIDITY (%)</th>
                <th style={{ padding: '1rem', fontWeight: '700', color: '#059669', textAlign: 'center' }}>VOC GAS (PPM)</th>
                <th style={{ padding: '1rem', fontWeight: '700', color: '#0284c7', textAlign: 'center' }}>NH3 (PPM)</th>
                <th style={{ padding: '1rem', fontWeight: '700', color: '#7c3aed', textAlign: 'center' }}>H2S (PPM)</th>
                <th style={{ padding: '1rem', fontWeight: '700', color: '#ef4444', textAlign: 'center' }}>SMOKE (PPM)</th>
                <th style={{ padding: '1rem', fontWeight: '700', color: '#0ea5e9', textAlign: 'center' }}>WATER LEVEL</th>
              </tr>
            </thead>
            <tbody>
              {loading && readings.length === 0 ? (
                <tr>
                  <td colSpan="10" style={{ padding: '3rem', textAlign: 'center', color: 'var(--text-secondary)' }}>
                    <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', gap: '0.75rem' }}>
                      <RefreshCw size={20} className="animate-spin" color="#10b981" />
                      Loading 2-day PCB telemetry stream...
                    </div>
                  </td>
                </tr>
              ) : paginatedReadings.length > 0 ? (
                paginatedReadings.map((r, index) => {
                  if (!r) return null;
                  const dt = formatDate(r.timestamp);
                  const isJustArrived = newReadingIds.has(r.id);
                  const globalIdx = (currentPage - 1) * itemsPerPage + index + 1;
                  const rowKey = r.id || `read-${globalIdx}-${r.timestamp}`;

                  return (
                    <tr
                      key={rowKey}
                      className={isJustArrived ? 'row-just-arrived' : ''}
                      style={{
                        borderBottom: '1px solid var(--border-color)',
                        transition: 'background-color 0.2s ease'
                      }}
                    >
                      {/* Index */}
                      <td style={{ padding: '0.95rem 1rem', color: 'var(--text-secondary)', fontWeight: '600' }}>
                        {globalIdx}
                      </td>

                      {/* Timestamp */}
                      <td style={{ padding: '0.95rem 1rem', whiteSpace: 'nowrap' }}>
                        <div style={{ fontWeight: '700', color: 'var(--text-primary)' }}>{dt.time}</div>
                        <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>{dt.date}</div>
                      </td>

                      {/* Machine ID */}
                      <td style={{ padding: '0.95rem 1rem', whiteSpace: 'nowrap' }}>
                        <span style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '6px',
                          padding: '0.25rem 0.65rem',
                          borderRadius: '8px',
                          fontWeight: '800',
                          fontSize: '0.85rem',
                          backgroundColor: 'rgba(139, 92, 246, 0.1)',
                          color: '#7c3aed',
                          border: '1px solid rgba(139, 92, 246, 0.25)'
                        }}>
                          <Cpu size={14} />
                          {r.machineId || 'Unknown'}
                        </span>
                      </td>

                      {/* Temp */}
                      <td style={{ padding: '0.95rem 1rem', textAlign: 'center' }}>
                        <span style={{
                          display: 'inline-block',
                          padding: '0.3rem 0.75rem',
                          borderRadius: '8px',
                          fontWeight: '800',
                          fontSize: '0.92rem',
                          backgroundColor: 'rgba(245, 158, 11, 0.12)',
                          color: '#d97706',
                          border: '1px solid rgba(245, 158, 11, 0.3)'
                        }}>
                          {hasReadingVal(r.temp) ? `${r.temp}°C` : '—'}
                        </span>
                      </td>

                      {/* Humidity */}
                      <td style={{ padding: '0.95rem 1rem', textAlign: 'center' }}>
                        <span style={{
                          display: 'inline-block',
                          padding: '0.3rem 0.75rem',
                          borderRadius: '8px',
                          fontWeight: '800',
                          fontSize: '0.92rem',
                          backgroundColor: 'rgba(59, 130, 246, 0.12)',
                          color: '#2563eb',
                          border: '1px solid rgba(59, 130, 246, 0.3)'
                        }}>
                          {hasReadingVal(r.humidity) ? `${r.humidity}%` : '—'}
                        </span>
                      </td>

                      {/* VOC Gas */}
                      <td style={{ padding: '0.95rem 1rem', textAlign: 'center' }}>
                        <span style={{
                          display: 'inline-block',
                          padding: '0.3rem 0.75rem',
                          borderRadius: '8px',
                          fontWeight: '800',
                          fontSize: '0.92rem',
                          backgroundColor: 'rgba(16, 185, 129, 0.12)',
                          color: '#059669',
                          border: '1px solid rgba(16, 185, 129, 0.3)'
                        }}>
                          {hasReadingVal(r.vocGas) ? <>{r.vocGas} <span style={{ fontSize: '0.72rem' }}>PPM</span></> : '—'}
                        </span>
                      </td>

                      {/* NH3 */}
                      <td style={{ padding: '0.95rem 1rem', textAlign: 'center' }}>
                        <span style={{
                          display: 'inline-block',
                          padding: '0.3rem 0.75rem',
                          borderRadius: '8px',
                          fontWeight: '800',
                          fontSize: '0.92rem',
                          backgroundColor: 'rgba(14, 165, 233, 0.12)',
                          color: '#0284c7',
                          border: '1px solid rgba(14, 165, 233, 0.3)'
                        }}>
                          {hasReadingVal(r.nh3) ? <>{r.nh3} <span style={{ fontSize: '0.72rem' }}>PPM</span></> : '—'}
                        </span>
                      </td>

                      {/* H2S */}
                      <td style={{ padding: '0.95rem 1rem', textAlign: 'center' }}>
                        <span style={{
                          display: 'inline-block',
                          padding: '0.3rem 0.75rem',
                          borderRadius: '8px',
                          fontWeight: '800',
                          fontSize: '0.92rem',
                          backgroundColor: 'rgba(139, 92, 246, 0.12)',
                          color: '#7c3aed',
                          border: '1px solid rgba(139, 92, 246, 0.3)'
                        }}>
                          {hasReadingVal(r.h2s) ? <>{r.h2s} <span style={{ fontSize: '0.72rem' }}>PPM</span></> : '—'}
                        </span>
                      </td>

                      {/* Smoke */}
                      <td style={{ padding: '0.95rem 1rem', textAlign: 'center' }}>
                        <span style={{
                          display: 'inline-block',
                          padding: '0.3rem 0.75rem',
                          borderRadius: '8px',
                          fontWeight: '800',
                          fontSize: '0.92rem',
                          backgroundColor: (hasReadingVal(r.smoke) && Number(r.smoke) >= 300) ? 'rgba(239, 68, 68, 0.16)' : 'rgba(249, 115, 22, 0.12)',
                          color: (hasReadingVal(r.smoke) && Number(r.smoke) >= 300) ? '#dc2626' : '#ea580c',
                          border: `1px solid ${(hasReadingVal(r.smoke) && Number(r.smoke) >= 300) ? 'rgba(239, 68, 68, 0.35)' : 'rgba(249, 115, 22, 0.3)'}`
                        }}>
                          {hasReadingVal(r.smoke) ? <>{r.smoke} <span style={{ fontSize: '0.72rem' }}>PPM</span></> : '—'}
                        </span>
                      </td>

                      {/* Water Level */}
                      <td style={{ padding: '0.95rem 1rem', textAlign: 'center' }}>
                        {(() => {
                          const wLabel = getWaterLabel(r.water);
                          const isLow = wLabel === 'Low';
                          const isUnavail = wLabel === 'Unavailable';
                          return (
                            <span style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '5px',
                              padding: '0.3rem 0.75rem',
                              borderRadius: '8px',
                              fontWeight: '800',
                              fontSize: '0.85rem',
                              backgroundColor: isUnavail ? 'rgba(148, 163, 184, 0.14)' : (isLow ? 'rgba(239, 68, 68, 0.12)' : 'rgba(16, 185, 129, 0.12)'),
                              color: isUnavail ? 'var(--text-secondary)' : (isLow ? '#dc2626' : '#059669'),
                              border: `1px solid ${isUnavail ? 'rgba(148, 163, 184, 0.3)' : (isLow ? 'rgba(239, 68, 68, 0.3)' : 'rgba(16, 185, 129, 0.3)')}`
                            }}>
                              <Droplets size={13} />
                              {wLabel}
                            </span>
                          );
                        })()}
                      </td>
                    </tr>
                  );
                })
              ) : (
                <tr>
                  <td colSpan="10" style={{ padding: '3rem', textAlign: 'center', color: 'var(--text-secondary)' }}>
                    No readings found matching "{searchTerm}"
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Advanced Full Pagination Bar */}
        <div className="no-print responsive-pagination" style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          padding: '1rem 1.5rem',
          borderTop: '1px solid var(--border-color)',
          backgroundColor: 'rgba(0,0,0,0.01)',
          flexWrap: 'wrap',
          gap: '1rem'
        }}>
          {/* Total Count Info */}
          <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', fontWeight: '500' }}>
            {olderCursor && <button type="button" disabled={loading} onClick={() => fetchReadings(olderCursor)}>Load older readings</button>}
            Showing <b>{filteredReadings.length === 0 ? 0 : (currentPage - 1) * itemsPerPage + 1}</b> to <b>{Math.min(filteredReadings.length, currentPage * itemsPerPage)}</b> of <b>{filteredReadings.length}</b> loaded readings ({dayFilter})
          </div>

          {/* Pagination Navigation & Jump Form */}
          <div style={{ display: 'flex', gap: '0.5rem', alignItems: 'center', flexWrap: 'wrap' }}>
            {/* First Page */}
            <button
              onClick={() => setCurrentPage(1)}
              disabled={currentPage === 1}
              title="First Page"
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '0.45rem',
                borderRadius: '6px',
                border: '1px solid var(--border-color)',
                background: currentPage === 1 ? 'var(--hover-bg)' : 'var(--surface-bg)',
                color: currentPage === 1 ? 'var(--text-secondary)' : 'var(--text-primary)',
                cursor: currentPage === 1 ? 'not-allowed' : 'pointer'
              }}
            >
              <ChevronsLeft size={16} />
            </button>

            {/* Prev Page */}
            <button
              onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
              disabled={currentPage === 1}
              title="Previous Page"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '0.2rem',
                padding: '0.45rem 0.75rem',
                borderRadius: '6px',
                border: '1px solid var(--border-color)',
                background: currentPage === 1 ? 'var(--hover-bg)' : 'var(--surface-bg)',
                color: currentPage === 1 ? 'var(--text-secondary)' : 'var(--text-primary)',
                cursor: currentPage === 1 ? 'not-allowed' : 'pointer',
                fontWeight: '600',
                fontSize: '0.82rem'
              }}
            >
              <ChevronLeft size={16} /> Prev
            </button>

            {/* Numbered Page Buttons */}
            {paginationRange.map(pageNum => (
              <button
                key={pageNum}
                onClick={() => setCurrentPage(pageNum)}
                style={{
                  minWidth: '32px',
                  height: '32px',
                  padding: '0 0.5rem',
                  borderRadius: '6px',
                  border: pageNum === currentPage ? '1.5px solid #10b981' : '1px solid var(--border-color)',
                  background: pageNum === currentPage ? '#10b981' : 'var(--surface-bg)',
                  color: pageNum === currentPage ? '#ffffff' : 'var(--text-primary)',
                  fontWeight: pageNum === currentPage ? '800' : '600',
                  cursor: 'pointer',
                  fontSize: '0.85rem',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center'
                }}
              >
                {pageNum}
              </button>
            ))}

            {/* Next Page */}
            <button
              onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
              disabled={currentPage === totalPages}
              title="Next Page"
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '0.2rem',
                padding: '0.45rem 0.75rem',
                borderRadius: '6px',
                border: '1px solid var(--border-color)',
                background: currentPage === totalPages ? 'var(--hover-bg)' : 'var(--surface-bg)',
                color: currentPage === totalPages ? 'var(--text-secondary)' : 'var(--text-primary)',
                cursor: currentPage === totalPages ? 'not-allowed' : 'pointer',
                fontWeight: '600',
                fontSize: '0.82rem'
              }}
            >
              Next <ChevronRight size={16} />
            </button>

            {/* Last Page */}
            <button
              onClick={() => setCurrentPage(totalPages)}
              disabled={currentPage === totalPages}
              title="Last Page"
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '0.45rem',
                borderRadius: '6px',
                border: '1px solid var(--border-color)',
                background: currentPage === totalPages ? 'var(--hover-bg)' : 'var(--surface-bg)',
                color: currentPage === totalPages ? 'var(--text-secondary)' : 'var(--text-primary)',
                cursor: currentPage === totalPages ? 'not-allowed' : 'pointer'
              }}
            >
              <ChevronsRight size={16} />
            </button>

            {/* Quick Page Jump Form */}
            <form onSubmit={handleJumpPageSubmit} style={{ display: 'flex', alignItems: 'center', gap: '0.35rem', marginLeft: '0.5rem' }}>
              <span style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', fontWeight: '500' }}>Go to:</span>
              <input
                type="number"
                min="1"
                max={totalPages}
                placeholder={String(currentPage)}
                value={jumpPageInput}
                onChange={(e) => setJumpPageInput(e.target.value)}
                style={{
                  width: '52px',
                  padding: '0.35rem 0.45rem',
                  borderRadius: '6px',
                  border: '1px solid var(--border-color)',
                  background: 'var(--input-bg)',
                  color: 'var(--text-primary)',
                  fontSize: '0.82rem',
                  fontWeight: '600',
                  textAlign: 'center'
                }}
              />
              <button
                type="submit"
                style={{
                  padding: '0.35rem 0.65rem',
                  borderRadius: '6px',
                  border: '1px solid var(--border-color)',
                  background: 'var(--surface-bg)',
                  color: 'var(--text-primary)',
                  fontSize: '0.8rem',
                  fontWeight: '700',
                  cursor: 'pointer'
                }}
              >
                Go
              </button>
            </form>
          </div>
        </div>
      </div>

      <PrintFooter />
    </div>
  );
};

const Readings = () => {
  return (
    <SafeViewBoundary>
      <ReadingsContent />
    </SafeViewBoundary>
  );
};

export default Readings;
