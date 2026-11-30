import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';
import jsQR from 'jsqr';
import { toast } from 'react-toastify';
import {
  QrCode, Camera, CameraOff, Upload, CheckCircle2, AlertTriangle, Info,
  Cpu, MapPin, Building, ArrowRight, Sparkles, Flashlight, RefreshCw, ShieldCheck
} from 'lucide-react';
import api from '../services/api';
import { useAuth } from '../context/AuthContext';
import {
  isSuperAdminUser,
  isOmcAdminUser,
  isRoLevelUser,
  resolveAssignedOmc,
} from '../utils/roleUtils';
import {
  RegisterMachineFormFields,
  RegisterMachineModal,
  createDefaultMachineFormData,
  getTodayLocalYMD
} from '../components/RegisterMachineFormModal';

/**
 * Extracts { machineId, token } from raw text, JSON, or URL QR payloads.
 */
export const extractQrDataFromScan = (rawValue) => {
  const trimmed = String(rawValue || '').trim();
  if (!trimmed) return { machineId: '', token: '' };

  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed);
      const fromJsonId = parsed.machineId || parsed.machine_id || parsed.machineName || parsed.id || '';
      const fromJsonToken = parsed.token || parsed.qrToken || parsed.qr_token || '';
      if (fromJsonId || fromJsonToken) {
        return {
          machineId: String(fromJsonId).trim(),
          token: String(fromJsonToken).trim()
        };
      }
    } catch (_) { }
  }

  if (/^https?:\/\//i.test(trimmed) || trimmed.includes('?') || trimmed.includes('/')) {
    try {
      const urlObj = trimmed.startsWith('http')
        ? new URL(trimmed)
        : new URL(`https://local.host${trimmed.startsWith('/') ? '' : '/'}${trimmed}`);
      const qVal =
        urlObj.searchParams.get('machineId') ||
        urlObj.searchParams.get('machine_id') ||
        urlObj.searchParams.get('id') ||
        urlObj.searchParams.get('mac') ||
        '';
      const qTok =
        urlObj.searchParams.get('token') ||
        urlObj.searchParams.get('qrToken') ||
        urlObj.searchParams.get('qr_token') ||
        '';
      if (qVal || qTok) {
        return {
          machineId: String(qVal).trim(),
          token: String(qTok).trim()
        };
      }

      const segments = urlObj.pathname.split('/').filter(Boolean);
      const lastSeg = segments[segments.length - 1];
      if (lastSeg && !/^(scan|machine|machines|feedback|p2t|assign)$/i.test(lastSeg)) {
        return { machineId: decodeURIComponent(lastSeg).trim(), token: '' };
      }
    } catch (_) { }
  }

  const kvMatch = trimmed.match(/(?:machine[_\s-]*id|device[_\s-]*id)\s*[:=]\s*([A-Za-z0-9_-]+)/i);
  if (kvMatch && kvMatch[1]) {
    return { machineId: kvMatch[1].trim(), token: '' };
  }

  return { machineId: trimmed.replace(/^#/, '').trim(), token: '' };
};

export const extractMachineIdFromQr = (rawValue) => extractQrDataFromScan(rawValue).machineId;

const QR_READER_ELEMENT_ID = 'sb-qr-reader';
const QR_FILE_DECODER_ID = 'sb-qr-file-decoder';

const ScanMachine = () => {
  const { user } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();

  const [omcList, setOmcList] = useState([]);
  const [roList, setRoList] = useState([]);
  const [machines, setMachines] = useState([]);
  const [loadingData, setLoadingData] = useState(true);
  const [fetchError, setFetchError] = useState('');

  const [isScanning, setIsScanning] = useState(false);
  const [isStartingScanner, setIsStartingScanner] = useState(false);
  const [verifyingQr, setVerifyingQr] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [scanErrorBanner, setScanErrorBanner] = useState('');
  const [manualInput, setManualInput] = useState('');
  const [scannedQrToken, setScannedQrToken] = useState('');
  const [scannedFromManualQr, setScannedFromManualQr] = useState(false);
  const [lastAssignedMachine, setLastAssignedMachine] = useState(null);

  const [cameras, setCameras] = useState([]);
  const [selectedCameraId, setSelectedCameraId] = useState('');
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [remoteDuplicateId, setRemoteDuplicateId] = useState(null);
  const [formData, setFormData] = useState(() => createDefaultMachineFormData());

  const scannerRef = useRef(null);
  const fileDecoderRef = useRef(null);
  const fileInputRef = useRef(null);
  const cameraCaptureInputRef = useRef(null);
  const transitionRef = useRef(false);
  const scanLockRef = useRef(false);
  const mountedRef = useRef(true);
  const queryAutoOpenedRef = useRef(false);
  const autoStartedRef = useRef(false);

  const supportsLiveCamera = typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices && navigator.mediaDevices.getUserMedia);

  const isInsecureLanHttp = typeof window !== 'undefined' &&
    window.location.protocol === 'http:' &&
    window.location.hostname !== 'localhost' &&
    window.location.hostname !== '127.0.0.1';

  const httpsUpgradeUrl = typeof window !== 'undefined'
    ? `https://${window.location.host}${window.location.pathname}${window.location.search}`
    : '';

  const isSuperAdmin = isSuperAdminUser(user);
  const isOmcAdmin = isOmcAdminUser(user);
  const isRoUser = isRoLevelUser(user);
  const userOmcId = user?.omcId || user?.omc_id;

  const fetchAllContext = async () => {
    try {
      setLoadingData(true);
      setFetchError('');
      const [roRes, omcRes, machRes] = await Promise.all([
        api.get('/ro').catch((e) => { console.error('RO fetch error:', e); return null; }),
        api.get('/omc').catch((e) => { console.error('OMC fetch error:', e); return null; }),
        api.get('/machines').catch((e) => { console.error('Machine fetch error:', e); return null; })
      ]);

      if (!roRes || !omcRes || !machRes) {
        setFetchError('Some outlet or machine details could not be loaded. Check your connection and retry.');
        toast.error('Some outlet/machine details could not be loaded.');
      }
      const ros = Array.isArray(roRes?.data?.data) ? roRes.data.data : [];
      const omcs = Array.isArray(omcRes?.data?.data) ? omcRes.data.data : [];
      const machs = Array.isArray(machRes?.data?.data) ? machRes.data.data : [];

      setRoList(ros.map(r => ({ ...r, id: r.id, db_id: r.id, omcId: r.omc_id })));
      setOmcList(omcs);
      setMachines(machs);
    } catch (err) {
      console.error('Error loading RO/OMC context for Scan page:', err);
      setFetchError('Failed to load outlet context. Please retry.');
    } finally {
      setLoadingData(false);
    }
  };

  const specificRo = useMemo(() => {
    const targetRoId = user?.roId || user?.ro_id;
    if (targetRoId) {
      const match = roList.find(r => String(r.id) === String(targetRoId) || String(r.db_id) === String(targetRoId));
      if (match) return match;
    }
    const contact = String(user?.mobile || user?.username || '').trim();
    if (contact) {
      const match = roList.find(r => String(r.contact || '').trim() === contact);
      if (match) return match;
    }
    return !isRoUser ? (roList[0] || null) : null;
  }, [user, roList, isRoUser]);

  const assignedOmc = useMemo(() => {
    if (isOmcAdmin || isRoUser) {
      return resolveAssignedOmc(user, omcList, roList);
    }
    const targetId = specificRo?.omc_id || specificRo?.omcId || userOmcId;
    if (targetId) {
      const match = omcList.find(o => String(o.id) === String(targetId));
      if (match) return match;
    }
    return null;
  }, [isOmcAdmin, isRoUser, user, specificRo, userOmcId, omcList, roList]);

  const getRoName = (roId) => {
    const match = roList.find(r => String(r.id) === String(roId));
    return match?.name || specificRo?.name || 'Retail Outlet';
  };

  const getClientNameByRo = (roId) => {
    const ro = roList.find(r => String(r.id) === String(roId)) || specificRo;
    if (ro) {
      const omc = omcList.find(o => String(o.id) === String(ro.omc_id || ro.omcId));
      if (omc?.name) return omc.name;
    }
    return assignedOmc?.name || 'OMC';
  };

  const stopCamera = useCallback(async () => {
    const instance = scannerRef.current;
    setTorchSupported(false);
    setTorchOn(false);
    if (!instance) {
      if (mountedRef.current) setIsScanning(false);
      return;
    }
    try {
      if (instance.isScanning) {
        await instance.stop();
      }
    } catch (_) {
      // Ignore stop errors if stream already closed
    }
    try {
      instance.clear();
    } catch (_) { }
    if (mountedRef.current) {
      setIsScanning(false);
    }
  }, []);

  const openRegistrationFormWithQr = useCallback(async (scannedRawText, explicitToken = '') => {
    const { machineId: extractedId, token: extractedToken } = extractQrDataFromScan(scannedRawText);
    const tokenToVerify = explicitToken || extractedToken;

    if (!extractedId && !tokenToVerify) {
      toast.error('Invalid QR code: Machine ID not found.');
      scanLockRef.current = false;
      return;
    }

    setScanErrorBanner('');
    setVerifyingQr(true);

    try {
      const verifyRes = await api.get('/manuals/verify', {
        params: {
          qr: scannedRawText,
          machineId: extractedId,
          token: tokenToVerify
        }
      });

      const vData = verifyRes.data?.data;
      if (!vData?.valid) {
        const msg = verifyRes.data?.message || 'Existing QR';
        setScanErrorBanner(msg);
        toast.error(msg);
        return;
      }

      const defaultRoId = specificRo?.id ? String(specificRo.id) : (!isRoUser && roList[0]?.id ? String(roList[0].id) : '');
      const defaultOmcId = assignedOmc?.id
        ? String(assignedOmc.id)
        : (specificRo?.omc_id ? String(specificRo.omc_id) : (isSuperAdmin && omcList[0]?.id ? String(omcList[0].id) : ''));

      setScannedQrToken(vData.qrToken || tokenToVerify || '');
      setScannedFromManualQr(true);
      setRemoteDuplicateId(null);
      setFormData(createDefaultMachineFormData({
        id: vData.machineId || extractedId,
        roId: defaultRoId,
        omcId: defaultOmcId,
        toiletType: vData.machineType || 'Dispenser',
        installDate: getTodayLocalYMD(),
        status: 'Inactive'
      }));
      setIsModalOpen(true);
      toast.success(`QR verified for machine ${vData.machineId || extractedId}`);
    } catch (err) {
      const status = err.response?.status;
      const errData = err.response?.data;
      const msg = errData?.message || 'Failed to verify QR code';
      if (status === 409 || errData?.data?.alreadyUsed || String(msg).toLowerCase().includes('existing qr')) {
        const roDetail = errData?.data?.assignedRoName ? ` (Already assigned to RO: ${errData.data.assignedRoName})` : '';
        const fullBanner = `Existing QR${roDetail} - This unique machine QR code has already been scanned and registered.`;
        setScanErrorBanner(fullBanner);
        toast.error('Existing QR');
      } else {
        setScanErrorBanner(msg);
        toast.error(msg);
      }
    } finally {
      setVerifyingQr(false);
      scanLockRef.current = false;
    }
  }, [specificRo, assignedOmc, roList, omcList]);

  const pickPreferredRearCamera = (cameraList = []) => {
    if (!Array.isArray(cameraList) || cameraList.length === 0) return null;
    const isFront = (label = '') => /front|user|selfie|facetime/i.test(label);
    const isRear = (label = '') => /back|rear|environment/i.test(label);
    const isSecondaryLens = (label = '') => /wide|ultra|macro|tele|depth/i.test(label);

    const primaryRear = cameraList.find(c => isRear(c.label) && !isSecondaryLens(c.label));
    if (primaryRear) return primaryRear;
    const anyRear = cameraList.find(c => isRear(c.label) || !isFront(c.label));
    return anyRear || cameraList[0];
  };

  const startScanner = useCallback(async (overrideCameraId = '') => {
    setCameraError('');
    setScanErrorBanner('');

    if (!supportsLiveCamera) {
      setCameraError(
        isInsecureLanHttp
          ? 'Browser blocked live scanner on plain HTTP. Tap "Open Live Scanner (HTTPS)" below.'
          : 'Live camera scanner is not supported by this browser. Use Upload QR Image or Manual Entry.'
      );
      return;
    }

    if (transitionRef.current) return;
    transitionRef.current = true;
    scanLockRef.current = false;
    setIsStartingScanner(true);

    try {
      await stopCamera();

      if (!scannerRef.current) {
        scannerRef.current = new Html5Qrcode(QR_READER_ELEMENT_ID, {
          formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE],
          useBarCodeDetectorIfSupported: true,
          experimentalFeatures: { useBarCodeDetectorIfSupported: true },
          verbose: false
        });
      }

      let detectedCameras = cameras;
      if (!overrideCameraId && detectedCameras.length === 0) {
        detectedCameras = await Html5Qrcode.getCameras().catch(() => []);
        if (mountedRef.current && detectedCameras.length > 0) {
          setCameras(detectedCameras);
        }
      }

      const preferred = overrideCameraId
        ? detectedCameras.find(c => c.id === overrideCameraId)
        : pickPreferredRearCamera(detectedCameras);

      const cameraConfig = overrideCameraId
        ? { deviceId: { exact: overrideCameraId } }
        : (preferred?.id && preferred.label ? { deviceId: { exact: preferred.id } } : { facingMode: 'environment' });

      const scanConfig = {
        fps: 12,
        qrbox: (viewfinderWidth, viewfinderHeight) => {
          const edge = Math.max(180, Math.min(320, Math.floor(Math.min(viewfinderWidth, viewfinderHeight) * 0.72)));
          return { width: edge, height: edge };
        },
        disableFlip: false,
        videoConstraints: {
          ...(overrideCameraId ? { deviceId: { exact: overrideCameraId } } : { facingMode: { ideal: 'environment' } }),
          width: { ideal: 1280 },
          height: { ideal: 720 }
        }
      };

      const onScanSuccess = async (decodedText) => {
        if (!decodedText || scanLockRef.current) return;
        scanLockRef.current = true;
        await stopCamera();
        await openRegistrationFormWithQr(decodedText);
      };

      try {
        await scannerRef.current.start(cameraConfig, scanConfig, onScanSuccess, () => { });
      } catch (primaryErr) {
        const errName = primaryErr?.name || '';
        if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError' || errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
          throw primaryErr;
        }
        // Retry with minimal constraint only for constraint mismatch on working cameras
        await scannerRef.current.start(
          { facingMode: 'environment' },
          { fps: 10, qrbox: scanConfig.qrbox },
          onScanSuccess,
          () => { }
        );
      }

      if (!mountedRef.current) {
        await stopCamera();
        return;
      }

      setIsScanning(true);

      // Refresh labeled camera list now that permission has been granted
      Html5Qrcode.getCameras().then((freshList) => {
        if (!mountedRef.current || !Array.isArray(freshList) || freshList.length === 0) return;
        setCameras(freshList);
        if (overrideCameraId) {
          setSelectedCameraId(overrideCameraId);
        } else {
          const matched = pickPreferredRearCamera(freshList);
          if (matched?.id) setSelectedCameraId(matched.id);
        }
      }).catch(() => { });

      // Best-effort continuous autofocus & torch capability check
      try {
        await scannerRef.current.applyVideoConstraints({
          advanced: [{ focusMode: 'continuous' }]
        });
      } catch (_) { }

      try {
        const caps = scannerRef.current.getRunningTrackCameraCapabilities();
        const torch = caps?.torchFeature?.();
        setTorchSupported(Boolean(torch && typeof torch.isSupported === 'function' && torch.isSupported()));
      } catch (_) {
        setTorchSupported(false);
      }
    } catch (err) {
      console.error('QR Scanner start failed:', err);
      const errName = err?.name || '';
      const msg = errName === 'NotAllowedError'
        ? 'Camera permission denied. Please allow camera access in browser settings and click "Open QR Scanner".'
        : errName === 'NotFoundError'
          ? 'No camera device found on this device. Use "Scan QR Image" or Manual Entry.'
          : 'Could not start live QR scanner. Allow camera access or use "Scan QR Image" below.';
      if (mountedRef.current) {
        setCameraError(msg);
      }
      await stopCamera();
    } finally {
      transitionRef.current = false;
      if (mountedRef.current) {
        setIsStartingScanner(false);
      }
    }
  }, [supportsLiveCamera, isInsecureLanHttp, stopCamera, cameras, openRegistrationFormWithQr]);

  const toggleTorch = async () => {
    if (!scannerRef.current || !isScanning || !torchSupported) return;
    try {
      const caps = scannerRef.current.getRunningTrackCameraCapabilities();
      const torch = caps?.torchFeature?.();
      if (!torch || !torch.isSupported()) return;
      const next = !torchOn;
      await torch.apply(next);
      setTorchOn(next);
    } catch (_) {
      toast.info('Flashlight control is not available on this lens.');
    }
  };

  useEffect(() => {
    mountedRef.current = true;
    fetchAllContext();
    return () => {
      mountedRef.current = false;
      stopCamera();
      try {
        fileDecoderRef.current?.clear();
      } catch (_) { }
    };
  }, [stopCamera]);

  // Auto-open the live in-app QR scanner when Scan page loads in a camera-capable context
  useEffect(() => {
    if (autoStartedRef.current || loadingData) return;
    const params = new URLSearchParams(location.search);
    const hasDeepLink = Boolean(params.get('machineId') || params.get('machine_id') || params.get('id') || params.get('token'));
    if (hasDeepLink) return;

    autoStartedRef.current = true;
    if (supportsLiveCamera) {
      startScanner();
    }
  }, [loadingData, location.search, supportsLiveCamera, startScanner]);

  // Support deep-link QR URLs like /scan?machineId=SBE20099&token=SBQR-...
  useEffect(() => {
    if (loadingData || queryAutoOpenedRef.current) return;
    const params = new URLSearchParams(location.search);
    const qMachine = params.get('machineId') || params.get('machine_id') || params.get('id');
    const qToken = params.get('token') || params.get('qrToken') || '';
    if (qMachine || qToken) {
      queryAutoOpenedRef.current = true;
      stopCamera();
      openRegistrationFormWithQr(qMachine || '', qToken);
    }
  }, [loadingData, location.search, stopCamera, openRegistrationFormWithQr]);

  const localDuplicate = useMemo(() => {
    if (!formData.id) return false;
    const candidate = String(formData.id).trim().toLowerCase();
    return machines.some(m => String(m.name || m.id || '').trim().toLowerCase() === candidate && Boolean(m.ro_id || m.roId));
  }, [formData.id, machines]);

  useEffect(() => {
    if (!isModalOpen || !formData.id) {
      setRemoteDuplicateId(null);
      return;
    }
    const candidate = String(formData.id).trim();
    if (localDuplicate) {
      setRemoteDuplicateId(candidate);
      return;
    }
    if (candidate.length < 3) {
      setRemoteDuplicateId(null);
      return;
    }
    let active = true;
    const timer = setTimeout(async () => {
      try {
        const res = await api.get(`/manuals/verify?machineId=${encodeURIComponent(candidate)}`);
        if (!active) return;
        if (res.data?.data?.alreadyUsed) {
          setRemoteDuplicateId(candidate);
        } else {
          setRemoteDuplicateId(null);
        }
      } catch (err) {
        if (!active) return;
        if (err?.response?.status === 409 && err?.response?.data?.data?.alreadyUsed) {
          setRemoteDuplicateId(candidate);
        }
      }
    }, 450);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [isModalOpen, formData.id, localDuplicate]);

  const isDuplicateId = Boolean(
    localDuplicate ||
    (remoteDuplicateId && remoteDuplicateId.toLowerCase() === String(formData.id || '').trim().toLowerCase())
  );

  const decodeQrWithJsQrRegions = async (img) => {
    if (typeof window !== 'undefined' && 'BarcodeDetector' in window) {
      try {
        const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
        const detected = await detector.detect(img);
        if (Array.isArray(detected) && detected.length > 0 && detected[0]?.rawValue) {
          return detected[0].rawValue;
        }
      } catch (_) { }
    }

    const scanRegion = (maxDim, rx = 0, ry = 0, rw = 1, rh = 1) => {
      const srcW = img.naturalWidth || img.width;
      const srcH = img.naturalHeight || img.height;
      if (!srcW || !srcH) return '';

      const sx = Math.max(0, Math.round(srcW * rx));
      const sy = Math.max(0, Math.round(srcH * ry));
      const cropW = Math.max(1, Math.round(srcW * rw));
      const cropH = Math.max(1, Math.round(srcH * rh));

      const scale = Math.min(1, maxDim / Math.max(cropW, cropH));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(cropW * scale));
      canvas.height = Math.max(1, Math.round(cropH * scale));
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, sx, sy, cropW, cropH, 0, 0, canvas.width, canvas.height);
      const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const res = jsQR(imgData.data, imgData.width, imgData.height, { inversionAttempts: 'attemptBoth' });
      return res?.data || '';
    };

    // Full frame at multiple resolutions + center + A4 manual quadrants (top-left where manual QR sits!)
    const regions = [
      [1400, 0, 0, 1, 1],
      [2200, 0, 0, 1, 1],
      [850, 0, 0, 1, 1],
      [1200, 0.175, 0.175, 0.65, 0.65],
      [1200, 0.275, 0.275, 0.45, 0.45],
      [1200, 0, 0, 0.55, 0.55],
      [1200, 0.45, 0, 0.55, 0.55],
      [1200, 0, 0.45, 0.55, 0.55],
      [1200, 0.45, 0.45, 0.55, 0.55]
    ];

    for (const [dim, rx, ry, rw, rh] of regions) {
      const val = scanRegion(dim, rx, ry, rw, rh);
      if (val) return val;
    }
    return '';
  };

  const handleImageUpload = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name || '')) {
      toast.error('Please scan the Manual PDF using the Live QR Scanner camera or upload an image/screenshot of the QR.');
      return;
    }

    await stopCamera();
    setScanErrorBanner('');
    setVerifyingQr(true);

    try {
      // 1. Primary decoder: Html5Qrcode (ZXing + BarcodeDetector) directly on the file
      if (!fileDecoderRef.current) {
        fileDecoderRef.current = new Html5Qrcode(QR_FILE_DECODER_ID, {
          formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE],
          useBarCodeDetectorIfSupported: true,
          verbose: false
        });
      }
      const zxingText = await fileDecoderRef.current.scanFile(file, false).catch(() => '');
      if (zxingText) {
        setVerifyingQr(false);
        await openRegistrationFormWithQr(zxingText);
        return;
      }

      // 2. Multi-region jsQR + BarcodeDetector fallback
      const objectUrl = typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
        ? URL.createObjectURL(file)
        : '';

      const decoded = await new Promise((resolve) => {
        const runImgDecode = (srcUrl, revoke) => {
          const img = new Image();
          img.onload = async () => {
            try {
              const found = await decodeQrWithJsQrRegions(img);
              resolve(found || '');
            } finally {
              if (revoke && objectUrl) URL.revokeObjectURL(objectUrl);
            }
          };
          img.onerror = () => {
            if (revoke && objectUrl) URL.revokeObjectURL(objectUrl);
            resolve('');
          };
          img.src = srcUrl;
        };

        if (objectUrl) {
          runImgDecode(objectUrl, true);
        } else {
          const reader = new FileReader();
          reader.onload = () => runImgDecode(reader.result, false);
          reader.onerror = () => resolve('');
          reader.readAsDataURL(file);
        }
      });

      setVerifyingQr(false);
      if (decoded) {
        await openRegistrationFormWithQr(decoded);
      } else {
        toast.error('No valid QR code found in the image. Zoom in closer to the QR on the manual or enter Machine ID manually.');
      }
    } catch (err) {
      console.error('QR image decode error:', err);
      setVerifyingQr(false);
      toast.error('Could not decode QR from this image.');
    }
  };

  const handleSave = async () => {
    const cleanId = String(formData.id || '').trim();
    if (!cleanId) {
      alert('Please enter Machine ID');
      return;
    }

    const activeRoId = isRoUser
      ? (specificRo?.id || formData.roId)
      : (formData.roId || specificRo?.id);

    if (isSuperAdmin && !formData.omcId) {
      alert('Please select an OMC (Petrol Company)');
      return;
    }
    if (!activeRoId) {
      alert('Please assign an RO (Petrol Pump)');
      return;
    }
    if (isDuplicateId) {
      setIsModalOpen(false);
      setScanErrorBanner(`Existing QR - Machine "${cleanId}" is already assigned.`);
      toast.error('Existing QR');
      return;
    }

    const assignedRoObj = roList.find(r => String(r.id) === String(activeRoId)) || specificRo;
    if (assignedRoObj && String(assignedRoObj.status || '').toLowerCase() === 'inactive') {
      alert(`Cannot assign machine to Inactive RO "${assignedRoObj.name}". Please contact your admin to activate this RO first.`);
      return;
    }
    if (!formData.installDate) {
      alert('Please select Installation Date');
      return;
    }

    try {
      setIsSaving(true);
      const roIdNum = assignedRoObj?.id ?? (parseInt(String(activeRoId), 10) || activeRoId);
      const installDateVal = formData.installDate || getTodayLocalYMD();

      const payload = {
        name: cleanId,
        ro_id: roIdNum,
        roId: roIdNum,
        type: formData.toiletType || 'Dispenser',
        status: 'Inactive',
        install_date: installDateVal,
        installDate: installDateVal,
        created_at: installDateVal,
        tempLimitLow: formData.tempLimitLow || '20',
        tempLimitMedium: formData.tempLimitMedium || '30',
        tempLimitDanger: formData.tempLimitDanger || '41',
        humidityLimitLow: formData.humidityLimitLow || '35',
        humidityLimitMedium: formData.humidityLimitMedium || '70',
        humidityLimitDanger: formData.humidityLimitDanger || '76',
        waterLevelTrigger: formData.waterLevelTrigger || 'Low',
        waterLimitLow: formData.waterLevelTrigger || 'Low',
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
        wifiPassword: formData.wifiPassword || '',
        qrToken: scannedQrToken || undefined,
        fromQrScan: scannedFromManualQr
      };

      await api.post('/machines', payload);
      setIsModalOpen(false);
      setManualInput('');
      setScannedQrToken('');
      setScanErrorBanner('');
      setLastAssignedMachine({
        id: cleanId,
        roName: getRoName(roIdNum),
        omcName: getClientNameByRo(roIdNum)
      });
      toast.success(`Machine ${cleanId} assigned to ${getRoName(roIdNum)} successfully!`);
      await fetchAllContext();
    } catch (error) {
      const status = error.response?.status;
      const msg = error.response?.data?.message || error.message || 'Failed to register machine';
      if (status === 409 || String(msg).toLowerCase().includes('existing qr')) {
        setIsModalOpen(false);
        setScanErrorBanner(`Existing QR - Machine "${cleanId}" has already been scanned and assigned.`);
        toast.error('Existing QR');
      } else {
        alert(msg);
      }
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="responsive-page" style={{ padding: '0.5rem 2rem 2rem 2rem', maxWidth: '1200px', margin: '0 auto', color: 'var(--text-primary)', animation: 'fadeIn 0.35s ease-in' }}>
      {/* Page Header */}
      <div className="page-header-row" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem', marginBottom: '1.25rem' }}>
        <div style={{ minWidth: 0 }}>
          <h1 style={{ fontSize: '1.65rem', fontWeight: '800', margin: 0, color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: '0.65rem', flexWrap: 'wrap' }}>
            <QrCode size={26} color="#8b5cf6" style={{ flexShrink: 0 }} />
            <span>Scan Machine QR Manual</span>
          </h1>
          <p style={{ margin: '0.3rem 0 0 0', color: 'var(--text-secondary)', fontSize: '0.88rem' }}>
            Point the in-app QR scanner at the Machine Manual QR code to verify and assign it directly to your Retail Outlet (RO).
          </p>
        </div>

        <button
          type="button"
          onClick={() => navigate('/machine')}
          style={{
            display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.5rem',
            padding: '0.6rem 1.15rem', borderRadius: '10px',
            border: '1px solid var(--border-color)', background: 'var(--surface-bg)',
            color: 'var(--text-primary)', fontWeight: '600', cursor: 'pointer', flexShrink: 0
          }}
        >
          View Machines <ArrowRight size={16} />
        </button>
      </div>

      {/* Default RO / OMC Assignment Context Card */}
      {fetchError && (
        <div style={{
          marginBottom: '1rem',
          padding: '0.85rem 1rem',
          borderRadius: '10px',
          background: 'rgba(239, 68, 68, 0.1)',
          border: '1px solid rgba(239, 68, 68, 0.35)',
          color: '#dc2626',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '0.75rem',
          flexWrap: 'wrap',
          fontSize: '0.85rem',
          fontWeight: '600'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
            <AlertTriangle size={18} />
            <span>{fetchError}</span>
          </div>
          <button
            type="button"
            onClick={fetchAllContext}
            style={{
              padding: '0.4rem 0.85rem',
              borderRadius: '8px',
              border: 'none',
              background: '#dc2626',
              color: '#ffffff',
              fontWeight: '700',
              fontSize: '0.8rem',
              cursor: 'pointer'
            }}
          >
            Retry
          </button>
        </div>
      )}
      <div className="scan-context-grid">
        <div style={{ background: 'var(--surface-bg)', border: '1px solid var(--border-color)', borderRadius: '12px', padding: '0.85rem 1.05rem', display: 'flex', alignItems: 'center', gap: '0.85rem', minWidth: 0 }}>
          <div style={{ width: '40px', height: '40px', borderRadius: '10px', background: 'rgba(59, 130, 246, 0.12)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#3b82f6', flexShrink: 0 }}>
            <Building size={18} />
          </div>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ fontSize: '0.72rem', fontWeight: '700', color: 'var(--text-secondary)', textTransform: 'uppercase' }}>Default OMC</div>
            <div style={{ fontSize: '1rem', fontWeight: '800', color: 'var(--text-primary)', wordBreak: 'break-word' }}>{assignedOmc?.name || (loadingData ? 'Loading...' : 'Unavailable')}</div>
          </div>
        </div>

        <div style={{ background: 'var(--surface-bg)', border: '1px solid var(--border-color)', borderRadius: '12px', padding: '0.85rem 1.05rem', display: 'flex', alignItems: 'center', gap: '0.85rem', minWidth: 0 }}>
          <div style={{ width: '40px', height: '40px', borderRadius: '10px', background: 'rgba(139, 92, 246, 0.12)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#8b5cf6', flexShrink: 0 }}>
            <MapPin size={18} />
          </div>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ fontSize: '0.72rem', fontWeight: '700', color: 'var(--text-secondary)', textTransform: 'uppercase' }}>Assigned RO (Petrol Pump)</div>
            <div style={{ fontSize: '1rem', fontWeight: '800', color: 'var(--text-primary)', wordBreak: 'break-word' }}>{specificRo?.name || (loadingData ? 'Loading...' : 'Not Assigned')}</div>
          </div>
        </div>

        <div style={{ background: 'var(--surface-bg)', border: '1px solid var(--border-color)', borderRadius: '12px', padding: '0.85rem 1.05rem', display: 'flex', alignItems: 'center', gap: '0.85rem', minWidth: 0 }}>
          <div style={{ width: '40px', height: '40px', borderRadius: '10px', background: 'rgba(16, 185, 129, 0.12)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#10b981', flexShrink: 0 }}>
            <Cpu size={18} />
          </div>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ fontSize: '0.72rem', fontWeight: '700', color: 'var(--text-secondary)', textTransform: 'uppercase' }}>Machines Linked to RO</div>
            <div style={{ fontSize: '1rem', fontWeight: '800', color: 'var(--text-primary)' }}>{machines.length}</div>
          </div>
        </div>
      </div>

      {/* Existing QR / Scan Error Banner */}
      {scanErrorBanner && (
        <div style={{
          marginBottom: '1.25rem',
          padding: '0.95rem 1.15rem',
          borderRadius: '12px',
          background: 'rgba(239, 68, 68, 0.1)',
          border: '1.5px solid rgba(239, 68, 68, 0.45)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '0.75rem',
          color: '#dc2626',
          fontWeight: '700'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flex: 1, minWidth: '220px' }}>
            <AlertTriangle size={22} style={{ flexShrink: 0 }} />
            <span>{scanErrorBanner}</span>
          </div>
          {supportsLiveCamera && !isScanning && (
            <button
              type="button"
              onClick={() => startScanner(selectedCameraId)}
              style={{
                padding: '0.45rem 0.9rem', borderRadius: '8px', border: 'none',
                background: '#dc2626', color: '#ffffff', fontWeight: '700', fontSize: '0.8rem', cursor: 'pointer'
              }}
            >
              Scan Another QR
            </button>
          )}
        </div>
      )}

      {/* Success Banner after assigning */}
      {lastAssignedMachine && (
        <div style={{
          marginBottom: '1.25rem',
          padding: '0.95rem 1.15rem',
          borderRadius: '12px',
          background: 'rgba(16, 185, 129, 0.1)',
          border: '1px solid rgba(16, 185, 129, 0.35)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '0.75rem'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', color: '#059669', fontWeight: '700' }}>
            <CheckCircle2 size={20} style={{ flexShrink: 0 }} />
            <span>
              Machine <strong>{lastAssignedMachine.id}</strong> assigned to <strong>{lastAssignedMachine.roName}</strong> ({lastAssignedMachine.omcName}) and synced across OMC &amp; Super Admin portals.
            </span>
          </div>
        </div>
      )}

      {/* Main Scanner Card */}
      <div className="responsive-split-2">
        {/* Left: Live In-App QR Scanner */}
        <div className="glass-panel" style={{ background: 'var(--surface-bg)', border: '1px solid var(--border-color)', borderRadius: '16px', padding: '1.35rem', minWidth: 0 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.65rem', flexWrap: 'wrap', marginBottom: '0.45rem' }}>
            <h2 style={{ fontSize: '1.1rem', fontWeight: '800', margin: 0, display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <QrCode size={20} color="#8b5cf6" /> Live QR Scanner
            </h2>
            {isScanning && (
              <span style={{
                display: 'inline-flex', alignItems: 'center', gap: '6px',
                padding: '0.22rem 0.65rem', borderRadius: '999px',
                background: 'rgba(16, 185, 129, 0.14)', color: '#10b981',
                fontSize: '0.74rem', fontWeight: '800'
              }}>
                <span style={{ width: '7px', height: '7px', borderRadius: '50%', background: '#10b981' }} />
                Scanner Active
              </span>
            )}
          </div>
          <p style={{ margin: '0 0 0.9rem 0', fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
            Hold the Machine Manual QR inside the green box. It scans and opens the Register Machine form automatically.
          </p>

          {/* Scanner Viewfinder Frame (#sb-qr-reader stays mounted with non-zero box and no React children) */}
          <div
            style={{
              width: '100%',
              minHeight: '280px',
              borderRadius: '14px',
              border: isScanning ? '2px solid #10b981' : '2px dashed var(--border-color)',
              background: '#0f172a',
              position: 'relative',
              overflow: 'hidden',
              marginBottom: '0.9rem'
            }}
          >
            <div
              id={QR_READER_ELEMENT_ID}
              style={{
                width: '100%',
                minHeight: '280px'
              }}
            />

            {/* Hidden isolated node for image-file decoding */}
            <div id={QR_FILE_DECODER_ID} style={{ display: 'none' }} />

            {!isScanning && (
              <div
                onClick={() => {
                  if (supportsLiveCamera && !isStartingScanner) {
                    startScanner(selectedCameraId);
                  } else if (isInsecureLanHttp) {
                    window.location.href = httpsUpgradeUrl;
                  }
                }}
                style={{
                  position: 'absolute',
                  inset: 0,
                  zIndex: 5,
                  background: '#0f172a',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  justifyContent: 'center',
                  textAlign: 'center',
                  color: '#94a3b8',
                  padding: '1.25rem',
                  cursor: (supportsLiveCamera || isInsecureLanHttp) ? 'pointer' : 'default'
                }}
              >
                <QrCode size={54} style={{ opacity: 0.7, marginBottom: '0.65rem', color: '#a78bfa' }} />
                <div style={{ fontWeight: '700', fontSize: '0.98rem', color: '#f1f5f9' }}>
                  {isStartingScanner
                    ? 'Starting Live QR Scanner...'
                    : supportsLiveCamera
                      ? 'Tap Here to Open QR Scanner'
                      : isInsecureLanHttp
                        ? 'HTTPS Required for Live QR Scanner'
                        : 'QR Scanner Unavailable'}
                </div>
                <div style={{ fontSize: '0.8rem', marginTop: '0.35rem', maxWidth: '300px', lineHeight: 1.45 }}>
                  {isStartingScanner
                    ? 'Allow camera permission if prompted'
                    : supportsLiveCamera
                      ? 'Opens live in-app barcode/QR viewfinder inside your browser'
                      : isInsecureLanHttp
                        ? 'Tap here to switch to secure HTTPS so the live QR scanner opens directly on mobile'
                        : 'Upload a QR image below or enter Machine ID manually'}
                </div>
              </div>
            )}

            {verifyingQr && (
              <div style={{
                position: 'absolute', inset: 0, background: 'rgba(15, 23, 42, 0.78)',
                display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
                gap: '0.5rem', color: '#f8fafc', fontWeight: '700', zIndex: 10
              }}>
                <RefreshCw size={24} className="animate-spin" />
                <span>Verifying Manual QR...</span>
              </div>
            )}
          </div>

          {/* Camera selector & torch bar when multiple lenses exist or scanner is active */}
          {isScanning && (cameras.length > 1 || torchSupported) && (
            <div style={{ display: 'flex', gap: '0.6rem', flexWrap: 'wrap', marginBottom: '0.85rem', alignItems: 'center' }}>
              {cameras.length > 1 && (
                <select
                  aria-label="Select camera lens"
                  value={selectedCameraId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setSelectedCameraId(nextId);
                    startScanner(nextId);
                  }}
                  style={{
                    flex: '1 1 180px', minWidth: 0, height: '38px', padding: '0 0.75rem',
                    borderRadius: '8px', border: '1px solid var(--border-color)',
                    background: 'var(--bg-color)', color: 'var(--text-primary)', fontSize: '0.82rem', fontWeight: '600'
                  }}
                >
                  {cameras.map((cam, idx) => (
                    <option key={cam.id} value={cam.id}>
                      {cam.label || `Camera ${idx + 1}`}
                    </option>
                  ))}
                </select>
              )}

              {torchSupported && (
                <button
                  type="button"
                  onClick={toggleTorch}
                  style={{
                    height: '38px', padding: '0 0.85rem', borderRadius: '8px',
                    border: '1px solid var(--border-color)',
                    background: torchOn ? '#f59e0b' : 'var(--bg-color)',
                    color: torchOn ? '#ffffff' : 'var(--text-primary)',
                    fontWeight: '700', fontSize: '0.82rem', cursor: 'pointer',
                    display: 'inline-flex', alignItems: 'center', gap: '0.4rem'
                  }}
                >
                  <Flashlight size={15} /> {torchOn ? 'Flash On' : 'Flash'}
                </button>
              )}
            </div>
          )}

          {isInsecureLanHttp && !supportsLiveCamera && (
            <div style={{
              marginBottom: '0.9rem', padding: '0.75rem 0.9rem', borderRadius: '10px',
              background: 'rgba(139, 92, 246, 0.1)', border: '1px solid rgba(139, 92, 246, 0.32)',
              display: 'flex', flexDirection: 'column', gap: '0.55rem'
            }}>
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.5rem', fontSize: '0.82rem', color: 'var(--text-primary)', fontWeight: '600' }}>
                <ShieldCheck size={17} color="#8b5cf6" style={{ flexShrink: 0, marginTop: '1px' }} />
                <span>Mobile browsers require <strong>HTTPS</strong> to open the live QR scanner. Switch once to HTTPS on this same address:</span>
              </div>
              <a
                href={httpsUpgradeUrl}
                style={{
                  display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '0.45rem',
                  padding: '0.6rem 0.95rem', borderRadius: '8px', background: '#8b5cf6', color: '#ffffff',
                  fontWeight: '700', fontSize: '0.84rem', textDecoration: 'none', textAlign: 'center'
                }}
              >
                <QrCode size={16} /> Open Live QR Scanner (HTTPS)
              </a>
            </div>
          )}

          {cameraError && (
            <div style={{ marginBottom: '0.9rem', padding: '0.75rem', borderRadius: '8px', background: 'rgba(239, 68, 68, 0.1)', border: '1px solid rgba(239, 68, 68, 0.3)', color: '#ef4444', fontSize: '0.82rem', display: 'flex', alignItems: 'flex-start', gap: '0.5rem' }}>
              <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: '2px' }} />
              <span>{cameraError}</span>
            </div>
          )}

          <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
            {!isScanning ? (
              <button
                type="button"
                onClick={() => {
                  if (supportsLiveCamera) {
                    startScanner(selectedCameraId);
                  } else if (isInsecureLanHttp) {
                    window.location.href = httpsUpgradeUrl;
                  } else {
                    cameraCaptureInputRef.current?.click();
                  }
                }}
                disabled={verifyingQr || isStartingScanner}
                style={{
                  flex: '1 1 165px', minWidth: 0, padding: '0.75rem 1rem', borderRadius: '10px',
                  border: 'none', background: '#8b5cf6', color: '#ffffff', fontWeight: '700',
                  cursor: (verifyingQr || isStartingScanner) ? 'wait' : 'pointer',
                  display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.5rem'
                }}
              >
                <QrCode size={18} />
                {isStartingScanner
                  ? 'Opening Scanner...'
                  : supportsLiveCamera
                    ? 'Open QR Scanner'
                    : isInsecureLanHttp
                      ? 'Enable Live Scanner (HTTPS)'
                      : 'Take QR Photo'}
              </button>
            ) : (
              <button
                type="button"
                onClick={stopCamera}
                style={{
                  flex: '1 1 165px', minWidth: 0, padding: '0.75rem 1rem', borderRadius: '10px',
                  border: 'none', background: '#ef4444', color: '#ffffff', fontWeight: '700',
                  cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.5rem'
                }}
              >
                <CameraOff size={18} /> Stop Scanner
              </button>
            )}

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={verifyingQr}
              style={{
                flex: '1 1 140px', minWidth: 0, padding: '0.75rem 1rem', borderRadius: '10px',
                border: '1px solid var(--border-color)', background: 'var(--surface-bg)',
                color: 'var(--text-primary)', fontWeight: '600', cursor: 'pointer',
                display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.5rem'
              }}
            >
              <Upload size={18} /> Scan QR Image
            </button>

            {isInsecureLanHttp && (
              <button
                type="button"
                onClick={() => cameraCaptureInputRef.current?.click()}
                disabled={verifyingQr}
                style={{
                  flex: '1 1 140px', minWidth: 0, padding: '0.75rem 1rem', borderRadius: '10px',
                  border: '1px solid var(--border-color)', background: 'var(--surface-bg)',
                  color: 'var(--text-primary)', fontWeight: '600', cursor: 'pointer',
                  display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.5rem'
                }}
              >
                <Camera size={18} /> Photo Fallback
              </button>
            )}

            <input
              ref={cameraCaptureInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={handleImageUpload}
              style={{ display: 'none' }}
            />
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={handleImageUpload}
              style={{ display: 'none' }}
            />
          </div>
        </div>

        {/* Right: Quick / Manual QR Entry & Recent Assignments */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem', minWidth: 0 }}>
          <div className="glass-panel" style={{ background: 'var(--surface-bg)', border: '1px solid var(--border-color)', borderRadius: '16px', padding: '1.35rem', minWidth: 0 }}>
            <h2 style={{ fontSize: '1.1rem', fontWeight: '800', margin: '0 0 0.5rem 0', display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
              <Sparkles size={20} color="#10b981" /> Quick / Hardware Scanner Input
            </h2>
            <p style={{ margin: '0 0 1rem 0', fontSize: '0.84rem', color: 'var(--text-secondary)' }}>
              If using a USB/handheld barcode scanner or QR URL/ID from the manual, enter it below and open the registration form.
            </p>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                openRegistrationFormWithQr(manualInput);
              }}
              style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem' }}
            >
              <input
                type="text"
                value={manualInput}
                onChange={(e) => setManualInput(e.target.value)}
                placeholder="Scan QR value, URL, or Machine ID (e.g. SBE20099)"
                style={{
                  width: '100%', height: '44px', boxSizing: 'border-box', padding: '0.65rem 1rem',
                  borderRadius: '10px', border: '1px solid var(--border-color)',
                  background: 'var(--bg-color)', color: 'var(--text-primary)', fontWeight: '700', outline: 'none'
                }}
              />
              <button
                type="submit"
                disabled={verifyingQr}
                style={{
                  padding: '0.75rem 1.25rem', borderRadius: '10px', border: 'none',
                  background: '#10b981', color: '#ffffff', fontWeight: '700', cursor: verifyingQr ? 'wait' : 'pointer',
                  display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '0.5rem'
                }}
              >
                <QrCode size={18} /> {verifyingQr ? 'Verifying QR...' : 'Open Register Machine Form'}
              </button>
            </form>
          </div>

          <div className="glass-panel" style={{ background: 'var(--surface-bg)', border: '1px solid var(--border-color)', borderRadius: '16px', padding: '1.35rem', minWidth: 0 }}>
            <h3 style={{ fontSize: '1rem', fontWeight: '800', margin: '0 0 0.75rem 0' }}>
              Machines Assigned to {specificRo?.name || 'Your RO'}
            </h3>
            {machines.length === 0 ? (
              <div style={{ color: 'var(--text-secondary)', fontSize: '0.88rem' }}>
                No machines assigned to this RO yet. Scan a machine manual QR to register one.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem', maxHeight: '240px', overflowY: 'auto' }}>
                {machines.map(m => (
                  <div
                    key={m.id || m.name}
                    style={{
                      display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                      padding: '0.65rem 0.85rem', borderRadius: '8px', border: '1px solid var(--border-color)',
                      gap: '0.5rem', flexWrap: 'wrap'
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: '700', color: 'var(--text-primary)', fontSize: '0.9rem' }}>{m.name}</div>
                      <div style={{ fontSize: '0.75rem', color: 'var(--text-secondary)' }}>
                        Installed: {m.install_date ? String(m.install_date).split('T')[0] : '-'}
                      </div>
                    </div>
                    <span style={{
                      padding: '0.2rem 0.65rem', borderRadius: '999px', fontSize: '0.75rem', fontWeight: '700',
                      background: ['active', 'online', 'running', 'operational'].includes(String(m.status || '').toLowerCase()) ? 'rgba(16, 185, 129, 0.12)' : 'rgba(239, 68, 68, 0.12)',
                      color: ['active', 'online', 'running', 'operational'].includes(String(m.status || '').toLowerCase()) ? '#10b981' : '#ef4444'
                    }}>
                      {['active', 'online', 'running', 'operational'].includes(String(m.status || '').toLowerCase()) ? 'Active' : (m.status || 'Inactive')}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Exact same "Register New Machine" Modal as Machines page */}
      <RegisterMachineModal
        isOpen={isModalOpen}
        title="Register New Machine"
        onClose={() => setIsModalOpen(false)}
      >
        <RegisterMachineFormFields
          mode="add"
          formData={formData}
          setFormData={setFormData}
          isDuplicateId={isDuplicateId}
          readOnlyMachineId={Boolean(scannedQrToken)}
          hideAlertThresholds={true}
          isSuperAdmin={isSuperAdmin}
          isOmcAdmin={isOmcAdmin}
          isRoUser={isRoUser}
          omcList={omcList}
          roList={roList}
          assignedOmc={assignedOmc}
          specificRo={specificRo}
          defaultOmcName={assignedOmc?.name}
          defaultRoName={specificRo?.name}
          getClientNameByRo={getClientNameByRo}
          getRoName={getRoName}
          onCancel={() => setIsModalOpen(false)}
          onSave={handleSave}
          isSaving={isSaving}
          saveLabel="Save"
        />
      </RegisterMachineModal>
    </div>
  );
};

export default ScanMachine;
