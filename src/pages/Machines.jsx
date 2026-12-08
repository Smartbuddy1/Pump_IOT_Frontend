import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Cpu, Search, Edit, Trash2, Plus, Eye, EyeOff, X, Wifi, WifiOff, MapPin, Calendar, CheckSquare, Settings2, FileText, Download, FileDown, AlertTriangle, Star, CheckCircle2, Sparkles, ShieldCheck, Activity, QrCode } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { toast } from 'react-toastify';
import api from '../services/api';
import { exportToPDF, exportMachineManualPDF } from '../utils/exportUtils';
import PrintHeader from '../components/PrintHeader';
import PrintFooter from '../components/PrintFooter';
import { useAuth } from '../context/AuthContext';
import { getConsolidatedAlerts } from '../utils/alertUtils';
import { matchesMachineQuery } from '../utils/machineSearchUtils';
import { calculateMachineRating } from '../components/TopRatedMachinesCard';
import { RegisterMachineFormFields } from '../components/RegisterMachineFormModal';
import { socket } from '../hooks/useSocket';
import {
  isSuperAdminUser,
  isOmcAdminUser,
  isRoLevelUser,
  resolveAssignedOmc,
  getGeneratedByLabel,
} from '../utils/roleUtils';

const Machines = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const { user } = useAuth();
  const isSuperAdmin = isSuperAdminUser(user);
  const isOmcAdmin = isOmcAdminUser(user);
  const isRoUser = isRoLevelUser(user);
  const userOmcId = user?.omcId || user?.omc_id;
  const searchParams = new URLSearchParams(location.search);
  const statusFilter = searchParams.get('status');

  const [activeTab, setActiveTab] = useState('Machines');
  const [searchTerm, setSearchTerm] = useState('');

  // Modal states - synchronously initialized from URL to eliminate header/footer flash
  const [openedFromDashboard, setOpenedFromDashboard] = useState(() => typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('action') === 'add');
  const [modalType, setModalType] = useState(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      if (params.get('action') === 'add') return 'add';
    }
    return null;
  });
  const [selectedItem, setSelectedItem] = useState(null);
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 10;
  const [showWifiPassword, setShowWifiPassword] = useState(false);
  const [showViewWifiPassword, setShowViewWifiPassword] = useState(false);
  const installDateInputRef = useRef(null);

  const openInstallDatePicker = () => {
    const el = installDateInputRef.current;
    if (!el) return;
    el.focus();
    try {
      if (typeof el.showPicker === 'function') {
        el.showPicker();
      }
    } catch (_) { }
  };

  // formData includes new fields for IoT
  const [formData, setFormData] = useState({
    id: '',
    status: 'Inactive',
    roId: '',
    toiletId: '',
    toiletType: 'E2T Eco-Toilet',
    installDate: '',
    wifiName: '',
    wifiPassword: '',
    tempLimitMin: '15',
    tempLimitMax: '45',
    waterLevelLimit: '20',
    odourLimitLow: '30',
    odourLimitMedium: '60',
    odourLimitDanger: '90',
    liveNh3: '',
    liveH2s: '',
    liveSmoke: '',
    nh3LimitLow: '25',
    nh3LimitDanger: '50',
    h2sLimitLow: '10',
    h2sLimitDanger: '20',
    smokeLimitLow: '100',
    smokeLimitDanger: '300'
  });

  // Load ROs and OMCs for dynamic client linking
  const [roList, setRoList] = useState([]);
  const roListRef = useRef([]);
  const [omcList, setOmcList] = useState([]);
  const [toiletList, setToiletList] = useState([]);
  const [rawAlerts, setRawAlerts] = useState([]);

  useEffect(() => {
    const fetchData = async () => {
      try {
        const [roRes, omcRes, alertsRes] = await Promise.all([
          api.get('/ro').catch(() => ({ data: { data: [] } })),
          api.get('/omc').catch(() => ({ data: { data: [] } })),
          api.get('/alerts').catch(() => ({ data: { data: [] } }))
        ]);

        if (roRes.data?.data) {
          const mappedRos = roRes.data.data.map(r => ({ ...r, id: r.id, db_id: r.id, omcId: r.omc_id }));
          roListRef.current = mappedRos;
          setRoList(mappedRos);
        }
        if (omcRes.data?.data) {
          setOmcList(omcRes.data.data);
        }
        if (alertsRes.data?.data || alertsRes.data) {
          const list = Array.isArray(alertsRes.data?.data)
            ? alertsRes.data.data
            : (Array.isArray(alertsRes.data) ? alertsRes.data : []);
          setRawAlerts(list);
        }
      } catch (err) {
        console.error("Error fetching auxiliary data:", err);
      }
    };
    fetchData();
  }, []);

  const [machines, setMachines] = useState([]);
  const [loading, setLoading] = useState(true);

  const alertsList = useMemo(() => getConsolidatedAlerts({
    rawAlerts,
    machines,
    ros: roList,
    omcs: omcList,
    user
  }), [rawAlerts, machines, roList, omcList, user]);

  const fetchMachines = async () => {
    try {
      const response = await api.get('/machines');
      const data = response.data;

      if (data && data.success && Array.isArray(data.data)) {
        const currentRos = roListRef.current || [];
        // Map backend DB fields to frontend component state
        const mappedMachines = data.data.map(m => {
          const display = (raw, unit) => {
            const value = Number.parseFloat(raw);
            return Number.isFinite(value) ? String(value) + unit : '—';
          };
          const tempVal = display(m.live_temp, '°C');
          const humidityVal = display(m.live_humidity, '%');
          const waterVal = m.live_water ?? '—';
          const odourVal = display(m.live_odour, ' PPM');
          const nh3Val = display(m.live_nh3, ' PPM');
          const h2sVal = display(m.live_h2s, ' PPM');
          const smokeVal = display(m.live_smoke, ' PPM');

          let resolvedRoId = m.ro_id ?? m.roId;
          const matchedRoObj = currentRos.find(r =>
            String(r.id) === String(resolvedRoId) ||
            String(r.db_id) === String(resolvedRoId) ||
            (r.name && r.name.toLowerCase() === String(resolvedRoId).toLowerCase())
          );
          if (matchedRoObj) {
            resolvedRoId = matchedRoObj.id;
          }

          const isParentRoInactive = (m.ro_status && String(m.ro_status).toLowerCase() === 'inactive') || (matchedRoObj && String(matchedRoObj.status || '').toLowerCase() === 'inactive');
          const rawMStatus = String(m.status || '').trim().toLowerCase();
          const isMActive = rawMStatus === 'active' || rawMStatus === 'running' || rawMStatus === 'online' || rawMStatus === 'operational';
          const effectiveStatus = isParentRoInactive ? 'Inactive' : (isMActive ? 'Active' : 'Inactive');

          let rawName = m.name || m.id || `Machine-${m.db_id || ''}`;
          let cleanMachineName = String(rawName);
          return {
            db_id: m.db_id || m.id,
            id: cleanMachineName,
            name: cleanMachineName,
            roId: resolvedRoId,
            roName: m.ro_name || matchedRoObj?.name || '',
            omcName: m.omc_name || '',
            ro_status: m.ro_status || matchedRoObj?.status || 'Active',
            type: m.type || 'Dispenser',
            status: effectiveStatus,
            liveTemp: tempVal,
            liveWater: waterVal,
            liveHumidity: humidityVal,
            liveOdour: odourVal,
            liveNh3: nh3Val,
            liveH2s: h2sVal,
            liveSmoke: smokeVal,
            live_temp: m.live_temp,
            live_water: waterVal,
            live_humidity: m.live_humidity,
            live_odour: m.live_odour,
            live_nh3: m.live_nh3,
            live_h2s: m.live_h2s,
            live_smoke: m.live_smoke,
            wifiName: m.wifi_name || m.wifiName || '',
            wifiPassword: m.wifi_password || m.wifiPassword || '',
            installDate: toLocalYMD(m.install_date || m.installDate || m.created_at || ''),
            tempLimitLow: String(m.temp_limit_low ?? m.tempLimitLow ?? '20'),
            tempLimitMedium: String(m.temp_limit_medium ?? m.tempLimitMedium ?? '30'),
            tempLimitDanger: String(m.temp_limit_danger ?? m.tempLimitDanger ?? '41'),
            humidityLimitLow: String(m.humidity_limit_low ?? m.humidityLimitLow ?? '35'),
            humidityLimitMedium: String(m.humidity_limit_medium ?? m.humidityLimitMedium ?? '70'),
            humidityLimitDanger: String(m.humidity_limit_danger ?? m.humidityLimitDanger ?? '76'),
            waterLevelTrigger: String(m.water_level_trigger ?? m.waterLevelTrigger ?? m.waterLimitLow ?? 'Low'),
            waterLimitLow: String(m.water_level_trigger ?? m.waterLevelTrigger ?? m.waterLimitLow ?? 'Low'),
            odourLimitLow: String(m.odour_limit_low ?? m.odourLimitLow ?? '40'),
            odourLimitMedium: String(m.odour_limit_medium ?? m.odourLimitMedium ?? '60'),
            odourLimitDanger: String(m.odour_limit_danger ?? m.odourLimitDanger ?? '71'),
            nh3LimitLow: String(m.nh3_limit_low ?? m.nh3LimitLow ?? '25'),
            nh3LimitDanger: String(m.nh3_limit_danger ?? m.nh3LimitDanger ?? '50'),
            h2sLimitLow: String(m.h2s_limit_low ?? m.h2sLimitLow ?? '10'),
            h2sLimitDanger: String(m.h2s_limit_danger ?? m.h2sLimitDanger ?? '20'),
            smokeLimitLow: String(m.smoke_limit_low ?? m.smokeLimitLow ?? '100'),
            smokeLimitDanger: String(m.smoke_limit_danger ?? m.smokeLimitDanger ?? '300')
          };
        });
        setMachines(mappedMachines);
      }
    } catch (err) {
      console.error("Error fetching machines:", err);
      toast.error(err.response?.data?.message || 'Unable to load machines list.');
    } finally {
      setLoading(false);
    }
  };

  const fetchMachinesTimerRef = useRef(null);
  const triggerFetchMachines = () => {
    if (fetchMachinesTimerRef.current) return;
    fetchMachinesTimerRef.current = setTimeout(() => {
      fetchMachinesTimerRef.current = null;
      fetchMachines();
    }, 1000);
  };

  useEffect(() => {
    fetchMachines();
    // Safety fallback poll every 60 seconds (real-time updates arrive over Socket.IO)
    const interval = setInterval(fetchMachines, 60000);

    const handleLiveTelemetry = (data) => {
      if (!data || !data.machineId) return;
      const targetId = String(data.machineId).toLowerCase().trim();

      setMachines(prev => {
        const list = Array.isArray(prev) ? prev : [];
        const exists = list.some(m => {
          const mName = String(m.name || m.id || '').toLowerCase().trim();
          return mName === targetId;
        });

        if (!exists) {
          triggerFetchMachines();
          return list;
        }

        return list.map(m => {
          const mName = String(m.name || m.id || '').toLowerCase().trim();
          if (mName === targetId) {
            const rawO = data.odour !== undefined ? data.odour : m.liveOdour;
            const cleanO = String(rawO ?? '').replace(/[^0-9.-]/g, '');
            const odourStr = cleanO ? `${cleanO} PPM` : '—';

            const rawNh3 = data.nh3 !== undefined ? data.nh3 : m.liveNh3;
            const cleanNh3 = String(rawNh3 ?? '').replace(/[^0-9.-]/g, '');
            const nh3Str = cleanNh3 ? `${cleanNh3} PPM` : '—';

            const rawH2s = data.h2s !== undefined ? data.h2s : m.liveH2s;
            const cleanH2s = String(rawH2s ?? '').replace(/[^0-9.-]/g, '');
            const h2sStr = cleanH2s ? `${cleanH2s} PPM` : '—';

            const rawSmoke = data.smoke !== undefined ? data.smoke : m.liveSmoke;
            const cleanSmoke = String(rawSmoke ?? '').replace(/[^0-9.-]/g, '');
            const smokeStr = cleanSmoke ? `${cleanSmoke} PPM` : '—';

            const formatWithUnit = (val, unit, fallback) => {
              if (val === undefined || val === null || val === '') return fallback || '—';
              const s = String(val).trim();
              return unit && !s.includes(unit.trim()) ? `${s}${unit}` : s;
            };
            return {
              ...m,
              liveTemp: data.temperature !== undefined ? formatWithUnit(data.temperature, '°C', m.liveTemp) : (m.liveTemp ?? '—'),
              live_temp: data.temperature ?? m.live_temp,
              liveWater: data.water ?? m.liveWater ?? '—',
              live_water: data.water ?? m.live_water,
              liveHumidity: data.humidity !== undefined ? formatWithUnit(data.humidity, '%', m.liveHumidity) : (m.liveHumidity ?? '—'),
              live_humidity: data.humidity ?? m.live_humidity,
              liveOdour: odourStr,
              live_odour: data.odour ?? m.live_odour,
              liveNh3: nh3Str,
              live_nh3: data.nh3 ?? m.live_nh3,
              liveH2s: h2sStr,
              live_h2s: data.h2s ?? m.live_h2s,
              liveSmoke: smokeStr,
              live_smoke: cleanSmoke || m.live_smoke,
              status: String(m.ro_status || '').toLowerCase() === 'inactive' ? 'Inactive' : 'Active'
            };
          }
          return m;
        });
      });
    };

    const handleMachineDeleted = () => {
      triggerFetchMachines();
    };

    socket.on('live_data_update', handleLiveTelemetry);
    socket.on('machine_deleted', handleMachineDeleted);

    return () => {
      clearInterval(interval);
      if (fetchMachinesTimerRef.current) {
        clearTimeout(fetchMachinesTimerRef.current);
        fetchMachinesTimerRef.current = null;
      }
      socket.off('live_data_update', handleLiveTelemetry);
      socket.off('machine_deleted', handleMachineDeleted);
    };
  }, []);

  // Helper to find RO by numeric ID, db_id, string ID, or name
  const getRo = (roId) => {
    if (!roId && roId !== 0) return null;
    const rawStr = String(roId).trim();
    const cleanNum = parseInt(rawStr.replace(/[^0-9]/g, ''), 10);

    return roList.find(r => {
      if (!r) return false;
      const rNum = parseInt(String(r.id ?? r.db_id).replace(/[^0-9]/g, ''), 10);
      if (!isNaN(cleanNum) && !isNaN(rNum) && cleanNum === rNum) return true;
      if (String(r.id).toLowerCase() === rawStr.toLowerCase()) return true;
      if (String(r.db_id).toLowerCase() === rawStr.toLowerCase()) return true;
      if (r.name && r.name.toLowerCase() === rawStr.toLowerCase()) return true;
      return false;
    });
  };

  // Helper to get RO Name directly without any ID
  const getRoName = (roId) => {
    const ro = getRo(roId);
    if (ro) return ro.name;
    return 'Unassigned';
  };

  // Helper to get OMC (Client) Name based on RO or machine object
  const getClientNameByRo = (roId, machineObj = null) => {
    if (machineObj) {
      if (machineObj.omcName) return machineObj.omcName;
      if (machineObj.omc_name) return machineObj.omc_name;
    }
    const ro = getRo(roId);
    if (ro) {
      if (ro.omcName) return ro.omcName;
      if (ro.omc_name) return ro.omc_name;
      const omcId = ro.omc_id || ro.omcId;
      if (omcId) {
        const omc = omcList.find(o => String(o.id) === String(omcId) || String(o.db_id) === String(omcId));
        if (omc && omc.name) return omc.name;
      }
    }
    const targetOmc = machineObj?.omc_id || machineObj?.omcId;
    if (targetOmc) {
      const omc = omcList.find(o => String(o.id) === String(targetOmc) || String(o.db_id) === String(targetOmc));
      if (omc && omc.name) return omc.name;
    }
    if (isOmcAdmin && assignedOmc?.name) return assignedOmc.name;
    return 'N/A';
  };

  const toLocalYMD = (val) => {
    if (!val) return '';
    const str = String(val).trim();
    const pureYmd = str.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (pureYmd && !str.includes('T') && !str.includes('Z')) {
      const y = pureYmd[1];
      const m = pureYmd[2].padStart(2, '0');
      const d = pureYmd[3].padStart(2, '0');
      return `${y}-${m}-${d}`;
    }
    const dateObj = new Date(val);
    if (!isNaN(dateObj.getTime())) {
      const y = dateObj.getFullYear();
      const m = String(dateObj.getMonth() + 1).padStart(2, '0');
      const d = String(dateObj.getDate()).padStart(2, '0');
      return `${y}-${m}-${d}`;
    }
    return str.split('T')[0];
  };

  const formatDisplayDate = (d) => {
    if (!d) return '-';
    try {
      const ymd = toLocalYMD(d);
      const parts = ymd.split('-');
      if (parts.length === 3 && parts[0].length === 4) {
        return `${parts[2]}/${parts[1]}/${parts[0]}`;
      }
    } catch (e) { }
    return String(d);
  };

  const getToiletName = (toiletId) => {
    const toilet = toiletList.find(t => t.id === toiletId);
    return toilet ? `${toilet.id} - ${toilet.name}` : toiletId || 'Unassigned';
  };

  // Machine rating and alert helper functions
  const getMachineAlerts = (machine) => {
    if (!machine) return [];
    const mId = String(machine.name || machine.id || '').trim().toLowerCase();
    return alertsList.filter(a => {
      const aId = String(a.machineName || a.machineId || a.machine_id || '').trim().toLowerCase();
      if (!aId || !mId) return false;
      return aId === mId;
    });
  };

  const getMachineRating = (machine) => {
    if (!machine) return 5.0;
    const mAlerts = getMachineAlerts(machine);
    return calculateMachineRating(machine, mAlerts);
  };

  const renderRatingStars = (rating, size = 15) => {
    const fullStars = Math.floor(rating);
    const hasHalf = rating - fullStars >= 0.3;
    const stars = [];
    for (let i = 1; i <= 5; i++) {
      if (i <= fullStars) {
        stars.push(<Star key={i} size={size} fill="#f59e0b" color="#f59e0b" style={{ marginRight: '1px' }} />);
      } else if (i === fullStars + 1 && hasHalf) {
        stars.push(
          <span key={i} style={{ position: 'relative', display: 'inline-block', marginRight: '1px', width: `${size}px`, height: `${size}px` }}>
            <Star size={size} color="#d1d5db" style={{ position: 'absolute', top: 0, left: 0 }} />
            <span style={{ position: 'absolute', top: 0, left: 0, width: '50%', overflow: 'hidden' }}>
              <Star size={size} fill="#f59e0b" color="#f59e0b" />
            </span>
          </span>
        );
      } else {
        stars.push(<Star key={i} size={size} color="#d1d5db" style={{ marginRight: '1px' }} />);
      }
    }
    return stars;
  };

  const downloadQRCode = (machine) => {
    try {
      const svgElement = document.getElementById('machine-qr-code-svg');
      if (!svgElement) return;

      const svgData = new XMLSerializer().serializeToString(svgElement);
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d');
      const img = new Image();

      const size = 600;
      canvas.width = size;
      canvas.height = size;

      img.onload = () => {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, size, size);
        ctx.drawImage(img, 0, 0, size, size);

        const pngFile = canvas.toDataURL('image/png');
        const downloadLink = document.createElement('a');
        const machineName = String(machine?.name || machine?.id || 'Machine').replace(/[^a-zA-Z0-9_-]/g, '_');
        downloadLink.download = `QR_${machineName}.png`;
        downloadLink.href = pngFile;
        downloadLink.click();
      };

      img.src = 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(svgData)));
    } catch (err) {
      console.error('Error downloading QR code:', err);
    }
  };

  // Helper to generate sequential Machine ID based on assigned RO: SBP2T + [RO ID] + [01, 02...]
  const getNextSequentialId = (targetRoId) => {
    if (!targetRoId && targetRoId !== 0) return 'SBP2T101';
    const cleanRoNum = parseInt(String(targetRoId).replace(/\D/g, ''), 10) || 1;
    const existingInRo = machines.filter(m => {
      const mRo = String(m.roId ?? m.ro_id ?? '');
      return mRo === String(targetRoId);
    });

    const existingUnits = existingInRo.map(m => {
      const str = String(m.name || m.id || '');
      // Match unit sequence at the end of SBP2T{roId}{unit}
      const match = str.match(new RegExp(`SBP2T${cleanRoNum}0?(\\d+)$`, 'i'));
      return match ? parseInt(match[1], 10) : 0;
    }).filter(n => n > 0);

    const nextUnit = existingUnits.length > 0 ? Math.max(...existingUnits) + 1 : (existingInRo.length + 1);
    const unitStr = nextUnit < 10 ? `0${nextUnit}` : `${nextUnit}`;
    return `SBP2T${cleanRoNum}${unitStr}`;
  };

  const [remoteDuplicateId, setRemoteDuplicateId] = useState(null);
  const [machinePrefix, setMachinePrefix] = useState('SBP2T');

  // Real-time duplicate ID check across current scoped machines
  const localDuplicate = React.useMemo(() => {
    if (!formData.id) return false;
    const cleanCandidate = String(formData.id).trim().toLowerCase();
    if (cleanCandidate === 'sbp2t' || cleanCandidate === 'sbe' || !cleanCandidate) return false;
    return machines.some(m => {
      if (modalType === 'edit') {
        const isSelf = String(m.db_id || m.id) === String(selectedItem?.db_id || selectedItem?.id);
        if (isSelf) return false;
      }
      const existingName = String(m.name || m.id || '').trim().toLowerCase();
      return existingName === cleanCandidate;
    });
  }, [formData.id, machines, modalType, selectedItem]);

  // Global cross-tenant duplicate ID check via authenticated manual check
  useEffect(() => {
    if (!modalType || !formData.id) {
      setRemoteDuplicateId(null);
      return;
    }
    const cleanSuffix = String(formData.id).replace(/^(SBP2T|SBE)/i, '').trim();
    if (!cleanSuffix) {
      setRemoteDuplicateId(null);
      return;
    }
    const fullCandidate = String(formData.id).trim();
    if (fullCandidate.length < 3) {
      setRemoteDuplicateId(null);
      return;
    }

    if (modalType === 'edit' && selectedItem?.name && fullCandidate.toLowerCase() === String(selectedItem.name).trim().toLowerCase()) {
      setRemoteDuplicateId(null);
      return;
    }

    if (localDuplicate) {
      setRemoteDuplicateId(fullCandidate);
      return;
    }

    let isCurrent = true;
    const timer = setTimeout(async () => {
      try {
        const res = await api.get(`/manuals/verify?machineId=${encodeURIComponent(fullCandidate)}`);
        if (!isCurrent) return;
        setRemoteDuplicateId(res.data?.data?.alreadyUsed ? fullCandidate : null);
      } catch (err) {
        if (!isCurrent) return;
        if (err?.response?.status === 409 && err?.response?.data?.data?.alreadyUsed) {
          setRemoteDuplicateId(fullCandidate);
        }
      }
    }, 450);

    return () => {
      isCurrent = false;
      clearTimeout(timer);
    };
  }, [modalType, formData.id, localDuplicate, selectedItem]);

  const isDuplicateId = Boolean(
    localDuplicate ||
    (remoteDuplicateId && remoteDuplicateId.toLowerCase() === String(formData.id).trim().toLowerCase())
  );

  const assignedOmc = React.useMemo(() => {
    if (!isOmcAdmin) return null;
    return resolveAssignedOmc(user, omcList, roList);
  }, [isOmcAdmin, user, omcList, roList]);

  const targetOmcId = isOmcAdmin && assignedOmc ? assignedOmc.id : (isOmcAdmin ? userOmcId : null);

  const specificRo = React.useMemo(() => {
    if (user?.roId) {
      const match = roList.find(r => String(r.id) === String(user.roId) || String(r.db_id) === String(user.roId));
      if (match) return match;
    }
    const userContact = String(user?.mobile || user?.username || '').trim();
    if (userContact) {
      const match = roList.find(r =>
        String(r.contact || '').trim() === userContact ||
        String(r.credentials?.username || '').trim() === userContact
      );
      if (match) return match;
    }
    if (user?.name) {
      const cleanName = String(user.name).replace(/\(.*?\)/g, '').trim().toLowerCase();
      const match = roList.find(r =>
        String(r.name || '').trim().toLowerCase() === cleanName ||
        cleanName.includes(String(r.name || '').trim().toLowerCase())
      );
      if (match) return match;
    }
    if (targetOmcId) {
      const omcRo = roList.find(r => String(r.omc_id || r.omcId) === String(targetOmcId));
      if (omcRo) return omcRo;
    }
    return !isRoUser ? (roList[0] || null) : null;
  }, [user, roList, targetOmcId, isRoUser]);

  const filteredMachines = (() => {
    let baseList = machines;

    // Role-based tenant restriction
    if (isRoUser) {
      const userRoId = String(user?.roId || user?.ro_id || specificRo?.id || '');
      if (userRoId) {
        baseList = baseList.filter(m => String(m.roId || m.ro_id || '') === userRoId);
      } else {
        baseList = [];
      }
    } else if (isOmcAdmin && (targetOmcId || assignedOmc?.id) && roList.length > 0) {
      const currentOmcId = String(targetOmcId || assignedOmc?.id);
      const validRoIdsForOmc = new Set(
        roList
          .filter(r => String(r.omc_id || r.omcId) === currentOmcId)
          .map(r => String(r.id ?? r.db_id))
      );
      baseList = baseList.filter(m => {
        const mRo = String(m.roId || m.ro_id || '');
        return validRoIdsForOmc.has(mRo);
      });
    }

    if (statusFilter) {
      const targetS = String(statusFilter).trim().toUpperCase();
      baseList = baseList.filter(m => {
        const parentRo = getRo(m.roId);
        const isRoInactive = (m.ro_status && String(m.ro_status).toLowerCase() === 'inactive') || (parentRo && String(parentRo.status || '').toLowerCase() === 'inactive');
        const mStatus = isRoInactive ? 'INACTIVE' : String(m.status || 'INACTIVE').trim().toUpperCase();
        const isActive = !isRoInactive && ['ACTIVE', 'ONLINE', 'RUNNING', 'OPERATIONAL'].includes(mStatus);
        if (targetS === 'ACTIVE') return isActive;
        if (targetS === 'INACTIVE' || targetS === 'OFFLINE') return !isActive;
        return mStatus === targetS;
      });
    }

    const term = searchTerm.trim().toLowerCase();
    if (!term) return baseList;

    // Clean number prefix without corrupting search query letters like 'h' in 'hp' or 'i' in 'iocl'
    const cleanNum = term.replace(/^(?:#|id[:\s_-]*|mch[:\s_-]*)/i, '').trim();

    return baseList.filter((machine, index) => {
      const displayId = String(index + 1);
      const mDbId = String(machine.db_id || '');
      const machineId = String(machine.id || machine.name || '').toLowerCase();
      const cleanDigits = machineId.replace(/\D/g, '');
      const roName = String(getRoName(machine.roId || machine.ro_id) || '').toLowerCase();
      const clientName = (isRoUser || isOmcAdmin) ? '' : String(getClientNameByRo(machine.roId || machine.ro_id, machine) || '').toLowerCase();
      const typeStr = String(machine.type || '').toLowerCase();
      const statusStr = String(machine.status || '').toLowerCase();

      // 1. OMC (Client) Match - Supports 'hp', 'hpcl', 'bp', 'bpcl', 'iocl', etc.
      const matchesOmc = clientName && (
        clientName === term ||
        clientName.includes(term) ||
        (term.length >= 2 && clientName.startsWith(term))
      );
      if (matchesOmc) return true;

      // 2. RO (Petrol Pump) Name Match
      const matchesRo = roName && (roName === term || roName.includes(term));
      if (matchesRo) return true;

      // 3. Machine ID & Numeric Suffix matches
      // Standard boilerplate fragments like 's', 'p', 'sb', 'bp', '2t', '2p' should NOT match by substring
      const isBoilerplate = /^(s|p|sb|bp|2t|2p)$/i.test(term);
      if (machineId === term) return true;
      if (!isBoilerplate && machineId.includes(term)) return true;
      if (matchesMachineQuery(machineId, term)) return true;
      if (/^\d+$/.test(cleanNum)) {
        if (cleanNum === displayId || cleanNum === mDbId) return true;
        if (cleanNum.length >= 2 && (cleanDigits.endsWith(cleanNum) || machineId.endsWith(cleanNum))) return true;
      }

      // 4. Other text matches
      if (typeStr.includes(term)) return true;
      if (statusStr.includes(term)) return true;

      // 5. Multi-word search
      const searchWords = term.split(/\s+/).filter(Boolean);
      if (searchWords.length > 1) {
        return searchWords.every(word => {
          const cw = word.replace(/^(?:#|id[:\s_-]*|mch[:\s_-]*)/i, '').trim();
          const isBp = /^(s|p|sb|bp|2t|2p)$/i.test(word);

          if (clientName && (clientName.includes(word) || (word.length >= 2 && clientName.startsWith(word)))) return true;
          if (roName && roName.includes(word)) return true;
          if (machineId === word || (!isBp && machineId.includes(word))) return true;
          if (matchesMachineQuery(machineId, word) || (cw && matchesMachineQuery(machineId, cw))) return true;
          if (/^\d+$/.test(cw) && (cw === displayId || cw === mDbId)) return true;
          if (typeStr && typeStr.includes(word)) return true;
          if (statusStr && statusStr.includes(word)) return true;
          return false;
        });
      }

      return false;
    });
  })();

  // Real-time hardware telemetry and status listener
  useEffect(() => {
    const handleStatusUpdate = (data) => {
      if (!data || !data.machineId) return;
      const target = String(data.machineId).trim().toLowerCase();
      const rawS = String(data.status || '').trim().toLowerCase();
      const newStatus = (rawS === 'active' || rawS === 'running' || rawS === 'online' || rawS === 'operational') ? 'Active' : 'Inactive';
      setMachines(prev => {
        const list = Array.isArray(prev) ? prev : [];
        const exists = list.some(m => {
          const mId = String(m.id || '').trim().toLowerCase();
          const mName = String(m.name || '').trim().toLowerCase();
          return mId === target || mName === target;
        });
        if (!exists) {
          triggerFetchMachines();
          return list;
        }
        return list.map(m => {
          const mId = String(m.id || '').trim().toLowerCase();
          const mName = String(m.name || '').trim().toLowerCase();
          if (mId === target || mName === target) {
            return { ...m, status: newStatus };
          }
          return m;
        });
      });
    };

    const handleFootfallUpdate = (data) => {
      if (!data || !data.machineId) return;
      const targetId = String(data.machineId).toLowerCase().trim();
      setMachines(prevItems => {
        const list = Array.isArray(prevItems) ? prevItems : [];
        const exists = list.some(m => {
          const mId = String(m.toiletId || m.name || m.id || '').toLowerCase().trim();
          return mId === targetId;
        });
        if (!exists) {
          triggerFetchMachines();
          return list;
        }
        return list.map(m => {
          const mId = String(m.toiletId || m.name || m.id || '').toLowerCase().trim();
          if (mId === targetId) {
            const currentVisits = Number(m.visits) || 0;
            const roInactive = String(m.ro_status || '').toLowerCase() === 'inactive';
            return {
              ...m,
              visits: data.visits !== undefined ? data.visits : (currentVisits + 1),
              status: roInactive ? 'Inactive' : 'Active'
            };
          }
          return m;
        });
      });
    };

    socket.on('machine_status_update', handleStatusUpdate);

    socket.on('footfall_update', handleFootfallUpdate);
    socket.on('person_in', handleFootfallUpdate);

    return () => {
      socket.off('machine_status_update', handleStatusUpdate);

      socket.off('footfall_update', handleFootfallUpdate);
      socket.off('person_in', handleFootfallUpdate);
    };
  }, []);

  // Pagination logic
  const totalPages = Math.ceil(filteredMachines.length / itemsPerPage);
  const indexOfLastItem = currentPage * itemsPerPage;
  const indexOfFirstItem = indexOfLastItem - itemsPerPage;
  const currentMachines = filteredMachines.slice(indexOfFirstItem, indexOfLastItem);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm]);

  const openModal = (type, item = null) => {
    if (isRoUser && (type === 'add' || type === 'edit' || type === 'delete')) {
      alert("RO Managers have Read-Only access to machines.");
      return;
    }
    setModalType(type);
    setSelectedItem(item);
    setShowViewWifiPassword(false);
    setRemoteDuplicateId(null);
    if (type === 'edit' && item) {
      const nameUpper = String(item.name || item.id || '').toUpperCase();
      if (nameUpper.startsWith('SBE')) {
        setMachinePrefix('SBE');
      } else {
        setMachinePrefix('SBP2T');
      }
      const matchedRo = getRo(item.roId || item.ro_id);
      const tempMediumVal = String(item.tempLimitMedium || '30');
      const humMediumVal = String(item.humidityLimitMedium || '65');
      const odourMediumVal = String(item.odourLimitMedium || '60');
      const itemOmcId = matchedRo ? String(matchedRo.omc_id || matchedRo.omcId || '') : '';

      let rawTemp = item.liveTemp ?? item.live_temp;
      rawTemp = rawTemp != null && String(rawTemp).trim() !== '' && String(rawTemp).trim() !== '—'
        ? String(rawTemp).replace(/[^0-9.-]/g, '')
        : '';

      let rawHumidity = item.liveHumidity ?? item.live_humidity;
      rawHumidity = rawHumidity != null && String(rawHumidity).trim() !== '' && String(rawHumidity).trim() !== '—'
        ? String(rawHumidity).replace(/[^0-9.-]/g, '')
        : '';

      const rawWaterVal = item.liveWater ?? item.live_water;
      const rawWaterLower = String(rawWaterVal ?? '').trim().toLowerCase();
      const rawWaterNum = rawWaterLower === '' ? NaN : Number(rawWaterLower.replace('%', '').trim());
      const rawWater = !rawWaterVal || rawWaterLower === '—'
        ? ''
        : (rawWaterLower.includes('empty') || rawWaterLower === '0'
          ? 'Empty'
          : (rawWaterLower === '1' || rawWaterLower.includes('normal')
            ? 'Normal'
            : (rawWaterLower.includes('low') || (!isNaN(rawWaterNum) && rawWaterNum <= 25) ? 'Low' : 'Normal')));

      let rawOdour = item.liveOdour ?? item.live_odour;
      rawOdour = rawOdour != null && String(rawOdour).trim() !== '' && String(rawOdour).trim() !== '—'
        ? String(rawOdour).replace(/[^0-9.-]/g, '')
        : '';

      const parseOptSensor = (v1, v2) => {
        const v = v1 ?? v2;
        if (v === undefined || v === null || String(v).trim() === '' || String(v).trim() === '—') return '';
        return String(v).replace(/[^0-9.-]/g, '');
      };

      setFormData({
        id: item.id,
        status: item.status || 'Active',
        roId: matchedRo ? matchedRo.id : (item.roId || item.ro_id || ''),
        omcId: itemOmcId,
        toiletId: item.toiletId || '',
        toiletType: item.toiletType || item.type || 'Dispenser',
        installDate: toLocalYMD(item.installDate || item.install_date || item.created_at || ''),
        wifiName: item.wifiName || item.wifi_name || '',
        wifiPassword: item.wifiPassword || item.wifi_password || '',
        liveTemp: rawTemp,
        liveHumidity: rawHumidity,
        liveWater: rawWater,
        liveOdour: rawOdour,
        liveNh3: parseOptSensor(item.liveNh3, item.live_nh3),
        liveH2s: parseOptSensor(item.liveH2s, item.live_h2s),
        liveSmoke: parseOptSensor(item.liveSmoke, item.live_smoke),
        tempLimitLow: String(item.tempLimitLow || item.temp_limit_low || '20'),
        tempLimitMedium: tempMediumVal,
        tempLimitDanger: String(item.tempLimitDanger || item.temp_limit_danger || '41'),
        humidityLimitLow: String(item.humidityLimitLow || item.humidity_limit_low || '35'),
        humidityLimitMedium: humMediumVal,
        humidityLimitDanger: String(item.humidityLimitDanger || item.humidity_limit_danger || '76'),
        waterLevelTrigger: String(item.waterLevelTrigger || item.water_level_trigger || 'Low'),
        waterLimitLow: String(item.waterLevelTrigger || item.water_level_trigger || 'Low'),
        odourLimitLow: String(item.odourLimitLow || item.odour_limit_low || '40'),
        odourLimitMedium: odourMediumVal,
        odourLimitDanger: String(item.odourLimitDanger || item.odour_limit_danger || '71'),
        nh3LimitLow: String(item.nh3LimitLow || item.nh3_limit_low || '25'),
        nh3LimitDanger: String(item.nh3LimitDanger || item.nh3_limit_danger || '50'),
        h2sLimitLow: String(item.h2sLimitLow || item.h2s_limit_low || '10'),
        h2sLimitDanger: String(item.h2sLimitDanger || item.h2s_limit_danger || '20'),
        smokeLimitLow: String(item.smokeLimitLow || item.smoke_limit_low || '100'),
        smokeLimitDanger: String(item.smokeLimitDanger || item.smoke_limit_danger || '300')
      });
    } else {
      let defaultRoId = '';
      let defaultOmcId = '';

      if (isRoUser) {
        if (specificRo && String(specificRo.status || '').toLowerCase() === 'inactive') {
          alert(`Your assigned RO "${specificRo.name}" is Inactive. New machines cannot be registered for an Inactive RO.`);
          return;
        }
        defaultRoId = specificRo?.id || '';
        defaultOmcId = specificRo?.omc_id || specificRo?.omcId || '';
      } else if (isOmcAdmin) {
        defaultOmcId = targetOmcId ? String(targetOmcId) : (assignedOmc?.id ? String(assignedOmc.id) : '');
        const omcRos = roList.filter(ro => (!defaultOmcId || String(ro.omc_id || ro.omcId) === String(defaultOmcId)) && String(ro.status || '').toLowerCase() !== 'inactive');
        defaultRoId = omcRos.length > 0 ? (specificRo?.id && omcRos.some(r => String(r.id) === String(specificRo.id)) ? specificRo.id : omcRos[0].id) : '';
      } else {
        // Super Admin
        defaultOmcId = omcList.length > 0 ? String(omcList[0].id) : '';
        const matchingRos = roList.filter(ro => (!defaultOmcId || String(ro.omc_id || ro.omcId) === String(defaultOmcId)) && String(ro.status || '').toLowerCase() !== 'inactive');
        defaultRoId = matchingRos.length > 0 ? String(matchingRos[0].id) : '';
      }

      setFormData({
        id: '',
        status: 'Inactive',
        roId: defaultRoId,
        omcId: defaultOmcId,
        toiletId: '',
        toiletType: 'Dispenser',
        installDate: toLocalYMD(new Date()),
        wifiName: '',
        wifiPassword: '',
        liveTemp: '',
        liveHumidity: '',
        liveWater: '',
        liveOdour: '',
        liveNh3: '',
        liveH2s: '',
        liveSmoke: '',
        tempLimitLow: '20',
        tempLimitMedium: '30',
        tempLimitDanger: '41',
        humidityLimitLow: '35',
        humidityLimitMedium: '70',
        humidityLimitDanger: '76',
        waterLevelTrigger: 'Low',
        waterLimitLow: 'Low',
        odourLimitLow: '40',
        odourLimitMedium: '60',
        odourLimitDanger: '71',
        nh3LimitLow: '25',
        nh3LimitDanger: '50',
        h2sLimitLow: '10',
        h2sLimitDanger: '20',
        smokeLimitLow: '100',
        smokeLimitDanger: '300'
      });
    }
  };

  useEffect(() => {
    if (isRoUser && !formData.roId && specificRo?.id) {
      setFormData(prev => ({ ...prev, roId: specificRo.id }));
    } else if (isOmcAdmin && !formData.roId && targetOmcId) {
      const omcRos = roList.filter(ro => String(ro.omc_id || ro.omcId) === String(targetOmcId));
      const firstActive = omcRos.find(ro => String(ro.status || '').toLowerCase() !== 'inactive');
      if (firstActive || omcRos.length > 0) {
        setFormData(prev => ({ ...prev, roId: (firstActive || omcRos[0]).id }));
      }
    }
  }, [isRoUser, isOmcAdmin, specificRo, targetOmcId, roList, formData.roId]);

  const closeModal = () => {
    setModalType(null);
    setSelectedItem(null);
    setOpenedFromDashboard(false);
    setShowWifiPassword(false);
    setShowViewWifiPassword(false);
    setRemoteDuplicateId(null);
    setMachinePrefix('SBP2T');
    setFormData({ id: '', status: 'ACTIVE', roId: '', toiletId: '', toiletType: '', installDate: '', wifiName: '', wifiPassword: '', liveTemp: '', liveHumidity: '', liveWater: '', liveOdour: '', liveNh3: '', liveH2s: '', liveSmoke: '', tempLimitLow: '20', tempLimitMedium: '30', tempLimitDanger: '41', humidityLimitLow: '35', humidityLimitMedium: '70', humidityLimitDanger: '76', waterLevelTrigger: 'Low', waterLimitLow: 'Low', odourLimitLow: '40', odourLimitMedium: '60', odourLimitDanger: '71', nh3LimitLow: '25', nh3LimitDanger: '50', h2sLimitLow: '10', h2sLimitDanger: '20', smokeLimitLow: '100', smokeLimitDanger: '300' });
  };

  const handleSave = async () => {
    if (isRoUser) {
      alert("RO Managers have Read-Only access to machines.");
      return;
    }
    let activeRoId = formData.roId;
    if (!activeRoId) {
      if (isRoUser) {
        activeRoId = specificRo?.id;
      } else if (isOmcAdmin) {
        const omcRos = roList.filter(ro => !targetOmcId || String(ro.omc_id || ro.omcId) === String(targetOmcId));
        activeRoId = omcRos[0]?.id;
      } else if (roList.length > 0) {
        activeRoId = roList[0]?.id;
      }
    }

    const candidateId = String(formData.id || '').trim();
    if (!candidateId) {
      alert('Please enter Machine ID');
      return;
    }
    const isDuplicate = machines.some(m => {
      if (modalType === 'edit') {
        const isSelf = String(m.db_id || m.id) === String(selectedItem?.db_id || selectedItem?.id);
        if (isSelf) return false;
      }
      const existingName = String(m.name || m.id || '').trim().toLowerCase();
      return existingName === candidateId.toLowerCase();
    });

    if (isDuplicate || isDuplicateId) {
      alert(`Machine ID "${candidateId}" already exists! Duplicate Machine IDs are not allowed. Please enter a unique ID.`);
      return;
    }

    // Verify against global database before saving (bypass public QR rate limiter)
    if (modalType !== 'edit' || !selectedItem?.name || candidateId.toLowerCase() !== String(selectedItem.name).trim().toLowerCase()) {
      try {
        const checkRes = await api.get(`/manuals/verify?machineId=${encodeURIComponent(candidateId)}`);
        if (checkRes.data?.data?.alreadyUsed) {
          alert(`Machine ID "${candidateId}" already exists! Duplicate Machine IDs are not allowed. Please enter a unique ID.`);
          return;
        }
      } catch (e) {
        if (e?.response?.status === 409 && e?.response?.data?.data?.alreadyUsed) {
          alert(`Machine ID "${candidateId}" already exists! Duplicate Machine IDs are not allowed. Please enter a unique ID.`);
          return;
        }
      }
    }

    if (isSuperAdmin && !formData.omcId) {
      alert('Please select an OMC (Petrol Company)');
      return;
    }

    if (!activeRoId) {
      alert('Please assign an RO (Petrol Pump)');
      return;
    }

    const assignedRoObj = getRo(activeRoId);
    if (modalType === 'add' && assignedRoObj && String(assignedRoObj.status || '').toLowerCase() === 'inactive') {
      alert(`Cannot create machine for Inactive RO "${assignedRoObj.name}". Please activate this RO first.`);
      return;
    }

    if (!formData.installDate) {
      alert('Please select Installation Date');
      return;
    }

    if (!formData.tempLimitLow || !formData.tempLimitDanger) {
      alert('Please configure Temp Alert Trigger limits');
      return;
    }

    if (!formData.humidityLimitLow || !formData.humidityLimitDanger) {
      alert('Please configure Humidity Alert Trigger limits');
      return;
    }

    if (!formData.odourLimitLow || !formData.odourLimitDanger) {
      alert('Please configure Odour Alert Trigger limits');
      return;
    }

    if (!formData.nh3LimitLow || !formData.nh3LimitDanger) {
      alert('Please configure NH3 Alert Trigger limits');
      return;
    }

    if (!formData.h2sLimitLow || !formData.h2sLimitDanger) {
      alert('Please configure H2S Alert Trigger limits');
      return;
    }

    if (!formData.smokeLimitLow || !formData.smokeLimitDanger) {
      alert('Please configure Smoke Alert Trigger limits');
      return;
    }

    if (!formData.waterLevelTrigger) {
      alert('Please select Water Level Alert Trigger');
      return;
    }

    // WiFi Name (SSID) and WiFi Password are intentionally optional and not validated as mandatory

    try {
      const matchedRoObj = getRo(activeRoId);
      const roIdNum = matchedRoObj ? (matchedRoObj.id ?? matchedRoObj.db_id) : Number(activeRoId);
      const isParentRoInactive = matchedRoObj && String(matchedRoObj.status || '').toLowerCase() === 'inactive';
      const autoStatus = modalType === 'add' ? 'Inactive' : (isParentRoInactive ? 'Inactive' : (selectedItem?.status || 'Inactive'));
      const installDateVal = toLocalYMD(formData.installDate) || toLocalYMD(new Date());
      const machineName = formData.id.trim();

      const rawWaterTrigger = formData.waterLevelTrigger === 'Disabled' ? 'Disabled' : 'Low';
      const payload = {
        name: machineName,
        ro_id: roIdNum,
        roId: roIdNum,
        type: formData.toiletType || selectedItem?.type || 'Dispenser',
        status: autoStatus,
        install_date: installDateVal,
        installDate: installDateVal,
        created_at: installDateVal,
        tempLimitLow: formData.tempLimitLow || '20',
        tempLimitMedium: formData.tempLimitMedium || '30',
        tempLimitDanger: formData.tempLimitDanger || '41',
        humidityLimitLow: formData.humidityLimitLow || '35',
        humidityLimitMedium: formData.humidityLimitMedium || '70',
        humidityLimitDanger: formData.humidityLimitDanger || '76',
        waterLevelTrigger: rawWaterTrigger,
        waterLimitLow: rawWaterTrigger,
        odourLimitLow: formData.odourLimitLow || '40',
        odourLimitMedium: formData.odourLimitMedium || '60',
        odourLimitDanger: formData.odourLimitDanger || '71',
        nh3LimitLow: formData.nh3LimitLow || '25',
        nh3LimitDanger: formData.nh3LimitDanger || '50',
        h2sLimitLow: formData.h2sLimitLow || '10',
        h2sLimitDanger: formData.h2sLimitDanger || '20',
        smokeLimitLow: formData.smokeLimitLow || '100',
        smokeLimitDanger: formData.smokeLimitDanger || '300',
        wifiName: formData.wifiName || '',
        wifiPassword: formData.wifiPassword || ''
      };

      if (modalType === 'add') {
        await api.post('/machines', payload);
        toast.success(`Machine "${candidateId}" registered successfully!`);
      } else if (modalType === 'edit') {
        const dbId = selectedItem?.db_id || selectedItem?.id || formData.id;
        if (!dbId) return alert('Cannot update machine without ID');
        await api.put('/machines/' + encodeURIComponent(dbId), payload);
        toast.success('Machine updated successfully!');
      }
      closeModal();
      await fetchMachines();
      setSearchTerm('');
    } catch (err) {
      console.error("Error saving machine:", err);
      const errMsg = err.response?.data?.message || err.message || "Failed to save machine";
      alert(errMsg);
    }
  };

  const handleDelete = async (machineToDelete = null) => {
    if (isRoUser) {
      alert("RO Managers have Read-Only access to machines.");
      return;
    }
    try {
      const item = machineToDelete || selectedItem;
      if (!item) return;

      const targetId = item.id || item.name || item.db_id;
      const targetName = item.name || item.id;
      const targetDbId = item.db_id || item.id;
      if (!targetId && !targetName) return;

      if (modalType !== 'delete' && !window.confirm(`Are you sure you want to delete machine ${targetName}?`)) {
        return;
      }

      const tId = String(targetId || '').toLowerCase().trim();
      const tName = String(targetName || '').toLowerCase().trim();
      const tDbId = String(targetDbId || '').toLowerCase().trim();

      // 1. Delete via backend API first so errors are never masked as success
      await api.delete(`/machines/${encodeURIComponent(targetId)}`, {
        data: {
          id: targetId,
          name: targetName,
          db_id: targetDbId
        }
      });

      // 2. Remove exact matching machine from UI state
      setMachines(prev => prev.filter(m => {
        const mId = String(m.id || '').toLowerCase().trim();
        const mDbId = String(m.db_id || '').toLowerCase().trim();
        const mName = String(m.name || '').toLowerCase().trim();

        if (mId === tId || mId === tName || (tDbId && mId === tDbId)) return false;
        if (mDbId && (mDbId === tId || mDbId === tName || mDbId === tDbId)) return false;
        if (mName === tId || mName === tName || (tDbId && mName === tDbId)) return false;
        return true;
      }));

      // 3. Clean legacy cached localStorage entries if present
      try {
        const raw = localStorage.getItem('machines_data');
        if (raw) {
          const list = JSON.parse(raw);
          const updatedList = list.filter(m => {
            const mId = String(m.id || '').toLowerCase().trim();
            const mDbId = String(m.db_id || '').toLowerCase().trim();
            const mName = String(m.name || '').toLowerCase().trim();
            if (mId === tId || mId === tName || (tDbId && mId === tDbId)) return false;
            if (mDbId && (mDbId === tId || mDbId === tName || mDbId === tDbId)) return false;
            if (mName === tId || mName === tName || (tDbId && mName === tDbId)) return false;
            return true;
          });
          localStorage.setItem('machines_data', JSON.stringify(updatedList));

          const rawAlerts = localStorage.getItem('alerts_data');
          if (rawAlerts) {
            const aList = JSON.parse(rawAlerts);
            const updatedAlerts = aList.filter(a => {
              const aMid = String(a.machine_id || a.machineName || '').toLowerCase().trim();
              return !(aMid === tId || aMid === tName || (tDbId && aMid === tDbId));
            });
            localStorage.setItem('alerts_data', JSON.stringify(updatedAlerts));
          }
        }
      } catch (err) {
        console.warn("Direct localStorage remove error:", err);
      }

      // 4. Trigger storage events and refresh data to ensure full sync
      window.dispatchEvent(new Event('storage'));
      window.dispatchEvent(new CustomEvent('app_data_updated', { detail: { resource: 'machines', method: 'delete' } }));
      await fetchMachines();
      setCurrentPage(1);
      toast.success(`Machine "${targetName}" deleted successfully!`);
      if (modalType === 'delete') closeModal();
    } catch (err) {
      console.error("Error deleting machine:", err);
      toast.error(err?.response?.data?.message || 'Failed to delete machine.');
    }
  };

  useEffect(() => {
    if (isRoUser && (modalType === 'add' || modalType === 'edit' || modalType === 'delete')) {
      setModalType(null);
      setOpenedFromDashboard(false);
      setSelectedItem(null);
    }
  }, [isRoUser, modalType]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('action') === 'add') {
      if (!isRoUser) {
        openModal('add');
      }
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, [machines, isRoUser]);

  // Helper to format Date & Time consistently
  const formatDateDisplay = (dateVal, timeVal = '') => {
    try {
      let y, m, d, time = timeVal;
      let dateStr = dateVal;

      if (dateStr && dateStr.includes(',')) {
        const parts = dateStr.split(',');
        dateStr = parts[0].trim();
        if (!time || time === '--') {
          time = parts[1].trim();
        }
      }

      if (dateStr && dateStr.includes('/')) {
        const parts = dateStr.split('/');
        d = parseInt(parts[0], 10);
        m = parseInt(parts[1], 10) - 1;
        y = parseInt(parts[2], 10);
      } else if (dateStr && dateStr.includes('-')) {
        const parts = dateStr.split('-');
        y = parseInt(parts[0], 10);
        m = parseInt(parts[1], 10) - 1;
        d = parseInt(parts[2], 10);
      }

      if (y && m !== undefined && !isNaN(m) && d) {
        const dateObj = new Date(y, m, d);
        const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
        const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
        const dayName = dayNames[dateObj.getDay()] || '';
        const dayFormatted = String(d).padStart(2, '0');
        const formattedDate = `${dayFormatted} ${monthNames[m]} ${y}`;
        const cleanTime = (time && time !== '--' && !time.includes('/')) ? time : '';

        return {
          formatted: formattedDate,
          sub: cleanTime ? `${cleanTime} • ${dayName}` : dayName
        };
      }
    } catch (e) { }

    return {
      formatted: dateVal || 'N/A',
      sub: timeVal && timeVal !== '--' ? `${timeVal}` : ''
    };
  };

  const handleDownloadMachineManual = async (machine) => {
    if (!machine) return;
    await exportMachineManualPDF(machine, {
      omcName: getClientNameByRo(machine.roId || machine.ro_id, machine),
      roName: getRoName(machine.roId || machine.ro_id)
    });
  };

  const handleExportPDF = () => {
    if (filteredMachines.length === 0) {
      alert('No data available to generate PDF.');
      return;
    }

    const columns = [
      'MACHINE ID',
      ...(!isRoUser && !isOmcAdmin ? ['OMC'] : []),
      ...(!isRoUser ? ['ASSIGNED RO'] : []),
      'STATUS',
      'RATING'
    ];
    const rows = filteredMachines.map(m => {
      const parentRo = getRo(m.roId);
      const isRoInactive = (m.ro_status && String(m.ro_status).toLowerCase() === 'inactive') || (parentRo && String(parentRo.status || '').toLowerCase() === 'inactive');
      const s = isRoInactive ? 'INACTIVE' : String(m.status || '').trim().toUpperCase();
      const isActive = !isRoInactive && (s === 'ACTIVE' || s === 'ONLINE' || s === 'RUNNING' || s === 'OPERATIONAL');
      const rating = getMachineRating(m);
      return [
        m.id || m.name || 'Machine',
        ...(!isRoUser && !isOmcAdmin ? [getClientNameByRo(m.roId) || 'OMC'] : []),
        ...(!isRoUser ? [getRoName(m.roId) || 'Unassigned'] : []),
        isActive ? 'Active' : 'Inactive',
        `${Number(rating || 5.0).toFixed(1)} / 5.0`
      ];
    });

    exportToPDF(
      'IoT Machines Inventory Report',
      columns,
      rows,
      {
        clientName: (isOmcAdmin || isRoUser) && assignedOmc ? (assignedOmc.name?.toUpperCase() || 'OMC') : undefined,
        generatedBy: getGeneratedByLabel(user)
      }
    );
  };

  const handlePrint = () => {
    window.print();
  };

  return (
    <div className="responsive-page" style={{ padding: '0.5rem 2rem 2rem 2rem', animation: 'fadeIn 0.5s ease-in', maxWidth: '1400px', margin: '0 auto', color: 'var(--text-primary)' }}>
      {/* Print Specific CSS */}
      <style>{`
        @media screen {
          .print-only-table, thead.print-only-head {
            display: none !important;
          }
        }
        @media print {
          @page {
            size: A4 portrait;
            margin: 10mm;
          }
          .no-print, .screen-table-head, .screen-table-body {
            display: none !important;
          }
          thead.print-only-head {
            display: table-header-group !important;
          }
          tbody.print-only-table {
            display: table-row-group !important;
          }
          body {
            background: #ffffff !important;
            color: #000000 !important;
          }
          table {
            border-collapse: collapse !important;
            width: 100% !important;
          }
          th, td {
            border: 1px solid #cbd5e1 !important;
            padding: 8px !important;
          }
        }
      `}</style>

      {/* Corporate Print Header with Logos */}
      <PrintHeader
        title="IOT MACHINES INVENTORY & STATUS REPORT"
      />

      {/* Background content - hidden during instant action modal to prevent header/footer flash */}
      <div style={{ opacity: (modalType && openedFromDashboard) ? 0 : 1, transition: 'opacity 0.2s' }}>
        {/* Header */}
        <div className="no-print page-header-row" style={{ marginBottom: '2rem', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '1rem' }}>
          <div>
            <h1 style={{ fontSize: '1.875rem', fontWeight: 'bold', display: 'flex', alignItems: 'center', gap: '0.75rem', color: 'var(--text-primary)', margin: '0 0 0.5rem 0', flexWrap: 'wrap' }}>
              <Cpu color="#8b5cf6" size={32} />
              IoT Machines
            </h1>
            <p style={{ color: 'var(--text-secondary)', margin: 0 }}>Manage IoT sensors, monitor live telemetry, and configure alert thresholds.</p>
          </div>
          <div className="page-header-actions" style={{ display: 'flex', gap: '0.75rem' }}>
            <button
              onClick={handleExportPDF}
              title="Export High-Definition PDF Report with Logos"
              style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', padding: '0.5rem 1rem', background: 'var(--surface-bg)', color: '#ef4444', border: '1px solid #ef4444', borderRadius: '6px', cursor: 'pointer', fontWeight: '500' }}
            >
              <Download size={16} color="#ef4444" /> PDF
            </button>
          </div>
        </div>

        {/* Tabs & Add Button */}
        <div className="tabs-with-action" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid var(--border-color)', marginBottom: '1.5rem', paddingBottom: '0.5rem', flexWrap: 'wrap', gap: '0.75rem' }}>
          <div style={{ display: 'flex', gap: '2rem' }}>
            <div
              onClick={() => setActiveTab('Machines')}
              style={{
                display: 'flex', alignItems: 'center', gap: '0.5rem', cursor: 'pointer',
                color: activeTab === 'Machines' ? '#8b5cf6' : 'var(--text-secondary)',
                fontWeight: activeTab === 'Machines' ? '600' : '500',
                borderBottom: activeTab === 'Machines' ? '2px solid #8b5cf6' : 'none',
                paddingBottom: '0.5rem',
                marginBottom: '-0.6rem'
              }}
            >
              <Cpu size={18} />
              Machine List
            </div>
          </div>
          {!isRoUser && (
            <button onClick={() => openModal('add')} style={{
              display: 'flex', alignItems: 'center', gap: '0.5rem',
              backgroundColor: '#8b5cf6', color: 'white', border: 'none',
              padding: '0.6rem 1.25rem', borderRadius: '0.5rem', cursor: 'pointer', fontWeight: '500'
            }} className="hover-lift">
              <Plus size={18} />
              Register Machine
            </button>
          )}
        </div>

        {/* Search & Filter Bar */}
        <div className="filter-bar-responsive" style={{ display: 'flex', gap: '1rem', marginBottom: '1.5rem', flexWrap: 'wrap' }}>
          <div style={{ position: 'relative', flex: '1 1 240px', minWidth: 0 }}>
            <Search style={{ position: 'absolute', left: '1rem', top: '50%', transform: 'translateY(-50%)', color: 'var(--text-secondary)' }} size={20} />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder={isRoUser ? "Search machines by ID..." : isOmcAdmin ? "Search machines by ID or RO..." : "Search machines by ID, RO, or OMC..."}
              autoComplete="off"
              style={{
                width: '100%', padding: '0.85rem 2.5rem 0.85rem 3rem',
                borderRadius: '0.5rem', border: '1px solid var(--border-color)',
                backgroundColor: 'var(--surface-bg)', color: 'var(--text-primary)', outline: 'none'
              }}
            />
            {searchTerm && (
              <button
                onClick={() => setSearchTerm('')}
                style={{
                  position: 'absolute', right: '0.75rem', top: '50%', transform: 'translateY(-50%)',
                  background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--text-secondary)',
                  display: 'flex', alignItems: 'center', justifyContent: 'center'
                }}
                title="Clear search"
              >
                <X size={16} />
              </button>
            )}
          </div>
        </div>

        {/* Table */}
        <div style={{ background: 'var(--surface-bg)', borderRadius: '12px', border: '1px solid var(--border-color)', overflow: 'hidden' }}>
          <div className="table-scroll-wrap">
            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
              {/* Header for normal screen */}
              <thead className="screen-table-head">
                <tr style={{ borderBottom: '1px solid var(--border-color)', fontSize: '0.75rem', color: 'var(--text-secondary)', textTransform: 'uppercase', backgroundColor: 'rgba(0,0,0,0.02)' }}>
                  <th style={{ padding: '1.25rem 1.5rem', fontWeight: '700' }}>MACHINE ID</th>
                  {!isRoUser && !isOmcAdmin && <th style={{ padding: '1.25rem 1.5rem', fontWeight: '700' }}>OMC</th>}
                  {!isRoUser && <th style={{ padding: '1.25rem 1.5rem', fontWeight: '700' }}>ASSIGNED RO</th>}
                  <th style={{ padding: '1.25rem 1.5rem', fontWeight: '700', textAlign: 'center' }}>STATUS</th>
                  <th style={{ padding: '1.25rem 1.5rem', fontWeight: '700', textAlign: 'center' }}>RATING</th>
                  <th style={{ padding: '1.25rem 1.5rem', fontWeight: '700', textAlign: 'center' }}>ACTIONS</th>
                </tr>
              </thead>

              {/* Header for @media print */}
              <thead className="print-only-head">
                <tr style={{ borderBottom: '2px solid #047857', fontSize: '9pt', color: '#ffffff', textTransform: 'uppercase', backgroundColor: '#059669' }}>
                  <th style={{ padding: '8px 10px', fontWeight: '700' }}>MACHINE ID</th>
                  {!isRoUser && !isOmcAdmin && <th style={{ padding: '8px 10px', fontWeight: '700' }}>OMC</th>}
                  {!isRoUser && <th style={{ padding: '8px 10px', fontWeight: '700' }}>ASSIGNED RO</th>}
                  <th style={{ padding: '8px 10px', fontWeight: '700', textAlign: 'center' }}>STATUS</th>
                  <th style={{ padding: '8px 10px', fontWeight: '700', textAlign: 'center' }}>RATING</th>
                </tr>
              </thead>

              <tbody className="screen-table-body">
                {currentMachines.length > 0 ? currentMachines.map((machine, index) => {
                  const parentRo = getRo(machine.roId);
                  const isRoInactive = (machine.ro_status && String(machine.ro_status).toLowerCase() === 'inactive') || (parentRo && String(parentRo.status || '').toLowerCase() === 'inactive');
                  const s = isRoInactive ? 'INACTIVE' : String(machine.status || '').trim().toUpperCase();
                  const isActive = !isRoInactive && (s === 'ACTIVE' || s === 'ONLINE' || s === 'RUNNING' || s === 'OPERATIONAL');
                  const rating = getMachineRating(machine);
                  const isHigh = rating >= 4.5;
                  return (
                    <tr key={machine.id} style={{ borderBottom: '1px solid var(--border-color)' }}>
                      <td style={{ padding: '1.25rem 1.5rem', fontWeight: '600', color: 'var(--text-primary)' }}>{machine.id}</td>
                      {!isRoUser && !isOmcAdmin && (
                        <td style={{ padding: '1.25rem 1.5rem', color: 'var(--text-secondary)' }}>
                          {getClientNameByRo(machine.roId, machine)}
                        </td>
                      )}
                      {!isRoUser && (
                        <td style={{ padding: '1.25rem 1.5rem' }}>
                          <span style={{ backgroundColor: 'rgba(139, 92, 246, 0.1)', color: '#8b5cf6', padding: '0.3rem 0.8rem', borderRadius: '4px', fontSize: '0.8rem', fontWeight: '600' }}>
                            {getRoName(machine.roId) || 'Unassigned'}
                          </span>
                        </td>
                      )}
                      <td style={{ padding: '1.25rem 1.5rem', textAlign: 'center' }}>
                        {isActive ? (
                          <span style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '6px',
                            padding: '0.35rem 0.85rem',
                            borderRadius: '9999px',
                            fontSize: '0.8rem',
                            fontWeight: '600',
                            backgroundColor: 'rgba(16, 185, 129, 0.12)',
                            color: '#10b981',
                            border: '1px solid rgba(16, 185, 129, 0.3)'
                          }}>
                            <span style={{ width: '7px', height: '7px', borderRadius: '50%', backgroundColor: '#10b981', display: 'inline-block', boxShadow: '0 0 6px rgba(16, 185, 129, 0.6)' }}></span>
                            Active
                          </span>
                        ) : (
                          <span style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '6px',
                            padding: '0.35rem 0.85rem',
                            borderRadius: '9999px',
                            fontSize: '0.8rem',
                            fontWeight: '600',
                            backgroundColor: 'rgba(239, 68, 68, 0.12)',
                            color: '#ef4444',
                            border: '1px solid rgba(239, 68, 68, 0.3)'
                          }}>
                            <span style={{ width: '7px', height: '7px', borderRadius: '50%', backgroundColor: '#ef4444', display: 'inline-block' }}></span>
                            Inactive
                          </span>
                        )}
                      </td>
                      <td style={{ padding: '1.25rem 1.5rem', textAlign: 'center' }}>
                        <div style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '5px',
                          padding: '0.35rem 0.75rem',
                          borderRadius: '8px',
                          background: isHigh ? 'rgba(245, 158, 11, 0.12)' : 'rgba(16, 185, 129, 0.12)',
                          border: isHigh ? '1px solid rgba(245, 158, 11, 0.3)' : '1px solid rgba(16, 185, 129, 0.3)'
                        }}>
                          <Star size={14} fill="#f59e0b" color="#f59e0b" />
                          <span style={{
                            fontWeight: '800',
                            fontSize: '0.85rem',
                            color: isHigh ? '#d97706' : '#10b981'
                          }}>
                            {rating.toFixed(1)}
                          </span>
                        </div>
                      </td>
                      <td style={{ padding: '1.25rem 1.5rem' }}>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.75rem' }}>
                          {isSuperAdmin && (
                            <button
                              onClick={() => handleDownloadMachineManual(machine)}
                              title="Download Machine Manual (1-Page QR PDF)"
                              style={{ background: 'rgba(37, 99, 235, 0.08)', border: '1px solid rgba(37, 99, 235, 0.3)', borderRadius: '4px', padding: '0.35rem', cursor: 'pointer', color: '#2563eb', display: 'flex', alignItems: 'center', justifyContent: 'center', transition: 'all 0.2s' }}
                            >
                              <FileDown size={16} />
                            </button>
                          )}
                          <button onClick={() => openModal('qr', machine)} title="Customer Feedback QR Code" style={{ background: 'transparent', border: '1px solid var(--border-color)', borderRadius: '4px', padding: '0.35rem', cursor: 'pointer', color: '#10b981', display: 'flex', alignItems: 'center', justifyContent: 'center', transition: 'all 0.2s' }}>
                            <QrCode size={16} />
                          </button>
                          <button onClick={() => openModal('view', machine)} title="View Details" style={{ background: 'transparent', border: '1px solid var(--border-color)', borderRadius: '4px', padding: '0.35rem', cursor: 'pointer', color: '#8b5cf6', display: 'flex', alignItems: 'center', justifyContent: 'center', transition: 'all 0.2s' }}>
                            <Eye size={16} />
                          </button>
                          {!isRoUser && (
                            <>
                              <button onClick={() => openModal('edit', machine)} title="Edit" style={{ background: 'transparent', border: '1px solid var(--border-color)', borderRadius: '4px', padding: '0.35rem', cursor: 'pointer', color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', justifyContent: 'center', transition: 'all 0.2s' }}>
                                <Edit size={16} />
                              </button>
                              <button onClick={() => openModal('delete', machine)} title="Delete" style={{ background: '#ef4444', border: 'none', borderRadius: '4px', padding: '0.35rem', cursor: 'pointer', color: 'white', display: 'flex', alignItems: 'center', justifyContent: 'center', transition: 'all 0.2s' }}>
                                <Trash2 size={16} />
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                }) : (
                  <tr>
                    <td colSpan={isRoUser ? "4" : (isOmcAdmin ? "5" : "6")} style={{ padding: '3rem', textAlign: 'center', color: 'var(--text-secondary)' }}>
                      No Machines found matching "{searchTerm}"
                    </td>
                  </tr>
                )}
              </tbody>

              {/* Full dataset for @media print */}
              <tbody className="print-only-table">
                {filteredMachines.length > 0 ? filteredMachines.map((machine, index) => {
                  const parentRo = getRo(machine.roId);
                  const isRoInactive = (machine.ro_status && String(machine.ro_status).toLowerCase() === 'inactive') || (parentRo && String(parentRo.status || '').toLowerCase() === 'inactive');
                  const s = isRoInactive ? 'INACTIVE' : String(machine.status || '').trim().toUpperCase();
                  const isActive = !isRoInactive && (s === 'ACTIVE' || s === 'ONLINE' || s === 'RUNNING' || s === 'OPERATIONAL');
                  const rating = getMachineRating(machine);
                  return (
                    <tr key={`print-m-${index}`} style={{ borderBottom: '1px solid #cbd5e1' }}>
                      <td style={{ padding: '8px 10px', fontWeight: 'bold', color: '#1e293b', fontSize: '9pt' }}>{machine.id}</td>
                      {!isRoUser && !isOmcAdmin && <td style={{ padding: '8px 10px', color: '#334155', fontSize: '9pt' }}>{getClientNameByRo(machine.roId)}</td>}
                      {!isRoUser && <td style={{ padding: '8px 10px', color: '#334155', fontSize: '9pt' }}>{getRoName(machine.roId) || 'Unassigned'}</td>}
                      <td style={{ padding: '8px 10px', color: isActive ? '#059669' : '#e11d48', fontWeight: 'bold', fontSize: '9pt', textAlign: 'center' }}>{isActive ? 'Active' : 'Inactive'}</td>
                      <td style={{ padding: '8px 10px', color: '#d97706', fontWeight: 'bold', fontSize: '9pt', textAlign: 'center' }}>★ {Number(rating || 5.0).toFixed(1)}</td>
                    </tr>
                  );
                }) : null}
              </tbody>
            </table>
          </div>

          {/* Pagination Controls */}
          <div className="responsive-pagination" style={{ padding: '1rem 1.5rem', display: 'flex', justifyContent: 'center', alignItems: 'center', borderTop: '1px solid var(--border-color)', backgroundColor: 'rgba(0,0,0,0.01)' }}>
            <div style={{ display: 'flex', gap: '0.5rem' }}>
              <button
                onClick={() => setCurrentPage(prev => Math.max(prev - 1, 1))}
                disabled={currentPage === 1}
                style={{ padding: '0.5rem 1rem', border: '1px solid var(--border-color)', borderRadius: '6px', background: currentPage === 1 ? 'var(--border-color)' : 'var(--surface-bg)', cursor: currentPage === 1 ? 'not-allowed' : 'pointer', color: 'var(--text-primary)', fontWeight: '500' }}
              >
                Previous
              </button>
              <div style={{ display: 'flex', alignItems: 'center', padding: '0 0.5rem', fontWeight: '600', color: 'var(--text-primary)' }}>
                {currentPage} / {Math.max(totalPages, 1)}
              </div>
              <button
                onClick={() => setCurrentPage(prev => Math.min(prev + 1, totalPages))}
                disabled={currentPage === totalPages || totalPages === 0}
                style={{ padding: '0.5rem 1rem', border: '1px solid var(--border-color)', borderRadius: '6px', background: currentPage === totalPages || totalPages === 0 ? 'var(--border-color)' : 'var(--surface-bg)', cursor: currentPage === totalPages || totalPages === 0 ? 'not-allowed' : 'pointer', color: 'var(--text-primary)', fontWeight: '500' }}
              >
                Next
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Modal Overlay - instant top-level rendering with backdrop blur */}
      {modalType && (
        <div className="modal-overlay" style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(15, 23, 42, 0.75)', backdropFilter: 'blur(8px)', WebkitBackdropFilter: 'blur(8px)', zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center', overflowY: 'auto', padding: '1rem' }}>
          <div className="modal-content" style={{
            background: 'var(--surface-bg)',
            borderRadius: '16px',
            width: '100%',
            maxWidth: (modalType === 'view' || modalType === 'qr') ? '660px' : '640px',
            maxHeight: '90vh',
            display: 'flex',
            flexDirection: 'column',
            boxShadow: '0 25px 50px -12px rgba(0,0,0,0.3)',
            border: '1px solid var(--border-color)',
            margin: 'auto',
            overflow: 'hidden'
          }}>

            <div className="modal-header-bar" style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              padding: '1.25rem 1.75rem',
              borderBottom: '1px solid var(--border-color)',
              flexShrink: 0
            }}>
              <h2 style={{ margin: 0, fontSize: '1.25rem', fontWeight: 'bold', color: 'var(--text-primary)' }}>
                {modalType === 'add' && 'Register New Machine'}
                {modalType === 'edit' && 'Edit Machine Details'}
                {modalType === 'view' && 'Machine Details'}
                {modalType === 'qr' && 'Customer Feedback QR Code'}
                {modalType === 'delete' && 'Confirm Deletion'}
              </h2>
              <button onClick={closeModal} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', padding: '4px', borderRadius: '6px' }}>
                <X size={20} />
              </button>
            </div>

            <div className="modal-scroll-body" style={{ padding: '1.5rem 1.75rem', overflowY: 'auto', flex: 1 }}>

              {/* Modal Content - ADD/EDIT Config */}
              {(modalType === 'add' || modalType === 'edit') && (
                <RegisterMachineFormFields
                  mode={modalType}
                  formData={formData}
                  setFormData={setFormData}
                  isDuplicateId={isDuplicateId}
                  isSuperAdmin={isSuperAdmin}
                  isOmcAdmin={isOmcAdmin}
                  isRoUser={isRoUser}
                  omcList={omcList}
                  roList={roList}
                  assignedOmc={assignedOmc}
                  specificRo={specificRo}
                  targetOmcId={targetOmcId}
                  getClientNameByRo={getClientNameByRo}
                  getRoName={getRoName}
                  onCancel={closeModal}
                  onSave={handleSave}
                />
              )}

              {/* Modal Content - VIEW Details */}
              {modalType === 'view' && selectedItem && (() => {
                const selectedAlerts = getMachineAlerts(selectedItem);
                const itemRating = getMachineRating(selectedItem);
                const isFlawlessClean = selectedAlerts.length === 0 && itemRating >= 4.5;
                const hasAlerts = selectedAlerts.length > 0;

                return (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
                    <div style={{ border: '1px solid var(--border-color)', borderRadius: '10px', overflow: 'hidden' }}>

                      <div className="view-detail-row">
                        <div className="view-detail-label">Machine ID</div>
                        <div className="view-detail-value" style={{ fontWeight: '700' }}>{selectedItem.id}</div>
                      </div>

                      {!isRoUser && !isOmcAdmin && (
                        <div className="view-detail-row">
                          <div className="view-detail-label">OMC</div>
                          <div className="view-detail-value" style={{ fontWeight: '600' }}>{getClientNameByRo(selectedItem.roId)}</div>
                        </div>
                      )}

                      <div className="view-detail-row">
                        <div className="view-detail-label">Assigned RO</div>
                        <div className="view-detail-value" style={{ fontWeight: '600' }}>{getRoName(selectedItem.roId) || 'Unassigned'}</div>
                      </div>

                      <div className="view-detail-row">
                        <div className="view-detail-label">Installation Date</div>
                        <div className="view-detail-value" style={{ fontWeight: '600' }}>{formatDisplayDate(selectedItem.installDate)}</div>
                      </div>

                      <div className="view-detail-row">
                        <div className="view-detail-label">Status</div>
                        <div className="view-detail-value" style={{ fontWeight: '700' }}>
                          {(() => {
                            const parentRo = getRo(selectedItem.roId);
                            const isRoInactive = (selectedItem.ro_status && String(selectedItem.ro_status).toLowerCase() === 'inactive') || (parentRo && String(parentRo.status || '').toLowerCase() === 'inactive');
                            const s = String(selectedItem.status || '').trim().toUpperCase();
                            const isActive = !isRoInactive && ['ACTIVE', 'ONLINE', 'RUNNING', 'OPERATIONAL'].includes(s);
                            return isActive ? (
                              <span style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '6px',
                                padding: '0.2rem 0.65rem',
                                borderRadius: '9999px',
                                fontSize: '0.75rem',
                                fontWeight: '600',
                                backgroundColor: 'rgba(16, 185, 129, 0.12)',
                                color: '#10b981',
                                border: '1px solid rgba(16, 185, 129, 0.3)'
                              }}>
                                <span style={{ width: '6px', height: '6px', borderRadius: '50%', backgroundColor: '#10b981', display: 'inline-block' }}></span>
                                Active
                              </span>
                            ) : (
                              <span style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '6px',
                                padding: '0.2rem 0.65rem',
                                borderRadius: '9999px',
                                fontSize: '0.75rem',
                                fontWeight: '600',
                                backgroundColor: 'rgba(239, 68, 68, 0.12)',
                                color: '#ef4444',
                                border: '1px solid rgba(239, 68, 68, 0.3)'
                              }}>
                                <span style={{ width: '6px', height: '6px', borderRadius: '50%', backgroundColor: '#ef4444', display: 'inline-block' }}></span>
                                Inactive
                              </span>
                            );
                          })()}
                        </div>
                      </div>


                      <div className="view-detail-row">
                        <div className="view-detail-label">WiFi SSID</div>
                        <div className="view-detail-value" style={{ fontWeight: '600' }}>{selectedItem.wifiName || selectedItem.wifi_name || 'Not Configured'}</div>
                      </div>

                      <div className="view-detail-row" style={{ alignItems: 'center' }}>
                        <div className="view-detail-label">WiFi Password</div>
                        <div className="view-detail-value" style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                          {(() => {
                            const pwd = selectedItem.wifiPassword || selectedItem.wifi_password || '';
                            const hasWifi = Boolean(selectedItem.wifiName || selectedItem.wifi_name);
                            if (!pwd) {
                              return (
                                <span style={{ color: 'var(--text-secondary)', fontSize: '0.875rem', fontStyle: 'italic' }}>
                                  {hasWifi ? 'Hidden for security (Update in Edit)' : 'Not Set'}
                                </span>
                              );
                            }
                            return (
                              <>
                                <span style={{
                                  fontFamily: showViewWifiPassword ? 'inherit' : 'monospace',
                                  letterSpacing: showViewWifiPassword ? 'normal' : '2px',
                                  fontWeight: showViewWifiPassword ? '600' : 'bold',
                                  fontSize: showViewWifiPassword ? '0.875rem' : '1.1rem',
                                  color: 'var(--text-primary)'
                                }}>
                                  {showViewWifiPassword ? pwd : '••••••••'}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => setShowViewWifiPassword(prev => !prev)}
                                  style={{
                                    background: 'none',
                                    border: 'none',
                                    cursor: 'pointer',
                                    padding: '4px',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    color: showViewWifiPassword ? '#6366f1' : 'var(--text-secondary)',
                                    borderRadius: '4px',
                                    transition: 'color 0.2s'
                                  }}
                                  title={showViewWifiPassword ? "Hide password" : "Show password"}
                                >
                                  {showViewWifiPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                                </button>
                              </>
                            );
                          })()}
                        </div>
                      </div>

                      {/* Hygiene Rating Row */}
                      <div className="view-detail-row" style={{ alignItems: 'center' }}>
                        <div className="view-detail-label">Hygiene Rating</div>
                        <div className="view-detail-value" style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
                          <div style={{ display: 'flex', alignItems: 'center' }}>
                            {renderRatingStars(itemRating, 16)}
                          </div>
                          <span style={{
                            padding: '0.2rem 0.6rem',
                            borderRadius: '6px',
                            background: itemRating >= 4.5 ? 'rgba(245, 158, 11, 0.15)' : 'rgba(16, 185, 129, 0.12)',
                            color: itemRating >= 4.5 ? '#d97706' : '#10b981',
                            fontWeight: '800',
                            fontSize: '0.82rem'
                          }}>
                            {itemRating.toFixed(1)} / 5.0
                          </span>
                          {itemRating >= 4.8 && (
                            <span style={{ fontSize: '0.75rem', color: '#f59e0b', fontWeight: '700', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                              <Sparkles size={13} /> Top Cleanliness
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Clean Status Row */}
                      <div className="view-detail-row" style={{ alignItems: 'center' }}>
                        <div className="view-detail-label">Clean Status</div>
                        <div className="view-detail-value">
                          {isFlawlessClean ? (
                            <span style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '6px',
                              padding: '0.3rem 0.8rem',
                              borderRadius: '9999px',
                              fontSize: '0.78rem',
                              fontWeight: '700',
                              backgroundColor: 'rgba(16, 185, 129, 0.12)',
                              color: '#10b981',
                              border: '1px solid rgba(16, 185, 129, 0.3)'
                            }}>
                              <CheckCircle2 size={15} />
                              100% Clean & Spotless (0 Active Alerts)
                            </span>
                          ) : hasAlerts ? (
                            <span style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '6px',
                              padding: '0.3rem 0.8rem',
                              borderRadius: '9999px',
                              fontSize: '0.78rem',
                              fontWeight: '700',
                              backgroundColor: 'rgba(239, 68, 68, 0.12)',
                              color: '#ef4444',
                              border: '1px solid rgba(239, 68, 68, 0.3)'
                            }}>
                              <AlertTriangle size={15} />
                              {selectedAlerts.length} Alert(s) Detected • Needs Cleaning
                            </span>
                          ) : (
                            <span style={{
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '6px',
                              padding: '0.3rem 0.8rem',
                              borderRadius: '9999px',
                              fontSize: '0.78rem',
                              fontWeight: '700',
                              backgroundColor: 'rgba(245, 158, 11, 0.12)',
                              color: '#d97706',
                              border: '1px solid rgba(245, 158, 11, 0.3)'
                            }}>
                              <Sparkles size={15} />
                              Standard Hygiene ({itemRating.toFixed(1)} Rating)
                            </span>
                          )}
                        </div>
                      </div>
                    </div>



                    {/* LIVE DATA SECTION */}
                    <div>
                      <div style={{ borderBottom: '1px solid var(--border-color)', paddingBottom: '0.4rem', marginBottom: '0.75rem' }}>
                        <h3 style={{ fontSize: '0.95rem', fontWeight: 'bold', color: 'var(--text-primary)', margin: 0, letterSpacing: '0.5px' }}>LIVE DATA</h3>
                      </div>

                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: '0.75rem' }}>
                        {(() => {
                          const isMissing = (val) => val === undefined || val === null || String(val).trim() === '' || String(val).trim() === '—';
                          const formatUnitVal = (val, unit) => {
                            if (isMissing(val)) return '—';
                            const str = String(val).trim();
                            return unit && !str.includes(unit.trim()) ? `${str}${unit}` : str;
                          };
                          const rawTemp = selectedItem.liveTemp ?? selectedItem.live_temp;
                          const rawWater = selectedItem.liveWater ?? selectedItem.live_water;
                          const rawWaterMissing = isMissing(rawWater);
                          const rawWaterLower = String(rawWater ?? '').trim().toLowerCase();
                          const rawWaterNum = rawWaterLower === '' ? NaN : Number(rawWaterLower.replace('%', '').trim());
                          const isLowWater = !rawWaterMissing && (
                            rawWaterLower === '0' ||
                            rawWaterLower.includes('empty') ||
                            (rawWaterLower.includes('low') && !rawWaterLower.includes('normal')) ||
                            (rawWaterLower !== '1' && !rawWaterLower.includes('normal') && !isNaN(rawWaterNum) && rawWaterNum <= 25)
                          );
                          const rawHumidity = selectedItem.liveHumidity ?? selectedItem.live_humidity;
                          const rawOdour = selectedItem.liveOdour ?? selectedItem.live_odour;
                          const rawNh3 = selectedItem.liveNh3 ?? selectedItem.live_nh3;
                          const rawH2s = selectedItem.liveH2s ?? selectedItem.live_h2s;
                          const rawSmoke = selectedItem.liveSmoke ?? selectedItem.live_smoke;
                          return (
                            <>
                              <div style={{ padding: '0.75rem 1rem', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'var(--surface-bg)' }}>
                                <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginBottom: '0.25rem', fontWeight: '500' }}>Live Temperature</div>
                                <div style={{ fontSize: '1rem', fontWeight: '700', color: 'var(--text-primary)' }}>{formatUnitVal(rawTemp, '°C')}</div>
                              </div>

                              <div style={{ padding: '0.75rem 1rem', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'var(--surface-bg)' }}>
                                <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginBottom: '0.25rem', fontWeight: '500' }}>Live Water Level</div>
                                <div style={{
                                  fontSize: '1rem',
                                  fontWeight: '700',
                                  color: rawWaterMissing ? 'var(--text-secondary)' : (isLowWater ? '#3b82f6' : '#10b981')
                                }}>
                                  {rawWaterMissing ? '—' : (isLowWater ? 'Low' : 'Normal')}
                                </div>
                              </div>

                              <div style={{ padding: '0.75rem 1rem', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'var(--surface-bg)' }}>
                                <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginBottom: '0.25rem', fontWeight: '500' }}>Live Humidity</div>
                                <div style={{ fontSize: '1rem', fontWeight: '700', color: 'var(--text-primary)' }}>{formatUnitVal(rawHumidity, '%')}</div>
                              </div>

                              <div style={{ padding: '0.75rem 1rem', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'var(--surface-bg)' }}>
                                <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginBottom: '0.25rem', fontWeight: '500' }}>Live VOC / Odour</div>
                                <div style={{ fontSize: '1rem', fontWeight: '700', color: '#10b981' }}>
                                  {isMissing(rawOdour)
                                    ? '—'
                                    : (String(rawOdour).includes('PPM') || String(rawOdour).trim().toLowerCase() === 'normal'
                                      ? rawOdour
                                      : `${rawOdour} PPM`)}
                                </div>
                              </div>

                              <div style={{ padding: '0.75rem 1rem', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'var(--surface-bg)' }}>
                                <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginBottom: '0.25rem', fontWeight: '500' }}>Live NH3</div>
                                <div style={{ fontSize: '1rem', fontWeight: '700', color: '#0284c7' }}>
                                  {formatUnitVal(rawNh3, ' PPM')}
                                </div>
                              </div>

                              <div style={{ padding: '0.75rem 1rem', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'var(--surface-bg)' }}>
                                <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginBottom: '0.25rem', fontWeight: '500' }}>Live H2S</div>
                                <div style={{ fontSize: '1rem', fontWeight: '700', color: '#8b5cf6' }}>
                                  {formatUnitVal(rawH2s, ' PPM')}
                                </div>
                              </div>

                              <div style={{ padding: '0.75rem 1rem', borderRadius: '8px', border: '1px solid var(--border-color)', background: 'var(--surface-bg)' }}>
                                <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)', marginBottom: '0.25rem', fontWeight: '500' }}>Live Smoke</div>
                                <div style={{ fontSize: '1rem', fontWeight: '700', color: '#ea580c' }}>
                                  {formatUnitVal(rawSmoke, ' PPM')}
                                </div>
                              </div>
                            </>
                          );
                        })()}
                      </div>
                    </div>

                    {/* ALERT THRESHOLDS CONFIGURATION SECTION */}
                    <div>
                      <div style={{ borderBottom: '1px solid var(--border-color)', paddingBottom: '0.4rem', marginBottom: '0.75rem' }}>
                        <h3 style={{ fontSize: '0.95rem', fontWeight: 'bold', color: 'var(--text-primary)', margin: 0 }}>Alert Thresholds Configuration</h3>
                      </div>

                      <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
                        {/* Temp Limits */}
                        <div>
                          <div style={{ fontSize: '0.8rem', fontWeight: '600', color: 'var(--text-secondary)', marginBottom: '0.4rem' }}>Temp Alert Trigger (°C Limits)</div>
                          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '0.75rem' }}>
                            <div style={{ padding: '0.6rem 0.8rem', borderRadius: '8px', border: '1px solid #10b981', background: 'rgba(16,185,129,0.05)' }}>
                              <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', fontWeight: '500' }}>Low Alert (≤20°C)</div>
                              <div style={{ fontSize: '0.9rem', fontWeight: '700', color: '#10b981', marginTop: '2px' }}>{selectedItem.tempLimitLow || '20'}°C</div>
                            </div>
                            <div style={{ padding: '0.6rem 0.8rem', borderRadius: '8px', border: '1px solid #ef4444', background: 'rgba(239,68,68,0.05)' }}>
                              <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', fontWeight: '500' }}>Danger Alert (≥41°C)</div>
                              <div style={{ fontSize: '0.9rem', fontWeight: '700', color: '#ef4444', marginTop: '2px' }}>{selectedItem.tempLimitDanger || '41'}°C</div>
                            </div>
                          </div>
                        </div>

                        {/* Humidity Limits */}
                        <div>
                          <div style={{ fontSize: '0.8rem', fontWeight: '600', color: 'var(--text-secondary)', marginBottom: '0.4rem' }}>Humidity Alert Trigger (% Limits)</div>
                          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '0.75rem' }}>
                            <div style={{ padding: '0.6rem 0.8rem', borderRadius: '8px', border: '1px solid #10b981', background: 'rgba(16,185,129,0.05)' }}>
                              <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', fontWeight: '500' }}>Low Alert (≤35%)</div>
                              <div style={{ fontSize: '0.9rem', fontWeight: '700', color: '#10b981', marginTop: '2px' }}>{selectedItem.humidityLimitLow || '35'}%</div>
                            </div>
                            <div style={{ padding: '0.6rem 0.8rem', borderRadius: '8px', border: '1px solid #ef4444', background: 'rgba(239,68,68,0.05)' }}>
                              <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', fontWeight: '500' }}>Danger Alert (≥76%)</div>
                              <div style={{ fontSize: '0.9rem', fontWeight: '700', color: '#ef4444', marginTop: '2px' }}>{selectedItem.humidityLimitDanger || '76'}%</div>
                            </div>
                          </div>
                        </div>

                        {/* Odour Limits */}
                        <div>
                          <div style={{ fontSize: '0.8rem', fontWeight: '600', color: 'var(--text-secondary)', marginBottom: '0.4rem' }}>Odour Alert Trigger (0-100 Limits)</div>
                          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '0.75rem' }}>
                            <div style={{ padding: '0.6rem 0.8rem', borderRadius: '8px', border: '1px solid #10b981', background: 'rgba(16,185,129,0.05)' }}>
                              <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', fontWeight: '500' }}>Low Alert (≤{selectedItem.odourLimitLow || '40'} PPM)</div>
                              <div style={{ fontSize: '0.9rem', fontWeight: '700', color: '#10b981', marginTop: '2px' }}>{selectedItem.odourLimitLow || '40'} PPM</div>
                            </div>
                            <div style={{ padding: '0.6rem 0.8rem', borderRadius: '8px', border: '1px solid #ef4444', background: 'rgba(239,68,68,0.05)' }}>
                              <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', fontWeight: '500' }}>Danger Alert (≥{selectedItem.odourLimitDanger || '71'} PPM)</div>
                              <div style={{ fontSize: '0.9rem', fontWeight: '700', color: '#ef4444', marginTop: '2px' }}>{selectedItem.odourLimitDanger || '71'} PPM</div>
                            </div>
                          </div>
                        </div>

                        {/* NH3 Limits */}
                        <div>
                          <div style={{ fontSize: '0.8rem', fontWeight: '600', color: 'var(--text-secondary)', marginBottom: '0.4rem' }}>NH3 Alert Trigger (Ammonia Limits)</div>
                          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '0.75rem' }}>
                            <div style={{ padding: '0.6rem 0.8rem', borderRadius: '8px', border: '1px solid #10b981', background: 'rgba(16,185,129,0.05)' }}>
                              <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', fontWeight: '500' }}>Low Alert (≤{selectedItem.nh3LimitLow || '25'} PPM)</div>
                              <div style={{ fontSize: '0.9rem', fontWeight: '700', color: '#10b981', marginTop: '2px' }}>{selectedItem.nh3LimitLow || '25'} PPM</div>
                            </div>
                            <div style={{ padding: '0.6rem 0.8rem', borderRadius: '8px', border: '1px solid #ef4444', background: 'rgba(239,68,68,0.05)' }}>
                              <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', fontWeight: '500' }}>Danger Alert (≥{selectedItem.nh3LimitDanger || '50'} PPM)</div>
                              <div style={{ fontSize: '0.9rem', fontWeight: '700', color: '#ef4444', marginTop: '2px' }}>{selectedItem.nh3LimitDanger || '50'} PPM</div>
                            </div>
                          </div>
                        </div>

                        {/* H2S Limits */}
                        <div>
                          <div style={{ fontSize: '0.8rem', fontWeight: '600', color: 'var(--text-secondary)', marginBottom: '0.4rem' }}>H2S Alert Trigger (Hydrogen Sulfide Limits)</div>
                          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '0.75rem' }}>
                            <div style={{ padding: '0.6rem 0.8rem', borderRadius: '8px', border: '1px solid #10b981', background: 'rgba(16,185,129,0.05)' }}>
                              <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', fontWeight: '500' }}>Low Alert (≤{selectedItem.h2sLimitLow || '10'} PPM)</div>
                              <div style={{ fontSize: '0.9rem', fontWeight: '700', color: '#10b981', marginTop: '2px' }}>{selectedItem.h2sLimitLow || '10'} PPM</div>
                            </div>
                            <div style={{ padding: '0.6rem 0.8rem', borderRadius: '8px', border: '1px solid #ef4444', background: 'rgba(239,68,68,0.05)' }}>
                              <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', fontWeight: '500' }}>Danger Alert (≥{selectedItem.h2sLimitDanger || '20'} PPM)</div>
                              <div style={{ fontSize: '0.9rem', fontWeight: '700', color: '#ef4444', marginTop: '2px' }}>{selectedItem.h2sLimitDanger || '20'} PPM</div>
                            </div>
                          </div>
                        </div>

                        {/* Smoke Limits */}
                        <div>
                          <div style={{ fontSize: '0.8rem', fontWeight: '600', color: 'var(--text-secondary)', marginBottom: '0.4rem' }}>Smoke Sensor Alert Trigger (PPM Limits)</div>
                          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '0.75rem' }}>
                            <div style={{ padding: '0.6rem 0.8rem', borderRadius: '8px', border: '1px solid #10b981', background: 'rgba(16,185,129,0.05)' }}>
                              <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', fontWeight: '500' }}>Safe / Low Alert (≤{selectedItem.smokeLimitLow || '100'} PPM)</div>
                              <div style={{ fontSize: '0.9rem', fontWeight: '700', color: '#10b981', marginTop: '2px' }}>{selectedItem.smokeLimitLow || '100'} PPM</div>
                            </div>
                            <div style={{ padding: '0.6rem 0.8rem', borderRadius: '8px', border: '1px solid #ef4444', background: 'rgba(239,68,68,0.05)' }}>
                              <div style={{ fontSize: '0.7rem', color: 'var(--text-secondary)', fontWeight: '500' }}>Danger Alert (≥{selectedItem.smokeLimitDanger || '300'} PPM)</div>
                              <div style={{ fontSize: '0.9rem', fontWeight: '700', color: '#ef4444', marginTop: '2px' }}>{selectedItem.smokeLimitDanger || '300'} PPM</div>
                            </div>
                          </div>
                        </div>

                        {/* Water Level Trigger */}
                        <div>
                          <div style={{ fontSize: '0.8rem', fontWeight: '600', color: 'var(--text-secondary)', marginBottom: '0.4rem' }}>Water Level Alert Trigger</div>
                          <div style={{ padding: '0.6rem 1rem', borderRadius: '8px', border: selectedItem.waterLevelTrigger === 'Disabled' ? '1px solid var(--border-color)' : '1px solid #3b82f6', background: selectedItem.waterLevelTrigger === 'Disabled' ? 'var(--surface-bg)' : 'rgba(59,130,246,0.05)', display: 'inline-block' }}>
                            <span style={{ fontSize: '0.85rem', fontWeight: '700', color: selectedItem.waterLevelTrigger === 'Disabled' ? 'var(--text-secondary)' : '#3b82f6' }}>
                              {selectedItem.waterLevelTrigger === 'Disabled' ? 'Disabled' : 'Low (Refill Required)'}
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>

                  </div>
                );
              })()}

              {modalType === 'qr' && selectedItem && (() => {
                const basePath = (import.meta.env.BASE_URL || '/').endsWith('/')
                  ? (import.meta.env.BASE_URL || '/')
                  : `${import.meta.env.BASE_URL}/`;
                const machineParam = encodeURIComponent(selectedItem.name || selectedItem.id);
                const feedbackUrl = `${window.location.origin}${basePath}feedback/${machineParam}`;
                return (
                  <div style={{ textAlign: 'center', padding: '0.5rem 0' }}>
                    <div style={{
                      background: '#ffffff',
                      padding: '1.25rem',
                      borderRadius: '16px',
                      display: 'inline-block',
                      boxShadow: '0 10px 25px -5px rgba(0,0,0,0.1)',
                      border: '2px solid #e2e8f0',
                      marginBottom: '1rem'
                    }}>
                      <QRCodeSVG
                        id="machine-qr-code-svg"
                        value={feedbackUrl}
                        size={200}
                        level="H"
                        includeMargin={true}
                      />
                    </div>

                    <div style={{ marginBottom: '1rem' }}>
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', background: 'rgba(139, 92, 246, 0.1)', color: '#8b5cf6', padding: '0.25rem 0.75rem', borderRadius: '999px', fontWeight: '800', fontSize: '0.9rem' }}>
                        Machine ID: {selectedItem.id || selectedItem.name}
                      </div>
                      <div style={{ fontSize: '1rem', fontWeight: '700', color: 'var(--text-primary)', marginTop: '0.4rem' }}>
                        {getRoName(selectedItem.roId) || 'Petrol Pump Retail Outlet'}
                      </div>
                      <div style={{ fontSize: '0.8rem', color: 'var(--text-secondary)', marginTop: '0.2rem' }}>
                        {getClientNameByRo(selectedItem.roId)} • Smart Eco-Toilet
                      </div>
                    </div>


                    <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'center', flexWrap: 'wrap' }}>
                      <button
                        onClick={() => window.open(feedbackUrl, '_blank')}
                        style={{
                          padding: '0.65rem 1.25rem',
                          borderRadius: '8px',
                          border: '1px solid #8b5cf6',
                          background: 'rgba(139, 92, 246, 0.1)',
                          color: '#8b5cf6',
                          fontWeight: '700',
                          fontSize: '0.85rem',
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '6px'
                        }}
                      >
                        <Eye size={16} /> Open Feedback Screen
                      </button>
                      <button
                        onClick={() => downloadQRCode(selectedItem)}
                        style={{
                          padding: '0.65rem 1.5rem',
                          borderRadius: '8px',
                          border: 'none',
                          background: 'linear-gradient(135deg, #10b981 0%, #059669 100%)',
                          color: '#ffffff',
                          fontWeight: '700',
                          fontSize: '0.85rem',
                          cursor: 'pointer',
                          display: 'flex',
                          alignItems: 'center',
                          gap: '6px',
                          boxShadow: '0 4px 12px rgba(16, 185, 129, 0.3)'
                        }}
                      >
                        <Download size={16} /> Download QR
                      </button>
                    </div>
                  </div>
                );
              })()}

              {modalType === 'delete' && selectedItem && (
                <div style={{ textAlign: 'center', padding: '1rem 0 0.5rem 0' }}>
                  <div style={{ width: '56px', height: '56px', borderRadius: '50%', background: 'rgba(239, 68, 68, 0.1)', color: '#ef4444', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 1.25rem auto' }}>
                    <AlertTriangle size={30} />
                  </div>
                  <h3 style={{ fontSize: '1.25rem', fontWeight: 'bold', color: 'var(--text-primary)', margin: '0 0 0.5rem 0' }}>
                    Delete Machine Confirmation
                  </h3>
                  <p style={{ color: 'var(--text-secondary)', fontSize: '0.95rem', margin: '0 0 1.5rem 0', lineHeight: '1.5' }}>
                    Are you sure you want to delete Machine <strong style={{ color: 'var(--text-primary)' }}>"{selectedItem.name || selectedItem.id}"</strong>? All telemetry logs and alerts for this machine will be permanently removed. This action cannot be undone.
                  </p>
                  <div className="modal-actions-row" style={{ display: 'flex', gap: '0.75rem', justifyContent: 'center' }}>
                    <button
                      onClick={closeModal}
                      style={{ padding: '0.65rem 1.5rem', border: '1px solid var(--border-color)', background: 'var(--surface-bg)', borderRadius: '8px', cursor: 'pointer', color: 'var(--text-secondary)', fontWeight: '600' }}
                    >
                      Cancel
                    </button>
                    <button
                      onClick={() => handleDelete(selectedItem)}
                      style={{ padding: '0.65rem 1.5rem', border: 'none', background: '#ef4444', color: '#ffffff', borderRadius: '8px', cursor: 'pointer', fontWeight: '600', display: 'flex', alignItems: 'center', gap: '0.4rem' }}
                    >
                      <Trash2 size={16} /> Yes, Delete Machine
                    </button>
                  </div>
                </div>
              )}

            </div>
          </div>
        </div>
      )}

      {/* Print Footer with Organization & Signature Credentials */}
      <PrintFooter />

    </div>
  );
};

export default Machines;
