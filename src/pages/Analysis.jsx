import { toast } from 'react-toastify';
import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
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
import api, { readPages } from '../services/api';
import { socket } from '../hooks/useSocket';
import { exportToPDF } from '../utils/exportUtils';
import PrintHeader from '../components/PrintHeader';
import PrintFooter from '../components/PrintFooter';
import html2canvas from 'html2canvas';
import {
  isSuperAdminUser,
  isOmcAdminUser,
  isRoLevelUser,
  resolveAssignedOmc,
  getGeneratedByLabel,
} from '../utils/roleUtils';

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

// Helper to accurately classify water alert status (0 / Low is alert, 1 / Normal is safe)
const isWaterAlert = (w) => {
  if (w === undefined || w === null || String(w).trim() === '') return false;
  const s = String(w).replace('%', '').trim().toLowerCase();
  if (s === 'low' || s === '0' || s === 'refill' || s === 'empty' || s === 'danger') return true;
  if (s === 'normal' || s === '1' || s === 'ok' || s === 'full' || s === 'high') return false;
  const num = Number(s);
  if (!isNaN(num)) {
    if (num === 0) return true;
    if (num === 1) return false;
    return num <= 20;
  }
  return false;
};

const toNumOrNull = (raw) => {
  if (raw === undefined || raw === null || raw === '') return null;
  const n = Number(String(raw).replace(/[^0-9.-]/g, ''));
  return Number.isFinite(n) ? n : null;
};

// Statistical calculation helper for share market metrics
const calcStats = (data, key = 'value') => {
  if (!Array.isArray(data) || data.length === 0) {
    return { current: null, min: null, max: null, avg: null, change: null, changePct: null, isPositive: true };
  }
  const vals = data
    .map(d => (d?.[key] === undefined || d?.[key] === null || d?.[key] === '' ? null : Number(d[key])))
    .filter(v => v !== null && Number.isFinite(v));
  if (vals.length === 0) {
    return { current: null, min: null, max: null, avg: null, change: null, changePct: null, isPositive: true };
  }
  const current = vals[vals.length - 1];
  const first = vals[0];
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

  let val = null;
  if (metricType === 'temp') val = toNumOrNull(r.temp);
  else if (metricType === 'humidity') val = toNumOrNull(r.humidity);
  else if (metricType === 'odour') val = toNumOrNull(r.vocGas);
  else if (metricType === 'water') {
    const rawW = r.water ?? r.live_water ?? r.waterLevel;
    if (typeof rawW === 'string') {
      const cleanW = rawW.replace('%', '').trim().toLowerCase();
      if (cleanW === 'low' || cleanW === 'empty' || cleanW === '0') val = 15;
      else if (cleanW === 'normal' || cleanW === 'ok' || cleanW === 'full' || cleanW === 'high' || cleanW === '1') val = 85;
      else if (cleanW !== '') {
        const num = parseFloat(cleanW);
        val = Number.isFinite(num) ? num : null;
      }
    } else if (typeof rawW === 'number' && Number.isFinite(rawW)) {
      val = rawW <= 1 ? (rawW === 0 ? 10 : 85) : rawW;
    } else {
      val = null;
    }
  }
  else if (metricType === 'smoke') val = toNumOrNull(r.smoke);
  else if (metricType === 'usage') val = 1;

  if (metricType === 'odour') {
    return {
      date: label,
      time: timeStr,
      dateStr,
      value: val,
      odour: val,
      nh3: toNumOrNull(r.nh3),
      h2s: toNumOrNull(r.h2s)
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
  const isSuperAdmin = isSuperAdminUser(user);
  const isOmcAdmin = isOmcAdminUser(user);
  const isRoUser = isRoLevelUser(user);
  const userOmcId = user?.omcId || user?.omc_id;
  const [filterType, setFilterType] = useState('Financial Year');
  const [financialYear, setFinancialYear] = useState('Current FY (2026-27)');
  const [selectedTimeframe, setSelectedTimeframe] = useState('Today');
  const [omcs, setOmcs] = useState([]);
  const [ros, setRos] = useState([]);
  const [machines, setMachines] = useState([]);
  const [liveReadings, setLiveReadings] = useState([]);
  const [liveFootfalls, setLiveFootfalls] = useState([]);
  const [isExporting, setIsExporting] = useState(false);
  const [filterApplied, setFilterApplied] = useState(true);
  const [fullscreenGraph, setFullscreenGraph] = useState(null); // 'temp' | 'humidity' | 'odour' | 'smoke' | 'water' | 'usage' | null
  
  // Independent timeframe per graph card
  const [chartTimeframes, setChartTimeframes] = useState({
    temp: 'Today',
    humidity: 'Today',
    odour: 'Today',
    smoke: 'Today',
    water: 'Today',
    usage: 'Today'
  });

  // Dynamic default dates (last 7 days in local time)
  const formatDateToYMD = (d) => {
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  };
  const getTodayFormatted = () => formatDateToYMD(new Date());
  const getPastDateFormatted = (daysAgo) => {
    const d = new Date();
    d.setDate(d.getDate() - daysAgo);
    return formatDateToYMD(d);
  };

  const [selectedClient, setSelectedClient] = useState('All');
  const [selectedRo, setSelectedRo] = useState('All');
  const [selectedMachine, setSelectedMachine] = useState('All');
  const [fromDate, setFromDate] = useState(getPastDateFormatted(6));
  const [toDate, setToDate] = useState(getTodayFormatted());

  const assignedOmc = useMemo(() => {
    if (!isOmcAdmin && !isRoUser) return null;
    return resolveAssignedOmc(user, omcs, ros);
  }, [isOmcAdmin, isRoUser, user, omcs, ros]);

  const omcRos = useMemo(() => {
    if (isOmcAdmin || isRoUser) return ros;
    if (selectedClient === 'All') return ros;
    return ros.filter(ro => String(ro.omc_id || ro.omcId) === String(selectedClient));
  }, [ros, isOmcAdmin, isRoUser, selectedClient]);

  const currentRo = useMemo(() => {
    const userRoId = user?.roId ?? user?.ro_id;
    if (userRoId !== undefined && userRoId !== null && String(userRoId).trim() !== '') {
      const match = omcRos.find(r => String(r.id) === String(userRoId) || String(r.db_id) === String(userRoId));
      if (match) return match;
      const directMatch = ros.find(r => String(r.id) === String(userRoId) || String(r.db_id) === String(userRoId));
      if (directMatch) return directMatch;
      return { id: userRoId, name: user.name || 'Retail Outlet' };
    }
    return omcRos[0] || (ros.length > 0 ? ros[0] : null);
  }, [user, omcRos, ros]);
  const currentRoName = currentRo ? currentRo.name : (user?.name || 'Retail Outlet');

  useEffect(() => {
    if (isRoUser) {
      const targetId = user?.roId ?? user?.ro_id ?? currentRo?.id;
      if (targetId !== undefined && targetId !== null && String(targetId).trim() !== '') {
        setSelectedRo(String(targetId));
      }
    }
  }, [isRoUser, user?.roId, user?.ro_id, currentRo?.id]);

  useEffect(() => {
    if ((isOmcAdmin || isRoUser) && assignedOmc?.id && (selectedClient === 'All' || !selectedClient)) {
      setSelectedClient(String(assignedOmc.id));
    }
  }, [isOmcAdmin, isRoUser, assignedOmc, selectedClient]);

  const allowedSocketScopeRef = useRef({
    selectedMachine: 'All',
    allowedNames: new Set(),
    hasLoadedMachines: false,
    isOmcAdmin: false,
    isRoUser: false,
    omcId: null,
    roId: null
  });

  // Real-Time Socket.IO telemetry listener for live graph updates
  useEffect(() => {
    const isSocketEventInScope = (machId, data) => {
      const scope = allowedSocketScopeRef.current;
      const cleanId = String(machId || '').trim().toLowerCase();
      if (!cleanId) return false;
      if (scope.isRoUser && scope.roId && data?.roId && String(data.roId) !== String(scope.roId)) {
        return false;
      }
      if (scope.isOmcAdmin && scope.omcId && data?.omcId && String(data.omcId) !== String(scope.omcId)) {
        return false;
      }
      if (!scope.hasLoadedMachines) return false;
      if (scope.allowedNames.size === 0) return false;
      if (scope.selectedMachine && scope.selectedMachine !== 'All') {
        const sel = String(scope.selectedMachine).trim().toLowerCase();
        return cleanId === sel && scope.allowedNames.has(cleanId);
      }
      return scope.allowedNames.has(cleanId);
    };

    const handleLiveTelemetry = (data) => {
      if (!data || !data.machineId) return;

      const incomingMachId = String(data.machineId || '').trim();
      if (!isSocketEventInScope(incomingMachId, data)) return;

      const rawWaterIncoming = data.water ?? data.waterLevel;
      const hasWaterIncoming = rawWaterIncoming !== undefined && rawWaterIncoming !== null && String(rawWaterIncoming).trim() !== '';
      const isWaterLow = hasWaterIncoming && isWaterAlert(rawWaterIncoming);
      const newReading = {
        id: Date.now(),
        machineId: incomingMachId,
        temp: toNumOrNull(data.temperature),
        humidity: toNumOrNull(data.humidity),
        vocGas: toNumOrNull(data.odour ?? data.vocGas),
        nh3: toNumOrNull(data.nh3),
        h2s: toNumOrNull(data.h2s),
        smoke: toNumOrNull(data.smoke),
        water: hasWaterIncoming ? (isWaterLow ? 10 : 85) : null,
        liveWater: hasWaterIncoming ? (isWaterLow ? 'Low' : 'Normal') : null,
        timestamp: data.timestamp || new Date().toISOString()
      };

      setLiveReadings(prev => [newReading, ...(Array.isArray(prev) ? prev : [])]);

      // Update machine live state
      setMachines(prev => (Array.isArray(prev) ? prev : []).map(m => {
        const mName = String(m.name || m.id || '').toLowerCase().trim();
        const targetId = incomingMachId.toLowerCase();
        if (mName === targetId) {
          const roInactive = String(m.ro_status || '').toLowerCase() === 'inactive';
          const omcInactive = String(m.omc_status || '').toLowerCase() === 'inactive';
          return {
            ...m,
            live_temp: newReading.temp ?? m.live_temp,
            live_humidity: newReading.humidity ?? m.live_humidity,
            live_odour: newReading.vocGas ?? m.live_odour,
            live_nh3: newReading.nh3 ?? m.live_nh3,
            live_h2s: newReading.h2s ?? m.live_h2s,
            live_smoke: newReading.smoke ?? m.live_smoke,
            live_water: newReading.liveWater ?? m.live_water,
            liveWater: newReading.liveWater ?? m.liveWater,
            status: (roInactive || omcInactive) ? 'Inactive' : 'Active'
          };
        }
        return m;
      }));
    };

    const handleFootfall = (data) => {
      const incomingMachId = data?.machineId || data?.machineName || data?.machine_id || '';
      if (!isSocketEventInScope(incomingMachId, data)) return;

      const newFootfall = {
        id: Date.now(),
        machineId: String(incomingMachId).trim(),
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
  const fetchAnalytics = async (customMachine, customFrom, customTo, mList = machines, customRo = selectedRo, customClient = selectedClient) => {
    try {
      const params = {};
      if (customClient && customClient !== 'All') {
        params.omcId = customClient;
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
          const fyEnd = `${startYear + 1}-03-31`;
          const todayYmd = getTodayFormatted();
          reportTo = fyEnd > todayYmd ? todayYmd : fyEnd;
        }
      }
      const reportParams = {
        ...params,
        ...(reportFrom ? { startDate: reportFrom } : {}),
        ...(reportTo ? { endDate: reportTo } : {})
      };

      const [res, readingsRes, footfallRes, footfallReportRes] = await Promise.all([
        api.get('/analytics/history', { params: reportParams }),
        readPages('/analytics/readings', { ...params, days: 3 }),
        readPages('/analytics/footfall-readings', { ...params, days: 3 }),
        api.get('/analytics/footfall-reports', { params: reportParams }),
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

      const mergedSensorMap = new Map();
      for (const row of history) {
        if (!row.date_ymd) continue;
        const sensor = { dateYmd: row.date_ymd, date: row.date, total_water_alerts: Number(row.total_water_alerts) };
        for (const key of ['avg_temp','avg_humidity','avg_odour','avg_nh3','avg_h2s','avg_smoke','avg_water']) {
          sensor[key] = row[key] == null ? null : Number(row[key]);
        }
        mergedSensorMap.set(row.date_ymd, sensor);
      }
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
      toast.error('Analytics could not be loaded. Please retry.');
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

  const lastFetchedParamsRef = useRef({
    machine: 'All',
    from: '',
    to: '',
    ro: 'All',
    omc: 'All',
    fy: 'Current FY (2026-27)',
    filterType: 'Financial Year'
  });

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

        let initialClient = 'All';
        let initialRo = 'All';

        if (isOmcAdmin) {
          const userOmcId = user?.omcId ?? user?.omc_id;
          const userContact = String(user?.mobile || user?.username || '').trim();
          const myOmc = loadedOMCs.find(o =>
            (userOmcId != null && (String(o.id) === String(userOmcId) || String(o.db_id) === String(userOmcId))) ||
            (userContact && (String(o.contact || '').trim() === userContact || String(o.credentials?.username || '').trim() === userContact))
          ) || null;

          const myOmcId = String(myOmc?.id ?? userOmcId ?? '');
          loadedOMCs = myOmc ? [myOmc] : [];

          let myROs = loadedROs.filter(ro => ro && (String(ro.omc_id ?? ro.omcId) === myOmcId));
          loadedROs = myROs;

          const validRoIds = new Set(loadedROs.map(r => String(r.id)));
          loadedROs.forEach(r => {
            if (r.db_id) validRoIds.add(String(r.db_id));
            if (r.name) validRoIds.add(String(r.name).toLowerCase());
          });

          let myMachines = loadedMachines.filter(m => {
            if (!m) return false;
            const mRo = String(m.ro_id ?? m.roId ?? '');
            const mRoName = String(m.roName || m.ro_name || '').toLowerCase();
            return validRoIds.has(mRo) || validRoIds.has(mRoName);
          });

          loadedMachines = myMachines;
          if (myOmcId) {
            initialClient = myOmcId;
            setSelectedClient(myOmcId);
          }
        } else if (isRoUser) {
          const userRoId = user?.roId ?? user?.ro_id;
          if (userRoId != null && String(userRoId).trim() !== '') {
            loadedROs = loadedROs.filter(ro => String(ro.id) === String(userRoId) || String(ro.db_id) === String(userRoId));
            initialRo = String(loadedROs[0]?.id ?? userRoId);
            setSelectedRo(initialRo);
          }
          const validRoKeys = new Set();
          loadedROs.forEach(r => {
            if (r.id != null) validRoKeys.add(String(r.id));
            if (r.db_id != null) validRoKeys.add(String(r.db_id));
          });
          if (userRoId != null && String(userRoId).trim() !== '') {
            validRoKeys.add(String(userRoId));
          }
          loadedMachines = loadedMachines.filter(m => validRoKeys.has(String(m.ro_id ?? m.roId ?? '')));

          const roParentOmcId = loadedROs[0]?.omc_id ?? loadedROs[0]?.omcId ?? user?.omcId ?? user?.omc_id;
          if (roParentOmcId != null && String(roParentOmcId).trim() !== '') {
            initialClient = String(roParentOmcId);
            setSelectedClient(initialClient);
          }
        }

        loadedMachines = loadedMachines.map(m => {
          const rawTempVal = m.live_temp ?? m.liveTemp;
          const parsedTemp = rawTempVal !== undefined && rawTempVal !== null && String(rawTempVal).trim() !== ''
            ? Number(String(rawTempVal).replace(/[^0-9.-]/g, ''))
            : NaN;
          const cleanTemp = Number.isFinite(parsedTemp) ? parsedTemp : null;

          const rawHumVal = m.live_humidity ?? m.liveHumidity;
          const parsedHum = rawHumVal !== undefined && rawHumVal !== null && String(rawHumVal).trim() !== ''
            ? Number(String(rawHumVal).replace(/[^0-9.-]/g, ''))
            : NaN;
          const cleanHumidity = Number.isFinite(parsedHum) ? parsedHum : null;

          const rawWaterVal = m.live_water ?? m.liveWater;
          const rawWaterStr = rawWaterVal !== undefined && rawWaterVal !== null ? String(rawWaterVal).replace('%', '').trim().toLowerCase() : '';
          const waterVal = !rawWaterStr ? null : (isWaterAlert(rawWaterVal) ? 'Low' : 'Normal');

          const rawOdourVal = m.live_odour ?? m.liveOdour;
          const odourVal = rawOdourVal !== undefined && rawOdourVal !== null && String(rawOdourVal).trim() !== '' ? String(rawOdourVal).trim() : null;

          const rawSmokeVal = m.live_smoke ?? m.liveSmoke;
          const parsedSmoke = rawSmokeVal !== undefined && rawSmokeVal !== null && String(rawSmokeVal).trim() !== ''
            ? Number(String(rawSmokeVal).replace(/[^0-9.-]/g, ''))
            : NaN;
          const cleanSmoke = Number.isFinite(parsedSmoke) ? parsedSmoke : null;

          return {
            ...m,
            live_temp: cleanTemp,
            liveTemp: cleanTemp !== null ? `${cleanTemp}°C` : '—',
            live_humidity: cleanHumidity,
            liveHumidity: cleanHumidity !== null ? `${cleanHumidity}%` : '—',
            live_water: waterVal,
            liveWater: waterVal ?? '—',
            live_odour: odourVal,
            liveOdour: odourVal ?? '—',
            live_smoke: cleanSmoke,
            liveSmoke: cleanSmoke !== null ? `${cleanSmoke} PPM` : '—'
          };
        });

        setOmcs(loadedOMCs);
        setRos(loadedROs);
        setMachines(loadedMachines);

        // Auto-fetch analytics on page load - graphs display immediately
        await fetchAnalytics('All', '', '', loadedMachines, initialRo, initialClient);
        lastFetchedParamsRef.current = {
          ...lastFetchedParamsRef.current,
          machine: 'All',
          from: '',
          to: '',
          ro: initialRo,
          omc: initialClient
        };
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
    // 1. Instantly apply Global Interval across all 6 charts in-memory (0ms)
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

    const currentParams = {
      machine: selectedMachine,
      from: fDate,
      to: tDate,
      ro: selectedRo,
      omc: selectedClient,
      fy: financialYear,
      filterType: filterType
    };

    const hasServerFilterChanged =
      lastFetchedParamsRef.current.machine !== currentParams.machine ||
      lastFetchedParamsRef.current.from !== currentParams.from ||
      lastFetchedParamsRef.current.to !== currentParams.to ||
      lastFetchedParamsRef.current.ro !== currentParams.ro ||
      lastFetchedParamsRef.current.omc !== currentParams.omc ||
      lastFetchedParamsRef.current.fy !== currentParams.fy ||
      lastFetchedParamsRef.current.filterType !== currentParams.filterType;

    // Only make network requests to cloud DB if server-side filters (dates, machine, RO, FY) actually changed
    if (hasServerFilterChanged) {
      try {
        await fetchAnalytics(selectedMachine, fDate, tDate, machines, selectedRo, selectedClient);
        lastFetchedParamsRef.current = currentParams;
      } catch (err) {
        console.error('Failed to fetch filtered analytics:', err);
      }
    }

    setFilterApplied(true);
    setIsApplying(false);
  };

  const filteredMachinesForDropdown = useMemo(() => {
    return machines.filter(m => {
      if (isRoUser) {
        const myRoId = String(user?.roId ?? user?.ro_id ?? currentRo?.id ?? '');
        if (!myRoId || myRoId === 'All') return false;
        return String(m.ro_id ?? m.roId ?? '') === myRoId || String(m.ro_id ?? m.roId ?? '') === String(currentRo?.db_id ?? '');
      }
      if (selectedRo !== 'All') {
        return String(m.ro_id ?? m.roId ?? '') === String(selectedRo);
      }
      if (isOmcAdmin) {
        return true;
      }
      const clientFilter = selectedClient;
      if (clientFilter !== 'All') {
        const roIdsForOmc = ros
          .filter(ro => String(ro.omc_id ?? ro.omcId ?? '') === String(clientFilter))
          .map(ro => String(ro.id));
        return roIdsForOmc.includes(String(m.ro_id ?? m.roId ?? ''));
      }
      return true;
    });
  }, [machines, selectedRo, isOmcAdmin, isRoUser, selectedClient, ros, user?.roId, user?.ro_id, currentRo?.id, currentRo?.db_id]);

  useEffect(() => {
    if (!isOmcAdmin && !isRoUser && selectedRo !== 'All' && omcRos.length > 0) {
      const validRo = omcRos.some(r => String(r.id) === String(selectedRo) || String(r.db_id) === String(selectedRo));
      if (!validRo) setSelectedRo('All');
    }
  }, [isOmcAdmin, isRoUser, selectedRo, omcRos]);

  useEffect(() => {
    if (selectedMachine !== 'All' && machines.length > 0) {
      const stillValid = filteredMachinesForDropdown.some(
        m => String(m.name) === String(selectedMachine) || String(m.id) === String(selectedMachine) || String(m.db_id) === String(selectedMachine)
      );
      if (!stillValid) setSelectedMachine('All');
    }
  }, [selectedMachine, filteredMachinesForDropdown, machines.length]);

  const isMachineInactive = useCallback((m) => {
    if (!m) return false;
    const statusStr = String(m.status || '').toLowerCase();
    const matchedRo = ros.find(r => String(r.id) === String(m.ro_id || m.roId) || (m.roName && r.name === m.roName));
    const roInactive = (matchedRo && String(matchedRo.status || '').toLowerCase() === 'inactive') || String(m.ro_status || '').toLowerCase() === 'inactive';
    const parentOmcId = matchedRo?.omc_id ?? matchedRo?.omcId;
    const matchedOmc = parentOmcId != null ? omcs.find(o => String(o.id) === String(parentOmcId) || String(o.db_id) === String(parentOmcId)) : null;
    const omcInactive = (matchedOmc && String(matchedOmc.status || '').toLowerCase() === 'inactive') || String(m.omc_status || '').toLowerCase() === 'inactive';
    return statusStr === 'inactive' || statusStr === 'offline' || roInactive || omcInactive;
  }, [ros, omcs]);

  const baseLiveValues = useMemo(() => {
    let relevant = filteredMachinesForDropdown;
    if (selectedMachine && selectedMachine !== 'All') {
      const match = filteredMachinesForDropdown.find(m => String(m.name) === String(selectedMachine) || String(m.id) === String(selectedMachine) || String(m.db_id) === String(selectedMachine));
      relevant = match ? [match] : [];
    }
    const activeRelevant = relevant.filter(m => !isMachineInactive(m));
    if (activeRelevant.length === 0) {
      return { temp: null, hum: null, odour: null, nh3: null, h2s: null, smoke: null, water: null, waterAlerts: 0, visits: 0 };
    }

    const activeNamesSet = new Set(activeRelevant.map(m => String(m.name || m.id || '').toLowerCase()));
    const matchingLiveReadings = (liveReadings || []).filter(r =>
      activeNamesSet.has(String(r.machineId || '').toLowerCase())
    );
    const latestLive = matchingLiveReadings.length > 0 ? matchingLiveReadings[0] : null;
    const avgOfMachines = (getter) => {
      const vals = activeRelevant.map(getter).filter(v => v !== null && Number.isFinite(v));
      if (vals.length === 0) return null;
      return Math.round(vals.reduce((a, b) => a + b, 0) / vals.length);
    };

    const temp = toNumOrNull(latestLive?.temp) ?? avgOfMachines(m => toNumOrNull(m.live_temp ?? m.liveTemp));
    const hum = toNumOrNull(latestLive?.humidity) ?? avgOfMachines(m => toNumOrNull(m.live_humidity ?? m.liveHumidity));
    const odour = toNumOrNull(latestLive?.vocGas) ?? avgOfMachines(m => toNumOrNull(m.live_odour ?? m.liveOdour));
    const nh3 = toNumOrNull(latestLive?.nh3) ?? avgOfMachines(m => toNumOrNull(m.live_nh3 ?? m.liveNh3));
    const h2s = toNumOrNull(latestLive?.h2s) ?? avgOfMachines(m => toNumOrNull(m.live_h2s ?? m.liveH2s));
    const smoke = toNumOrNull(latestLive?.smoke) ?? avgOfMachines(m => toNumOrNull(m.live_smoke ?? m.liveSmoke));

    const getWaterLevel = (w) => {
      if (w === undefined || w === null || String(w).trim() === '') return null;
      const cleanW = String(w).replace('%', '').trim().toLowerCase();
      if (cleanW === 'low' || cleanW === 'empty' || cleanW === '0') return 15;
      if (cleanW === 'normal' || cleanW === 'ok' || cleanW === 'full' || cleanW === 'high' || cleanW === '1') return 85;
      const num = parseFloat(cleanW);
      return Number.isFinite(num) ? num : null;
    };
    const latestWater = latestLive ? getWaterLevel(latestLive.water ?? latestLive.liveWater) : null;
    const waterLevel = latestWater !== null ? latestWater : avgOfMachines(m => getWaterLevel(m.live_water ?? m.liveWater));
    const waterAlerts = latestLive
      ? (isWaterAlert(latestLive.water ?? latestLive.liveWater) ? 1 : 0)
      : activeRelevant.filter(m => isWaterAlert(m.live_water ?? m.liveWater)).length;
    const visits = activeRelevant.reduce((sum, m) => sum + (Number(m.visits) || Number(m.usage) || 0), 0);

    return { temp, hum, odour, nh3, h2s, smoke, water: waterLevel, waterAlerts, visits };
  }, [filteredMachinesForDropdown, selectedMachine, machines, isMachineInactive, liveReadings]);

  const targetMachinesList = useMemo(() => {
    return (selectedMachine && selectedMachine !== 'All')
      ? filteredMachinesForDropdown.filter(m => String(m.name) === String(selectedMachine) || String(m.id) === String(selectedMachine) || String(m.db_id) === String(selectedMachine))
      : filteredMachinesForDropdown;
  }, [selectedMachine, filteredMachinesForDropdown]);

  const allTargetsInactive = useMemo(() => {
    return targetMachinesList.length > 0 && targetMachinesList.every(isMachineInactive);
  }, [targetMachinesList, isMachineInactive]);

  const inactiveNamesSet = useMemo(() => {
    return new Set(
      machines.filter(isMachineInactive).map(m => String(m.name || m.id || '').toLowerCase())
    );
  }, [machines, isMachineInactive]);

  const allowedDropdownSet = useMemo(() => {
    return new Set(
      filteredMachinesForDropdown.map(m => String(m.name || m.id || '').toLowerCase())
    );
  }, [filteredMachinesForDropdown]);

  allowedSocketScopeRef.current = {
    selectedMachine,
    allowedNames: allowedDropdownSet,
    hasLoadedMachines: machines.length > 0,
    isOmcAdmin,
    isRoUser,
    omcId: assignedOmc?.id || userOmcId || null,
    roId: user?.roId || user?.ro_id || currentRo?.id || null
  };

  const filterStreamByMachineAndStatus = useCallback((items) => {
    let list = Array.isArray(items) ? items : [];
    if (filteredMachinesForDropdown.length === 0) {
      return [];
    }
    if (selectedMachine && selectedMachine !== 'All') {
      const target = String(selectedMachine).toLowerCase();
      if (!allowedDropdownSet.has(target)) return [];
      list = list.filter(r => String(r.machineId || '').toLowerCase() === target);
    } else {
      list = list.filter(r => allowedDropdownSet.has(String(r.machineId || '').toLowerCase()));
    }
    const today = new Date();
    const todayStart = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    return list.filter(r => {
      const normId = String(r.machineId || '').toLowerCase();
      if (!inactiveNamesSet.has(normId)) return true;
      const d = new Date(r.timestamp);
      return !isNaN(d.getTime()) && d < todayStart;
    });
  }, [selectedMachine, filteredMachinesForDropdown, allowedDropdownSet, inactiveNamesSet]);

  const relevantReadings = useMemo(() => filterStreamByMachineAndStatus(liveReadings), [filterStreamByMachineAndStatus, liveReadings]);
  const relevantFootfalls = useMemo(() => filterStreamByMachineAndStatus(liveFootfalls), [filterStreamByMachineAndStatus, liveFootfalls]);

  const getTimeframeSubtitle = (timeframe, metricLabel) => {
    if (timeframe === '1H') return `Last 1 Hour (${metricLabel})`;
    if (timeframe === 'Today') return `Today's Telemetry Stream (${metricLabel})`;
    if (timeframe === 'Yesterday') return `Yesterday's Telemetry (${metricLabel})`;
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

    const isTodayHistoryLabel = (lbl) => {
      const s = String(lbl || '').trim();
      return s === todayStrShort || s === todayStr || s.startsWith(todayYmd);
    };
    const scopedHistory = (Array.isArray(rawHistory) ? rawHistory : []).filter(row => {
      if (!row) return false;
      const rowYmd = row.dateYmd ? String(row.dateYmd).slice(0, 10) : '';
      if (rowYmd && rowYmd > todayYmd) return false;
      if (allTargetsInactive && (rowYmd === todayYmd || isTodayHistoryLabel(row.date))) return false;
      return true;
    });

    // Dedicated Handler for Daily User Footfall
    if (metricType === 'usage') {
      // Map scopedHistory both by dateYmd (YYYY-MM-DD) and DD Mon display label
      const historyLookup = {};
      const historyByYmd = {};
      scopedHistory.forEach(row => {
        const v = Number(row.value ?? row.total_visits ?? row.users);
        const cleanV = !isNaN(v) ? v : 0;
        if (row.date) historyLookup[row.date] = cleanV;
        if (row.dateYmd) historyByYmd[String(row.dateYmd).slice(0, 10)] = cleanV;
      });

    const hasAnyDateYmd = Object.keys(historyByYmd).length > 0;
      const rawYestTotal = Number(hasAnyDateYmd ? (historyByYmd[yesterdayYmd] ?? 0) : (historyLookup[yesterdayStrShort] ?? 0));
      const rawTodayTotal = Number(hasAnyDateYmd ? (historyByYmd[todayYmd] ?? 0) : (historyLookup[todayStrShort] ?? 0));

      const yestEvents = (relevantFootfalls || []).filter(f => {
        const d = new Date(f.timestamp);
        return !isNaN(d.getTime()) && fmtYmd(d) === yesterdayYmd;
      });
      const todayEvents = (relevantFootfalls || []).filter(f => {
        const d = new Date(f.timestamp);
        return !isNaN(d.getTime()) && fmtYmd(d) === todayYmd;
      });

      const totalYestVisits = Math.max(rawYestTotal, yestEvents.length);
      const totalTodayVisits = allTargetsInactive ? 0 : Math.max(rawTodayTotal, todayEvents.length);

      // 1. Hourly View (Last 1 Hour: 12 intervals of 5 minutes)
      if (timeframe === '1H') {
        if (allTargetsInactive || relevantFootfalls.length === 0) {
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
            return !isNaN(d.getTime()) && d >= startWindow && d <= endWindow;
          }).length;
          points.push({ date: timeLabel, time: timeLabel, value: usersInWindow, users: usersInWindow });
        }
        return points.every(p => p.value === 0) ? [] : points;
      }

      // 2. Today View (Hour by hour strictly for today)
      if (timeframe === 'Today') {
        const eventsToUse = todayEvents;
        const visitsToUse = totalTodayVisits;
        if (allTargetsInactive || (eventsToUse.length === 0 && visitsToUse === 0)) {
          return [];
        }
        const hourly = [];
        const curH = now.getHours();
        const eventHours = eventsToUse.map(f => new Date(f.timestamp).getHours()).filter(Number.isFinite);
        const startH = eventHours.length > 0 ? Math.min(6, ...eventHours) : 6;
        const endH = eventHours.length > 0 ? Math.max(curH, 20, ...eventHours) : Math.max(curH, 20);
        for (let h = startH; h <= endH; h++) {
          const ampm = h >= 12 ? 'PM' : 'AM';
          const dh = h % 12 === 0 ? 12 : h % 12;
          const label = `${String(dh).padStart(2, '0')}:00 ${ampm}`;
          const countInHour = eventsToUse.filter(f => {
            const d = new Date(f.timestamp);
            return d.getHours() === h;
          }).length;
          hourly.push({ date: label, time: label, value: countInHour, users: countInHour });
        }

        const todaySum = hourly.reduce((sum, item) => sum + item.value, 0);
        if (visitsToUse > 0 && todaySum === 0) {
          const count = hourly.length || 1;
          const perSlot = Math.floor(visitsToUse / count);
          const rem = visitsToUse % count;
          hourly.forEach((item, idx) => {
            item.value = perSlot + (idx === count - 1 ? rem : 0);
            item.users = item.value;
          });
        }
        return hourly;
      }

      // 3. Yesterday View (Hourly slots strictly for yesterday)
      if (timeframe === 'Yesterday') {
        const eventsToUse = yestEvents;
        const visitsToUse = totalYestVisits;
        if (eventsToUse.length === 0 && visitsToUse === 0) {
          return [];
        }
        const eventHours = eventsToUse.map(f => new Date(f.timestamp).getHours()).filter(Number.isFinite);
        const minEvenH = eventHours.length > 0 ? Math.min(...eventHours.map(h => h - (h % 2))) : 8;
        const maxEvenH = eventHours.length > 0 ? Math.max(...eventHours.map(h => h - (h % 2))) : 20;
        const startH = Math.min(8, minEvenH);
        const endH = Math.max(20, maxEvenH);
        const hourly = [];
        for (let h = startH; h <= endH; h += 2) {
          const ampm = h >= 12 ? 'PM' : 'AM';
          const dh = h % 12 === 0 ? 12 : h % 12;
          const label = `${yesterdayStrShort} ${String(dh).padStart(2, '0')}:00 ${ampm}`;
          const countInSlot = eventsToUse.filter(f => {
            const d = new Date(f.timestamp);
            return d.getHours() === h || d.getHours() === h + 1;
          }).length;
          hourly.push({ date: label, time: label, value: countInSlot, users: countInSlot });
        }

        const currentSum = hourly.reduce((sum, item) => sum + item.value, 0);
        if (visitsToUse > 0 && currentSum === 0) {
          const ratios = [0.07, 0.17, 0.24, 0.28, 0.14, 0.07, 0.03];
          let distributed = ratios.map(r => Math.round(visitsToUse * r));
          const diff = visitsToUse - distributed.reduce((a, b) => a + b, 0);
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

      // 5. 30D View (Last 30 Days strictly)
      if (timeframe === '30D' || timeframe === 'Monthly') {
        if (scopedHistory.length === 0) return [];
        const days30 = [];
        for (let i = 29; i >= (allTargetsInactive ? 1 : 0); i--) {
          const dt = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
          const ymd = fmtYmd(dt);
          const dateKey = fmtShort(dt);
          const count = historyByYmd[ymd] ?? 0;
          days30.push({ date: dateKey, dateYmd: ymd, value: count, users: count });
        }
        if (days30.every(d => d.value === 0)) return [];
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

      // Default: Last 7 Days Daily User Footfall strictly (for 'Weekly' / 7D)
      if (scopedHistory.length === 0) return [];
      const sevenDays = [];
      for (let i = 6; i >= (allTargetsInactive ? 1 : 0); i--) {
        const dt = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
        const ymd = fmtYmd(dt);
        const dateKey = fmtShort(dt);
        const count = historyByYmd[ymd] ?? 0;
        sevenDays.push({ date: dateKey, dateYmd: ymd, value: count, users: count });
      }
      if (sevenDays.every(d => d.value === 0)) return [];
      return sevenDays;
    }

    // 1. Hourly View (Last 1 hour of live packets)
    if (timeframe === '1H') {
      if (allTargetsInactive || !Array.isArray(relevantReadings) || relevantReadings.length === 0) {
        return [];
      }
      const oneHourAgo = now.getTime() - 60 * 60 * 1000;
      const recent = relevantReadings
        .filter(r => {
          const d = new Date(r.timestamp);
          return !isNaN(d.getTime()) && d.getTime() >= oneHourAgo && d.getTime() <= now.getTime();
        })
        .slice(0, 120)
        .reverse();
      if (recent.length === 0) return [];
      return recent.map(r => formatTelemetryPoint(r, metricType, 'time'));
    }

    // 2. Today View (All readings strictly belonging to today)
    if (timeframe === 'Today') {
      if (allTargetsInactive || !Array.isArray(relevantReadings) || relevantReadings.length === 0) {
        return [];
      }
      const todayItems = relevantReadings
        .filter(r => {
          const d = new Date(r.timestamp);
          return !isNaN(d.getTime()) && fmtYmd(d) === todayYmd;
        })
        .reverse();
      if (todayItems.length === 0) return [];
      const sampled = sampleData(todayItems, 250);
      return sampled.map(r => formatTelemetryPoint(r, metricType, 'time'));
    }

    // 3. Yesterday View (All readings strictly belonging to yesterday)
    if (timeframe === 'Yesterday') {
      if (!Array.isArray(relevantReadings) || relevantReadings.length === 0) {
        return [];
      }
      const yesterdayItems = relevantReadings
        .filter(r => {
          const d = new Date(r.timestamp);
          return !isNaN(d.getTime()) && fmtYmd(d) === yesterdayYmd;
        })
        .reverse();
      if (yesterdayItems.length === 0) return [];
      const sampled = sampleData(yesterdayItems, 250);
      return sampled.map(r => formatTelemetryPoint(r, metricType, 'full'));
    }

    // 4. 2D / All View (Real telemetry timeline strictly within Yesterday + Today)
    if (timeframe === '2D') {
      if (!Array.isArray(relevantReadings) || relevantReadings.length === 0) {
        return [];
      }
      const twoDayItems = relevantReadings
        .filter(r => {
          const d = new Date(r.timestamp);
          if (isNaN(d.getTime())) return false;
          const ymd = fmtYmd(d);
          if (ymd === yesterdayYmd) return true;
          return !allTargetsInactive && ymd === todayYmd;
        })
        .reverse();
      if (twoDayItems.length === 0) return [];
      const sampled = sampleData(twoDayItems, 300);
      return sampled.map(r => formatTelemetryPoint(r, metricType, 'full'));
    }

    // 5. Weekly View (Last 7 Days strictly from real DB history, capped to today)
    const hasAnySensorPoint = (items) => items.some(item => {
      if (metricType === 'odour') {
        return toNumOrNull(item.odour ?? item.value) !== null || toNumOrNull(item.nh3) !== null || toNumOrNull(item.h2s) !== null;
      }
      return toNumOrNull(item.value) !== null;
    });

    if (timeframe === 'Weekly') {
      if (scopedHistory.length === 0) return [];
      const slice = scopedHistory.filter(r => {
        if (!r.dateYmd) return false;
        const ymd = String(r.dateYmd).slice(0, 10);
        return ymd >= past6Ymd && ymd <= todayYmd;
      });
      if (slice.length === 0 || !hasAnySensorPoint(slice)) return [];
      if (metricType === 'odour') {
        return slice.map((item) => {
          const val = toNumOrNull(item.odour ?? item.value);
          return { ...item, value: val, odour: val, nh3: toNumOrNull(item.nh3), h2s: toNumOrNull(item.h2s) };
        });
      }
      return slice;
    }

    // 6. Monthly View (Last 30 Days strictly from real DB history, capped to today)
    if (timeframe === 'Monthly') {
      if (scopedHistory.length === 0) return [];
      const slice = scopedHistory.filter(r => {
        if (!r.dateYmd) return false;
        const ymd = String(r.dateYmd).slice(0, 10);
        return ymd >= past29Ymd && ymd <= todayYmd;
      });
      if (slice.length === 0 || !hasAnySensorPoint(slice)) return [];
      if (metricType === 'odour') {
        return slice.map((item) => {
          const val = toNumOrNull(item.odour ?? item.value);
          return { ...item, value: val, odour: val, nh3: toNumOrNull(item.nh3), h2s: toNumOrNull(item.h2s) };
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
        if (!buckets[mKey]) buckets[mKey] = { count: 0, val: 0, nh3Count: 0, nh3: 0, h2sCount: 0, h2s: 0 };
        const vNum = toNumOrNull(item.odour ?? item.value);
        if (vNum !== null) {
          buckets[mKey].count += 1;
          buckets[mKey].val += vNum;
        }
        const nh3Num = toNumOrNull(item.nh3);
        if (nh3Num !== null) {
          buckets[mKey].nh3Count += 1;
          buckets[mKey].nh3 += nh3Num;
        }
        const h2sNum = toNumOrNull(item.h2s);
        if (h2sNum !== null) {
          buckets[mKey].h2sCount += 1;
          buckets[mKey].h2s += h2sNum;
        }
      });
      return fyMonths
        .filter((m) => buckets[m] && buckets[m].count > 0)
        .map((m) => {
          const b = buckets[m];
          const val = Math.round((b.val / b.count) * 10) / 10;
          if (metricType === 'odour') {
            return {
              date: m,
              value: val,
              odour: val,
              nh3: b.nh3Count > 0 ? Math.round(b.nh3 / b.nh3Count) : null,
              h2s: b.h2sCount > 0 ? Math.round(b.h2s / b.h2sCount) : null
            };
          }
          return { date: m, value: val };
        });
    }

      if (metricType === 'odour') {
        return scopedHistory.map((item) => {
          const val = toNumOrNull(item.odour ?? item.value);
          return { ...item, value: val, odour: val, nh3: toNumOrNull(item.nh3), h2s: toNumOrNull(item.h2s) };
        });
      }
      return scopedHistory;
  };

  const activeThresholdMachine = selectedMachine !== 'All'
    ? machines.find(m => m.name === selectedMachine || String(m.id) === String(selectedMachine))
    : (targetMachinesList.length === 1 ? targetMachinesList[0] : null);
  const tempLowLimit = toNumOrNull(activeThresholdMachine?.temp_limit_low ?? activeThresholdMachine?.tempLimitLow) ?? 20;
  const tempDangerLimit = toNumOrNull(activeThresholdMachine?.temp_limit_danger ?? activeThresholdMachine?.tempLimitDanger) ?? 41;
  const humLowLimit = toNumOrNull(activeThresholdMachine?.humidity_limit_low ?? activeThresholdMachine?.humidityLimitLow) ?? 35;
  const humDangerLimit = toNumOrNull(activeThresholdMachine?.humidity_limit_danger ?? activeThresholdMachine?.humidityLimitDanger) ?? 76;
  const odourDangerLimit = toNumOrNull(activeThresholdMachine?.odour_limit_danger ?? activeThresholdMachine?.odourLimitDanger) ?? 71;
  const smokeWarnLimit = toNumOrNull(activeThresholdMachine?.smoke_limit_low ?? activeThresholdMachine?.smokeLimitLow) ?? 100;
  const smokeDangerLimit = toNumOrNull(activeThresholdMachine?.smoke_limit_danger ?? activeThresholdMachine?.smokeLimitDanger) ?? 300;

  const displayedTempData = useMemo(() => getTimeframeData('temp', chartTimeframes.temp, tempData, baseLiveValues.temp), [chartTimeframes.temp, tempData, baseLiveValues.temp, relevantReadings, allTargetsInactive]);
  const displayedHumidityData = useMemo(() => getTimeframeData('humidity', chartTimeframes.humidity, humidityData, baseLiveValues.hum), [chartTimeframes.humidity, humidityData, baseLiveValues.hum, relevantReadings, allTargetsInactive]);
  const displayedOdourData = useMemo(() => getTimeframeData('odour', chartTimeframes.odour, odourData, baseLiveValues.odour), [chartTimeframes.odour, odourData, baseLiveValues.odour, relevantReadings, allTargetsInactive]);
  const displayedSmokeData = useMemo(() => getTimeframeData('smoke', chartTimeframes.smoke, smokeData, baseLiveValues.smoke ?? 0), [chartTimeframes.smoke, smokeData, baseLiveValues.smoke, relevantReadings, allTargetsInactive]);
  const displayedWaterData = useMemo(() => getTimeframeData('water', chartTimeframes.water, waterData, baseLiveValues.water), [chartTimeframes.water, waterData, baseLiveValues.water, relevantReadings, allTargetsInactive]);
  const displayedUsageData = useMemo(() => getTimeframeData('usage', chartTimeframes.usage, usageData, baseLiveValues.visits), [chartTimeframes.usage, usageData, baseLiveValues.visits, relevantFootfalls, allTargetsInactive]);

  // Stats for Share Market Header Strips
  const tempStats = useMemo(() => calcStats(displayedTempData, 'value'), [displayedTempData]);
  const humStats = useMemo(() => calcStats(displayedHumidityData, 'value'), [displayedHumidityData]);
  const odourStats = useMemo(() => calcStats(displayedOdourData, 'value'), [displayedOdourData]);
  const nh3Stats = useMemo(() => calcStats(displayedOdourData, 'nh3'), [displayedOdourData]);
  const h2sStats = useMemo(() => calcStats(displayedOdourData, 'h2s'), [displayedOdourData]);
  const smokeStats = useMemo(() => calcStats(displayedSmokeData, 'value'), [displayedSmokeData]);
  const waterStats = useMemo(() => calcStats(displayedWaterData, 'value'), [displayedWaterData]);
  const usageStats = useMemo(() => calcStats(displayedUsageData, 'value'), [displayedUsageData]);
  const displayedUsageTotal = useMemo(() => (displayedUsageData || []).reduce((a, b) => a + (Number(b.value) || 0), 0), [displayedUsageData]);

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
          benchmark: `Normal: ${tempLowLimit}-${tempDangerLimit}°C`,
          referenceLines: [
            { y: tempDangerLimit, stroke: '#f59e0b', label: `Alert Limit (${tempDangerLimit}°C)` },
            { y: tempLowLimit, stroke: '#10b981', label: `Min Baseline (${tempLowLimit}°C)` }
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
          benchmark: `Range: ${humLowLimit}-${humDangerLimit}%`,
          referenceLines: [
            { y: humDangerLimit, stroke: '#0284c7', label: `Upper Limit (${humDangerLimit}%)` },
            { y: humLowLimit, stroke: '#0284c7', label: `Lower Limit (${humLowLimit}%)` }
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
          benchmark: `Threshold: ${odourDangerLimit} PPM`,
          referenceLines: [
            { y: odourDangerLimit, stroke: '#ef4444', label: `Alert Threshold (${odourDangerLimit} PPM)` }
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
          valueFormatter: (v) => (v == null ? '—' : (isWaterAlert(v) ? 'Low' : 'High')),
          currentDisplay: waterStats.current == null ? '—' : (isWaterAlert(waterStats.current) ? 'Low' : 'High'),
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
              scale: 3,
              backgroundColor: '#ffffff',
              useCORS: true,
              logging: false,
              onclone: (clonedDoc) => {
                const root = clonedDoc.documentElement;
                root.style.setProperty('--surface-bg', '#ffffff');
                root.style.setProperty('--card-bg', '#f8fafc');
                root.style.setProperty('--text-primary', '#0f172a');
                root.style.setProperty('--text-secondary', '#475569');
                root.style.setProperty('--border-color', '#cbd5e1');
                root.style.setProperty('--border-light', '#e2e8f0');

                const clonedCard = clonedDoc.getElementById(id);
                if (clonedCard) {
                  clonedCard.style.background = '#ffffff';
                  clonedCard.style.boxShadow = 'none';
                  clonedCard.style.border = '1px solid #cbd5e1';
                  clonedCard.querySelectorAll('[data-pdf-hide="true"], .recharts-brush').forEach((node) => {
                    node.style.display = 'none';
                  });
                }
              }
            });
            chartImages.push({
              src: canvas.toDataURL('image/png'),
              width: canvas.width,
              height: canvas.height
            });
          } catch (e) {
            console.warn(`Could not capture chart ${id}:`, e);
          }
        }
      }

      const activeMachineName = selectedMachine !== 'All'
        ? (machines.find(m => m.name === selectedMachine || String(m.id) === String(selectedMachine))?.name || selectedMachine)
        : 'All Machines';

      const activeOmcName = (() => {
        if ((isOmcAdmin || isRoUser) && assignedOmc) {
          return assignedOmc.name?.toUpperCase() || 'OMC';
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

      const intervalLabelMap = {
        Yesterday: 'Yesterday Only',
        Today: 'Today Only',
        '1H': 'Last 1 Hour',
        Weekly: 'Weekly (7D)',
        Monthly: 'Monthly (30D)',
        FY: 'Financial Year (FY)'
      };
      const periodBase = filterType === 'Financial Year' ? financialYear : `${fromDate || 'Start'} to ${toDate || 'End'}`;
      const intervalValues = Object.values(chartTimeframes);
      const unifiedInterval = intervalValues.every(v => v === intervalValues[0])
        ? (intervalLabelMap[intervalValues[0]] || intervalValues[0])
        : (intervalLabelMap[selectedTimeframe] || 'Custom');

      exportToPDF(
        'Telemetry Analytics & Trends Report',
        [],
        [],
        {
          hideTable: true,
          clientName: activeOmcName,
          roName: selectedRo !== 'All' ? (omcRos.find(r => String(r.id) === String(selectedRo))?.name || 'Selected RO') : 'All ROs',
          machineName: activeMachineName,
          dateRange: `${periodBase} (${unifiedInterval})`,
          generatedBy: getGeneratedByLabel(user),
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
          if ((isOmcAdmin || isRoUser) && assignedOmc) return assignedOmc.name?.toUpperCase() || 'OMC';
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
                value={assignedOmc?.name ? assignedOmc.name.toUpperCase() : 'OMC'}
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
                setSelectedTimeframe(e.target.value);
              }}
              style={{ width: '100%', padding: '0.65rem 0.85rem', borderRadius: '6px', border: '1px solid var(--border-color)', background: 'var(--surface-bg)', color: 'var(--text-primary)', fontWeight: '600', fontSize: '0.88rem' }}
            >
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
              {selectedMachine !== 'All' ? selectedMachine : (filteredMachinesForDropdown[0]?.name || 'No Machine')}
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
              {baseLiveValues.temp == null ? '—' : `${baseLiveValues.temp}°C`}
            </div>
            <div style={{ fontSize: '0.7rem', color: baseLiveValues.temp != null && (baseLiveValues.temp >= tempDangerLimit || baseLiveValues.temp <= tempLowLimit) ? '#ef4444' : '#059669', fontWeight: '700' }}>
              {baseLiveValues.temp == null ? 'No reading' : (baseLiveValues.temp >= tempDangerLimit ? `⚠️ High (>=${tempDangerLimit}°C)` : (baseLiveValues.temp <= tempLowLimit ? `⚠️ Low (<=${tempLowLimit}°C)` : `🟢 Normal (${tempLowLimit}-${tempDangerLimit}°C)`))}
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
              {baseLiveValues.hum == null ? '—' : `${baseLiveValues.hum}%`}
            </div>
            <div style={{ fontSize: '0.7rem', color: '#0284c7', fontWeight: '700' }}>
              {baseLiveValues.hum == null ? 'No reading' : `Range (${humLowLimit}-${humDangerLimit}%)`}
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
              {baseLiveValues.odour == null ? '—' : <>{baseLiveValues.odour} <span style={{ fontSize: '0.75rem', fontWeight: '600' }}>PPM</span></>}
            </div>
            <div style={{ fontSize: '0.7rem', color: '#64748b', fontWeight: '600' }}>
              NH3: <b>{baseLiveValues.nh3 ?? '—'}</b> • H2S: <b>{baseLiveValues.h2s ?? '—'}</b>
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
            <div style={{ fontSize: '1.15rem', fontWeight: '800', color: baseLiveValues.water == null ? 'var(--text-secondary)' : (isWaterAlert(baseLiveValues.water) ? '#ef4444' : '#3b82f6') }}>
              {baseLiveValues.water == null ? '—' : (isWaterAlert(baseLiveValues.water) ? 'Low' : 'High')}
            </div>
            <div style={{ fontSize: '0.7rem', color: baseLiveValues.water == null ? 'var(--text-secondary)' : (isWaterAlert(baseLiveValues.water) ? '#ef4444' : '#10b981'), fontWeight: '700' }}>
              {baseLiveValues.water == null ? 'No reading' : (isWaterAlert(baseLiveValues.water) ? '⚠️ Refill Warning' : '🟢 Reservoir High & Safe')}
            </div>
          </div>
        </div>

        {/* Live Smoke */}
        <div style={{ background: 'var(--surface-bg)', border: '1px solid var(--border-color)', borderRadius: '10px', padding: '0.85rem 1rem', display: 'flex', alignItems: 'center', gap: '0.85rem', boxShadow: '0 2px 4px rgba(0,0,0,0.02)' }}>
          <div style={{ padding: '0.6rem', borderRadius: '8px', background: (baseLiveValues.smoke != null && baseLiveValues.smoke >= smokeDangerLimit) ? 'rgba(239, 68, 68, 0.14)' : 'rgba(249, 115, 22, 0.12)', color: (baseLiveValues.smoke != null && baseLiveValues.smoke >= smokeDangerLimit) ? '#ef4444' : '#ea580c' }}>
            <Flame size={20} />
          </div>
          <div>
            <div style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', fontWeight: '600', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Live Smoke</div>
            <div style={{ fontSize: '1.15rem', fontWeight: '800', color: baseLiveValues.smoke == null ? 'var(--text-secondary)' : (baseLiveValues.smoke >= smokeDangerLimit ? '#ef4444' : (baseLiveValues.smoke >= smokeWarnLimit ? '#f59e0b' : '#10b981')) }}>
              {baseLiveValues.smoke == null ? '—' : <>{baseLiveValues.smoke} <span style={{ fontSize: '0.75rem', fontWeight: '600' }}>PPM</span></>}
            </div>
            <div style={{ fontSize: '0.7rem', color: baseLiveValues.smoke == null ? 'var(--text-secondary)' : (baseLiveValues.smoke >= smokeDangerLimit ? '#ef4444' : (baseLiveValues.smoke >= smokeWarnLimit ? '#d97706' : '#059669')), fontWeight: '700' }}>
              {baseLiveValues.smoke == null ? 'No reading' : (baseLiveValues.smoke >= smokeDangerLimit ? `🚨 Smoke Detected (>=${smokeDangerLimit})` : (baseLiveValues.smoke >= smokeWarnLimit ? `⚠️ Elevated (>=${smokeWarnLimit})` : `🟢 Clear Air (<${smokeWarnLimit} PPM)`))}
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
                    {tempStats.current == null ? '—' : `${tempStats.current}°C`}
                  </span>
                  <span style={{ 
                    fontSize: '0.72rem', 
                    fontWeight: '700', 
                    padding: '0.15rem 0.55rem', 
                    borderRadius: '12px', 
                    background: tempStats.current == null ? 'rgba(148, 163, 184, 0.14)' : (tempStats.current < tempDangerLimit && tempStats.current > tempLowLimit ? 'rgba(16, 185, 129, 0.12)' : 'rgba(239, 68, 68, 0.12)'),
                    color: tempStats.current == null ? 'var(--text-secondary)' : (tempStats.current < tempDangerLimit && tempStats.current > tempLowLimit ? '#059669' : '#dc2626')
                  }}>
                    {tempStats.current == null ? 'No Data' : (tempStats.current >= tempDangerLimit ? `⚠️ High (>=${tempDangerLimit}°C)` : (tempStats.current <= tempLowLimit ? `⚠️ Low (<=${tempLowLimit}°C)` : `🟢 Normal (${tempLowLimit}-${tempDangerLimit}°C)`))}
                  </span>
                </div>

                {/* Stock Ticker Strip */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: '0.25rem', flexWrap: 'wrap' }}>
                  <span>Min: <strong style={{ color: 'var(--text-primary)' }}>{tempStats.min == null ? '—' : `${tempStats.min}°C`}</strong></span>
                  <span>•</span>
                  <span>Max: <strong style={{ color: 'var(--text-primary)' }}>{tempStats.max == null ? '—' : `${tempStats.max}°C`}</strong></span>
                  <span>•</span>
                  <span>Avg: <strong style={{ color: 'var(--text-primary)' }}>{tempStats.avg == null ? '—' : `${tempStats.avg}°C`}</strong></span>
                  <span>•</span>
                  <span style={{ color: (tempStats.change ?? 0) >= 0 ? '#10b981' : '#ef4444', fontWeight: '700', display: 'flex', alignItems: 'center', gap: '0.15rem' }}>
                    {(tempStats.change ?? 0) >= 0 ? <TrendingUp size={12} /> : <TrendingDown size={12} />}
                    {tempStats.change == null ? '—' : `${tempStats.change >= 0 ? `+${tempStats.change}` : tempStats.change}°C (${tempStats.changePct}%)`}
                  </span>
                </div>
              </div>
            </div>

            <div data-pdf-hide="true" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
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
              <AreaChart data={displayedTempData} margin={{ top: 18, right: 16, left: 4, bottom: 4 }}>
                <defs>
                  <linearGradient id="tempGradient" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#10b981" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#10b981" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border-color)" opacity={0.5} />
                <XAxis dataKey="date" axisLine={false} tickLine={false} tick={{ fontSize: 10, fill: 'var(--text-secondary)' }} />
                <YAxis width={54} domain={['dataMin - 2', 'dataMax + 2']} unit="°C" axisLine={false} tickLine={false} tick={{ fontSize: 10.5, fill: 'var(--text-secondary)' }} />
                <RechartsTooltip content={<StockTooltip unit="°C" metricName="Temperature" benchmark={`Normal ${tempLowLimit}-${tempDangerLimit}°C`} />} />
                
                {/* Benchmark Lines */}
                <ReferenceLine y={tempDangerLimit} stroke="#f59e0b" strokeDasharray="4 4" strokeWidth={1} label={{ value: `⚠️ Alert ${tempDangerLimit}°C`, position: 'insideTopRight', fill: '#f59e0b', fontSize: 10, fontWeight: 700 }} />
                <ReferenceLine y={tempLowLimit} stroke="#10b981" strokeDasharray="4 4" strokeWidth={1} strokeOpacity={0.6} label={{ value: `🟢 Min ${tempLowLimit}°C`, position: 'insideBottomRight', fill: '#10b981', fontSize: 10, fontWeight: 600 }} />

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
                    {humStats.current == null ? '—' : `${humStats.current}%`}
                  </span>
                  <span style={{ 
                    fontSize: '0.72rem', 
                    fontWeight: '700', 
                    padding: '0.15rem 0.55rem', 
                    borderRadius: '12px', 
                    background: humStats.current == null ? 'rgba(148, 163, 184, 0.14)' : ((humStats.current > humLowLimit && humStats.current < humDangerLimit) ? 'rgba(16, 185, 129, 0.12)' : 'rgba(2, 132, 199, 0.12)'),
                    color: humStats.current == null ? 'var(--text-secondary)' : ((humStats.current > humLowLimit && humStats.current < humDangerLimit) ? '#059669' : '#0284c7')
                  }}>
                    {humStats.current == null ? 'No Data' : (humStats.current > humLowLimit && humStats.current < humDangerLimit ? `🟢 Optimal (${humLowLimit}-${humDangerLimit}%)` : `Threshold (${humLowLimit}-${humDangerLimit}%)`)}
                  </span>
                </div>

                {/* Stock Ticker Strip */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: '0.25rem', flexWrap: 'wrap' }}>
                  <span>Min: <strong style={{ color: 'var(--text-primary)' }}>{humStats.min == null ? '—' : `${humStats.min}%`}</strong></span>
                  <span>•</span>
                  <span>Max: <strong style={{ color: 'var(--text-primary)' }}>{humStats.max == null ? '—' : `${humStats.max}%`}</strong></span>
                  <span>•</span>
                  <span>Avg: <strong style={{ color: 'var(--text-primary)' }}>{humStats.avg == null ? '—' : `${humStats.avg}%`}</strong></span>
                  <span>•</span>
                  <span style={{ color: (humStats.change ?? 0) >= 0 ? '#0284c7' : '#ef4444', fontWeight: '700', display: 'flex', alignItems: 'center', gap: '0.15rem' }}>
                    {(humStats.change ?? 0) >= 0 ? <TrendingUp size={12} /> : <TrendingDown size={12} />}
                    {humStats.change == null ? '—' : `${humStats.change >= 0 ? `+${humStats.change}` : humStats.change}% (${humStats.changePct}%)`}
                  </span>
                </div>
              </div>
            </div>

            <div data-pdf-hide="true" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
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
              <AreaChart data={displayedHumidityData} margin={{ top: 18, right: 16, left: 4, bottom: 4 }}>
                <defs>
                  <linearGradient id="humGradient" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#0284c7" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#0284c7" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border-color)" opacity={0.5} />
                <XAxis dataKey="date" axisLine={false} tickLine={false} tick={{ fontSize: 10, fill: 'var(--text-secondary)' }} />
                <YAxis width={46} domain={[0, 100]} unit="%" axisLine={false} tickLine={false} tick={{ fontSize: 10.5, fill: 'var(--text-secondary)' }} />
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
                    {odourStats.current == null ? '—' : <>{odourStats.current} <span style={{ fontSize: '0.8rem', fontWeight: '600' }}>PPM</span></>}
                  </span>
                  <span style={{ 
                    fontSize: '0.72rem', 
                    fontWeight: '700', 
                    padding: '0.15rem 0.55rem', 
                    borderRadius: '12px', 
                    background: odourStats.current == null ? 'rgba(107, 114, 128, 0.12)' : (odourStats.current >= odourDangerLimit ? 'rgba(239, 68, 68, 0.14)' : 'rgba(16, 185, 129, 0.12)'),
                    color: odourStats.current == null ? 'var(--text-secondary)' : (odourStats.current >= odourDangerLimit ? '#dc2626' : '#059669')
                  }}>
                    {odourStats.current == null ? 'No Data' : (odourStats.current >= odourDangerLimit ? '🔴 High Odour' : '🟢 Monitored Air')}
                  </span>
                </div>

                {/* 3 Gas Badges */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', fontSize: '0.75rem', marginTop: '0.35rem', flexWrap: 'wrap' }}>
                  <span style={{ padding: '0.1rem 0.45rem', borderRadius: '6px', background: 'rgba(16, 185, 129, 0.1)', color: '#059669', fontWeight: '700' }}>
                    VOC: {odourStats.current == null ? '—' : `${odourStats.current} PPM`}
                  </span>
                  <span style={{ padding: '0.1rem 0.45rem', borderRadius: '6px', background: 'rgba(2, 132, 199, 0.1)', color: '#0284c7', fontWeight: '700' }}>
                    NH3: {nh3Stats.current == null ? '—' : `${nh3Stats.current} PPM`}
                  </span>
                  <span style={{ padding: '0.1rem 0.45rem', borderRadius: '6px', background: 'rgba(139, 92, 246, 0.1)', color: '#8b5cf6', fontWeight: '700' }}>
                    H2S: {h2sStats.current == null ? '—' : `${h2sStats.current} PPM`}
                  </span>
                </div>
              </div>
            </div>

            <div data-pdf-hide="true" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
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
              <AreaChart data={displayedOdourData} margin={{ top: 18, right: 16, left: 4, bottom: 4 }}>
                <defs>
                  <linearGradient id="odourGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#10b981" stopOpacity={0.3} />
                    <stop offset="95%" stopColor="#10b981" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border-color)" opacity={0.5} />
                <XAxis dataKey="date" axisLine={false} tickLine={false} tick={{ fontSize: 10, fill: 'var(--text-secondary)' }} />
                <YAxis width={62} domain={[0, 'auto']} unit=" PPM" axisLine={false} tickLine={false} tick={{ fontSize: 10.5, fill: 'var(--text-secondary)' }} />
                <RechartsTooltip content={<StockTooltip unit="PPM" multi={true} benchmark={`Threshold ${odourDangerLimit} PPM`} />} />
                
                {/* Alert Reference Line */}
                <ReferenceLine y={odourDangerLimit} stroke="#ef4444" strokeDasharray="4 4" strokeWidth={1} label={{ value: `🚨 Alert (${odourDangerLimit} PPM)`, position: 'insideTopRight', fill: '#ef4444', fontSize: 10, fontWeight: 700 }} />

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
              <div style={{ padding: '0.5rem', borderRadius: '10px', background: (smokeStats.current != null && smokeStats.current >= smokeDangerLimit) ? 'rgba(239, 68, 68, 0.14)' : 'rgba(249, 115, 22, 0.12)', color: (smokeStats.current != null && smokeStats.current >= smokeDangerLimit) ? '#ef4444' : '#ea580c', marginTop: '2px' }}>
                <Flame size={20} />
              </div>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
                  <h3 style={{ fontSize: '1.05rem', color: 'var(--text-primary)', fontWeight: '800', margin: 0 }}>
                    Smoke Sensor
                  </h3>
                  <span style={{ fontSize: '1.45rem', fontWeight: '800', color: smokeStats.current == null ? 'var(--text-secondary)' : (smokeStats.current >= smokeDangerLimit ? '#ef4444' : (smokeStats.current >= smokeWarnLimit ? '#f59e0b' : '#10b981')), letterSpacing: '-0.4px' }}>
                    {smokeStats.current == null ? '—' : <>{smokeStats.current} <span style={{ fontSize: '0.8rem', fontWeight: '600' }}>PPM</span></>}
                  </span>
                  <span style={{ 
                    fontSize: '0.72rem', 
                    fontWeight: '700', 
                    padding: '0.15rem 0.55rem', 
                    borderRadius: '12px', 
                    background: smokeStats.current == null ? 'rgba(148, 163, 184, 0.14)' : (smokeStats.current >= smokeDangerLimit ? 'rgba(239, 68, 68, 0.12)' : (smokeStats.current >= smokeWarnLimit ? 'rgba(245, 158, 11, 0.12)' : 'rgba(16, 185, 129, 0.12)')),
                    color: smokeStats.current == null ? 'var(--text-secondary)' : (smokeStats.current >= smokeDangerLimit ? '#dc2626' : (smokeStats.current >= smokeWarnLimit ? '#d97706' : '#059669'))
                  }}>
                    {smokeStats.current == null ? 'No Data' : (smokeStats.current >= smokeDangerLimit ? `🚨 Smoke Alert (>=${smokeDangerLimit})` : (smokeStats.current >= smokeWarnLimit ? `⚠️ Elevated (>=${smokeWarnLimit})` : `🟢 Clear (<${smokeWarnLimit} PPM)`))}
                  </span>
                </div>

                {/* Stock Ticker Strip */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: '0.25rem', flexWrap: 'wrap' }}>
                  <span>Min: <strong style={{ color: 'var(--text-primary)' }}>{smokeStats.min == null ? '—' : `${smokeStats.min} PPM`}</strong></span>
                  <span>•</span>
                  <span>Max: <strong style={{ color: 'var(--text-primary)' }}>{smokeStats.max == null ? '—' : `${smokeStats.max} PPM`}</strong></span>
                  <span>•</span>
                  <span>Avg: <strong style={{ color: 'var(--text-primary)' }}>{smokeStats.avg == null ? '—' : `${smokeStats.avg} PPM`}</strong></span>
                  <span>•</span>
                  <span style={{ color: (smokeStats.change ?? 0) <= 0 ? '#10b981' : '#ef4444', fontWeight: '700', display: 'flex', alignItems: 'center', gap: '0.15rem' }}>
                    {(smokeStats.change ?? 0) >= 0 ? <TrendingUp size={12} /> : <TrendingDown size={12} />}
                    {smokeStats.change == null ? '—' : `${smokeStats.change >= 0 ? `+${smokeStats.change}` : smokeStats.change} PPM (${smokeStats.changePct}%)`}
                  </span>
                </div>
              </div>
            </div>

            <div data-pdf-hide="true" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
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
              <AreaChart data={displayedSmokeData} margin={{ top: 18, right: 16, left: 4, bottom: 4 }}>
                <defs>
                  <linearGradient id="smokeGradient" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#ef4444" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#ef4444" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border-color)" opacity={0.5} />
                <XAxis dataKey="date" axisLine={false} tickLine={false} tick={{ fontSize: 10, fill: 'var(--text-secondary)' }} />
                <YAxis width={60} domain={[0, 'auto']} unit=" PPM" axisLine={false} tickLine={false} tick={{ fontSize: 10.5, fill: 'var(--text-secondary)' }} />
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
                  <span style={{ fontSize: '1.45rem', fontWeight: '800', color: waterStats.current == null ? 'var(--text-secondary)' : (isWaterAlert(waterStats.current) ? '#ef4444' : '#3b82f6'), letterSpacing: '-0.4px' }}>
                    {waterStats.current == null ? '—' : (isWaterAlert(waterStats.current) ? 'Low' : 'High')}
                  </span>
                  <span style={{ 
                    fontSize: '0.72rem', 
                    fontWeight: '700', 
                    padding: '0.15rem 0.55rem', 
                    borderRadius: '12px', 
                    background: waterStats.current == null ? 'rgba(148, 163, 184, 0.14)' : (!isWaterAlert(waterStats.current) ? 'rgba(16, 185, 129, 0.12)' : 'rgba(239, 68, 68, 0.12)'),
                    color: waterStats.current == null ? 'var(--text-secondary)' : (!isWaterAlert(waterStats.current) ? '#059669' : '#dc2626')
                  }}>
                    {waterStats.current == null ? 'No Water Data' : (!isWaterAlert(waterStats.current) ? '🟢 High Level (Normal)' : '⚠️ Low Level (Refill)')}
                  </span>
                </div>

                {/* Stock Ticker Strip */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', fontSize: '0.75rem', color: 'var(--text-secondary)', marginTop: '0.25rem', flexWrap: 'wrap' }}>
                  <span>Current State: <strong style={{ color: waterStats.current == null ? 'var(--text-secondary)' : (!isWaterAlert(waterStats.current) ? '#10b981' : '#ef4444') }}>{waterStats.current == null ? '—' : (!isWaterAlert(waterStats.current) ? 'High' : 'Low')}</strong></span>
                  <span>•</span>
                  <span>Supply Status: <strong style={{ color: waterStats.current == null ? 'var(--text-secondary)' : (!isWaterAlert(waterStats.current) ? '#10b981' : '#ef4444') }}>{waterStats.current == null ? 'Unavailable' : (!isWaterAlert(waterStats.current) ? 'Normal Continuous' : 'Low Level Warning')}</strong></span>
                </div>
              </div>
            </div>

            <div data-pdf-hide="true" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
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
              <AreaChart data={displayedWaterData} margin={{ top: 18, right: 16, left: 4, bottom: 4 }}>
                <defs>
                  <linearGradient id="waterGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#3b82f6" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border-color)" opacity={0.5} />
                <XAxis dataKey="date" axisLine={false} tickLine={false} tick={{ fontSize: 10, fill: 'var(--text-secondary)' }} />
                <YAxis width={44} domain={[0, 100]} ticks={[15, 85]} tickFormatter={(v) => v >= 50 ? 'High' : 'Low'} axisLine={false} tickLine={false} tick={{ fontSize: 10.5, fontWeight: 700, fill: 'var(--text-secondary)' }} />
                <RechartsTooltip content={<StockTooltip valueFormatter={(v) => (v == null ? '—' : (isWaterAlert(v) ? 'Low' : 'High'))} metricName="Water Level" benchmark="State: High / Low" />} />
                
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
                  <span>{chartTimeframes.usage === 'FY' ? 'Monthly Avg' : (['1H', 'Today', 'Yesterday'].includes(chartTimeframes.usage) ? 'Slot Avg' : 'Daily Avg')}: <strong style={{ color: 'var(--text-primary)' }}>{usageStats.avg ?? 0} {chartTimeframes.usage === 'FY' ? 'Visits/mo' : (['1H', 'Today', 'Yesterday'].includes(chartTimeframes.usage) ? 'Visits/slot' : 'Visits/day')}</strong></span>
                  <span>•</span>
                  <span>Peak: <strong style={{ color: 'var(--text-primary)' }}>{usageStats.max ?? 0} Visits</strong></span>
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

            <div data-pdf-hide="true" style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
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
              <AreaChart data={displayedUsageData} margin={{ top: 18, right: 16, left: 4, bottom: 4 }}>
                <defs>
                  <linearGradient id="usageLineGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#8b5cf6" stopOpacity={0.35} />
                    <stop offset="95%" stopColor="#8b5cf6" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="var(--border-color)" opacity={0.5} />
                <XAxis dataKey="date" axisLine={false} tickLine={false} tick={{ fontSize: 10.5, fill: 'var(--text-secondary)' }} />
                <YAxis width={42} domain={[0, 'auto']} allowDecimals={false} axisLine={false} tickLine={false} tick={{ fontSize: 10.5, fill: 'var(--text-secondary)' }} />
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
                        {modalData.currentDisplay ?? (modalData.stats?.current != null ? `${modalData.stats.current}${modalData.yUnit}` : '—')}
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
