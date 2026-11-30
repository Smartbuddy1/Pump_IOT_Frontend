/**
 * Unified Alert Calculation Utility
 * Ensures 100% synchronization between the Alerts page and Dashboards
 * (Super Admin Dashboard, OMC Dashboard, and RO Dashboard).
 */

import { isSuperAdminUser, isOmcAdminUser, isRoLevelUser } from './roleUtils';

const toLocalYmd = (val) => {
  const d = val instanceof Date ? val : new Date(val || Date.now());
  if (isNaN(d.getTime())) {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  }
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export const getConsolidatedAlerts = ({
  rawAlerts = [],
  machines = [],
  ros = [],
  omcs = [],
  user = null
}) => {
  const isSuperAdmin = isSuperAdminUser(user);
  const isOmcAdmin = isOmcAdminUser(user);
  const isRoUser = isRoLevelUser(user);
  const userOmcId = user?.omcId || user?.omc_id;
  const todayYmd = toLocalYmd(new Date());
  const pickNumLimit = (camelVal, snakeVal, fallback) => {
    const raw = camelVal ?? snakeVal;
    if (raw === undefined || raw === null || raw === '') return fallback;
    const parsed = parseFloat(raw);
    return Number.isFinite(parsed) ? parsed : fallback;
  };

  const isMachineInactive = (m) => {
    if (!m) return false;
    const statusStr = String(m.status || '').toLowerCase();
    const matchedRo = ros.find(r => String(r.id) === String(m.ro_id || m.roId) || (m.roName && r.name === m.roName));
    const roInactive = (matchedRo && String(matchedRo.status || '').toLowerCase() === 'inactive') || String(m.ro_status || '').toLowerCase() === 'inactive';
    const parentOmcId = matchedRo?.omc_id ?? matchedRo?.omcId;
    const matchedOmc = parentOmcId != null ? omcs.find(o => String(o.id) === String(parentOmcId) || String(o.db_id) === String(parentOmcId)) : null;
    const omcInactive = (matchedOmc && String(matchedOmc.status || '').toLowerCase() === 'inactive') || String(m.omc_status || '').toLowerCase() === 'inactive';
    return statusStr === 'inactive' || statusStr === 'offline' || roInactive || omcInactive;
  };

  let activeMachinesForUser = machines;
  let filteredRawAlerts = [...rawAlerts];

  if (isOmcAdmin) {
    const userContact = String(user?.mobile || user?.username || '').trim();
    const myOmc = omcs.find(o => 
      (userOmcId && (String(o.id) === String(userOmcId) || String(o.db_id) === String(userOmcId))) ||
      (userContact && (String(o.contact || '').trim() === userContact || String(o.credentials?.username || '').trim() === userContact))
    ) || (userOmcId ? { id: userOmcId } : null);

    const myOmcId = String(myOmc?.id || userOmcId || '');
    const myRos = myOmcId ? ros.filter(r => String(r.omc_id) === myOmcId || String(r.omcId) === myOmcId) : [];
    const myRoIdsSet = new Set(myRos.map(r => String(r.id)));

    activeMachinesForUser = machines.filter(m => {
      const mRo = String(m.ro_id || m.roId || '');
      return myRoIdsSet.has(mRo);
    });

    const validMachineNamesSet = new Set(activeMachinesForUser.map(m => String(m.name || m.id).toLowerCase()));
    const validMachineIdsSet = new Set(activeMachinesForUser.map(m => String(m.db_id || m.id || '').toLowerCase()));

    filteredRawAlerts = filteredRawAlerts.filter(a => {
      const aMid = String(a.machine_id || a.machineId || a.machineName || '').toLowerCase();
      const aRoId = String(a.ro_id || a.roId || '');

      return validMachineNamesSet.has(aMid) || 
             validMachineIdsSet.has(aMid) || 
             myRoIdsSet.has(aRoId);
    });
  } else if (isRoUser) {
    const userRoId = String(user?.roId || user?.ro_id || '');
    if (userRoId) {
      activeMachinesForUser = machines.filter(m => String(m.ro_id || m.roId || '') === userRoId);
      const validNames = new Set(activeMachinesForUser.map(m => String(m.name || m.id).toLowerCase()));
      const validIds = new Set(activeMachinesForUser.map(m => String(m.db_id || m.id || '').toLowerCase()));
      filteredRawAlerts = filteredRawAlerts.filter(a => {
        const aMid = String(a.machine_id || a.machineId || a.machineName || '').toLowerCase();
        const aRoId = String(a.ro_id || a.roId || '');
        return validNames.has(aMid) || validIds.has(aMid) || aRoId === userRoId;
      });
    } else {
      activeMachinesForUser = [];
      filteredRawAlerts = [];
    }
  } else if (!isSuperAdmin) {
    activeMachinesForUser = [];
    filteredRawAlerts = [];
  }

  // Filter out customer feedback / cleanliness complaints from Alerts (Feedbacks belong to /feedbacks logs)
  filteredRawAlerts = filteredRawAlerts.filter(a => {
    const msg = String(a.message || a.issue || '').toLowerCase();
    return !msg.includes('customer cleanliness complaint') && 
           !msg.includes('customer complaint') &&
           !msg.includes('poor condition reported') &&
           !msg.includes('cleanliness complaint');
  });

  // 1. Process Database Alerts
  const mappedAlerts = filteredRawAlerts.map(alert => {
    const alertMacStr = String(alert.machineName || alert.machine_name || alert.machine_id || alert.machineId || '').trim();
    const machine = activeMachinesForUser.find(m => 
      String(m.name).toLowerCase() === alertMacStr.toLowerCase() || 
      String(m.id).toLowerCase() === alertMacStr.toLowerCase() || 
      String(m.db_id) === alertMacStr
    );
    
    let resolvedRo = null;
    if (machine) {
      const mRoId = machine.ro_id || machine.roId;
      resolvedRo = ros.find(r => String(r.id) === String(mRoId) || String(r.db_id) === String(mRoId) || r.name === mRoId || r.name === machine.roName);
    } else {
      resolvedRo = ros.find(r => String(r.id) === String(alert.ro_id || alert.roId) || r.name === alert.roName);
    }
    let roName = resolvedRo ? resolvedRo.name : (machine?.roName || alert.roName || alert.ro || 'Retail Outlet');
    let roId = resolvedRo ? resolvedRo.id : (machine?.ro_id || machine?.roId || alert.ro_id || alert.roId || '');
    if (!roName || roName === 'Unassigned') {
      roName = machine?.roName || 'Retail Outlet';
    }

    let alertType = alert.type || 'General';
    const msg = String(alert.message || alert.issue || '').toLowerCase();
    if (msg.includes('water')) alertType = 'Water';
    else if (msg.includes('temp')) alertType = 'Temperature';
    else if (msg.includes('humid')) alertType = 'Humidity';
    else if (msg.includes('nh3') || msg.includes('ammonia')) alertType = 'NH3';
    else if (msg.includes('h2s') || msg.includes('hydrogen sulfide') || msg.includes('sulfide')) alertType = 'H2S';
    else if (msg.includes('smoke')) alertType = 'Smoke';
    else if (msg.includes('odour') || msg.includes('voc')) alertType = 'Odour';
    
    const timestamp = alert.timestamp || alert.created_at || new Date().toISOString();
    const rawDate = toLocalYmd(timestamp);
    const roIsInactive = resolvedRo && String(resolvedRo.status || '').toLowerCase() === 'inactive';
    // Hide today's alerts for currently Inactive machines/ROs; preserve past (< today) historical alerts
    if (rawDate === todayYmd && (isMachineInactive(machine) || roIsInactive)) {
      return null;
    }
    let displayMachineId = machine?.name || alert.machineName || alert.machine_name || (isNaN(Number(alertMacStr)) ? alertMacStr : '') || (machine ? machine.id : '') || alertMacStr || 'Unknown Machine';

    let severity = alert.severity;
    if (severity === 'Danger' && (msg.includes('water level low') || msg.includes('moderate odour') || msg.includes('low temperature') || msg.includes('low humidity') || msg.includes('low odour'))) {
      severity = 'Low';
    } else if (!severity || severity === 'Medium') {
      if (msg.includes('danger') || msg.includes('empty') || msg.includes('critical') || msg.includes('high')) {
        severity = 'Danger';
      } else {
        severity = 'Low';
      }
    }

    return {
      id: alert.id,
      machineId: displayMachineId,
      machineName: displayMachineId,
      ro: roName,
      roName: roName,
      ro_id: roId,
      roId: roId,
      type: alertType,
      issue: alert.message || alert.issue,
      severity: severity || 'Low',
      status: alert.status || 'Open',
      timestamp: timestamp,
      date: new Date(timestamp).toLocaleDateString('en-GB'),
      time: new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true }).toUpperCase(),
      rawDate: toLocalYmd(timestamp),
      rawTime: new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true }).toUpperCase()
    };
  }).filter(Boolean);

  // 2. Generate Live Sensor Alerts based on active telemetry
  const liveAlerts = [];
  activeMachinesForUser.forEach(m => {
    if (isMachineInactive(m)) return;
    const mId = m.name || m.id;
    const matchedRo = ros.find(r => String(r.id) === String(m.ro_id || m.roId) || r.name === m.roName);
    const mRoName = matchedRo ? matchedRo.name : (m.roName || 'Retail Outlet');
    const mRoId = matchedRo ? matchedRo.id : (m.ro_id || m.roId || '');
    // Use actual machine telemetry timestamp so alerts reflect the exact time hardware sent high readings
    const machineTime = m.last_seen || m.lastSeen || m.created_at;
    const now = machineTime && !isNaN(new Date(machineTime).getTime()) ? new Date(machineTime) : new Date();
    const nowIso = now.toISOString();

    // Temperature (>= dangerT Danger, <= lowT Low)
    const rawT = String(m.live_temp ?? m.liveTemp ?? '').replace(/[^\d.-]/g, '');
    const numT = rawT === '' ? NaN : parseFloat(rawT);
    const dangerT = pickNumLimit(m.tempLimitDanger, m.temp_limit_danger, 41);
    const lowT = pickNumLimit(m.tempLimitLow, m.temp_limit_low, 20);
    if (!isNaN(numT)) {
      if (numT >= dangerT) {
        liveAlerts.push({
          id: `live-temp-danger-${mId}`,
          machineId: mId,
          machineName: mId,
          ro: mRoName,
          roName: mRoName,
          ro_id: mRoId,
          roId: mRoId,
          type: 'Temperature',
          issue: `High Temperature alert (${numT}°C >= ${dangerT}°C limit)`,
          severity: 'Danger',
          status: 'Open',
          timestamp: nowIso,
          date: now.toLocaleDateString('en-GB'),
          time: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true }).toUpperCase(),
          rawDate: toLocalYmd(now),
          rawTime: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true }).toUpperCase()
        });
      } else if (numT <= lowT) {
        liveAlerts.push({
          id: `live-temp-low-${mId}`,
          machineId: mId,
          machineName: mId,
          ro: mRoName,
          roName: mRoName,
          ro_id: mRoId,
          roId: mRoId,
          type: 'Temperature',
          issue: `Low Temperature alert (${numT}°C <= ${lowT}°C limit)`,
          severity: 'Low',
          status: 'Open',
          timestamp: nowIso,
          date: now.toLocaleDateString('en-GB'),
          time: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true }).toUpperCase(),
          rawDate: toLocalYmd(now),
          rawTime: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true }).toUpperCase()
        });
      }
    }

    // Water (Low / Empty / binary 0 / percentage <= 20%)
    const rawW = String(m.live_water ?? m.liveWater ?? '').replace('%', '').trim().toLowerCase();
    const numW = rawW === '' ? NaN : parseFloat(rawW);
    const isWTrigger = String(m.waterLevelTrigger ?? m.water_level_trigger ?? m.waterLimitLow ?? 'Low').toLowerCase() !== 'disabled';
    const isWLow = isWTrigger && rawW !== '' && (
      rawW === '0' || rawW === 'low' || rawW === 'empty' || rawW.includes('low') || rawW.includes('empty') ||
      (rawW !== 'normal' && rawW !== '1' && !isNaN(numW) && numW <= 20)
    );
    if (isWLow) {
      liveAlerts.push({
        id: `live-water-${mId}`,
        machineId: mId,
        machineName: mId,
        ro: mRoName,
        roName: mRoName,
        ro_id: mRoId,
        roId: mRoId,
        type: 'Water',
        issue: 'Water Level Low - Refill required',
        severity: 'Low',
        status: 'Open',
        timestamp: nowIso,
        date: now.toLocaleDateString('en-GB'),
        time: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true }).toUpperCase(),
        rawDate: toLocalYmd(now),
        rawTime: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true }).toUpperCase()
      });
    }

    // Odour (>= dangerO Danger alert only)
    const rawO = String(m.live_odour ?? m.liveOdour ?? '').replace(/[^\d.-]/g, '');
    const numO = rawO === '' ? NaN : parseFloat(rawO);
    const dangerO = pickNumLimit(m.odourLimitDanger, m.odour_limit_danger, 71);
    if (!isNaN(numO)) {
      if (numO >= dangerO) {
        liveAlerts.push({
          id: `live-odour-danger-${mId}`,
          machineId: mId,
          machineName: mId,
          ro: mRoName,
          roName: mRoName,
          ro_id: mRoId,
          roId: mRoId,
          type: 'Odour',
          issue: `Dangerous Odour level detected (${numO} PPM >= ${dangerO} limit)`,
          severity: 'Danger',
          status: 'Open',
          timestamp: nowIso,
          date: now.toLocaleDateString('en-GB'),
          time: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true }).toUpperCase(),
          rawDate: toLocalYmd(now),
          rawTime: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true }).toUpperCase()
        });
      }
    }

    // NH3 (>= dangerNh3 Danger)
    const rawNh3 = String(m.live_nh3 ?? m.liveNh3 ?? '').replace(/[^\d.-]/g, '');
    const numNh3 = rawNh3 === '' ? NaN : parseFloat(rawNh3);
    const dangerNh3 = pickNumLimit(m.nh3LimitDanger, m.nh3_limit_danger, 50);
    if (!isNaN(numNh3)) {
      if (numNh3 >= dangerNh3) {
        liveAlerts.push({
          id: `live-nh3-danger-${mId}`,
          machineId: mId,
          machineName: mId,
          ro: mRoName,
          roName: mRoName,
          ro_id: mRoId,
          roId: mRoId,
          type: 'NH3',
          issue: `Dangerous Ammonia (NH3) level detected (${numNh3} PPM >= ${dangerNh3} limit)`,
          severity: 'Danger',
          status: 'Open',
          timestamp: nowIso,
          date: now.toLocaleDateString('en-GB'),
          time: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true }).toUpperCase(),
          rawDate: toLocalYmd(now),
          rawTime: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true }).toUpperCase()
        });
      }
    }

    // H2S (>= dangerH2s Danger)
    const rawH2s = String(m.live_h2s ?? m.liveH2s ?? '').replace(/[^\d.-]/g, '');
    const numH2s = rawH2s === '' ? NaN : parseFloat(rawH2s);
    const dangerH2s = pickNumLimit(m.h2sLimitDanger, m.h2s_limit_danger, 20);
    if (!isNaN(numH2s)) {
      if (numH2s >= dangerH2s) {
        liveAlerts.push({
          id: `live-h2s-danger-${mId}`,
          machineId: mId,
          machineName: mId,
          ro: mRoName,
          roName: mRoName,
          ro_id: mRoId,
          roId: mRoId,
          type: 'H2S',
          issue: `Dangerous Hydrogen Sulfide (H2S) level detected (${numH2s} PPM >= ${dangerH2s} limit)`,
          severity: 'Danger',
          status: 'Open',
          timestamp: nowIso,
          date: now.toLocaleDateString('en-GB'),
          time: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true }).toUpperCase(),
          rawDate: toLocalYmd(now),
          rawTime: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true }).toUpperCase()
        });
      }
    }

    // Smoke (Elevated Warning >= lowSmoke, Danger >= dangerSmoke)
    const rawSmoke = String(m.live_smoke ?? m.liveSmoke ?? '').replace(/[^\d.-]/g, '');
    const numSmoke = rawSmoke === '' ? NaN : parseFloat(rawSmoke);
    const dangerSmoke = pickNumLimit(m.smokeLimitDanger, m.smoke_limit_danger, 300);
    const lowSmoke = pickNumLimit(m.smokeLimitLow, m.smoke_limit_low, 100);
    if (!isNaN(numSmoke)) {
      if (numSmoke >= dangerSmoke) {
        liveAlerts.push({
          id: `live-smoke-danger-${mId}`,
          machineId: mId,
          machineName: mId,
          ro: mRoName,
          roName: mRoName,
          ro_id: mRoId,
          roId: mRoId,
          type: 'Smoke',
          issue: `Dangerous Smoke detected (${numSmoke} PPM >= ${dangerSmoke} PPM limit)`,
          severity: 'Danger',
          status: 'Open',
          timestamp: nowIso,
          date: now.toLocaleDateString('en-GB'),
          time: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true }).toUpperCase(),
          rawDate: toLocalYmd(now),
          rawTime: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true }).toUpperCase()
        });
      } else if (numSmoke >= lowSmoke) {
        liveAlerts.push({
          id: `live-smoke-low-${mId}`,
          machineId: mId,
          machineName: mId,
          ro: mRoName,
          roName: mRoName,
          ro_id: mRoId,
          roId: mRoId,
          type: 'Smoke',
          issue: `Elevated Smoke alert (${numSmoke} PPM >= ${lowSmoke} PPM limit)`,
          severity: 'Low',
          status: 'Open',
          timestamp: nowIso,
          date: now.toLocaleDateString('en-GB'),
          time: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true }).toUpperCase(),
          rawDate: toLocalYmd(now),
          rawTime: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true }).toUpperCase()
        });
      }
    }

    // Humidity (<= lowH Low, >= dangerH Danger)
    const rawH = String(m.live_humidity ?? m.liveHumidity ?? '').replace(/[^\d.-]/g, '');
    const numH = rawH === '' ? NaN : parseFloat(rawH);
    const dangerH = pickNumLimit(m.humidityLimitDanger, m.humidity_limit_danger, 76);
    const lowH = pickNumLimit(m.humidityLimitLow, m.humidity_limit_low, 35);
    if (!isNaN(numH)) {
      if (numH >= dangerH) {
        liveAlerts.push({
          id: `live-humidity-danger-${mId}`,
          machineId: mId,
          machineName: mId,
          ro: mRoName,
          roName: mRoName,
          ro_id: mRoId,
          roId: mRoId,
          type: 'Humidity',
          issue: `High Humidity alert (${numH}% >= ${dangerH}% limit)`,
          severity: 'Danger',
          status: 'Open',
          timestamp: nowIso,
          date: now.toLocaleDateString('en-GB'),
          time: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true }).toUpperCase(),
          rawDate: toLocalYmd(now),
          rawTime: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true }).toUpperCase()
        });
      } else if (numH <= lowH) {
        liveAlerts.push({
          id: `live-humidity-low-${mId}`,
          machineId: mId,
          machineName: mId,
          ro: mRoName,
          roName: mRoName,
          ro_id: mRoId,
          roId: mRoId,
          type: 'Humidity',
          issue: `Low Humidity alert (${numH}% <= ${lowH}% limit)`,
          severity: 'Low',
          status: 'Open',
          timestamp: nowIso,
          date: now.toLocaleDateString('en-GB'),
          time: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true }).toUpperCase(),
          rawDate: toLocalYmd(now),
          rawTime: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: true }).toUpperCase()
        });
      }
    }
  });

  // Merge liveAlerts into mappedAlerts (avoid duplicates)
  liveAlerts.forEach(liveA => {
    const exists = mappedAlerts.some(a => 
      String(a.machineId || a.machineName).toLowerCase() === String(liveA.machineId).toLowerCase() &&
      (a.type === liveA.type || (a.issue && a.issue.toLowerCase().includes(liveA.type.toLowerCase()))) &&
      a.status !== 'Resolved'
    );
    if (!exists) {
      mappedAlerts.push(liveA);
    }
  });

  // 3. Final scope filtering (e.g. for RO User)
  let finalAlerts = mappedAlerts;
  if (isRoUser) {
    const userRoId = String(user?.roId ?? user?.ro_id ?? '').trim();
    const userContact = String(user?.mobile || user?.username || '').trim();
    let myRo = null;

    if (userRoId) {
      myRo = ros.find(r => String(r.id) === userRoId || String(r.db_id) === userRoId) || null;
    }
    if (!myRo && userContact) {
      myRo = ros.find(r => 
        String(r.contact || '').trim() === userContact ||
        String(r.credentials?.username || '').trim() === userContact
      ) || null;
    }

    if (myRo || userRoId) {
      const myRoId = String(myRo?.id || myRo?.db_id || userRoId || '');
      const myRoName = String(myRo?.name || '').trim().toLowerCase();

      const roMachines = activeMachinesForUser;
      const validMacNames = new Set(roMachines.map(m => String(m.name || m.id || '').trim().toLowerCase()));
      const validMacIds = new Set(roMachines.map(m => String(m.db_id || m.id || '').trim().toLowerCase()));

      finalAlerts = mappedAlerts.filter(a => {
        const aRoId = String(a.ro_id || a.roId || '');
        const aRoName = String(a.ro || a.roName || '').trim().toLowerCase();
        const aMac = String(a.machineId || a.machineName || '').trim().toLowerCase();

        const matchesRoId = Boolean(myRoId && aRoId && aRoId === myRoId);
        const matchesRoName = Boolean(myRoName && aRoName && aRoName === myRoName);
        const matchesMachine = Boolean(aMac && (validMacNames.has(aMac) || validMacIds.has(aMac)));

        return matchesRoId || matchesRoName || matchesMachine;
      });
    } else {
      finalAlerts = [];
    }
  }

  return finalAlerts.sort((a, b) => {
    const tA = new Date(a.timestamp || 0).getTime();
    const tB = new Date(b.timestamp || 0).getTime();
    return tB - tA;
  });
};
