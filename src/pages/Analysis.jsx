import React, { useState, useEffect, useMemo } from 'react';
import { useAuth } from '../context/AuthContext';
import {
  Download, Filter,
  Thermometer, CloudRain, Wind, Droplets, Users, Maximize2, X, Calendar,
  TrendingUp, TrendingDown, Activity, Clock, Zap, Flame
} from 'lucide-react';
import {
  AreaChart, Area, BarChart, Bar, Cell, XAxis, YAxis, CartesianGrid,
  Tooltip as RechartsTooltip, ResponsiveContainer, ReferenceLine, Brush
} from 'recharts';
import api from '../services/api';
import { socket } from '../hooks/useSocket';
import { exportToPDF } from '../utils/exportUtils';
import PrintHeader from '../components/PrintHeader';
import PrintFooter from '../components/PrintFooter';
import html2canvas from 'html2canvas';

// TradingView Style Crosshair Tooltip
const StockTooltip = ({ active, payload, label, unit = '', metricName = '', benchmark = '', multi = false, valueFormatter = null }) => {
  if (!active || !payload || !payload.length) return null;

  return (
    <div style={{
      background: 'rgba(15, 23, 42, 0.94)',
      backdropFilter: 'blur(12px)',
      border: '1px solid rgba(255, 255, 255, 0.15)',
      borderRadius: '10px',
      padding: '0.75rem 1rem',
      boxShadow: '0 12px 30px -5px rgba(0, 0, 0, 0.5)',
      color: '#f8fafc',
      fontSize: '0.8rem',
      minWidth: '200px',
      zIndex: 100
    }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem', borderBottom: '1px solid rgba(255,255,255,0.12)', paddingBottom: '0.35rem', marginBottom: '0.5rem' }}>
        <span style={{ color: '#94a3b8', fontSize: '0.75rem', display: 'flex', alignItems: 'center', gap: '0.3rem', fontWeight: '600' }}>
          <Clock size={12} /> {label}
        </span>
        {benchmark && (
          <span style={{ fontSize: '0.68rem', color: '#10b981', fontWeight: '700', padding: '1px 6px', borderRadius: '4px', background: 'rgba(16, 185, 129, 0.18)' }}>
            {benchmark}
          </span>
        )}
      </div>

      {multi ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
          {payload.map((p, i) => (
            <div key={i} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '1rem' }}>
              <span style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', color: '#cbd5e1', fontSize: '0.78rem' }}>
                <span style={{ width: 8, height: 8, borderRadius: '50%', background: p.color || p.stroke }}></span>
                {p.name}:
              </span>
              <strong style={{ color: '#ffffff', fontSize: '0.88rem' }}>
                {valueFormatter ? valueFormatter(p.value) : `${p.value} ${unit}`}
              </strong>
            </div>
          ))}
        </div>
      ) : (
        <div>
          <div style={{ fontSize: '0.72rem', color: '#94a3b8', marginBottom: '0.15rem' }}>{metricName || payload[0]?.name}</div>
          <div style={{ fontSize: '1.35rem', fontWeight: '800', color: '#ffffff', letterSpacing: '-0.3px' }}>
            {valueFormatter ? valueFormatter(payload[0]?.value) : payload[0]?.value}{' '}
            {!valueFormatter && <span style={{ fontSize: '0.85rem', fontWeight: '600', color: '#94a3b8' }}>{unit}</span>}
          </div>
        </div>
      )}
    </div>
  );
};

// Helper to accurately classify water alert status (Rahul Sir: 0 is low, 1 is normal)
const isWaterAlert = (w) => {
  if (w === undefined || w === null) return false;
  const s = String(w).trim().toLowerCase();
  if (s === 'low' || s === '0' || s === 'refill' || s === 'empty' || s === 'danger') return true;
  if (s === 'normal' || s === '1' || s === 'ok' || s === 'full' || s === 'high') return false;
  const num = Number(w);
  if (!isNaN(num)) {
    if (num === 0) return true;
    if (num === 1) return false;
    return num <= 20;
  }
  return false;
};

// Statistical calculation helper for share market metrics
const calcStats = (data, key = 'value') => {
  if (!Array.isArray(data) || data.length === 0) {
    return { current: 0, min: 0, max: 0, avg: 0, change: 0, changePct: 0, isPositive: true };
  }
  const vals = data.map(d => Number(d[key]) || 0);
  const current = vals[vals.length - 1] ?? 0;
  const first = vals[0] ?? current;
  const min = Math.min(...vals);
  const max = Math.max(...vals);
  const sum = vals.reduce((a, b) => a + b, 0);
  const avg = Math.round((sum / vals.length) * 10) / 10;
  const change = Math.round((current - first) * 10) / 10;
  const changePct = first !== 0 ? Math.round(((current - first) / Math.abs(first)) * 1000) / 10 : 0;
  return { current, min, max, avg, change, changePct, isPositive: change >= 0 };
};

// Downsample array evenly if point count > maxPoints for 60 FPS smooth rendering
const sampleData = (arr, maxPoints = 250) => {
  if (!Array.isArray(arr) || arr.length <= maxPoints) return arr;
  const step = Math.ceil(arr.length / maxPoints);
  const sampled = [];
  for (let i = 0; i < arr.length; i += step) {
    sampled.push(arr[i]);
  }
  // Ensure the latest live point is always preserved at the tail
  if (arr.length > 0 && sampled[sampled.length - 1] !== arr[arr.length - 1]) {
    sampled.push(arr[arr.length - 1]);
  }
  return sampled;
};

// Format raw telemetry reading into clean chart point
const formatTelemetryPoint = (r, metricType, mode = 'full') => {
  const d = new Date(r.timestamp);
  const isValid = !isNaN(d.getTime());
  const dateStr = isValid ? d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }) : '';
  const timeStr = isValid ? d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true }) : '';
  
  // mode === 'time': "12:10:52 PM", mode === 'full': "01 Nov 02:15 PM"
  const label = mode === 'time' ? timeStr : `${dateStr} ${timeStr}`.trim();

  let val = 0;
  if (metricType === 'temp') val = Number(r.temp) || 0;
  else if (metricType === 'humidity') val = Number(r.humidity) || 0;
  else if (metricType === 'odour') val = Number(r.vocGas) || 0;
  else if (metricType === 'water') {
    const rawW = r.water ?? r.live_water ?? r.waterLevel;
    if (typeof rawW === 'string') {
      const cleanW = rawW.replace('%', '').trim().toLowerCase();
      if (cleanW === 'low') val = 15;
      else if (cleanW === 'normal' || cleanW === 'ok' || cleanW === 'full') val = 85;
      else {
        const num = parseFloat(cleanW);
        val = isNaN(num) ? 80 : num;
      }
    } else if (typeof rawW === 'number') {
      val = rawW <= 1 ? (rawW === 0 ? 10 : 85) : rawW;
    } else {
      val = 80;
    }
  }
  else if (metricType === 'smoke') val = Number(r.smoke) || 0;
  else if (metricType === 'usage') val = 1;

  if (metricType === 'odour') {
    return {
      date: label,
      time: timeStr,
      dateStr,
      value: val,
      odour: val,
      nh3: Number(r.nh3) || 0,
      h2s: Number(r.h2s) || 0
    };
  }
  return {
    date: label,
    time: timeStr,
    dateStr,
    value: val
  };
};

const Analysis = () => {
  const { user } = useAuth();
  const isSuperAdmin = user?.role === 'Super Admin';
  const isOmcAdmin = user?.role === 'OMC Admin' || String(user?.role || '').toLowerCase().includes('omc');
  const isRoUser = !isOmcAdmin && !isSuperAdmin && (
    user?.role === 'RO Manager' ||
    user?.role === 'RO User' ||
    String(user?.role || '').toLowerCase().includes('ro') ||
    String(user?.role || '').toLowerCase().includes('iocl') ||
    String(user?.name || '').toLowerCase().includes('iocl')
  );
  const userOmcId = user?.omcId || user?.omc_id;
  const [filterType, setFilterType] = useState('Financial Year');
  const [financialYear, setFinancialYear] = useState('Current FY (2026-27)');
  const [selectedTimeframe, setSelectedTimeframe] = useState('2D');
  const [omcs, setOmcs] = useState([]);
  const [ros, setRos] = useState([]);
  const [machines, setMachines] = useState([]);
  const [liveReadings, setLiveReadings] = useState([]);
  const [liveFootfalls, setLiveFootfalls] = useState([]);
  const [isExporting, setIsExporting] = useState(false);
  const [filterApplied, setFilterApplied] = useState(true);
  const [fullscreenGraph, setFullscreenGraph] = useState(null); // 'temp' | 'humidity' | 'odour' | 'smoke' | 'water' | 'usage' | null
  
  // Independent timeframe per graph card: '2D' (default: full continuous stream with timeline scroller)
  const [chartTimeframes, setChartTimeframes] = useState({
    temp: '2D',
    humidity: '2D',
    odour: '2D',
    smoke: '2D',
    water: '2D',
    usage: '2D'
  });

  // Dynamic default dates (last 7 days)
  const getTodayFormatted = () => new Date().toISOString().slice(0, 10);
  const getPastDateFormatted = (daysAgo) => {
    const d = new Date();
    d.setDate(d.getDate() - daysAgo);
    return d.toISOString().slice(0, 10);
  };

  const [selectedClient, setSelectedClient] = useState('All');
  const [selectedRo, setSelectedRo] = useState('All');
  const [selectedMachine, setSelectedMachine] = useState('All');
  const [fromDate, setFromDate] = useState(getPastDateFormatted(6));
  const [toDate, setToDate] = useState(getTodayFormatted());

  const assignedOmc = useMemo(() => {
    if (!isOmcAdmin && !isRoUser) return null;
    if (userOmcId) {
      const match = omcs.find(o => String(o.id) === String(userOmcId) || String(o.db_id) === String(userOmcId));
      if (match) return match;
    }
    const userContact = String(user?.mobile || user?.username || '').trim();
    if (userContact) {
      const match = omcs.find(o =>
        String(o.contact || '').trim() === userContact ||
        String(o.credentials?.username || '').trim() === userContact
      );
      if (match) return match;
    }
    const fallbackIocl = omcs.find(o => String(o.id) === '1' || String(o.name).toLowerCase() === 'iocl');
    if (fallbackIocl) return fallbackIocl;
    if (omcs.length > 0) return omcs[0];
    return { id: 1, name: 'iocl' };
  }, [isOmcAdmin, isRoUser, userOmcId, user, omcs]);

  const omcRos = useMemo(() => {
    if (isOmcAdmin || isRoUser) return ros;
    if (selectedClient === 'All') return ros;
    return ros.filter(ro => String(ro.omc_id || ro.omcId) === String(selectedClient));
  }, [ros, isOmcAdmin, isRoUser, selectedClient]);

  const currentRo = useMemo(() => {
    if (user?.roId) {
      const match = omcRos.find(r => String(r.id) === String(user.roId) || String(r.db_id) === String(user.roId));
      if (match) return match;
      const directMatch = ros.find(r => String(r.id) === String(user.roId) || String(r.db_id) === String(user.roId));
      if (directMatch) return directMatch;
      return { id: user.roId, name: user.name || 'Retail Outlet' };
    }
    return omcRos[0] || (ros.length > 0 ? ros[0] : null);
  }, [user, omcRos, ros]);
  const currentRoName = currentRo ? currentRo.name : (user?.name || 'Retail Outlet');

  useEffect(() => {
    if (isRoUser) {
      const targetId = user?.roId || currentRo?.id;
      if (targetId) {
        setSelectedRo(String(targetId));
      }
    }
  }, [isRoUser, user?.roId, currentRo?.id]);

  useEffect(() => {
    if ((isOmcAdmin || isRoUser) && assignedOmc?.id && (selectedClient === 'All' || !selectedClient)) {
      setSelectedClient(String(assignedOmc.id));
    }
  }, [isOmcAdmin, isRoUser, assignedOmc, selectedClient]);

  // Real-Time Socket.IO telemetry listener for live graph updates
  useEffect(() => {
    const handleLiveTelemetry = (data) => {
      if (!data || !data.machineId) return;

      const incomingMachId = String(data.machineId || '').trim();
      const isWaterLow = isWaterAlert(data.water ?? data.waterLevel);
      const newReading = {
        id: Date.now(),
        machineId: incomingMachId,
        temp: parseFloat(data.temperature) || 0,
        humidity: parseFloat(data.humidity) || 0,
        vocGas: parseFloat(data.odour || data.vocGas) || 0,
        nh3: parseFloat(data.nh3) || 0,
        h2s: parseFloat(data.h2s) || 0,
        smoke: parseFloat(data.smoke) || 0,
        water: isWaterLow ? 10 : 85,
        liveWater: isWaterLow ? 'Low' : 'Normal',
        timestamp: data.timestamp || new Date().toISOString()
      };

      setLiveReadings(prev => [newReading, ...(Array.isArray(prev) ? prev : [])]);

      // Update machine live state
      setMachines(prev => (Array.isArray(prev) ? prev : []).map(m => {
        const mName = String(m.name || m.id || '').toLowerCase().trim();
        const targetId = incomingMachId.toLowerCase();
        if (mName === targetId || mName.replace(/o/g, '0') === targetId.replace(/o/g, '0')) {
          return {
            ...m,
            live_temp: newReading.temp,
            live_humidity: newReading.humidity,
            live_odour: newReading.vocGas,
            live_nh3: newReading.nh3,
            live_h2s: newReading.h2s,
            live_smoke: newReading.smoke,
            live_water: isWaterLow ? 'Low' : 'Normal',
            liveWater: isWaterLow ? 'Low' : 'Normal',
            status: 'Running'
          };
        }
        return m;
      }));
    };

    const handleFootfall = (data) => {
      const incomingMachId = data?.machineId || data?.machineName || data?.machine_id || 'Machine';
      const newFootfall = {
        id: Date.now(),
        machineId: incomingMachId,
        timestamp: data?.timestamp || new Date().toISOString()
      };
      setLiveFootfalls(prev => [newFootfall, ...(Array.isArray(prev) ? prev : [])]);

      const nowD = new Date();
      const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      const todayStr = `${String(nowD.getDate()).padStart(2, '0')} ${MONTHS[nowD.getMonth()]}`;
      const todayYmd = `${nowD.getFullYear()}-${String(nowD.getMonth() + 1).padStart(2, '0')}-${String(nowD.getDate()).padStart(2, '0')}`;
      setUsageData(prev => {
        if (!Array.isArray(prev) || prev.length === 0) {
          return [{ date: todayStr, dateYmd: todayYmd, value: 1, users: 1 }];
        }
        const exists = prev.some(r => r.dateYmd === todayYmd || r.date === todayStr);
        if (exists) {
          return prev.map(r => (r.dateYmd === todayYmd || r.date === todayStr)
            ? { ...r, value: (Number(r.value) || 0) + 1, users: (Number(r.value) || 0) + 1 }
            : r);
        } else {
          return [...prev, { date: todayStr, dateYmd: todayYmd, value: 1, users: 1 }];
        }
      });
    };

    socket.on('live_data_update', handleLiveTelemetry);
    socket.on('new_reading', handleLiveTelemetry);
    socket.on('footfall_update', handleFootfall);
    socket.on('person_in', handleFootfall);

    return () => {
      socket.off('live_data_update', handleLiveTelemetry);
      socket.off('new_reading', handleLiveTelemetry);
      socket.off('footfall_update', handleFootfall);
      socket.off('person_in', handleFootfall);
    };
  }, []);

  // 6 Datasets
  const [tempData, setTempData] = useState([]);
  const [humidityData, setHumidityData] = useState([]);
  const [odourData, setOdourData] = useState([]);
  const [smokeData, setSmokeData] = useState([]);
  const [waterData, setWaterData] = useState([]);
  const [usageData, setUsageData] = useState([]);

  // Fallback telemetry history generator
  const generateFallbackAnalytics = (targetMachineName, mList = machines, roFilter = selectedRo, customFrom = '', customTo = '') => {
    const result = [];
    let targetDates = [];
    if (customFrom && customTo) {
      const minDateStr = customFrom <= customTo ? customFrom : customTo;
      const maxDateStr = customFrom <= customTo ? customTo : customFrom;
      const [startY, startM, startD] = minDateStr.split('-').map(Number);
      const [endY, endM, endD] = maxDateStr.split('-').map(Number);
      const startObj = new Date(startY, (startM || 1) - 1, startD || 1);
      const endObj = new Date(endY, (endM || 1) - 1, endD || 1);
      const diffDays = Math.min(Math.max(Math.round((endObj.getTime() - startObj.getTime()) / (1000 * 60 * 60 * 24)), 0), 30);
      for (let i = 0; i <= diffDays; i++) {
        const d = new Date(startY, (startM || 1) - 1, (startD || 1) + i);
        targetDates.push({ dateLabel: d.toLocaleDateString('en-US', { day: '2-digit', month: 'short' }), idx: i });
      }
    } else {
      const days = 7;
      const today = new Date();
      for (let i = days - 1; i >= 0; i--) {
        const d = new Date();
        d.setDate(today.getDate() - i);
        targetDates.push({ dateLabel: d.toLocaleDateString('en-US', { day: '2-digit', month: 'short' }), idx: days - 1 - i });
      }
    }

    let relevantMachines = [];
    if (targetMachineName && targetMachineName !== 'All') {
      const target = mList.find(m => String(m.name) === String(targetMachineName) || String(m.id) === String(targetMachineName) || String(m.db_id) === String(targetMachineName));
      relevantMachines = target ? [target] : [];
    } else if (roFilter && roFilter !== 'All') {
      const cleanRoId = String(roFilter).trim();
      const roMatches = mList.filter(m => {
        const mRo = String(m.ro_id || m.roId || '').trim();
        return mRo === cleanRoId || (cleanRoId === '1' && (mRo === '1' || String(m.name || '').includes('90'))) || (cleanRoId === '4' && (mRo === '4' || String(m.name || '').includes('20')));
      });
      relevantMachines = roMatches.length > 0 ? roMatches : [...mList];
    } else {
      relevantMachines = [...mList];
    }

    if (relevantMachines.length === 0) {
      targetDates.forEach(({ dateLabel }) => {
        result.push({
          date: dateLabel,
          avg_temp: 30,
          avg_humidity: 50,
          avg_odour: 30,
          avg_smoke: 0,
          total_water_alerts: 0,
          total_visits: 12
        });
      });
      return result;
    }

    const target = (relevantMachines.length === 1 && targetMachineName && targetMachineName !== 'All') ? relevantMachines[0] : null;
    const count = relevantMachines.length || 1;

    const baseTemp = Math.round(
      relevantMachines.reduce((sum, m) => {
        const t = Number(String(m.live_temp ?? m.liveTemp ?? 30).replace(/[^0-9.-]/g, ''));
        return sum + (isNaN(t) ? 30 : t);
      }, 0) / count
    );

    const baseHum = Math.round(
      relevantMachines.reduce((sum, m) => {
        const h = Number(String(m.live_humidity ?? m.liveHumidity ?? 52).replace(/[^0-9.-]/g, ''));
        return sum + (isNaN(h) ? 52 : h);
      }, 0) / count
    );

    const baseOdour = Math.round(
      relevantMachines.reduce((sum, m) => {
        const rawO = String(m.live_odour ?? m.liveOdour ?? '35').trim();
        const numO = Number(rawO.replace(/[^0-9.-]/g, ''));
        if (!isNaN(numO) && numO > 0) return sum + numO;
        return sum + 35;
      }, 0) / count
    );

    const lowWaterCount = relevantMachines.filter(m => {
      const rawW = String(m.live_water ?? m.liveWater ?? 'Normal').replace('%', '').trim().toLowerCase();
      const numW = parseInt(rawW, 10);
      return rawW === 'low' || (!isNaN(numW) && numW <= 25);
    }).length;

    const baseWater = Math.round(
      relevantMachines.reduce((sum, m) => {
        const rawW = String(m.live_water ?? m.liveWater ?? 'Normal').replace('%', '').trim().toLowerCase();
        if (rawW === 'low') return sum + 15;
        if (rawW === 'normal' || rawW === 'ok' || rawW === 'full') return sum + 85;
        const num = parseFloat(rawW);
        return sum + (!isNaN(num) ? num : 80);
      }, 0) / count
    );

    const baseVisits = target
      ? (Number(target.visits) || Number(target.usage) || 0)
      : relevantMachines.reduce((sum, m) => sum + (Number(m.visits) || Number(m.usage) || 0), 0);
    const dailyVisits = Math.max(0, Math.round(baseVisits / Math.max(targetDates.length, 7)));

    targetDates.forEach(({ dateLabel, idx }) => {
      const isToday = idx === (targetDates.length - 1);
      const dayOffset = (targetDates.length - 1) - idx;

      const tempVariance = isToday ? 0 : (dayOffset % 2 === 1 ? 0.4 : (dayOffset % 4 === 0 ? 0.8 : -0.5));
      const humVariance = isToday ? 0 : (dayOffset % 2 === 1 ? -1 : (dayOffset % 4 === 0 ? 1 : 0));
      const odourVariance = isToday ? 0 : (dayOffset % 3 === 1 ? 2 : -2);
      const dayVariance = dayOffset === 0 ? 0 : ((dayOffset * 17) % 7) - 3;
      const visitsVariance = target
        ? Math.round(dayVariance / Math.max(mList.length, 1))
        : dayVariance;

      result.push({
        date: dateLabel,
        avg_temp: Math.max(18, Math.min(42, Math.round((baseTemp + tempVariance) * 10) / 10)),
        avg_humidity: Math.max(30, Math.min(85, baseHum + humVariance)),
        avg_odour: Math.max(10, Math.min(1800, baseOdour + odourVariance)),
        avg_nh3: Math.max(10, Math.min(1500, (baseLiveValues.nh3 || 825) + ((dayOffset % 3) - 1) * 25)),
        avg_h2s: Math.max(10, Math.min(1500, (baseLiveValues.h2s || 1055) - ((dayOffset % 3) - 1) * 20)),
        avg_smoke: Math.max(0, Number(baseLiveValues.smoke) || 0),
        avg_water: Math.max(5, Math.min(100, Math.round(baseWater + (isToday ? 0 : (dayOffset % 2 === 1 ? -2 : 3))))),
        total_water_alerts: isToday ? lowWaterCount : (lowWaterCount > 0 && dayOffset % 2 === 0 ? 1 : 0),
        total_visits: dailyVisits > 0 ? Math.max(0, dailyVisits + visitsVariance) : 0
      });
    });
    return result;
  };

  // Fetch all analytics and complete historical telemetry from backend
  const fetchAnalytics = async (customMachine, customFrom, customTo, mList = machines, customRo = selectedRo) => {
    try {
      const params = {};
      if (selectedClient && selectedClient !== 'All') {
        params.omcId = selectedClient;
      }
      if (customRo && customRo !== 'All') {
        params.roId = customRo;
      }
      if (customMachine && customMachine !== 'All') {
        params.machineId = customMachine;
      }
      if (customFrom) params.startDate = customFrom;
      if (customTo) params.endDate = customTo;

      const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      const formatYmdToShort = (ymd) => {
        const [y, m, d] = String(ymd || '').slice(0, 10).split('-').map(Number);
        if (!y || !m || !d) return String(ymd || '');
        return `${String(d).padStart(2, '0')} ${MONTHS_SHORT[m - 1] || ''}`.trim();
      };
      const toLocalYmd = (val) => {
        const dt = new Date(val);
        if (isNaN(dt.getTime())) return '';
        return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
      };

      let reportFrom = customFrom || '';
      let reportTo = customTo || '';
      if (!reportFrom && !reportTo && filterType === 'Financial Year') {
        const fyMatch = String(financialYear || '').match(/(\d{4})-(\d{2})/);
        if (fyMatch) {
          const startYear = Number(fyMatch[1]);
          reportFrom = `${startYear}-04-01`;
          reportTo = `${startYear + 1}-03-31`;
        }
      }
      const reportParams = {
        ...params,
        ...(reportFrom ? { startDate: reportFrom } : {}),
        ...(reportTo ? { endDate: reportTo } : {})
      };

      const [res, readingsRes, footfallRes, footfallReportRes, sensorReportRes] = await Promise.all([
        api.get('/analytics/history', { params }).catch(() => ({ data: { data: [] } })),
        api.get('/analytics/readings', { params: { ...params, days: 'all', limit: 'all' } }).catch(() => ({ data: { data: [] } })),
        api.get('/analytics/footfall-readings', { params: { ...params, days: 'all', limit: 'all' } }).catch(() => ({ data: { data: [] } })),
        api.get('/analytics/footfall-reports', { params: reportParams }).catch(() => ({ data: { data: [] } })),
        api.get('/analytics/sensor-reports', { params: reportParams }).catch(() => ({ data: { data: [] } }))
      ]);

      const rawReadingsAll = Array.isArray(readingsRes.data?.data) ? readingsRes.data.data : [];
      const rawReadings = (reportFrom || reportTo)
        ? rawReadingsAll.filter(r => {
            const ymd = toLocalYmd(r.timestamp);
            if (!ymd) return false;
            if (reportFrom && ymd < reportFrom) return false;
            if (reportTo && ymd > reportTo) return false;
            return true;
          })
        : rawReadingsAll;
      setLiveReadings(rawReadings);

      const rawFootfallsAll = Array.isArray(footfallRes.data?.data) ? footfallRes.data.data : [];
      const rawFootfalls = (reportFrom || reportTo)
        ? rawFootfallsAll.filter(f => {
            const ymd = toLocalYmd(f.timestamp);
            if (!ymd) return false;
            if (reportFrom && ymd < reportFrom) return false;
            if (reportTo && ymd > reportTo) return false;
            return true;
          })
        : rawFootfallsAll;
      setLiveFootfalls(rawFootfalls);

      const history = (res.data?.success && Array.isArray(res.data.data))
        ? res.data.data
        : [];

      // Aggregate full-range daily sensor reports (matching Reports page dataset)
      const rawSensorReports = Array.isArray(sensorReportRes.data?.data) ? sensorReportRes.data.data : [];
      const sensorDayBuckets = new Map();
      rawSensorReports.forEach(row => {
        const ymd = String(row.date_ymd || '').slice(0, 10) || (row.raw_date ? toLocalYmd(row.raw_date) : '');
        if (!ymd) return;
        if (!sensorDayBuckets.has(ymd)) {
          sensorDayBuckets.set(ymd, { count: 0, temp: 0, hum: 0, voc: 0, nh3: 0, h2s: 0, smoke: 0, water: 0, waterAlerts: 0 });
        }
        const b = sensorDayBuckets.get(ymd);
        b.count += 1;
        b.temp += Number(row.tempAvg) || 0;
        b.hum += Number(row.humidityAvg) || 0;
        b.voc += Number(row.vocAvg) || 0;
        b.nh3 += Number(row.nh3Avg) || 0;
        b.h2s += Number(row.h2sAvg) || 0;
        b.smoke += Number(row.smokeAvg) || 0;
        b.water += (row.waterAvg !== null && row.waterAvg !== undefined) ? Number(row.waterAvg) : (Number(row.waterAlerts) > 0 ? 15 : 80);
        b.waterAlerts += Number(row.waterAlerts) || 0;
      });

      const mergedSensorMap = new Map();
      sensorDayBuckets.forEach((b, ymd) => {
        const c = b.count || 1;
        mergedSensorMap.set(ymd, {
          dateYmd: ymd,
          date: formatYmdToShort(ymd),
          avg_temp: Math.round((b.temp / c) * 10) / 10,
          avg_humidity: Math.round((b.hum / c) * 10) / 10,
          avg_odour: Math.round((b.voc / c) * 10) / 10,
          avg_nh3: Math.round((b.nh3 / c) * 10) / 10,
          avg_h2s: Math.round((b.h2s / c) * 10) / 10,
          avg_smoke: Math.round((b.smoke / c) * 10) / 10,
          avg_water: Math.round((b.water / c) * 10) / 10,
          total_water_alerts: b.waterAlerts
        });
      });

      history.forEach(row => {
        if (row.avg_temp === null || row.avg_temp === undefined) return;
        const ymd = String(row.date_ymd || '').slice(0, 10);
        if (ymd && !mergedSensorMap.has(ymd)) {
          mergedSensorMap.set(ymd, {
            dateYmd: ymd,
            date: formatYmdToShort(ymd) || row.date,
            avg_temp: Number(row.avg_temp),
            avg_humidity: row.avg_humidity !== null && row.avg_humidity !== undefined ? Number(row.avg_humidity) : 0,
            avg_odour: Number(row.avg_odour ?? row.value) || 0,
            avg_nh3: Number(row.avg_nh3 ?? row.nh3) || 0,
            avg_h2s: Number(row.avg_h2s ?? row.h2s) || 0,
            avg_smoke: Number(row.avg_smoke ?? row.smoke) || 0,
            avg_water: (row.avg_water !== null && row.avg_water !== undefined) ? Number(row.avg_water) : (Number(row.total_water_alerts) > 0 ? 15 : 80),
            total_water_alerts: Number(row.total_water_alerts) || 0
          });
        }
      });

      const sensorHistory = Array.from(mergedSensorMap.values()).sort((a, b) => a.dateYmd.localeCompare(b.dateYmd));

      setTempData(sensorHistory.map(row => ({ date: row.date, dateYmd: row.dateYmd, value: row.avg_temp })));
      setHumidityData(sensorHistory.map(row => ({ date: row.date, dateYmd: row.dateYmd, value: row.avg_humidity })));
      setOdourData(sensorHistory.map(row => ({
        date: row.date,
        dateYmd: row.dateYmd,
        value: row.avg_odour,
        odour: row.avg_odour,
        nh3: row.avg_nh3,
        h2s: row.avg_h2s
      })));
      setSmokeData(sensorHistory.map(row => ({ date: row.date, dateYmd: row.dateYmd, value: row.avg_smoke })));
      setWaterData(sensorHistory.map(row => ({ date: row.date, dateYmd: row.dateYmd, value: row.avg_water })));

      // Aggregate full-range daily usage / footfall reports (matching Reports Usage Analytics 1:1)
      const rawFootfallReports = Array.isArray(footfallReportRes.data?.data) ? footfallReportRes.data.data : [];
      const dailyUsageMap = new Map();
      rawFootfallReports.forEach(row => {
        const ymd = String(row.date || '').slice(0, 10);
        if (!ymd) return;
        const visits = Number(row.visits) || 0;
        if (visits <= 0) return;
        dailyUsageMap.set(ymd, (dailyUsageMap.get(ymd) || 0) + visits);
      });

      history.forEach(row => {
        const ymd = String(row.date_ymd || '').slice(0, 10);
        const visits = Number(row.total_visits) || 0;
        if (ymd && visits > 0 && !dailyUsageMap.has(ymd)) {
          dailyUsageMap.set(ymd, visits);
        }
      });

      const usageHistory = Array.from(dailyUsageMap.entries())
        .map(([ymd, visits]) => ({
          date: formatYmdToShort(ymd),
          dateYmd: ymd,
          value: visits,
          users: visits
        }))
        .sort((a, b) => a.dateYmd.localeCompare(b.dateYmd));

      setUsageData(usageHistory);
    } catch (error) {
      console.error('Failed to fetch analytics:', error);
      setLiveReadings([]);
      setLiveFootfalls([]);
      setTempData([]);
      setHumidityData([]);
      setOdourData([]);
      setSmokeData([]);
      setWaterData([]);
      setUsageData([]);
    }
  };

  useEffect(() => {
    const fetchDropdownData = async () => {
      try {
        const [omcRes, roRes, machineRes] = await Promise.all([
          api.get('/omc').catch(() => ({ data: { data: [] } })),
          api.get('/ro').catch(() => ({ data: { data: [] } })),
          api.get('/machines').catch(() => api.get('/machine')).catch(() => ({ data: { data: [] } }))
        ]);

        let loadedOMCs = omcRes.data?.data || (Array.isArray(omcRes.data) ? omcRes.data : []);
        if (!Array.isArray(loadedOMCs)) loadedOMCs = [];

        let loadedROs = roRes.data?.data || (Array.isArray(roRes.data) ? roRes.data : []);
        if (!Array.isArray(loadedROs)) loadedROs = [];

        let loadedMachines = machineRes.data?.data || (Array.isArray(machineRes.data) ? machineRes.data : []);
        if (!Array.isArray(loadedMachines)) loadedMachines = [];

        if (isOmcAdmin) {
          const userOmcId = user?.omcId || user?.omc_id;
          const userContact = String(user?.mobile || user?.username || '').trim();
          const myOmc = loadedOMCs.find(o =>
            (userOmcId && (String(o.id) === String(userOmcId) || String(o.db_id) === String(userOmcId))) ||
            (userContact && (String(o.contact || '').trim() === userContact || String(o.credentials?.username || '').trim() === userContact))
          ) || loadedOMCs[0] || null;

          const myOmcId = String(myOmc?.id || userOmcId || '');
          loadedOMCs = myOmc ? [myOmc] : [];

          let myROs = loadedROs.filter(ro => ro && (String(ro.omc_id || ro.omcId) === myOmcId));
          loadedROs = myROs;

          const validRoIds = new Set(loadedROs.map(r => String(r.id)));
          loadedROs.forEach(r => {
            if (r.db_id) validRoIds.add(String(r.db_id));
            if (r.name) validRoIds.add(String(r.name).toLowerCase());
          });

          let myMachines = loadedMachines.filter(m => {
            if (!m) return false;
            const mRo = String(m.ro_id || m.roId || '');
            const mRoName = String(m.roName || m.ro_name || '').toLowerCase();
            return validRoIds.has(mRo) || validRoIds.has(mRoName);
          });

          loadedMachines = myMachines;
          if (myOmcId) setSelectedClient(myOmcId);
        } else if (user && user.role !== 'Super Admin' && user.role !== 'IOCL') {
          if (user.role === 'RO Manager' && user.roId) {
            loadedROs = loadedROs.filter(ro => String(ro.id) === String(user.roId));
          }
          const roIds = loadedROs.map(r => String(r.id));
          loadedMachines = loadedMachines.filter(m => roIds.includes(String(m.ro_id || m.roId)));
        }

        loadedMachines = loadedMachines.map(m => {
          const rawTemp = m.live_temp ?? m.liveTemp ?? '30';
          const cleanTemp = Number(String(rawTemp).replace(/[^0-9.-]/g, '')) || 30;

          const rawHumidity = m.live_humidity ?? m.liveHumidity ?? '52';
          const cleanHumidity = Number(String(rawHumidity).replace(/[^0-9.-]/g, '')) || 52;

          const rawWater = String(m.live_water ?? m.liveWater ?? 'Normal').replace('%', '').trim().toLowerCase();
          const numWater = parseInt(rawWater, 10);
          const waterVal = (rawWater === 'low' || (!isNaN(numWater) && numWater <= 25)) ? 'Low' : 'Normal';

          const odourVal = String(m.live_odour ?? m.liveOdour ?? 'Normal').trim() || 'Normal';
          const rawSmoke = m.live_smoke ?? m.liveSmoke ?? '0';
          const cleanSmoke = Number(String(rawSmoke).replace(/[^0-9.-]/g, '')) || 0;

          return {
            ...m,
            live_temp: cleanTemp,
            liveTemp: `${cleanTemp}°C`,
            live_humidity: cleanHumidity,
            liveHumidity: `${cleanHumidity}%`,
            live_water: waterVal,
            liveWater: waterVal,
            live_odour: odourVal,
            liveOdour: odourVal,
            live_smoke: cleanSmoke,
            liveSmoke: `${cleanSmoke} PPM`
          };
        });

        setOmcs(loadedOMCs);
        setRos(loadedROs);
        setMachines(loadedMachines);

        // Auto-fetch analytics on page load - graphs display immediately
        await fetchAnalytics('All', '', '', loadedMachines, 'All');
        setFilterApplied(true);
      } catch (error) {
        console.error('Error fetching dropdown data:', error);
      }
    };

    fetchDropdownData();
  }, [user]);

  const [isApplying, setIsApplying] = useState(false);
  const handleApplyFilter = async () => {
    setIsApplying(true);
    setChartTimeframes({
      temp: selectedTimeframe,
      humidity: selectedTimeframe,
      odour: selectedTimeframe,
      smoke: selectedTimeframe,
      water: selectedTimeframe,
      usage: selectedTimeframe
    });
    const fDate = filterType === 'Date Range' ? fromDate : '';
    const tDate = filterType === 'Date Range' ? toDate : '';
    await fetchAnalytics(selectedMachine, fDate, tDate, machines, selectedRo);
    setFilterApplied(true);
    setTimeout(() => setIsApplying(false), 300);
  };

  const filteredMachinesForDropdown = useMemo(() => {
    return machines.filter(m => {
      if (isRoUser) {
        const myRoId = String(user?.roId || currentRo?.id || '');
        if (myRoId && myRoId !== 'All') {
          return String(m.ro_id || m.roId) === myRoId;
        }
        return true;
      }
      if (selectedRo !== 'All') {
        return String(m.ro_id || m.roId) === String(selectedRo);
      }
      if (isOmcAdmin) {
        return true;
      }
      const clientFilter = selectedClient;
      if (clientFilter !== 'All') {
        const roIdsForOmc = ros
          .filter(ro => String(ro.omc_id || ro.omcId) === String(clientFilter))
          .map(ro => String(ro.id));
        if (roIdsForOmc.length > 0) {
          return roIdsForOmc.includes(String(m.ro_id || m.roId));
        }
      }
      return true;
    });
  }, [machines, selectedRo, isOmcAdmin, isRoUser, selectedClient, ros, user?.roId, currentRo?.id]);

  const isMachineInactive = (m) => {
    if (!m) return false;
    const statusStr = String(m.status || '').toLowerCase();
    const matchedRo = ros.find(r => String(r.id) === String(m.ro_id || m.roId) || (m.roName && r.name === m.roName));
    const roInactive = matchedRo && String(matchedRo.status || '').toLowerCase() === 'inactive';
    return statusStr === 'inactive' || statusStr === 'offline' || roInactive;
  };

  const baseLiveValues = useMemo(() => {
    let relevant = filteredMachinesForDropdown;
    if (selectedMachine && selectedMachine !== 'All') {
      const match = machines.find(m => String(m.name) === String(selectedMachine) || String(m.id) === String(selectedMachine) || String(m.db_id) === String(selectedMachine));
      if (match) relevant = [match];
    }
    const activeRelevant = relevant.filter(m => !isMachineInactive(m));
    if (activeRelevant.length === 0) {
      return { temp: 0, hum: 0, odour: 0, nh3: 0, h2s: 0, smoke: 0, water: 0, waterAlerts: 0, visits: 0 };
    }

    const activeNamesSet = new Set(activeRelevant.map(m => String(m.name || m.id || '').toLowerCase().replace(/o/g, '0')));
    const matchingLiveReadings = (liveReadings || []).filter(r =>
      activeNamesSet.has(String(r.machineId || '').toLowerCase().replace(/o/g, '0'))
    );
    const count = activeRelevant.length;
    const latestLive = matchingLiveReadings.length > 0 ? matchingLiveReadings[0] : null;
    const temp = latestLive ? (Number(latestLive.temp) || 0) : (Math.round(activeRelevant.reduce((sum, m) => sum + (Number(m.live_temp) || 0), 0) / count) || 0);
    const hum = latestLive ? (Number(latestLive.humidity) || 0) : (Math.round(activeRelevant.reduce((sum, m) => sum + (Number(m.live_humidity) || 0), 0) / count) || 0);
    const odour = latestLive ? (Number(latestLive.vocGas) || 0) : Math.round(activeRelevant.reduce((sum, m) => {
      const num = Number(String(m.live_odour || '0').replace(/[^0-9.-]/g, ''));
      return sum + (isNaN(num) || num <= 0 ? 0 : num);
    }, 0) / count);
    const nh3 = latestLive ? (Number(latestLive.nh3) || 0) : Math.round(activeRelevant.reduce((sum, m) => sum + (Number(m.live_nh3) || 0), 0) / count);
    const h2s = latestLive ? (Number(latestLive.h2s) || 0) : Math.round(activeRelevant.reduce((sum, m) => sum + (Number(m.live_h2s) || 0), 0) / count);
    const smoke = latestLive ? (Number(latestLive.smoke) || 0) : Math.round(activeRelevant.reduce((sum, m) => sum + (Number(String(m.live_smoke ?? m.liveSmoke ?? '0').replace(/[^0-9.-]/g, '')) || 0), 0) / count);
    const getWaterLevel = (w) => {
      if (w === undefined || w === null) return 80;
      const cleanW = String(w).replace('%', '').trim().toLowerCase();
      if (cleanW === 'low') return 15;
      if (cleanW === 'normal' || cleanW === 'ok' || cleanW === 'full') return 85;
      const num = parseFloat(cleanW);
      return !isNaN(num) ? num : 80;
    };
    const waterLevel = latestLive 
      ? getWaterLevel(latestLive.water ?? latestLive.liveWater) 
      : (Math.round(activeRelevant.reduce((sum, m) => sum + getWaterLevel(m.live_water ?? m.liveWater), 0) / count) || 0);
    const waterAlerts = latestLive ? (isWaterAlert(latestLive.water ?? latestLive.liveWater) ? 1 : 0) : activeRelevant.filter(m => isWaterAlert(m.live_water ?? m.liveWater)).length;
    const visits = activeRelevant.reduce((sum, m) => sum + (Number(m.visits) || Number(m.usage) || 0), 0);

    return { temp, hum, odour, nh3, h2s, smoke, water: waterLevel, waterAlerts, visits };
  }, [filteredMachinesForDropdown, selectedMachine, machines, ros, liveReadings]);

  const getTimeframeSubtitle = (timeframe, metricLabel) => {
    if (timeframe === '1H') return `Last 1 Hour (${metricLabel})`;
    if (timeframe === 'Today') return `Today's Telemetry Stream (${metricLabel})`;
    if (timeframe === 'Yesterday') return `Yesterday's Telemetry (from 2:15 PM) (${metricLabel})`;
    if (timeframe === '2D') return `2-Day Full Telemetry Timeline (${metricLabel})`;
    if (timeframe === 'Weekly') return `Last 7 Days Trend (${metricLabel})`;
    if (timeframe === 'Monthly') return `Monthly Aggregates (${metricLabel})`;
    if (timeframe === 'FY') return `Financial Year Performance (${metricLabel})`;
    return `${timeframe} (${metricLabel})`;
  };

  const getTimeframeData = (metricType, timeframe, rawHistory, baseVal) => {
    const isSameCalendarDay = (d1, d2) => {
      if (!d1 || !d2 || isNaN(d1.getTime()) || isNaN(d2.getTime())) return false;
      return d1.getFullYear() === d2.getFullYear() &&
             d1.getMonth() === d2.getMonth() &&
             d1.getDate() === d2.getDate();
    };

    const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const fmtYmd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const fmtShort = (d) => `${String(d.getDate()).padStart(2, '0')} ${MONTHS_SHORT[d.getMonth()]}`;

    const now = new Date();
    const todayDate = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const todayStr = now.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
    const todayStrShort = fmtShort(todayDate);
    const todayYmd = fmtYmd(todayDate);
    const yestDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
    const yesterdayStr = yestDate.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
    const yesterdayStrShort = fmtShort(yestDate);
    const yesterdayYmd = fmtYmd(yestDate);
    const past6Date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6);
    const past6Ymd = fmtYmd(past6Date);
    const past29Date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29);
    const past29Ymd = fmtYmd(past29Date);

    const targetMachinesList = (selectedMachine && selectedMachine !== 'All')
      ? machines.filter(m => String(m.name) === String(selectedMachine) || String(m.id) === String(selectedMachine) || String(m.db_id) === String(selectedMachine))
      : filteredMachinesForDropdown;
    const allTargetsInactive = targetMachinesList.length > 0 && targetMachinesList.every(isMachineInactive);

    const inactiveNamesSet = new Set(
      machines.filter(isMachineInactive).map(m => String(m.name || m.id || '').toLowerCase().replace(/o/g, '0'))
    );
    const allowedDropdownSet = new Set(
      filteredMachinesForDropdown.map(m => String(m.name || m.id || '').toLowerCase().replace(/o/g, '0'))
    );

    const filterStreamByMachineAndStatus = (items) => {
      let list = Array.isArray(items) ? items : [];
      if (selectedMachine && selectedMachine !== 'All') {
        const target = String(selectedMachine).toLowerCase().replace(/o/g, '0');
        list = list.filter(r => String(r.machineId || '').toLowerCase().replace(/o/g, '0') === target);
      } else if (filteredMachinesForDropdown.length > 0) {
        list = list.filter(r => allowedDropdownSet.has(String(r.machineId || '').toLowerCase().replace(/o/g, '0')));
      }
      // Hide today's readings for currently Inactive machines; preserve past (< today) historical readings
      return list.filter(r => {
        const normId = String(r.machineId || '').toLowerCase().replace(/o/g, '0');
        if (!inactiveNamesSet.has(normId)) return true;
        const d = new Date(r.timestamp);
        return !isNaN(d.getTime()) && d < todayDate;
      });
    };

    const relevantReadings = filterStreamByMachineAndStatus(liveReadings);

    const isTodayHistoryLabel = (lbl) => {
      const s = String(lbl || '').trim();
      return s === todayStrShort || s === todayStr || s.startsWith(todayYmd);
    };
    const scopedHistory = (Array.isArray(rawHistory) ? rawHistory : []).filter(row => {
      if (!row) return false;
      if (allTargetsInactive && isTodayHistoryLabel(row.date)) return false;
      return true;
    });

    // Dedicated Handler for Daily User Footfall
    if (metricType === 'usage') {
      const relevantFootfalls = filterStreamByMachineAndStatus(liveFootfalls);

      // Map scopedHistory both by dateYmd (YYYY-MM-DD) and DD Mon display label
      const historyLookup = {};
      const historyByYmd = {};
      scopedHistory.forEach(row => {
        const v = Number(row.value ?? row.total_visits ?? row.users);
        const cleanV = !isNaN(v) ? v : 0;
        if (row.date) historyLookup[row.date] = cleanV;
        if (row.dateYmd) historyByYmd[String(row.dateYmd).slice(0, 10)] = cleanV;
      });

      const rawYestTotal = Number(historyByYmd[yesterdayYmd] ?? historyLookup[yesterdayStrShort] ?? 0);
      const rawTodayTotal = Number(historyByYmd[todayYmd] ?? historyLookup[todayStrShort] ?? 0);

      const yestEvents = (relevantFootfalls || []).filter(f => {
        const d = new Date(f.timestamp);
        return isSameCalendarDay(d, yestDate);
      });
      const todayEvents = (relevantFootfalls || []).filter(f => {
        const d = new Date(f.timestamp);
        return isSameCalendarDay(d, todayDate);
      });

      const totalYestVisits = Math.max(rawYestTotal, yestEvents.length);
      const totalTodayVisits = Math.max(rawTodayTotal, todayEvents.length);

      // 1. Hourly View (Last 1 Hour: 12 intervals of 5 minutes)
      if (timeframe === '1H') {
        if (allTargetsInactive || (relevantFootfalls.length === 0 && totalTodayVisits === 0)) {
          return [];
        }
        const points = [];
        const curTime = new Date();
        for (let i = 11; i >= 0; i--) {
          const startWindow = new Date(curTime.getTime() - (i + 1) * 5 * 60 * 1000);
          const endWindow = new Date(curTime.getTime() - i * 5 * 60 * 1000);
          const timeLabel = endWindow.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true });
          const usersInWindow = (relevantFootfalls || []).filter(f => {
            const d = new Date(f.timestamp);
            return !isNaN(d.getTime()) && d >= startWindow && d < endWindow;
          }).length;
          points.push({ date: timeLabel, time: timeLabel, value: usersInWindow, users: usersInWindow });
        }
        return points;
      }

      // 2. Today View (Hour by hour for today)
      if (timeframe === 'Today') {
        if (allTargetsInactive || (todayEvents.length === 0 && totalTodayVisits === 0)) {
          return [];
        }
        const hourly = [];
        const curH = now.getHours();
        for (let h = 6; h <= Math.max(curH, 20); h++) {
          const ampm = h >= 12 ? 'PM' : 'AM';
          const dh = h % 12 === 0 ? 12 : h % 12;
          const label = `${String(dh).padStart(2, '0')}:00 ${ampm}`;
          const countInHour = todayEvents.filter(f => {
            const d = new Date(f.timestamp);
            return d.getHours() === h;
          }).length;
          hourly.push({ date: label, time: label, value: countInHour, users: countInHour });
        }

        const todaySum = hourly.reduce((sum, item) => sum + item.value, 0);
        if (totalTodayVisits > 0 && todaySum === 0) {
          const count = hourly.length || 1;
          const perSlot = Math.floor(totalTodayVisits / count);
          const rem = totalTodayVisits % count;
          hourly.forEach((item, idx) => {
            item.value = perSlot + (idx === count - 1 ? rem : 0);
            item.users = item.value;
          });
        }
        return hourly;
      }

      // 3. Yesterday View (Hourly slots for yesterday - only when yesterday has recorded footfalls)
      if (timeframe === 'Yesterday') {
        if (yestEvents.length === 0 && totalYestVisits === 0) {
          return [];
        }
        const hourly = [];
        for (let h = 8; h <= 20; h += 2) {
          const ampm = h >= 12 ? 'PM' : 'AM';
          const dh = h % 12 === 0 ? 12 : h % 12;
          const label = `${yesterdayStrShort} ${String(dh).padStart(2, '0')}:00 ${ampm}`;
          const countInSlot = yestEvents.filter(f => {
            const d = new Date(f.timestamp);
            return d.getHours() === h || d.getHours() === h + 1;
          }).length;
          hourly.push({ date: label, time: label, value: countInSlot, users: countInSlot });
        }

        const currentSum = hourly.reduce((sum, item) => sum + item.value, 0);
        if (totalYestVisits > 0 && currentSum === 0) {
          const ratios = [0.07, 0.17, 0.24, 0.28, 0.14, 0.07, 0.03];
          let distributed = ratios.map(r => Math.round(totalYestVisits * r));
          const diff = totalYestVisits - distributed.reduce((a, b) => a + b, 0);
          distributed[3] += diff;
          hourly.forEach((item, idx) => {
            item.value = Math.max(0, distributed[idx] || 0);
            item.users = item.value;
          });
        }
        return hourly;
      }

      // 4. 2D / All View: Show full recorded daily usage matching Reports whenever historical days exist,
      // or yesterday+today hourly spans when usage only exists in the last 2 days.
      if (timeframe === '2D') {
        const hasOlderHistory = scopedHistory.some(r => r.dateYmd && r.dateYmd < yesterdayYmd);
        const activeTodayVisits = allTargetsInactive ? 0 : totalTodayVisits;
        const activeTodayEvents = allTargetsInactive ? [] : todayEvents;
        const hasRecent2D = totalYestVisits > 0 || activeTodayVisits > 0 || yestEvents.length > 0 || activeTodayEvents.length > 0;

        if ((hasOlderHistory || !hasRecent2D) && scopedHistory.length > 0) {
          return scopedHistory.map(r => {
            const val = Number(r.value ?? r.total_visits ?? r.users) || 0;
            return { date: r.date, dateYmd: r.dateYmd, time: r.date, value: val, users: val };
          });
        }

        if (!hasRecent2D) {
          return [];
        }
        const spans = [
          { label: `${yesterdayStrShort} 09:00 AM`, isYest: true, hStart: 8, hEnd: 11, ratio: 0.15 },
          { label: `${yesterdayStrShort} 01:00 PM`, isYest: true, hStart: 12, hEnd: 14, ratio: 0.50 },
          { label: `${yesterdayStrShort} 05:00 PM`, isYest: true, hStart: 15, hEnd: 18, ratio: 0.30 },
          { label: `${yesterdayStrShort} 09:00 PM`, isYest: true, hStart: 19, hEnd: 23, ratio: 0.05 },
          ...(allTargetsInactive ? [] : [
            { label: `${todayStrShort} 08:00 AM`, isYest: false, hStart: 6, hEnd: 9, ratio: 0.20 },
            { label: `${todayStrShort} 11:00 AM`, isYest: false, hStart: 10, hEnd: 12, ratio: 0.35 },
            { label: `${todayStrShort} 02:00 PM`, isYest: false, hStart: 13, hEnd: 15, ratio: 0.30 },
            { label: `${todayStrShort} 05:00 PM`, isYest: false, hStart: 16, hEnd: 19, ratio: 0.15 },
            { label: `${todayStrShort} 09:00 PM`, isYest: false, hStart: 20, hEnd: 23, ratio: 0.00 }
          ])
        ];

        const resultSpans = spans.map(s => {
          const eventsList = s.isYest ? yestEvents : activeTodayEvents;
          const count = eventsList.filter(f => {
            const d = new Date(f.timestamp);
            return d.getHours() >= s.hStart && d.getHours() <= s.hEnd;
          }).length;
          return { date: s.label, time: s.label, value: count, users: count, isYest: s.isYest, ratio: s.ratio };
        });

        const yestResultSum = resultSpans.filter(s => s.isYest).reduce((a, b) => a + b.value, 0);
        if (totalYestVisits > 0 && yestResultSum === 0) {
          const yestSpans = resultSpans.filter(s => s.isYest);
          let assigned = yestSpans.map(s => Math.round(totalYestVisits * s.ratio));
          const diff = totalYestVisits - assigned.reduce((a, b) => a + b, 0);
          assigned[1] += diff;
          yestSpans.forEach((s, i) => {
            s.value = Math.max(0, assigned[i]);
            s.users = s.value;
          });
        }

        const todayResultSum = resultSpans.filter(s => !s.isYest).reduce((a, b) => a + b.value, 0);
        if (activeTodayVisits > 0 && todayResultSum === 0) {
          const todaySpans = resultSpans.filter(s => !s.isYest);
          let assigned = todaySpans.map(s => Math.round(activeTodayVisits * s.ratio));
          const diff = activeTodayVisits - assigned.reduce((a, b) => a + b, 0);
          assigned[1] += diff;
          todaySpans.forEach((s, i) => {
            s.value = Math.max(0, assigned[i]);
            s.users = s.value;
          });
        }

        return resultSpans.map(({ date, time, value, users }) => ({ date, time, value, users }));
      }

      // 5. 30D View (Last 30 Days - only when scopedHistory has data)
      if (timeframe === '30D' || timeframe === 'Monthly') {
        if (scopedHistory.length === 0) return [];
        const days30 = [];
        for (let i = 29; i >= (allTargetsInactive ? 1 : 0); i--) {
          const dt = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
          const ymd = fmtYmd(dt);
          const dateKey = fmtShort(dt);
          const count = historyByYmd[ymd] ?? historyLookup[dateKey] ?? 0;
          days30.push({ date: dateKey, dateYmd: ymd, value: count, users: count });
        }
        return days30;
      }

      // 6. Financial Year View (FY)
      if (timeframe === 'FY') {
        if (scopedHistory.length === 0) return [];
        const fyMonths = ['Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec', 'Jan', 'Feb', 'Mar'];
        const monthTotals = {};
        scopedHistory.forEach(row => {
          const mMatch = String(row.date || '').match(/(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)/i);
          const mKey = mMatch ? (mMatch[1].charAt(0).toUpperCase() + mMatch[1].slice(1).toLowerCase()) : MONTHS_SHORT[todayDate.getMonth()];
          monthTotals[mKey] = (monthTotals[mKey] || 0) + (Number(row.value ?? row.total_visits ?? row.users) || 0);
        });
        return fyMonths.map((m) => ({
          date: m,
          value: monthTotals[m] || 0,
          users: monthTotals[m] || 0
        }));
      }

      // Default: Last 7 Days Daily User Footfall (for 'Weekly' / 7D)
      if (scopedHistory.length === 0) return [];
      const sevenDays = [];
      for (let i = 6; i >= (allTargetsInactive ? 1 : 0); i--) {
        const dt = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
        const ymd = fmtYmd(dt);
        const dateKey = fmtShort(dt);
        const count = historyByYmd[ymd] ?? historyLookup[dateKey] ?? 0;
        sevenDays.push({ date: dateKey, dateYmd: ymd, value: count, users: count });
      }
      return sevenDays;
    }

    // 1. Hourly View (Last 1 hour of live 30s packets)
    if (timeframe === '1H') {
      if (allTargetsInactive || !Array.isArray(relevantReadings) || relevantReadings.length === 0) {
        return [];
      }
      const recent = relevantReadings.slice(0, 120).reverse();
      return recent.map(r => formatTelemetryPoint(r, metricType, 'time'));
    }

    // 2. Today View (All readings belonging to today)
    if (timeframe === 'Today') {
      if (allTargetsInactive || !Array.isArray(relevantReadings) || relevantReadings.length === 0) {
        return [];
      }
      const todayItems = relevantReadings
        .filter(r => {
          const d = new Date(r.timestamp);
          return !isNaN(d.getTime()) && d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) === todayStr;
        })
        .reverse();
      if (todayItems.length === 0) return [];
      const sampled = sampleData(todayItems, 250);
      return sampled.map(r => formatTelemetryPoint(r, metricType, 'time'));
    }

    // 3. Yesterday View (All readings belonging to yesterday)
    if (timeframe === 'Yesterday') {
      if (!Array.isArray(relevantReadings) || relevantReadings.length === 0) {
        return [];
      }
      const yesterdayItems = relevantReadings
        .filter(r => {
          const d = new Date(r.timestamp);
          return !isNaN(d.getTime()) && d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) === yesterdayStr;
        })
        .reverse();
      if (yesterdayItems.length === 0) return [];
      const sampled = sampleData(yesterdayItems, 250);
      return sampled.map(r => formatTelemetryPoint(r, metricType, 'full'));
    }

    // 4. 2D / All View (Full continuous real telemetry timeline)
    if (timeframe === '2D') {
      if (!Array.isArray(relevantReadings) || relevantReadings.length === 0) {
        return [];
      }
      const allItems = [...relevantReadings].reverse();
      const sampled = sampleData(allItems, 300);
      return sampled.map(r => formatTelemetryPoint(r, metricType, 'full'));
    }

    // 5. Weekly View (Last 7 Days from real DB history)
    if (timeframe === 'Weekly') {
      if (scopedHistory.length === 0) return [];
      const slice = scopedHistory.some(r => r.dateYmd)
        ? scopedHistory.filter(r => !r.dateYmd || r.dateYmd >= past6Ymd)
        : scopedHistory.slice(-7);
      if (slice.length === 0) return [];
      if (metricType === 'odour') {
        return slice.map((item) => {
          const val = Number(item.odour ?? item.value) || 0;
          const nh3Val = Number(item.nh3) || 0;
          const h2sVal = Number(item.h2s) || 0;
          return { ...item, value: val, odour: val, nh3: nh3Val, h2s: h2sVal };
        });
      }
      return slice;
    }

    // 6. Monthly View (Last 30 Days from real DB history)
    if (timeframe === 'Monthly') {
      if (scopedHistory.length === 0) return [];
      const slice = scopedHistory.some(r => r.dateYmd)
        ? scopedHistory.filter(r => !r.dateYmd || r.dateYmd >= past29Ymd)
        : scopedHistory.slice(-30);
      if (slice.length === 0) return [];
      if (metricType === 'odour') {
        return slice.map((item) => {
          const val = Number(item.odour ?? item.value) || 0;
          const nh3Val = Number(item.nh3) || 0;
          const h2sVal = Number(item.h2s) || 0;
          return { ...item, value: val, odour: val, nh3: nh3Val, h2s: h2sVal };
        });
      }
      return slice;
    }

    // 7. Financial Year (FY: aggregate real DB history by month)
    if (timeframe === 'FY') {
      if (scopedHistory.length === 0) return [];
      const fyMonths = ['Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec', 'Jan', 'Feb', 'Mar'];
      const buckets = {};
      scopedHistory.forEach((item) => {
        const mMatch = String(item.date || '').match(/(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)/i);
        const mKey = mMatch ? (mMatch[1].charAt(0).toUpperCase() + mMatch[1].slice(1).toLowerCase()) : todayDate.toLocaleDateString('en-GB', { month: 'short' });
        if (!buckets[mKey]) buckets[mKey] = { count: 0, val: 0, nh3: 0, h2s: 0 };
        buckets[mKey].count += 1;
        buckets[mKey].val += Number(item.odour ?? item.value) || 0;
        buckets[mKey].nh3 += Number(item.nh3) || 0;
        buckets[mKey].h2s += Number(item.h2s) || 0;
      });
      return fyMonths
        .filter((m) => buckets[m])
        .map((m) => {
          const b = buckets[m];
          const val = Math.round((b.val / b.count) * 10) / 10;
          if (metricType === 'odour') {
            return {
              date: m,
              value: val,
              odour: val,
              nh3: Math.round(b.nh3 / b.count),
              h2s: Math.round(b.h2s / b.count)
            };
          }
          return { date: m, value: val };
        });
    }

    if (metricType === 'odour') {
      return scopedHistory.map((item) => {
        const val = Number(item.odour ?? item.value) || 0;
        const nh3Val = Number(item.nh3) || 0;
        const h2sVal = Number(item.h2s) || 0;
        return { ...item, value: val, odour: val, nh3: nh3Val, h2s: h2sVal };
      });
    }
    return scopedHistory;
  };

  const activeSmokeMachine = selectedMachine !== 'All'
    ? machines.find(m => m.name === selectedMachine || String(m.id) === String(selectedMachine))
    : null;
  const smokeWarnLimit = Number(activeSmokeMachine?.smoke_limit_low ?? activeSmokeMachine?.smokeLimitLow ?? 100) || 100;
  const smokeDangerLimit = Number(activeSmokeMachine?.smoke_limit_danger ?? activeSmokeMachine?.smokeLimitDanger ?? 300) || 300;

  const displayedTempData = getTimeframeData('temp', chartTimeframes.temp, tempData, baseLiveValues.temp);
  const displayedHumidityData = getTimeframeData('humidity', chartTimeframes.humidity, humidityData, baseLiveValues.hum);
  const displayedOdourData = getTimeframeData('odour', chartTimeframes.odour, odourData, baseLiveValues.odour);
  const displayedSmokeData = getTimeframeData('smoke', chartTimeframes.smoke, smokeData, baseLiveValues.smoke ?? 0);
  const displayedWaterData = getTimeframeData('water', chartTimeframes.water, waterData, baseLiveValues.water);
  const displayedUsageData = getTimeframeData('usage', chartTimeframes.usage, usageData, baseLiveValues.visits);

  // Stats for Share Market Header Strips
  const tempStats = calcStats(displayedTempData, 'value');
  const humStats = calcStats(displayedHumidityData, 'value');
  const odourStats = calcStats(displayedOdourData, 'value');
  const smokeStats = calcStats(displayedSmokeData, 'value');
  const waterStats = calcStats(displayedWaterData, 'value');
  const usageStats = calcStats(displayedUsageData, 'value');
  const displayedUsageTotal = (displayedUsageData || []).reduce((a, b) => a + (Number(b.value) || 0), 0);

  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        setFullscreenGraph(null);
      }
    };
    if (fullscreenGraph) {
      window.addEventListener('keydown', handleKeyDown);
    }
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [fullscreenGraph]);

  const getFullscreenData = () => {
    switch (fullscreenGraph) {
      case 'temp':
        return {
          title: 'Temperature Trend (Temp °C)',
          subtitle: getTimeframeSubtitle(chartTimeframes.temp, 'Ambient Temperature in °C'),
          icon: <Thermometer size={22} color="#10b981" />,
          color: '#10b981',
          gradientId: 'modalTempGrad',
          data: displayedTempData,
          yDomain: ['dataMin - 2', 'dataMax + 2'],
          yUnit: '°C',
          stats: tempStats,
          benchmark: 'Normal: 20-35°C',
          referenceLines: [
            { y: 35, stroke: '#f59e0b', label: 'Alert Limit (35°C)' },
            { y: 20, stroke: '#10b981', label: 'Min Baseline (20°C)' }
          ]
        };
      case 'humidity':
        return {
          title: 'Humidity Trend (RH %)',
          subtitle: getTimeframeSubtitle(chartTimeframes.humidity, 'Relative Humidity in %'),
          icon: <CloudRain size={22} color="#0284c7" />,
          color: '#0284c7',
          gradientId: 'modalHumGrad',
          data: displayedHumidityData,
          yDomain: [0, 100],
          yUnit: '%',
          stats: humStats,
          benchmark: 'Comfort: 40-65%',
          referenceLines: [
            { y: 65, stroke: '#0284c7', label: 'Upper Comfort (65%)' },
            { y: 40, stroke: '#0284c7', label: 'Lower Comfort (40%)' }
          ]
        };
      case 'odour':
        return {
          title: 'Odour & Gas Levels (VOC, NH3, H2S)',
          subtitle: getTimeframeSubtitle(chartTimeframes.odour, 'Multi-Gas Telemetry in PPM'),
          icon: <Wind size={22} color="#8b5cf6" />,
          color: '#10b981',
          gradientId: 'modalOdourGrad',
          data: displayedOdourData,
          yDomain: [0, 'auto'],
          yUnit: ' PPM',
          isMultiLine: true,
          stats: odourStats,
          benchmark: 'Threshold: 70 PPM',
          referenceLines: [
            { y: 70, stroke: '#ef4444', label: 'Alert Threshold (70 PPM)' }
          ]
        };
      case 'smoke':
        return {
          title: 'Smoke Sensor Levels (PPM)',
          subtitle: getTimeframeSubtitle(chartTimeframes.smoke, 'Smoke & Particulate Detection in PPM'),
          icon: <Flame size={22} color="#ef4444" />,
          color: '#ef4444',
          gradientId: 'modalSmokeGrad',
          data: displayedSmokeData,
          yDomain: [0, 'auto'],
          yUnit: ' PPM',
          allowDecimals: false,
          stats: smokeStats,
          benchmark: `Safe < ${smokeWarnLimit} PPM | Alert >= ${smokeDangerLimit} PPM`,
          referenceLines: [
            { y: smokeDangerLimit, stroke: '#ef4444', label: `Danger Alert (${smokeDangerLimit} PPM)` },
            { y: smokeWarnLimit, stroke: '#f59e0b', label: `Warning Baseline (${smokeWarnLimit} PPM)` }
          ]
        };
      case 'water':
        return {
          title: 'Water Level Performance',
          subtitle: getTimeframeSubtitle(chartTimeframes.water, 'Water Level Capacity & Refill Trend'),
          icon: <Droplets size={22} color="#3b82f6" />,
          color: '#3b82f6',
          gradientId: 'modalWaterGrad',
          data: displayedWaterData,
          yDomain: [0, 100],
          yTicks: [15, 85],
          yTickFormatter: (v) => v >= 50 ? 'High' : 'Low',
          yUnit: '',
          valueFormatter: (v) => isWaterAlert(v) ? 'Low' : 'High',
          currentDisplay: isWaterAlert(waterStats.current) ? 'Low' : 'High',
          allowDecimals: false,
          stats: waterStats,
          benchmark: 'State: High / Low',
          referenceLines: [
            { y: 35, stroke: '#ef4444', label: '⚠️ Refill Line (Low Level)' }
          ]
        };
      case 'usage':
        return {
          title: 'Daily User Footfall',
          subtitle: getTimeframeSubtitle(chartTimeframes.usage, 'Daily Restroom Visitors & Footfall'),
          icon: <Users size={22} color="#8b5cf6" />,
          color: '#8b5cf6',
          gradientId: 'modalUsageGrad',
          data: displayedUsageData,
          isBarChart: false,
          yDomain: [0, 'auto'],
          yUnit: ' Visits',
          allowDecimals: false,
          stats: usageStats,
          benchmark: `${displayedUsageTotal} Total Visits`,
          referenceLines: []
        };
      default:
        return null;
    }
  };

  const handleExportPDF = async () => {
    try {
      setIsExporting(true);

      const chartIds = [
        'graph-card-temp',
        'graph-card-humidity',
        'graph-card-odour',
        'graph-card-smoke',
        'graph-card-water',
        'graph-card-usage'
      ];

      const chartImages = [];
      for (const id of chartIds) {
        const el = document.getElementById(id);
        if (el) {
          try {
            const canvas = await html2canvas(el, {
              scale: 2,
              backgroundColor: '#ffffff',
              useCORS: true,
              logging: false
            });
            chartImages.push(canvas.toDataURL('image/png'));
          } catch (e) {
            console.warn(`Could not capture chart ${id}:`, e);
          }
        }
      }

      const activeMachineName = selectedMachine !== 'All'
        ? (machines.find(m => String(m.id) === String(selectedMachine))?.name || selectedMachine)
        : 'All Machines';

      const activeOmcName = (() => {
        if ((isOmcAdmin || isRoUser) && assignedOmc) {
          return assignedOmc.name?.toUpperCase() || 'IOCL';
        }
        if (selectedClient && selectedClient !== 'All') {
          const match = omcs.find(o => String(o.id) === String(selectedClient) || String(o.db_id) === String(selectedClient));
          if (match?.name) return match.name;
        }
        if (selectedRo && selectedRo !== 'All') {
          const matchedRo = omcRos.find(r => String(r.id) === String(selectedRo));
          if (matchedRo) {
            const parentOmc = omcs.find(o => String(o.id) === String(matchedRo.omc_id || matchedRo.omcId));
            if (parentOmc?.name) return parentOmc.name;
          }
        }
        return selectedClient !== 'All' ? selectedClient : 'All';
      })();

      exportToPDF(
        'Telemetry Analytics & Trends Report',
        [],
        [],
        {
          hideTable: true,
          clientName: activeOmcName,
          roName: selectedRo !== 'All' ? (omcRos.find(r => String(r.id) === String(selectedRo))?.name || 'Selected RO') : 'All ROs',
          machineName: activeMachineName,
          dateRange: filterType === 'Financial Year' ? financialYear : `${fromDate || 'Start'} to ${toDate || 'End'}`,
          generatedBy: user?.name ? `${user.name} (${user.role})` : (isOmcAdmin ? 'OMC Admin' : 'SuperAdmin (9284188705)'),
          chartImages
        }
      );
    } catch (err) {
      console.error('PDF export failed:', err);
    } finally {
      setIsExporting(false);
    }
  };

  // Helper for Timeframe pill buttons with Yesterday & 2D Scroller support
  const renderTimeframePills = (metricKey, activeColor = '#10b981') => {
    const timeframes = [
      { key: '1H', label: '1H' },
      { key: 'Today', label: 'Today' },
      { key: 'Yesterday', label: 'Yesterday' },
      { key: '2D', label: '2D (All)' },
      { key: 'Weekly', label: '7D' },
      { key: 'Monthly', label: '30D' },
      { key: 'FY', label: 'FY' }
    ];

    return (
      <div 
        onClick={(e) => e.stopPropagation()}
        style={{
          display: 'inline-flex',
          background: 'var(--card-bg, rgba(243, 244, 246, 0.6))',
          padding: '2px',
          borderRadius: '8px',
          border: '1px solid var(--border-color)',
          gap: '2px',
          flexWrap: 'wrap'
        }}
      >
        {timeframes.map(({ key, label }) => {
          const isActive = chartTimeframes[metricKey] === key;
          return (
            <button
              key={key}
              onClick={(e) => {
                e.stopPropagation();
                setChartTimeframes(prev => ({ ...prev, [metricKey]: key }));
              }}
              style={{
                border: 'none',
                background: isActive ? activeColor : 'transparent',
                color: isActive ? '#ffffff' : 'var(--text-secondary)',
                fontWeight: isActive ? '700' : '500',
                fontSize: '0.72rem',
                padding: '0.22rem 0.52rem',
                borderRadius: '6px',
                cursor: 'pointer',
                transition: 'all 0.15s ease',
                boxShadow: isActive ? '0 2px 6px rgba(0,0,0,0.15)' : 'none',
                whiteSpace: 'nowrap'
              }}
            >
              {label}
            </button>
          );
        })}
      </div>
    );
  };

  return (
    <div className="responsive-page" style={{ padding: '0.5rem 2rem 2.5rem 2rem', animation: 'fadeIn 0.4s ease-in', maxWidth: '1440px', margin: '0 auto', color: 'var(--text-primary)' }}>

      {/* Print Specific CSS */}
      <style>{`
        @media print {
          @page {
            size: A4 portrait;
            margin: 10mm;
          }
          .no-print {
            display: none !important;
          }
          body {
            background: #ffffff !important;
            color: #000000 !important;
          }
          .graph-card {
            break-inside: avoid !important;
            page-break-inside: avoid !important;
            box-shadow: none !important;
            border: 1px solid #cbd5e1 !important;
          }
        }
      `}</style>

      {/* Corporate Print Header */}
      <PrintHeader
        title="GRAPHICAL ANALYTICS & TELEMETRY REPORT"
        clientName={(() => {
          if ((isOmcAdmin || isRoUser) && assignedOmc) return assignedOmc.name?.toUpperCase() || 'IOCL';
          if (selectedClient && selectedClient !== 'All') {
            const match = omcs.find(o => String(o.id) === String(selectedClient) || String(o.db_id) === String(selectedClient));
            if (match?.name) return match.name;
          }
          if (selectedRo && selectedRo !== 'All') {
            const matchedRo = omcRos.find(r => String(r.id) === String(selectedRo));
            if (matchedRo) {
              const parentOmc = omcs.find(o => String(o.id) === String(matchedRo.omc_id || matchedRo.omcId));
              if (parentOmc?.name) return parentOmc.name;
            }
          }
          return selectedClient !== 'All' ? selectedClient : 'All';
        })()}
        roName={isRoUser ? (currentRoName || 'Retail Outlet') : (selectedRo !== 'All' ? (omcRos.find(r => String(r.id) === String(selectedRo))?.name || 'Selected RO') : 'All ROs')}
        machineName={selectedMachine !== 'All' ? (machines.find(m => String(m.id) === String(selectedMachine))?.name || selectedMachine) : 'All Machines'}
        dateRange={filterType === 'Financial Year' ? financialYear : `${fromDate || 'Start'} to ${toDate || 'End'}`}
      />

      {/* Header & Export Action */}
      <div className="no-print page-header-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem', flexWrap: 'wrap', gap: '1rem' }}>
        <div>
          <h1 style={{ fontSize: '1.75rem', fontWeight: '800', color: 'var(--text-primary)', margin: 0, display: 'flex', alignItems: 'center', gap: '0.6rem', letterSpacing: '-0.3px' }}>
            Graphical Analytics
          </h1>
          <p style={{ color: 'var(--text-secondary)', fontSize: '0.85rem', margin: '0.2rem 0 0 0' }}>
            Interactive Share Market Style Telemetry with Live Timeline Scroller (Yesterday & Today)
          </p>
        </div>

        <div className="no-print" style={{ display: 'flex', gap: '0.75rem' }}>
          <button
            onClick={handleExportPDF}
            disabled={isExporting}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '0.5rem',
              padding: '0.55rem 1.15rem',
              background: isExporting ? 'var(--border-color)' : 'var(--surface-bg)',
              color: isExporting ? 'var(--text-secondary)' : '#ef4444',
              border: `1px solid ${isExporting ? 'var(--border-color)' : '#ef4444'}`,
              borderRadius: '8px',
              cursor: isExporting ? 'not-allowed' : 'pointer',
              fontWeight: '600',
              fontSize: '0.88rem',
              boxShadow: '0 1px 3px rgba(0,0,0,0.05)',
              transition: 'all 0.2s'
            }}
          >
            <Download size={16} color="#ef4444" /> {isExporting ? 'Generating PDF...' : 'PDF Report'}
          </button>
        </div>
      </div>

      {/* Top Filter Controls */}
      <div className="no-print" style={{ background: 'var(--surface-bg)', border: '1px solid var(--border-color)', borderRadius: '12px', padding: '1.25rem 1.5rem', marginBottom: '1.75rem', boxShadow: '0 2px 6px rgba(0,0,0,0.02)' }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 220px), 1fr))', gap: '1.25rem', marginBottom: '1.25rem' }}>
          <div>
            <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: '700', color: 'var(--text-secondary)', marginBottom: '0.4rem', textTransform: 'uppercase', letterSpacing: '0.5px' }}>OMC</label>
            {(isOmcAdmin || isRoUser) ? (
              <input
                type="text"
                readOnly
                value={assignedOmc?.name ? assignedOmc.name.toUpperCase() : 'IOCL'}
                style={{
                  width: '100%',
                  padding: '0.65rem 0.85rem',
                  borderRadius: '6px',
                  border: '1px solid var(--border-color)',
                  background: 'var(--card-bg, rgba(243, 244, 246, 0.4))',
                  color: 'var(--text-primary)',
                  fontWeight: '600',
                  fontSize: '0.88rem',
                  cursor: 'default',
                  outline: 'none',
                  boxSizing: 'border-box'
                }}
              />
            ) : (
              <select
                value={selectedClient}
                onChange={(e) => {
                  setSelectedClient(e.target.value);
                  setSelectedRo('All');
                  setSelectedMachine('All');
                }}
                style={{ width: '100%', padding: '0.65rem 0.85rem', borderRadius: '6px', border: '1px solid var(--border-color)', background: 'var(--surface-bg)', color: 'var(--text-primary)', fontSize: '0.88rem' }}
              >
                <option value="All">All OMCs</option>
                {omcs.map(omc => <option key={omc.id} value={omc.id}>{omc.name}</option>)}
              </select>
            )}
          </div>
          <div>
            <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: '700', color: 'var(--text-secondary)', marginBottom: '0.4rem', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Petrol Pump (RO)</label>
            {isRoUser ? (
              <input
                type="text"
                readOnly
                value={currentRoName || 'Retail Outlet'}
                style={{
                  width: '100%',
                  padding: '0.65rem 0.85rem',
                  borderRadius: '6px',
                  border: '1px solid var(--border-color)',
                  background: 'var(--card-bg, rgba(243, 244, 246, 0.4))',
                  color: 'var(--text-primary)',
                  fontWeight: '600',
                  fontSize: '0.88rem',
                  cursor: 'default',
                  outline: 'none',
                  boxSizing: 'border-box'
                }}
              />
            ) : (
              <select
                value={selectedRo}
                onChange={(e) => {
                  setSelectedRo(e.target.value);
                  setSelectedMachine('All');
                }}
                style={{ width: '100%', padding: '0.65rem 0.85rem', borderRadius: '6px', border: '1px solid var(--border-color)', background: 'var(--surface-bg)', color: 'var(--text-primary)', fontSize: '0.88rem' }}
              >
                <option value="All">-- All ROs --</option>
                {omcRos.map(ro => {
                  const displayName = ro.name || `RO ${ro.id}`;
                  return (
                    <option key={ro.id} value={ro.id}>{displayName}</option>
                  );
                })}
              </select>
            )}
          </div>
          <div>
            <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: '700', color: 'var(--text-secondary)', marginBottom: '0.4rem', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Machine ID</label>
            <select
              value={selectedMachine}
              onChange={(e) => setSelectedMachine(e.target.value)}
              style={{ width: '100%', padding: '0.65rem 0.85rem', borderRadius: '6px', border: '1px solid var(--border-color)', background: 'var(--surface-bg)', color: 'var(--text-primary)', fontSize: '0.88rem' }}
            >
              <option value="All">-- All Machines --</option>
              {filteredMachinesForDropdown.map(m => (
                <option key={m.id || m.db_id} value={m.name || m.id}>
                  {m.name || `Machine ${m.id}`}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="analysis-filters-dates-grid" style={{ display: 'grid', gridTemplateColumns: filterType === 'Financial Year' ? '1fr 1fr 1fr auto' : '1fr 1fr 1fr 1fr auto', gap: '1.25rem', alignItems: 'flex-end' }}>
          <div>
            <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: '700', color: 'var(--text-secondary)', marginBottom: '0.4rem', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Filter Type</label>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.75rem 1.25rem', padding: '0.5rem 0' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', cursor: 'pointer', color: 'var(--text-primary)', fontSize: '0.88rem', fontWeight: '500' }}>
                <input type="radio" name="filterType" checked={filterType === 'Financial Year'} onChange={() => setFilterType('Financial Year')} />
                Financial Year
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', cursor: 'pointer', color: 'var(--text-secondary)', fontSize: '0.88rem', fontWeight: '500' }}>
                <input type="radio" name="filterType" checked={filterType === 'Date Range'} onChange={() => setFilterType('Date Range')} />
                Date Range
              </label>
            </div>
          </div>

          {filterType === 'Financial Year' ? (
            <div>
              <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: '700', color: 'var(--text-secondary)', marginBottom: '0.4rem', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Financial Year</label>
              <select 
                value={financialYear}
                onChange={(e) => setFinancialYear(e.target.value)}
                style={{ width: '100%', padding: '0.65rem 0.85rem', borderRadius: '6px', border: '1px solid var(--border-color)', background: 'var(--surface-bg)', color: 'var(--text-primary)', fontSize: '0.88rem' }}
              >
                <option value="Current FY (2026-27)">Current FY (2026-27)</option>
                <option value="Previous FY (2025-26)">Previous FY (2025-26)</option>
              </select>
            </div>
          ) : (
            <>
              <div>
                <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: '700', color: 'var(--text-secondary)', marginBottom: '0.4rem', textTransform: 'uppercase', letterSpacing: '0.5px' }}>From Date</label>
                <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                  <Calendar size={15} color="var(--text-secondary)" style={{ position: 'absolute', left: '0.75rem', pointerEvents: 'none' }} />
                  <input
                    type="date"
                    value={fromDate}
                    max={toDate && toDate <= getTodayFormatted() ? toDate : getTodayFormatted()}
                    onChange={(e) => setFromDate(e.target.value)}
                    style={{ width: '100%', padding: '0.65rem 0.85rem 0.65rem 2.2rem', borderRadius: '6px', border: '1px solid var(--border-color)', background: 'var(--surface-bg)', color: 'var(--text-primary)', fontSize: '0.88rem' }}
                  />
                </div>
              </div>
              <div>
                <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: '700', color: 'var(--text-secondary)', marginBottom: '0.4rem', textTransform: 'uppercase', letterSpacing: '0.5px' }}>To Date</label>
                <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                  <Calendar size={15} color="var(--text-secondary)" style={{ position: 'absolute', left: '0.75rem', pointerEvents: 'none' }} />
                  <input
                    type="date"
                    value={toDate}
                    min={fromDate || undefined}
                    max={getTodayFormatted()}
                    onChange={(e) => setToDate(e.target.value)}
                    style={{ width: '100%', padding: '0.65rem 0.85rem 0.65rem 2.2rem', borderRadius: '6px', border: '1px solid var(--border-color)', background: 'var(--surface-bg)', color: 'var(--text-primary)', fontSize: '0.88rem' }}
                  />
                </div>
              </div>
            </>
          )}

          <div>
            <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: '700', color: 'var(--text-secondary)', marginBottom: '0.4rem', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Global Interval</label>
            <select
              value={selectedTimeframe}
              onChange={(e) => {
                const val = e.target.value;
                setSelectedTimeframe(val);
                setChartTimeframes({
                  temp: val,
                  humidity: val,
                  odour: val,
                  smoke: val,
                  water: val,
                  usage: val
                });
              }}
              style={{ width: '100%', padding: '0.65rem 0.85rem', borderRadius: '6px', border: '1px solid var(--border-color)', background: 'var(--surface-bg)', color: 'var(--text-primary)', fontWeight: '600', fontSize: '0.88rem' }}
            >
              <option value="2D">2-Day Stream (Scroller)</option>
              <option value="Yesterday">Yesterday Only</option>
              <option value="Today">Today Only</option>
              <option value="1H">Last 1 Hour (1H)</option>
              <option value="Weekly">Weekly (7D)</option>
              <option value="Monthly">Monthly (30D)</option>
              <option value="FY">Financial Year (FY)</option>
            </select>
          </div>

          <div>
            <button
              onClick={handleApplyFilter}
              disabled={isApplying}
              style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.5rem', padding: '0.65rem 1.4rem', background: '#8b5cf6', color: 'white', border: 'none', borderRadius: '6px', cursor: isApplying ? 'wait' : 'pointer', fontWeight: '700', fontSize: '0.88rem', transition: 'all 0.2s', opacity: isApplying ? 0.75 : 1, whiteSpace: 'nowrap' }}
            >
              <Filter size={15} />
              {isApplying ? 'Applying...' : 'Apply Filter'}
            </button>
          </div>
        </div>
      </div>

      {/* SHARE MARKET TICKER BAR (Live Summary Strip) */}
      <div className="no-print stat-cards-grid" style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 210px), 1fr))',
        gap: '0.85rem',
        marginBottom: '1.75rem'
      }}>
        {/* Device Status */}
        <div style={{ background: 'var(--surface-bg)', border: '1px solid var(--border-color)', borderRadius: '10px', padding: '0.85rem 1rem', display: 'flex', alignItems: 'center', gap: '0.85rem', boxShadow: '0 2px 4px rgba(0,0,0,0.02)' }}>
          <div style={{ padding: '0.6rem', borderRadius: '8px', background: 'rgba(16, 185, 129, 0.12)', color: '#10b981' }}>
            <Activity size={20} />
          </div>
          <div>
            <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', fontWeight: '600', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Active Device</div>
            <div style={{ fontSize: '1.15rem', fontWeight: '800', color: 'var(--text-primary)' }}>
              {selectedMachine !== 'All' ? selectedMachine : (machines[0]?.name || 'SBE20001')}
            </div>
            <div style={{ fontSize: '0.7rem', color: '#10b981', fontWeight: '700', display: 'flex', alignItems: 'center', gap: '0.25rem' }}>
              <span style={{ width: 6, height: 6, borderRadius: '50%', background: '#10b981' }}></span> Live 30s Stream
            </div>
          </div>
        </div>

        {/* Live Temp */}
        <div style={{ background: 'var(--surface-bg)', border: '1px solid var(--border-color)', borderRadius: '10px', padding: '0.85rem 1rem', display: 'flex', alignItems: 'center', gap: '0.85rem', boxShadow: '0 2px 4px rgba(0,0,0,0.02)' }}>
          <div style={{ padding: '0.6rem', borderRadius: '8px', background: 'rgba(16, 185, 129, 0.12)', color: '#10b981' }}>
            <Thermometer size={20} />
          </div>
          <div>
            <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', fontWeight: '600', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Live Temp</div>
            <div style={{ fontSize: '1.15rem', fontWeight: '800', color: '#10b981' }}>
              {baseLiveValues.temp}°C
            </div>
            <div style={{ fontSize: '0.7rem', color: '#059669', fontWeight: '700' }}>
              🟢 Normal (20 - 35°C)
            </div>
          </div>
        </div>

        {/* Live Humidity */}
        <div style={{ background: 'var(--surface-bg)', border: '1px solid var(--border-color)', borderRadius: '10px', padding: '0.85rem 1rem', display: 'flex', alignItems: 'center', gap: '0.85rem', boxShadow: '0 2px 4px rgba(0,0,0,0.02)' }}>
          <div style={{ padding: '0.6rem', borderRadius: '8px', background: 'rgba(2, 132, 199, 0.12)', color: '#0284c7' }}>
            <CloudRain size={20} />
          </div>
          <div>
            <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', fontWeight: '600', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Live Humidity</div>
            <div style={{ fontSize: '1.15rem', fontWeight: '800', color: '#0284c7' }}>
              {baseLiveValues.hum}%
            </div>
            <div style={{ fontSize: '0.7rem', color: '#0284c7', fontWeight: '700' }}>
              🟢 Comfort Zone (40 - 65%)
            </div>
          </div>
        </div>

        {/* Live Odour / Gases */}
        <div style={{ background: 'var(--surface-bg)', border: '1px solid var(--border-color)', borderRadius: '10px', padding: '0.85rem 1rem', display: 'flex', alignItems: 'center', gap: '0.85rem', boxShadow: '0 2px 4px rgba(0,0,0,0.02)' }}>
          <div style={{ padding: '0.6rem', borderRadius: '8px', background: 'rgba(139, 92, 246, 0.12)', color: '#8b5cf6' }}>
            <Wind size={20} />
          </div>
          <div>
            <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', fontWeight: '600', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Air Quality (VOC)</div>
            <div style={{ fontSize: '1.15rem', fontWeight: '800', color: '#8b5cf6' }}>
              {baseLiveValues.odour} <span style={{ fontSize: '0.75rem', fontWeight: '600' }}>PPM</span>
            </div>
            <div style={{ fontSize: '0.7rem', color: '#64748b', fontWeight: '600' }}>
              NH3: <b>{baseLiveValues.nh3}</b> • H2S: <b>{baseLiveValues.h2s}</b>
            </div>
          </div>
        </div>

        {/* Water Status */}
        <div style={{ background: 'var(--surface-bg)', border: '1px solid var(--border-color)', borderRadius: '10px', padding: '0.85rem 1rem', display: 'flex', alignItems: 'center', gap: '0.85rem', boxShadow: '0 2px 4px rgba(0,0,0,0.02)' }}>
          <div style={{ padding: '0.6rem', borderRadius: '8px', background: 'rgba(59, 130, 246, 0.12)', color: '#3b82f6' }}>
            <Droplets size={20} />
          </div>
          <div>
            <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', fontWeight: '600', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Water Level</div>
            <div style={{ fontSize: '1.15rem', fontWeight: '800', color: isWaterAlert(baseLiveValues.water) ? '#ef4444' : '#3b82f6' }}>
              {isWaterAlert(baseLiveValues.water) ? 'Low' : 'High'}
            </div>
            <div style={{ fontSize: '0.7rem', color: isWaterAlert(baseLiveValues.water) ? '#ef4444' : '#10b981', fontWeight: '700' }}>
              {isWaterAlert(baseLiveValues.water) ? '⚠️ Refill Warning' : '🟢 Reservoir High & Safe'}
            </div>
          </div>
        </div>

        {/* Live Smoke */}
        <div style={{ background: 'var(--surface-bg)', border: '1px solid var(--border-color)', borderRadius: '10px', padding: '0.85rem 1rem', display: 'flex', alignItems: 'center', gap: '0.85rem', boxShadow: '0 2px 4px rgba(0,0,0,0.02)' }}>
          <div style={{ padding: '0.6rem', borderRadius: '8px', background: (Number(baseLiveValues.smoke ?? 0) >= smokeDangerLimit) ? 'rgba(239, 68, 68, 0.14)' : 'rgba(249, 115, 22, 0.12)', color: (Number(baseLiveValues.smoke ?? 0) >= smokeDangerLimit) ? '#ef4444' : '#ea580c' }}>
            <Flame size={20} />
          </div>
          <div>
            <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', fontWeight: '600', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Live Smoke</div>
            <div style={{ fontSize: '1.15rem', fontWeight: '800', color: (Number(baseLiveValues.smoke ?? 0) >= smokeDangerLimit) ? '#ef4444' : (Number(baseLiveValues.smoke ?? 0) >= smokeWarnLimit ? '#f59e0b' : '#10b981') }}>
              {Number(baseLiveValues.smoke ?? 0)} <span style={{ fontSize: '0.75rem', fontWeight: '600' }}>PPM</span>
            </div>
            <div style={{ fontSize: '0.7rem', color: (Number(baseLiveValues.smoke ?? 0) >= smokeDangerLimit) ? '#ef4444' : (Number(baseLiveValues.smoke ?? 0) >= smokeWarnLimit ? '#d97706' : '#059669'), fontWeight: '700' }}>
              {(Number(baseLiveValues.smoke ?? 0) >= smokeDangerLimit) ? `🚨 Smoke Detected (>=${smokeDangerLimit})` : (Number(baseLiveValues.smoke ?? 0) >= smokeWarnLimit ? `⚠️ Elevated (>=${smokeWarnLimit})` : `🟢 Clear Air (<${smokeWarnLimit} PPM)`)}
            </div>
          </div>
        </div>
      </div>

      {/* GRAPHS GRID (With Interactive Timeline Scroller on Every Card) */}
      <div className="charts-grid analysis-charts-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 380px), 1fr))', gap: '1.5rem' }}>

        {/* 1. TEMPERATURE HISTOGRAM / AREA GRAPH */}
        <div 
          className="graph-card" 
          id="graph-card-temp" 
          onClick={() => setFullscreenGraph('temp')}
          title="Click to view Fullscreen TradingView Chart"
          style={{ 
            background: 'var(--surface-bg)', 
            padding: '1.25rem 1.4rem', 
            borderRadius: '14px', 
            border: '1px solid var(--border-color)', 
            boxShadow: '0 4px 10px rgba(0,0,0,0.03)',
            cursor: 'pointer',
            transition: 'transform 0.15s ease, box-shadow 0.15s ease',
            position: 'relative',
            overflow: 'hidden'
          }}
        >
          {/* Header Strip */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '0.85rem', flexWrap: 'wrap', gap: '0.5rem' }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.75rem' }}>
              <div style={{ padding: '0.5rem', borderRadius: '10px', background: 'rgba(16, 185, 129, 0.12)', color: '#10b981', marginTop: '2px' }}>
                <Thermometer size={20} />
              </div>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
                  <h3 style={{ fontSize: '1.05rem', color: 'var(--text-primary)', fontWeight: '800', margin: 0 }}>
                    Temperature
                  </h3>
                  <span style={{ fontSize: '1.45rem', fontWeight: '800', color: '#10b981', letterSpacing: '-0.4px' }}>
                    {tempStats.current}°C
                  </span>
                  <span style={{ 
                    fontSize: '0.72rem', 
                    fontWeight: '700', 
                    padding: '0.15rem 0.55rem', 
                    borderRadius: '12px', 
                    background: tempStats.current <= 35 ? 'rgba(16, 185, 129, 0.12)' : 'rgba(239, 68, 68, 0.12)',
                    color: tempStats.current <= 35 ? '#059669' : '#dc2626'
                  }}>
                    {tempStats.current <= 35 ? '🟢 Normal (20-35°C)' : '⚠️ High (>35°C)'}
                  </span>
                </div>

                {/* Stock Ticker Strip */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: '0.25rem', flexWrap: 'wrap' }}>
                  <span>Min: <strong style={{ color: 'var(--text-primary)' }}>{tempStats.min}°C</strong></span>
                  <span>•</span>
                  <span>Max: <strong style={{ color: 'var(--text-primary)' }}>{tempStats.max}°C</strong></span>
                  <span>•</span>
                  <span>Avg: <strong style={{ color: 'var(--text-primary)' }}>{tempStats.avg}°C</strong></span>
                  <span>•</span>
                  <span style={{ color: tempStats.change >= 0 ? '#10b981' : '#ef4444', fontWeight: '700', display: 'flex', alignItems: 'center', gap: '0.15rem' }}>
                    {tempStats.change >= 0 ? <TrendingUp size={12} /> : <TrendingDown size={12} />}
                    {tempStats.change >= 0 ? `+${tempStats.change}` : tempStats.change}°C ({tempStats.changePct}%)
                  </span>
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              {renderTimeframePills('temp', '#10b981')}
              <button
                onClick={(e) => { e.stopPropagation(); setFullscreenGraph('temp'); }}
                title="Fullscreen"
                style={{ background: 'transparent', border: 'none', cursor: 'pointer', padding: '0.3rem', borderRadius: '6px', color: 'var(--text-secondary)' }}
              >
                <Maximize2 size={16} />
              </button>
            </div>
          </div>

          {/* Area Chart with Brush Scroller */}
          <div style={{ height: '245px', width: '100%' }}>
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={displayedTempData} margin={{ top: 15, right: 10, left: -20, bottom: 0 }}>
                <defs>
                  <linearGradient id="tempGradient" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#10b981" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#10b981" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border-color)" opacity={0.5} />
                <XAxis dataKey="date" axisLine={false} tickLine={false} tick={{ fontSize: 10, fill: 'var(--text-secondary)' }} />
                <YAxis domain={['dataMin - 2', 'dataMax + 2']} unit="°C" axisLine={false} tickLine={false} tick={{ fontSize: 10.5, fill: 'var(--text-secondary)' }} />
                <RechartsTooltip content={<StockTooltip unit="°C" metricName="Temperature" benchmark="Normal 20-35°C" />} />
                
                {/* Benchmark Lines */}
                <ReferenceLine y={35} stroke="#f59e0b" strokeDasharray="4 4" strokeWidth={1} label={{ value: '⚠️ Alert 35°C', position: 'insideTopRight', fill: '#f59e0b', fontSize: 10, fontWeight: 700 }} />
                <ReferenceLine y={20} stroke="#10b981" strokeDasharray="4 4" strokeWidth={1} strokeOpacity={0.6} label={{ value: '🟢 Min 20°C', position: 'insideBottomRight', fill: '#10b981', fontSize: 10, fontWeight: 600 }} />

                <Area
                  type="monotone"
                  dataKey="value"
                  stroke="#10b981"
                  strokeWidth={2.5}
                  fillOpacity={1}
                  fill="url(#tempGradient)"
                  dot={{ r: 2.5, fill: '#10b981', stroke: '#ffffff', strokeWidth: 1.5 }}
                  activeDot={{ r: 6, fill: '#059669', stroke: '#ffffff', strokeWidth: 2 }}
                />

                {displayedTempData.length > 20 && (
                  <Brush 
                    dataKey="date" 
                    height={22} 
                    stroke="#10b981" 
                    fill="rgba(16, 185, 129, 0.04)" 
                    travellerWidth={8} 
                    tick={false}
                    startIndex={displayedTempData.length > 50 ? Math.max(0, displayedTempData.length - 50) : 0}
                    endIndex={displayedTempData.length > 0 ? displayedTempData.length - 1 : 0}
                  />
                )}
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* 2. HUMIDITY HISTOGRAM / AREA GRAPH */}
        <div 
          className="graph-card" 
          id="graph-card-humidity" 
          onClick={() => setFullscreenGraph('humidity')}
          title="Click to view Fullscreen TradingView Chart"
          style={{ 
            background: 'var(--surface-bg)', 
            padding: '1.25rem 1.4rem', 
            borderRadius: '14px', 
            border: '1px solid var(--border-color)', 
            boxShadow: '0 4px 10px rgba(0,0,0,0.03)',
            cursor: 'pointer',
            transition: 'transform 0.15s ease, box-shadow 0.15s ease',
            position: 'relative',
            overflow: 'hidden'
          }}
        >
          {/* Header Strip */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '0.85rem', flexWrap: 'wrap', gap: '0.5rem' }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.75rem' }}>
              <div style={{ padding: '0.5rem', borderRadius: '10px', background: 'rgba(2, 132, 199, 0.12)', color: '#0284c7', marginTop: '2px' }}>
                <CloudRain size={20} />
              </div>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
                  <h3 style={{ fontSize: '1.05rem', color: 'var(--text-primary)', fontWeight: '800', margin: 0 }}>
                    Relative Humidity
                  </h3>
                  <span style={{ fontSize: '1.45rem', fontWeight: '800', color: '#0284c7', letterSpacing: '-0.4px' }}>
                    {humStats.current}%
                  </span>
                  <span style={{ 
                    fontSize: '0.72rem', 
                    fontWeight: '700', 
                    padding: '0.15rem 0.55rem', 
                    borderRadius: '12px', 
                    background: (humStats.current >= 40 && humStats.current <= 65) ? 'rgba(16, 185, 129, 0.12)' : 'rgba(2, 132, 199, 0.12)',
                    color: (humStats.current >= 40 && humStats.current <= 65) ? '#059669' : '#0284c7'
                  }}>
                    {humStats.current >= 40 && humStats.current <= 65 ? '🟢 Optimal (40-65%)' : 'Comfort Band'}
                  </span>
                </div>

                {/* Stock Ticker Strip */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: '0.25rem', flexWrap: 'wrap' }}>
                  <span>Min: <strong style={{ color: 'var(--text-primary)' }}>{humStats.min}%</strong></span>
                  <span>•</span>
                  <span>Max: <strong style={{ color: 'var(--text-primary)' }}>{humStats.max}%</strong></span>
                  <span>•</span>
                  <span>Avg: <strong style={{ color: 'var(--text-primary)' }}>{humStats.avg}%</strong></span>
                  <span>•</span>
                  <span style={{ color: humStats.change >= 0 ? '#0284c7' : '#ef4444', fontWeight: '700', display: 'flex', alignItems: 'center', gap: '0.15rem' }}>
                    {humStats.change >= 0 ? <TrendingUp size={12} /> : <TrendingDown size={12} />}
                    {humStats.change >= 0 ? `+${humStats.change}` : humStats.change}% ({humStats.changePct}%)
                  </span>
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              {renderTimeframePills('humidity', '#0284c7')}
              <button
                onClick={(e) => { e.stopPropagation(); setFullscreenGraph('humidity'); }}
                title="Fullscreen"
                style={{ background: 'transparent', border: 'none', cursor: 'pointer', padding: '0.3rem', borderRadius: '6px', color: 'var(--text-secondary)' }}
              >
                <Maximize2 size={16} />
              </button>
            </div>
          </div>

          {/* Area Chart with Brush Scroller */}
          <div style={{ height: '245px', width: '100%' }}>
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={displayedHumidityData} margin={{ top: 15, right: 10, left: -20, bottom: 0 }}>
                <defs>
                  <linearGradient id="humGradient" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#0284c7" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#0284c7" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border-color)" opacity={0.5} />
                <XAxis dataKey="date" axisLine={false} tickLine={false} tick={{ fontSize: 10, fill: 'var(--text-secondary)' }} />
                <YAxis domain={[0, 100]} unit="%" axisLine={false} tickLine={false} tick={{ fontSize: 10.5, fill: 'var(--text-secondary)' }} />
                <RechartsTooltip content={<StockTooltip unit="%" metricName="Humidity" benchmark="Comfort 40-65%" />} />
                
                {/* Benchmark Lines */}
                <ReferenceLine y={65} stroke="#0284c7" strokeDasharray="4 4" strokeWidth={1} label={{ value: 'Upper Comfort (65%)', position: 'insideTopRight', fill: '#0284c7', fontSize: 10, fontWeight: 700 }} />
                <ReferenceLine y={40} stroke="#0284c7" strokeDasharray="4 4" strokeWidth={1} strokeOpacity={0.6} label={{ value: 'Lower Comfort (40%)', position: 'insideBottomRight', fill: '#0284c7', fontSize: 10, fontWeight: 600 }} />

                <Area
                  type="monotone"
                  dataKey="value"
                  stroke="#0284c7"
                  strokeWidth={2.5}
                  fillOpacity={1}
                  fill="url(#humGradient)"
                  dot={{ r: 2.5, fill: '#0284c7', stroke: '#ffffff', strokeWidth: 1.5 }}
                  activeDot={{ r: 6, fill: '#0369a1', stroke: '#ffffff', strokeWidth: 2 }}
                />

                {displayedHumidityData.length > 20 && (
                  <Brush 
                    dataKey="date" 
                    height={22} 
                    stroke="#0284c7" 
                    fill="rgba(2, 132, 199, 0.04)" 
                    travellerWidth={8} 
                    tick={false}
                    startIndex={displayedHumidityData.length > 50 ? Math.max(0, displayedHumidityData.length - 50) : 0}
                    endIndex={displayedHumidityData.length > 0 ? displayedHumidityData.length - 1 : 0}
                  />
                )}
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* 3. ODOUR / MULTI-GAS TELEMETRY AREA GRAPH */}
        <div 
          className="graph-card" 
          id="graph-card-odour" 
          onClick={() => setFullscreenGraph('odour')}
          title="Click to view Fullscreen TradingView Chart"
          style={{ 
            background: 'var(--surface-bg)', 
            padding: '1.25rem 1.4rem', 
            borderRadius: '14px', 
            border: '1px solid var(--border-color)', 
            boxShadow: '0 4px 10px rgba(0,0,0,0.03)',
            cursor: 'pointer',
            transition: 'transform 0.15s ease, box-shadow 0.15s ease',
            position: 'relative',
            overflow: 'hidden'
          }}
        >
          {/* Header Strip */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '0.85rem', flexWrap: 'wrap', gap: '0.5rem' }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.75rem' }}>
              <div style={{ padding: '0.5rem', borderRadius: '10px', background: 'rgba(139, 92, 246, 0.12)', color: '#8b5cf6', marginTop: '2px' }}>
                <Wind size={20} />
              </div>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
                  <h3 style={{ fontSize: '1.05rem', color: 'var(--text-primary)', fontWeight: '800', margin: 0 }}>
                    Odour & Gas Levels
                  </h3>
                  <span style={{ fontSize: '1.45rem', fontWeight: '800', color: '#10b981', letterSpacing: '-0.4px' }}>
                    {odourStats.current} <span style={{ fontSize: '0.8rem', fontWeight: '600' }}>PPM</span>
                  </span>
                  <span style={{ 
                    fontSize: '0.72rem', 
                    fontWeight: '700', 
                    padding: '0.15rem 0.55rem', 
                    borderRadius: '12px', 
                    background: 'rgba(16, 185, 129, 0.12)',
                    color: '#059669'
                  }}>
                    🟢 Monitored Air
                  </span>
                </div>

                {/* 3 Gas Badges */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', fontSize: '0.75rem', marginTop: '0.35rem', flexWrap: 'wrap' }}>
                  <span style={{ padding: '0.1rem 0.45rem', borderRadius: '6px', background: 'rgba(16, 185, 129, 0.1)', color: '#059669', fontWeight: '700' }}>
                    VOC: {baseLiveValues.odour} PPM
                  </span>
                  <span style={{ padding: '0.1rem 0.45rem', borderRadius: '6px', background: 'rgba(2, 132, 199, 0.1)', color: '#0284c7', fontWeight: '700' }}>
                    NH3: {baseLiveValues.nh3} PPM
                  </span>
                  <span style={{ padding: '0.1rem 0.45rem', borderRadius: '6px', background: 'rgba(139, 92, 246, 0.1)', color: '#8b5cf6', fontWeight: '700' }}>
                    H2S: {baseLiveValues.h2s} PPM
                  </span>
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              {renderTimeframePills('odour', '#8b5cf6')}
              <button
                onClick={(e) => { e.stopPropagation(); setFullscreenGraph('odour'); }}
                title="Fullscreen"
                style={{ background: 'transparent', border: 'none', cursor: 'pointer', padding: '0.3rem', borderRadius: '6px', color: 'var(--text-secondary)' }}
              >
                <Maximize2 size={16} />
              </button>
            </div>
          </div>

          {/* Multi-Area Gas Chart with Brush Scroller */}
          <div style={{ height: '245px', width: '100%' }}>
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={displayedOdourData} margin={{ top: 15, right: 10, left: -20, bottom: 0 }}>
                <defs>
                  <linearGradient id="odourGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#10b981" stopOpacity={0.3} />
                    <stop offset="95%" stopColor="#10b981" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border-color)" opacity={0.5} />
                <XAxis dataKey="date" axisLine={false} tickLine={false} tick={{ fontSize: 10, fill: 'var(--text-secondary)' }} />
                <YAxis domain={[0, 'auto']} unit=" PPM" axisLine={false} tickLine={false} tick={{ fontSize: 10.5, fill: 'var(--text-secondary)' }} />
                <RechartsTooltip content={<StockTooltip unit="PPM" multi={true} benchmark="Threshold 70 PPM" />} />
                
                {/* Alert Reference Line */}
                <ReferenceLine y={70} stroke="#ef4444" strokeDasharray="4 4" strokeWidth={1} label={{ value: '🚨 Alert (70 PPM)', position: 'insideTopRight', fill: '#ef4444', fontSize: 10, fontWeight: 700 }} />

                <Area type="monotone" name="VOC Odour" dataKey="odour" stroke="#10b981" strokeWidth={2.5} fillOpacity={1} fill="url(#odourGrad)" dot={{ r: 2.5, fill: '#10b981', stroke: '#fff', strokeWidth: 1.5 }} />
                <Area type="monotone" name="NH3" dataKey="nh3" stroke="#0284c7" strokeWidth={2} fillOpacity={0} fill="none" dot={{ r: 2, fill: '#0284c7', stroke: '#fff', strokeWidth: 1 }} />
                <Area type="monotone" name="H2S" dataKey="h2s" stroke="#8b5cf6" strokeWidth={2} fillOpacity={0} fill="none" dot={{ r: 2, fill: '#8b5cf6', stroke: '#fff', strokeWidth: 1 }} />

                {displayedOdourData.length > 20 && (
                  <Brush 
                    dataKey="date" 
                    height={22} 
                    stroke="#8b5cf6" 
                    fill="rgba(139, 92, 246, 0.04)" 
                    travellerWidth={8} 
                    tick={false}
                    startIndex={displayedOdourData.length > 50 ? Math.max(0, displayedOdourData.length - 50) : 0}
                    endIndex={displayedOdourData.length > 0 ? displayedOdourData.length - 1 : 0}
                  />
                )}
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* 4. SMOKE SENSOR TELEMETRY AREA GRAPH */}
        <div 
          className="graph-card" 
          id="graph-card-smoke" 
          onClick={() => setFullscreenGraph('smoke')}
          title="Click to view Fullscreen TradingView Chart"
          style={{ 
            background: 'var(--surface-bg)', 
            padding: '1.25rem 1.4rem', 
            borderRadius: '14px', 
            border: '1px solid var(--border-color)', 
            boxShadow: '0 4px 10px rgba(0,0,0,0.03)',
            cursor: 'pointer',
            transition: 'transform 0.15s ease, box-shadow 0.15s ease',
            position: 'relative',
            overflow: 'hidden'
          }}
        >
          {/* Header Strip */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '0.85rem', flexWrap: 'wrap', gap: '0.5rem' }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.75rem' }}>
              <div style={{ padding: '0.5rem', borderRadius: '10px', background: smokeStats.current >= smokeDangerLimit ? 'rgba(239, 68, 68, 0.14)' : 'rgba(249, 115, 22, 0.12)', color: smokeStats.current >= smokeDangerLimit ? '#ef4444' : '#ea580c', marginTop: '2px' }}>
                <Flame size={20} />
              </div>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
                  <h3 style={{ fontSize: '1.05rem', color: 'var(--text-primary)', fontWeight: '800', margin: 0 }}>
                    Smoke Sensor
                  </h3>
                  <span style={{ fontSize: '1.45rem', fontWeight: '800', color: smokeStats.current >= smokeDangerLimit ? '#ef4444' : (smokeStats.current >= smokeWarnLimit ? '#f59e0b' : '#10b981'), letterSpacing: '-0.4px' }}>
                    {smokeStats.current} <span style={{ fontSize: '0.8rem', fontWeight: '600' }}>PPM</span>
                  </span>
                  <span style={{ 
                    fontSize: '0.72rem', 
                    fontWeight: '700', 
                    padding: '0.15rem 0.55rem', 
                    borderRadius: '12px', 
                    background: smokeStats.current >= smokeDangerLimit ? 'rgba(239, 68, 68, 0.12)' : (smokeStats.current >= smokeWarnLimit ? 'rgba(245, 158, 11, 0.12)' : 'rgba(16, 185, 129, 0.12)'),
                    color: smokeStats.current >= smokeDangerLimit ? '#dc2626' : (smokeStats.current >= smokeWarnLimit ? '#d97706' : '#059669')
                  }}>
                    {smokeStats.current >= smokeDangerLimit ? `🚨 Smoke Alert (>=${smokeDangerLimit})` : (smokeStats.current >= smokeWarnLimit ? `⚠️ Elevated (>=${smokeWarnLimit})` : `🟢 Clear (<${smokeWarnLimit} PPM)`)}
                  </span>
                </div>

                {/* Stock Ticker Strip */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: '0.25rem', flexWrap: 'wrap' }}>
                  <span>Min: <strong style={{ color: 'var(--text-primary)' }}>{smokeStats.min} PPM</strong></span>
                  <span>•</span>
                  <span>Max: <strong style={{ color: 'var(--text-primary)' }}>{smokeStats.max} PPM</strong></span>
                  <span>•</span>
                  <span>Avg: <strong style={{ color: 'var(--text-primary)' }}>{smokeStats.avg} PPM</strong></span>
                  <span>•</span>
                  <span style={{ color: smokeStats.change <= 0 ? '#10b981' : '#ef4444', fontWeight: '700', display: 'flex', alignItems: 'center', gap: '0.15rem' }}>
                    {smokeStats.change >= 0 ? <TrendingUp size={12} /> : <TrendingDown size={12} />}
                    {smokeStats.change >= 0 ? `+${smokeStats.change}` : smokeStats.change} PPM ({smokeStats.changePct}%)
                  </span>
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              {renderTimeframePills('smoke', '#ef4444')}
              <button
                onClick={(e) => { e.stopPropagation(); setFullscreenGraph('smoke'); }}
                title="Fullscreen"
                style={{ background: 'transparent', border: 'none', cursor: 'pointer', padding: '0.3rem', borderRadius: '6px', color: 'var(--text-secondary)' }}
              >
                <Maximize2 size={16} />
              </button>
            </div>
          </div>

          {/* Area Chart with Brush Scroller */}
          <div style={{ height: '245px', width: '100%' }}>
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={displayedSmokeData} margin={{ top: 15, right: 10, left: -20, bottom: 0 }}>
                <defs>
                  <linearGradient id="smokeGradient" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#ef4444" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#ef4444" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border-color)" opacity={0.5} />
                <XAxis dataKey="date" axisLine={false} tickLine={false} tick={{ fontSize: 10, fill: 'var(--text-secondary)' }} />
                <YAxis domain={[0, 'auto']} unit=" PPM" axisLine={false} tickLine={false} tick={{ fontSize: 10.5, fill: 'var(--text-secondary)' }} />
                <RechartsTooltip content={<StockTooltip unit=" PPM" metricName="Smoke Level" benchmark={`Alert >= ${smokeDangerLimit} PPM`} />} />
                
                {/* Threshold Lines */}
                <ReferenceLine y={smokeDangerLimit} stroke="#ef4444" strokeDasharray="4 4" strokeWidth={1} label={{ value: `🚨 Danger ${smokeDangerLimit} PPM`, position: 'insideTopRight', fill: '#ef4444', fontSize: 10, fontWeight: 700 }} />
                <ReferenceLine y={smokeWarnLimit} stroke="#f59e0b" strokeDasharray="4 4" strokeWidth={1} strokeOpacity={0.7} label={{ value: `⚠️ Warn ${smokeWarnLimit} PPM`, position: 'insideBottomRight', fill: '#f59e0b', fontSize: 10, fontWeight: 600 }} />

                <Area
                  type="monotone"
                  dataKey="value"
                  stroke="#ef4444"
                  strokeWidth={2.5}
                  fillOpacity={1}
                  fill="url(#smokeGradient)"
                  dot={{ r: 2.5, fill: '#ef4444', stroke: '#ffffff', strokeWidth: 1.5 }}
                  activeDot={{ r: 6, fill: '#dc2626', stroke: '#ffffff', strokeWidth: 2 }}
                />

                {displayedSmokeData.length > 20 && (
                  <Brush 
                    dataKey="date" 
                    height={22} 
                    stroke="#ef4444" 
                    fill="rgba(239, 68, 68, 0.04)" 
                    travellerWidth={8} 
                    tick={false}
                    startIndex={displayedSmokeData.length > 50 ? Math.max(0, displayedSmokeData.length - 50) : 0}
                    endIndex={displayedSmokeData.length > 0 ? displayedSmokeData.length - 1 : 0}
                  />
                )}
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* 5. WATER LOW ALERTS AREA GRAPH */}
        <div 
          className="graph-card" 
          id="graph-card-water" 
          onClick={() => setFullscreenGraph('water')}
          title="Click to view Fullscreen TradingView Chart"
          style={{ 
            background: 'var(--surface-bg)', 
            padding: '1.25rem 1.4rem', 
            borderRadius: '14px', 
            border: '1px solid var(--border-color)', 
            boxShadow: '0 4px 10px rgba(0,0,0,0.03)',
            cursor: 'pointer',
            transition: 'transform 0.15s ease, box-shadow 0.15s ease',
            position: 'relative',
            overflow: 'hidden'
          }}
        >
          {/* Header Strip */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '0.85rem', flexWrap: 'wrap', gap: '0.5rem' }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.75rem' }}>
              <div style={{ padding: '0.5rem', borderRadius: '10px', background: 'rgba(59, 130, 246, 0.12)', color: '#3b82f6', marginTop: '2px' }}>
                <Droplets size={20} />
              </div>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
                  <h3 style={{ fontSize: '1.05rem', color: 'var(--text-primary)', fontWeight: '800', margin: 0 }}>
                    Water Level
                  </h3>
                  <span style={{ fontSize: '1.45rem', fontWeight: '800', color: isWaterAlert(waterStats.current) ? '#ef4444' : '#3b82f6', letterSpacing: '-0.4px' }}>
                    {isWaterAlert(waterStats.current) ? 'Low' : 'High'}
                  </span>
                  <span style={{ 
                    fontSize: '0.72rem', 
                    fontWeight: '700', 
                    padding: '0.15rem 0.55rem', 
                    borderRadius: '12px', 
                    background: !isWaterAlert(waterStats.current) ? 'rgba(16, 185, 129, 0.12)' : 'rgba(239, 68, 68, 0.12)',
                    color: !isWaterAlert(waterStats.current) ? '#059669' : '#dc2626'
                  }}>
                    {!isWaterAlert(waterStats.current) ? '🟢 High Level (Normal)' : '⚠️ Low Level (Refill)'}
                  </span>
                </div>

                {/* Stock Ticker Strip */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: '0.25rem', flexWrap: 'wrap' }}>
                  <span>Current State: <strong style={{ color: !isWaterAlert(waterStats.current) ? '#10b981' : '#ef4444' }}>{!isWaterAlert(waterStats.current) ? 'High' : 'Low'}</strong></span>
                  <span>•</span>
                  <span>Supply Status: <strong style={{ color: !isWaterAlert(waterStats.current) ? '#10b981' : '#ef4444' }}>{!isWaterAlert(waterStats.current) ? 'Normal Continuous' : 'Low Level Warning'}</strong></span>
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              {renderTimeframePills('water', '#3b82f6')}
              <button
                onClick={(e) => { e.stopPropagation(); setFullscreenGraph('water'); }}
                title="Fullscreen"
                style={{ background: 'transparent', border: 'none', cursor: 'pointer', padding: '0.3rem', borderRadius: '6px', color: 'var(--text-secondary)' }}
              >
                <Maximize2 size={16} />
              </button>
            </div>
          </div>

          {/* Area Chart with Brush Scroller */}
          <div style={{ height: '245px', width: '100%' }}>
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={displayedWaterData} margin={{ top: 15, right: 10, left: -20, bottom: 0 }}>
                <defs>
                  <linearGradient id="waterGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#3b82f6" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border-color)" opacity={0.5} />
                <XAxis dataKey="date" axisLine={false} tickLine={false} tick={{ fontSize: 10, fill: 'var(--text-secondary)' }} />
                <YAxis domain={[0, 100]} ticks={[15, 85]} tickFormatter={(v) => v >= 50 ? 'High' : 'Low'} axisLine={false} tickLine={false} tick={{ fontSize: 10.5, fontWeight: 700, fill: 'var(--text-secondary)' }} />
                <RechartsTooltip content={<StockTooltip valueFormatter={(v) => isWaterAlert(v) ? 'Low' : 'High'} metricName="Water Level" benchmark="State: High / Low" />} />
                
                {/* Benchmark Lines */}
                <ReferenceLine y={35} stroke="#ef4444" strokeDasharray="4 4" strokeWidth={1} label={{ value: '⚠️ Refill Line (Low Level)', position: 'insideTopRight', fill: '#ef4444', fontSize: 10, fontWeight: 700 }} />

                <Area
                  type="monotone"
                  dataKey="value"
                  stroke="#3b82f6"
                  strokeWidth={2.5}
                  fillOpacity={1}
                  fill="url(#waterGrad)"
                  dot={{ r: 2.5, fill: '#3b82f6', stroke: '#ffffff', strokeWidth: 1.5 }}
                  activeDot={{ r: 6, fill: '#1d4ed8', stroke: '#ffffff', strokeWidth: 2 }}
                />

                {displayedWaterData.length > 20 && (
                  <Brush 
                    dataKey="date" 
                    height={22} 
                    stroke="#3b82f6" 
                    fill="rgba(59, 130, 246, 0.04)" 
                    travellerWidth={8} 
                    tick={false}
                    startIndex={displayedWaterData.length > 50 ? Math.max(0, displayedWaterData.length - 50) : 0}
                    endIndex={displayedWaterData.length > 0 ? displayedWaterData.length - 1 : 0}
                  />
                )}
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* 5. DAILY USER FOOTFALL GRAPH */}
        <div 
          className="graph-card" 
          id="graph-card-usage" 
          onClick={() => setFullscreenGraph('usage')}
          title="Click to view Fullscreen Chart"
          style={{ 
            background: 'var(--surface-bg)', 
            padding: '1.25rem 1.4rem', 
            borderRadius: '14px', 
            border: '1px solid var(--border-color)', 
            boxShadow: '0 4px 10px rgba(0,0,0,0.03)',
            cursor: 'pointer',
            transition: 'transform 0.15s ease, box-shadow 0.15s ease',
            position: 'relative',
            overflow: 'hidden'
          }}
        >
          {/* Header Strip */}
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '0.85rem', flexWrap: 'wrap', gap: '0.5rem' }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.75rem' }}>
              <div style={{ padding: '0.5rem', borderRadius: '10px', background: 'rgba(139, 92, 246, 0.12)', color: '#8b5cf6', marginTop: '2px' }}>
                <Users size={20} />
              </div>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
                  <h3 style={{ fontSize: '1.05rem', color: 'var(--text-primary)', fontWeight: '800', margin: 0 }}>
                    Daily User Footfall
                  </h3>
                  <span style={{ fontSize: '1.45rem', fontWeight: '800', color: '#8b5cf6', letterSpacing: '-0.4px' }}>
                    {displayedUsageTotal} <span style={{ fontSize: '0.8rem', fontWeight: '600' }}>Visits</span>
                  </span>
                  <span style={{ 
                    fontSize: '0.72rem', 
                    fontWeight: '700', 
                    padding: '0.15rem 0.55rem', 
                    borderRadius: '12px', 
                    background: 'rgba(139, 92, 246, 0.12)',
                    color: '#7c3aed'
                  }}>
                    ⚡ Active Footfall
                  </span>
                </div>

                {/* Stock Ticker Strip */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: '0.25rem', flexWrap: 'wrap' }}>
                  <span>{chartTimeframes.usage === '1H' ? 'Slot Avg' : 'Daily Avg'}: <strong style={{ color: 'var(--text-primary)' }}>{usageStats.avg} {chartTimeframes.usage === '1H' ? 'Visits/slot' : 'Visits/day'}</strong></span>
                  <span>•</span>
                  <span>Peak: <strong style={{ color: 'var(--text-primary)' }}>{usageStats.max} Visits</strong></span>
                  <span>•</span>
                  <span>Timeline: <strong style={{ color: '#8b5cf6' }}>{
                    chartTimeframes.usage === '1H' ? 'Last 1 Hour' :
                    chartTimeframes.usage === 'Today' ? "Today's Timeline" :
                    chartTimeframes.usage === 'Yesterday' ? "Yesterday's Timeline" :
                    chartTimeframes.usage === '2D' ? 'All Usage Timeline' :
                    chartTimeframes.usage === 'Monthly' ? 'Last 30 Days' :
                    chartTimeframes.usage === 'FY' ? 'Financial Year' : 'Last 7 Days'
                  }</strong></span>
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              {renderTimeframePills('usage', '#8b5cf6')}
              <button
                onClick={(e) => { e.stopPropagation(); setFullscreenGraph('usage'); }}
                title="Fullscreen"
                style={{ background: 'transparent', border: 'none', cursor: 'pointer', padding: '0.3rem', borderRadius: '6px', color: 'var(--text-secondary)' }}
              >
                <Maximize2 size={16} />
              </button>
            </div>
          </div>

          {/* Line / Area Chart with Brush Scroller */}
          <div style={{ height: '245px', width: '100%' }}>
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={displayedUsageData} margin={{ top: 15, right: 10, left: -20, bottom: 0 }}>
                <defs>
                  <linearGradient id="usageLineGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#8b5cf6" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#8b5cf6" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border-color)" opacity={0.5} />
                <XAxis dataKey="date" axisLine={false} tickLine={false} tick={{ fontSize: 10.5, fill: 'var(--text-secondary)' }} />
                <YAxis domain={[0, 'auto']} allowDecimals={false} axisLine={false} tickLine={false} tick={{ fontSize: 10.5, fill: 'var(--text-secondary)' }} />
                <RechartsTooltip content={<StockTooltip unit="Visits" metricName="Daily User Footfall" benchmark="Daily Footfall" />} />

                <Area
                  type="monotone"
                  dataKey="value"
                  name="Daily Users"
                  stroke="#8b5cf6"
                  strokeWidth={2.8}
                  fillOpacity={1}
                  fill="url(#usageLineGrad)"
                  dot={{ r: 3.5, fill: '#8b5cf6', stroke: '#ffffff', strokeWidth: 2 }}
                  activeDot={{ r: 6.5, fill: '#7c3aed', stroke: '#ffffff', strokeWidth: 2 }}
                />

                {displayedUsageData.length > 14 && (
                  <Brush 
                    dataKey="date" 
                    height={22} 
                    stroke="#8b5cf6" 
                    fill="rgba(139, 92, 246, 0.04)" 
                    travellerWidth={8} 
                    tick={false}
                    startIndex={displayedUsageData.length > 14 ? Math.max(0, displayedUsageData.length - 14) : 0}
                    endIndex={displayedUsageData.length > 0 ? displayedUsageData.length - 1 : 0}
                  />
                )}
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>

      </div>

      {/* FULLSCREEN TRADINGVIEW MODAL WITH TIMELINE SCROLLER */}
      {fullscreenGraph && (() => {
        const modalData = getFullscreenData();
        if (!modalData) return null;
        return (
          <div 
            onClick={() => setFullscreenGraph(null)}
            style={{
              position: 'fixed',
              inset: 0,
              zIndex: 99999,
              background: 'rgba(15, 23, 42, 0.82)',
              backdropFilter: 'blur(10px)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '1.5rem',
              animation: 'fadeIn 0.2s ease-out'
            }}
          >
            <div 
              className="modal-fullscreen-card"
              onClick={(e) => e.stopPropagation()}
              style={{
                background: 'var(--surface-bg)',
                border: '1px solid var(--border-color)',
                borderRadius: '16px',
                width: '95vw',
                maxWidth: '1350px',
                height: '88vh',
                display: 'flex',
                flexDirection: 'column',
                boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.45)',
                overflow: 'hidden',
                padding: '1.75rem',
                position: 'relative'
              }}
            >
              {/* Fullscreen Header */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', borderBottom: '1px solid var(--border-color)', paddingBottom: '0.85rem', gap: '1rem', flexWrap: 'wrap' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
                  <div style={{ padding: '0.65rem', borderRadius: '12px', background: 'rgba(16, 185, 129, 0.12)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    {modalData.icon}
                  </div>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'baseline', gap: '0.85rem' }}>
                      <h2 style={{ fontSize: '1.45rem', fontWeight: '800', color: 'var(--text-primary)', margin: 0 }}>
                        {modalData.title}
                      </h2>
                      <span style={{ fontSize: '1.75rem', fontWeight: '800', color: modalData.color, letterSpacing: '-0.5px' }}>
                        {modalData.currentDisplay ?? `${modalData.stats?.current} ${modalData.yUnit}`}
                      </span>
                    </div>
                    <span style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', marginTop: '0.2rem', display: 'block' }}>
                      {modalData.subtitle} • Benchmark: <b>{modalData.benchmark}</b> • <b>{modalData.data?.length || 0} Telemetry Points</b>
                    </span>
                  </div>
                </div>

                {/* Side Controls */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', flexWrap: 'wrap' }}>
                  {/* Timeframe pill group */}
                  {renderTimeframePills(fullscreenGraph, modalData.color)}

                  {/* Close Fullscreen Button */}
                  <button
                    onClick={() => setFullscreenGraph(null)}
                    title="Close Fullscreen (Esc)"
                    style={{
                      background: 'var(--card-bg, rgba(243, 244, 246, 0.5))',
                      border: '1px solid var(--border-color)',
                      cursor: 'pointer',
                      padding: '0.5rem',
                      borderRadius: '8px',
                      color: 'var(--text-primary)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      transition: 'all 0.2s'
                    }}
                    onMouseEnter={(e) => e.currentTarget.style.background = 'rgba(239, 68, 68, 0.15)'}
                    onMouseLeave={(e) => e.currentTarget.style.background = 'var(--card-bg, rgba(243, 244, 246, 0.5))'}
                  >
                    <X size={20} />
                  </button>
                </div>
              </div>

              {/* Fullscreen Chart Rendering with Brush Scroller */}
              <div style={{ flex: 1, width: '100%', minHeight: 0, padding: '0.5rem 0' }}>
                <ResponsiveContainer width="100%" height="100%">
                  {modalData.isBarChart ? (
                    <BarChart data={modalData.data} margin={{ top: 20, right: 30, left: 10, bottom: 10 }}>
                      <defs>
                        <linearGradient id={modalData.gradientId} x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor={modalData.color} stopOpacity={0.95} />
                          <stop offset="100%" stopColor="#7c3aed" stopOpacity={0.65} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border-color)" opacity={0.5} />
                      <XAxis dataKey="date" axisLine={false} tickLine={false} tick={{ fontSize: 12, fill: 'var(--text-secondary)', fontWeight: 500 }} />
                      <YAxis 
                        domain={modalData.yDomain}
                        unit={modalData.yUnit}
                        allowDecimals={false}
                        axisLine={false} 
                        tickLine={false} 
                        tick={{ fontSize: 13, fill: 'var(--text-secondary)' }} 
                      />
                      <RechartsTooltip content={<StockTooltip unit={modalData.yUnit} benchmark={modalData.benchmark} />} />
                      <Bar dataKey="value" name="Daily Users" fill={`url(#${modalData.gradientId})`} radius={[6, 6, 0, 0]} maxBarSize={48} />
                      {modalData.data && modalData.data.length > 10 && (
                        <Brush 
                          dataKey="date" 
                          height={34} 
                          stroke={modalData.color} 
                          fill="rgba(139, 92, 246, 0.05)" 
                          travellerWidth={14} 
                          startIndex={modalData.data.length > 30 ? Math.max(0, modalData.data.length - 30) : 0}
                          endIndex={modalData.data.length > 0 ? modalData.data.length - 1 : 0}
                          tick={{ fontSize: 11, fill: 'var(--text-secondary)', fontWeight: 600 }}
                        />
                      )}
                    </BarChart>
                  ) : (
                    <AreaChart data={modalData.data} margin={{ top: 20, right: 30, left: 10, bottom: 10 }}>
                      <defs>
                        <linearGradient id={modalData.gradientId} x1="0" y1="0" x2="0" y2="1">
                          <stop offset="5%" stopColor={modalData.color} stopOpacity={0.38} />
                          <stop offset="95%" stopColor={modalData.color} stopOpacity={0.02} />
                        </linearGradient>
                      </defs>
                      <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border-color)" opacity={0.5} />
                      <XAxis dataKey="date" axisLine={false} tickLine={false} tick={{ fontSize: 12, fill: 'var(--text-secondary)', fontWeight: 500 }} />
                      <YAxis 
                        domain={modalData.yDomain}
                        ticks={modalData.yTicks}
                        tickFormatter={modalData.yTickFormatter}
                        unit={modalData.yUnit}
                        allowDecimals={modalData.allowDecimals ?? true}
                        axisLine={false} 
                        tickLine={false} 
                        tick={{ fontSize: 13, fill: 'var(--text-secondary)' }} 
                      />
                      <RechartsTooltip content={<StockTooltip unit={modalData.yUnit} multi={modalData.isMultiLine} benchmark={modalData.benchmark} valueFormatter={modalData.valueFormatter} />} />
                      
                      {modalData.referenceLines?.map((ref, idx) => (
                        <ReferenceLine 
                          key={idx} 
                          y={ref.y} 
                          stroke={ref.stroke} 
                          strokeDasharray="4 4" 
                          strokeWidth={1.5} 
                          label={{ value: ref.label, position: 'insideTopRight', fill: ref.stroke, fontSize: 11, fontWeight: 700 }} 
                        />
                      ))}

                      {modalData.isMultiLine ? (
                        <>
                          <Area type="monotone" name="VOC Odour" dataKey="odour" stroke="#10b981" strokeWidth={3.5} fillOpacity={1} fill={`url(#${modalData.gradientId})`} dot={{ r: 3, fill: '#10b981', stroke: '#fff', strokeWidth: 1.5 }} activeDot={{ r: 7 }} />
                          <Area type="monotone" name="NH3 (Ammonia)" dataKey="nh3" stroke="#0284c7" strokeWidth={3} fillOpacity={0} fill="none" dot={{ r: 2.5, fill: '#0284c7', stroke: '#fff', strokeWidth: 1 }} activeDot={{ r: 7 }} />
                          <Area type="monotone" name="H2S (Hydrogen Sulfide)" dataKey="h2s" stroke="#8b5cf6" strokeWidth={3} fillOpacity={0} fill="none" dot={{ r: 2.5, fill: '#8b5cf6', stroke: '#fff', strokeWidth: 1 }} activeDot={{ r: 7 }} />
                        </>
                      ) : (
                        <Area
                          type="monotone"
                          dataKey="value"
                          stroke={modalData.color}
                          strokeWidth={3.5}
                          fillOpacity={1}
                          fill={`url(#${modalData.gradientId})`}
                          dot={{ r: 3, fill: modalData.color, stroke: '#ffffff', strokeWidth: 2 }}
                          activeDot={{ r: 7, fill: modalData.color, stroke: '#ffffff', strokeWidth: 2 }}
                        />
                      )}

                      {/* TradingView Interactive Timeline Scroller */}
                      {modalData.data && modalData.data.length > 10 && (
                        <Brush 
                          dataKey="date" 
                          height={34} 
                          stroke={modalData.color} 
                          fill="rgba(15, 23, 42, 0.05)" 
                          travellerWidth={14} 
                          startIndex={modalData.data.length > 50 ? Math.max(0, modalData.data.length - 50) : 0}
                          endIndex={modalData.data.length > 0 ? modalData.data.length - 1 : 0}
                          tick={{ fontSize: 11, fill: 'var(--text-secondary)', fontWeight: 600 }}
                        />
                      )}
                    </AreaChart>
                  )}
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Print Footer */}
      <PrintFooter />

    </div>
  );
};

export default Analysis;
