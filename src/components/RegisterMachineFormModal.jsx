import React, { useRef, useState } from 'react';
import { Calendar, Wifi, Eye, EyeOff, AlertTriangle, X } from 'lucide-react';

export const getTodayLocalYMD = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
};

export const createDefaultMachineFormData = (overrides = {}) => ({
  id: '',
  status: 'Inactive',
  roId: '',
  omcId: '',
  toiletId: '',
  toiletType: 'Dispenser',
  installDate: getTodayLocalYMD(),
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
  smokeLimitDanger: '300',
  ...overrides
});

const LIMIT_GROUPS = [
  {
    key: 'temp',
    title: 'Temp Alert Trigger (°C Limits)',
    lowField: 'tempLimitLow',
    lowDefault: '20',
    lowLabel: (val) => `Low Alert (≤${val || '20'}°C)`,
    lowOptions: [
      { value: '10', label: '10°C' },
      { value: '12', label: '12°C' },
      { value: '15', label: '15°C' },
      { value: '18', label: '18°C' },
      { value: '20', label: '20°C' }
    ],
    dangerField: 'tempLimitDanger',
    dangerDefault: '41',
    dangerLabel: (val) => `Danger Alert (≥${val || '41'}°C)`,
    dangerOptions: [
      { value: '41', label: '41°C' },
      { value: '42', label: '42°C' },
      { value: '45', label: '45°C' },
      { value: '48', label: '48°C' },
      { value: '50', label: '50°C' }
    ]
  },
  {
    key: 'humidity',
    title: 'Humidity Alert Trigger (% Limits)',
    lowField: 'humidityLimitLow',
    lowDefault: '35',
    lowLabel: (val) => `Low Alert (≤${val || '35'}%)`,
    lowOptions: [
      { value: '20', label: '20%' },
      { value: '25', label: '25%' },
      { value: '30', label: '30%' },
      { value: '35', label: '35%' }
    ],
    dangerField: 'humidityLimitDanger',
    dangerDefault: '76',
    dangerLabel: (val) => `Danger Alert (≥${val || '76'}%)`,
    dangerOptions: [
      { value: '76', label: '76%' },
      { value: '80', label: '80%' },
      { value: '85', label: '85%' },
      { value: '90', label: '90%' },
      { value: '95', label: '95%' },
      { value: '100', label: '100%' }
    ]
  },
  {
    key: 'odour',
    title: 'Odour Alert Trigger (0-100 Limits)',
    lowField: 'odourLimitLow',
    lowDefault: '40',
    lowLabel: (val) => `Low Alert (≤${val} PPM)`,
    lowOptions: [20, 25, 30, 35, 40].map(v => ({ value: String(v), label: `${v} PPM` })),
    dangerField: 'odourLimitDanger',
    dangerDefault: '71',
    dangerLabel: (val) => `Danger Alert (≥${val} PPM)`,
    dangerOptions: [71, 75, 80, 85, 90, 95, 100].map(v => ({ value: String(v), label: `${v} PPM` }))
  },
  {
    key: 'nh3',
    title: 'NH3 Alert Trigger (Ammonia Limits)',
    lowField: 'nh3LimitLow',
    lowDefault: '25',
    lowLabel: (val) => `Low Alert (≤${val} PPM)`,
    lowOptions: [10, 15, 20, 25, 30].map(v => ({ value: String(v), label: `${v} PPM` })),
    dangerField: 'nh3LimitDanger',
    dangerDefault: '50',
    dangerLabel: (val) => `Danger Alert (≥${val} PPM)`,
    dangerOptions: [35, 40, 45, 50, 55, 60, 70].map(v => ({ value: String(v), label: `${v} PPM` }))
  },
  {
    key: 'h2s',
    title: 'H2S Alert Trigger (Hydrogen Sulfide Limits)',
    lowField: 'h2sLimitLow',
    lowDefault: '10',
    lowLabel: (val) => `Low Alert (≤${val} PPM)`,
    lowOptions: [5, 8, 10, 12, 15].map(v => ({ value: String(v), label: `${v} PPM` })),
    dangerField: 'h2sLimitDanger',
    dangerDefault: '20',
    dangerLabel: (val) => `Danger Alert (≥${val} PPM)`,
    dangerOptions: [15, 20, 25, 30, 35, 40].map(v => ({ value: String(v), label: `${v} PPM` }))
  },
  {
    key: 'smoke',
    title: 'Smoke Sensor Alert Trigger (PPM Limits)',
    lowField: 'smokeLimitLow',
    lowDefault: '100',
    lowLabel: (val) => `Safe / Low Alert (≤${val} PPM)`,
    lowOptions: [50, 100, 150, 200, 250].map(v => ({ value: String(v), label: `${v} PPM` })),
    dangerField: 'smokeLimitDanger',
    dangerDefault: '300',
    dangerLabel: (val) => `Danger Alert (≥${val} PPM)`,
    dangerOptions: [200, 250, 300, 400, 500, 700, 1000].map(v => ({ value: String(v), label: `${v} PPM` }))
  }
];

/**
 * Shared "Register New Machine" / "Edit Machine Details" form fields
 * Used by both Machines management and RO Manager QR Scan onboarding.
 */
export const RegisterMachineFormFields = ({
  mode = 'add',
  formData,
  setFormData,
  isDuplicateId = false,
  isSuperAdmin = false,
  isOmcAdmin = false,
  isRoUser = false,
  omcList = [],
  roList = [],
  assignedOmc = null,
  specificRo = null,
  targetOmcId = null,
  defaultOmcName = '',
  defaultRoName = '',
  getClientNameByRo,
  getRoName,
  onCancel,
  onSave,
  isSaving = false,
  saveLabel = 'Save',
  readOnlyMachineId = false,
  hideAlertThresholds = false
}) => {
  const [showWifiPassword, setShowWifiPassword] = useState(false);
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

  const resolvedOmcDisplay = isOmcAdmin
    ? (assignedOmc?.name || defaultOmcName || (getClientNameByRo ? getClientNameByRo(formData.roId) : 'OMC'))
    : (defaultOmcName || (getClientNameByRo ? getClientNameByRo(formData.roId) : 'OMC'));

  const resolvedRoDisplay = mode === 'edit' && formData.roId
    ? ((getRoName ? getRoName(formData.roId) : '') || specificRo?.name || defaultRoName || 'Retail Outlet')
    : (specificRo?.name || defaultRoName || 'Retail Outlet');

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
      <div style={{ borderBottom: '1px solid var(--border-color)', paddingBottom: '0.5rem', marginBottom: '0.5rem' }}>
        <h3 style={{ fontSize: '1rem', fontWeight: 'bold', color: 'var(--text-primary)', margin: 0 }}>Machine Details</h3>
      </div>

      <div className="responsive-form-grid-2">
        <div>
          <label style={{ display: 'block', marginBottom: '0.5rem', fontSize: '0.85rem', fontWeight: '600', color: 'var(--text-secondary)' }}>
            Machine ID <span style={{ color: '#ef4444' }}>*</span>
          </label>
          <input
            type="text"
            value={formData.id || ''}
            readOnly={readOnlyMachineId}
            onChange={(e) => {
              if (readOnlyMachineId) return;
              const val = e.target.value.trim();
              setFormData(prev => ({
                ...prev,
                id: val
              }));
            }}
            placeholder="Enter Machine ID (e.g. SBE20001)"
            style={{
              width: '100%',
              height: '42px',
              boxSizing: 'border-box',
              padding: '0.65rem 1rem',
              borderRadius: '8px',
              border: isDuplicateId ? '1.5px solid #ef4444' : '1px solid var(--border-color)',
              background: 'var(--surface-bg)',
              color: 'var(--text-primary)',
              fontWeight: '700',
              letterSpacing: '0.5px',
              outline: 'none'
            }}
          />
          {isDuplicateId ? (
            <span style={{ fontSize: '0.78rem', color: '#ef4444', fontWeight: '700', marginTop: '5px', display: 'flex', alignItems: 'center', gap: '5px' }}>
              <AlertTriangle size={14} /> Machine ID "{formData.id}" already exists! Please enter a unique ID.
            </span>
          ) : (
            <span style={{ fontSize: '0.72rem', color: 'var(--text-secondary)', marginTop: '4px', display: 'block' }}>
              {readOnlyMachineId ? 'Auto-filled from scanned Machine QR' : 'Enter full Machine ID (e.g. SBE20001)'}
            </span>
          )}
        </div>

        <div>
          <label style={{ display: 'block', marginBottom: '0.5rem', fontSize: '0.85rem', fontWeight: '600', color: 'var(--text-secondary)' }}>
            OMC <span style={{ color: '#ef4444' }}>*</span>
          </label>
          {isSuperAdmin ? (
            <select
              value={formData.omcId || ''}
              onChange={(e) => {
                const selectedOmc = e.target.value;
                const filteredRos = roList.filter(ro => !selectedOmc || String(ro.omc_id || ro.omcId) === String(selectedOmc));
                const firstActiveRo = filteredRos.find(ro => String(ro.status || '').toLowerCase() !== 'inactive');
                const newRoId = firstActiveRo ? String(firstActiveRo.id) : (filteredRos[0] ? String(filteredRos[0].id) : '');
                setFormData(prev => ({
                  ...prev,
                  omcId: selectedOmc,
                  roId: mode === 'add' ? newRoId : prev.roId
                }));
              }}
              style={{
                width: '100%',
                height: '42px',
                boxSizing: 'border-box',
                padding: '0.65rem 1rem',
                borderRadius: '8px',
                border: '1px solid var(--border-color)',
                backgroundColor: 'var(--surface-bg)',
                color: 'var(--text-primary)',
                fontWeight: '600'
              }}
            >
              <option value="">-- Select OMC --</option>
              {omcList.map(omc => (
                <option key={omc.id} value={omc.id}>{omc.name}</option>
              ))}
            </select>
          ) : (
            <input
              type="text"
              value={resolvedOmcDisplay}
              readOnly
              disabled
              style={{
                width: '100%',
                height: '42px',
                boxSizing: 'border-box',
                padding: '0.65rem 1rem',
                borderRadius: '8px',
                border: '1px solid var(--border-color)',
                backgroundColor: 'var(--surface-bg)',
                color: 'var(--text-primary)',
                fontWeight: '600',
                cursor: 'not-allowed',
                opacity: 0.9
              }}
            />
          )}
        </div>
      </div>

      <div className="responsive-form-grid-2">
        <div>
          <label style={{ display: 'block', marginBottom: '0.5rem', fontSize: '0.85rem', fontWeight: '600', color: 'var(--text-secondary)' }}>
            Assign to RO (Petrol Pump) <span style={{ color: '#ef4444' }}>*</span>
          </label>
          {isRoUser ? (
            <div style={{ position: 'relative' }}>
              <input
                type="text"
                value={resolvedRoDisplay}
                readOnly
                disabled
                style={{
                  width: '100%',
                  height: '42px',
                  boxSizing: 'border-box',
                  padding: '0.65rem 1rem',
                  borderRadius: '8px',
                  border: '1px solid var(--border-color)',
                  backgroundColor: 'var(--surface-bg)',
                  color: 'var(--text-primary)',
                  fontWeight: '600',
                  cursor: 'not-allowed',
                  opacity: 0.95
                }}
              />
            </div>
          ) : (
            <select
              value={formData.roId || ''}
              onChange={(e) => {
                const selectedRoId = e.target.value;
                const matchedRo = roList.find(r => String(r.id) === String(selectedRoId));
                const parentOmcId = matchedRo?.omc_id || matchedRo?.omcId || formData.omcId;
                setFormData({
                  ...formData,
                  roId: selectedRoId,
                  omcId: isSuperAdmin && parentOmcId ? String(parentOmcId) : formData.omcId
                });
              }}
              style={{
                width: '100%',
                height: '42px',
                boxSizing: 'border-box',
                padding: '0.65rem 1rem',
                borderRadius: '8px',
                border: '1px solid var(--border-color)',
                backgroundColor: 'var(--surface-bg)',
                color: 'var(--text-primary)',
                fontWeight: '600'
              }}
            >
              <option value="">-- Select RO --</option>
              {roList.filter(ro => {
                if (isSuperAdmin) {
                  return !formData.omcId || String(ro.omc_id || ro.omcId) === String(formData.omcId);
                }
                if (isOmcAdmin) {
                  return !targetOmcId || String(ro.omc_id || ro.omcId) === String(targetOmcId);
                }
                return true;
              }).map(ro => {
                const isInactive = String(ro.status || '').toLowerCase() === 'inactive';
                return (
                  <option
                    key={ro.id}
                    value={ro.id}
                    disabled={mode === 'add' && isInactive}
                    style={isInactive ? { color: '#ef4444' } : {}}
                  >
                    {ro.name} {isInactive ? '(Inactive - Machine creation blocked)' : ''}
                  </option>
                );
              })}
            </select>
          )}
        </div>

        <div>
          <label style={{ display: 'block', marginBottom: '0.5rem', fontSize: '0.85rem', fontWeight: '600', color: 'var(--text-secondary)' }}>
            Installation Date <span style={{ color: '#ef4444' }}>*</span>
          </label>
          <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
            <button
              type="button"
              onClick={openInstallDatePicker}
              title="Select Installation Date"
              aria-label="Select Installation Date"
              style={{
                position: 'absolute',
                left: '0.85rem',
                top: '50%',
                transform: 'translateY(-50%)',
                background: 'transparent',
                border: 'none',
                padding: '4px',
                margin: 0,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
                color: 'var(--text-secondary)',
                zIndex: 2
              }}
            >
              <Calendar size={16} />
            </button>
            <input
              ref={installDateInputRef}
              type="date"
              value={formData.installDate || ''}
              onClick={openInstallDatePicker}
              onChange={(e) => setFormData({ ...formData, installDate: e.target.value })}
              style={{
                width: '100%',
                height: '42px',
                boxSizing: 'border-box',
                padding: '0.65rem 1rem 0.65rem 2.6rem',
                borderRadius: '8px',
                border: '1px solid var(--border-color)',
                backgroundColor: 'var(--surface-bg)',
                color: 'var(--text-primary)',
                cursor: 'pointer',
                fontWeight: '600'
              }}
            />
          </div>
        </div>
      </div>

      <div className="responsive-form-grid-2">
        <div>
          <label style={{ display: 'block', marginBottom: '0.5rem', fontSize: '0.85rem', fontWeight: '600', color: 'var(--text-secondary)' }}>
            WiFi Name (SSID) <span style={{ fontSize: '0.75rem', fontWeight: 'normal', color: 'var(--text-secondary)', opacity: 0.8 }}>(Optional)</span>
          </label>
          <div style={{ position: 'relative' }}>
            <Wifi size={16} color="var(--text-secondary)" style={{ position: 'absolute', left: '1rem', top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }} />
            <input
              type="text"
              value={formData.wifiName || ''}
              onChange={(e) => setFormData({ ...formData, wifiName: e.target.value })}
              placeholder="Enter WiFi Name (Optional)"
              style={{
                width: '100%',
                height: '42px',
                boxSizing: 'border-box',
                padding: '0.65rem 1rem 0.65rem 2.5rem',
                borderRadius: '8px',
                border: '1px solid var(--border-color)',
                backgroundColor: 'var(--surface-bg)',
                color: 'var(--text-primary)',
                fontWeight: '600'
              }}
            />
          </div>
        </div>

        <div>
          <label style={{ display: 'block', marginBottom: '0.5rem', fontSize: '0.85rem', fontWeight: '600', color: 'var(--text-secondary)' }}>
            WiFi Password <span style={{ fontSize: '0.75rem', fontWeight: 'normal', color: 'var(--text-secondary)', opacity: 0.8 }}>(Optional)</span>
          </label>
          <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
            <button
              type="button"
              onClick={() => setShowWifiPassword(!showWifiPassword)}
              style={{
                position: 'absolute',
                left: '12px',
                background: 'none',
                border: 'none',
                cursor: 'pointer',
                padding: 0,
                display: 'flex',
                alignItems: 'center',
                color: showWifiPassword ? '#6366f1' : 'var(--text-secondary)',
                zIndex: 1
              }}
              title={showWifiPassword ? "Hide password" : "Show password"}
            >
              {showWifiPassword ? <EyeOff size={18} /> : <Eye size={18} />}
            </button>
            <input
              type={showWifiPassword ? "text" : "password"}
              value={formData.wifiPassword || ''}
              onChange={(e) => setFormData({ ...formData, wifiPassword: e.target.value })}
              placeholder="Enter WiFi Password (Optional)"
              style={{
                width: '100%',
                height: '42px',
                boxSizing: 'border-box',
                padding: '0.65rem 1rem 0.65rem 2.5rem',
                borderRadius: '8px',
                border: '1px solid var(--border-color)',
                backgroundColor: 'var(--surface-bg)',
                color: 'var(--text-primary)',
                fontWeight: '600'
              }}
            />
          </div>
        </div>
      </div>

      {/* ALERT THRESHOLDS CONFIGURATION SECTION */}
      {!hideAlertThresholds && (
        <>
          <div style={{ borderBottom: '1px solid var(--border-color)', paddingBottom: '0.5rem', marginBottom: '0.5rem', marginTop: '0.5rem' }}>
            <h3 style={{ fontSize: '1rem', fontWeight: 'bold', color: 'var(--text-primary)', margin: 0 }}>Alert Thresholds Configuration</h3>
          </div>

          {LIMIT_GROUPS.map((grp) => {
            const lowVal = formData[grp.lowField] || grp.lowDefault;
            const dangerVal = formData[grp.dangerField] || grp.dangerDefault;
            return (
              <div key={grp.key} style={{ marginBottom: '1.25rem' }}>
                <label style={{ display: 'block', marginBottom: '0.75rem', fontSize: '0.85rem', fontWeight: '600', color: 'var(--text-secondary)' }}>
                  {grp.title} <span style={{ color: '#ef4444' }}>*</span>
                </label>
                <div className="responsive-form-grid-2" style={{ gap: '1rem' }}>
                  <div>
                    <label style={{ display: 'block', marginBottom: '0.5rem', fontSize: '0.75rem', color: '#10b981', fontWeight: '600' }}>
                      {grp.lowLabel(lowVal)}
                    </label>
                    <select
                      value={lowVal}
                      onChange={(e) => setFormData({ ...formData, [grp.lowField]: e.target.value })}
                      style={{ width: '100%', padding: '0.75rem 0.5rem', borderRadius: '8px', border: '1px solid #10b981', background: 'rgba(16,185,129,0.05)', color: 'var(--text-primary)', fontWeight: '600', cursor: 'pointer' }}
                    >
                      {grp.lowOptions.map(opt => (
                        <option key={opt.value} value={opt.value}>{opt.label}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label style={{ display: 'block', marginBottom: '0.5rem', fontSize: '0.75rem', color: '#ef4444', fontWeight: '600' }}>
                      {grp.dangerLabel(dangerVal)}
                    </label>
                    <select
                      value={dangerVal}
                      onChange={(e) => setFormData({ ...formData, [grp.dangerField]: e.target.value })}
                      style={{ width: '100%', padding: '0.75rem 0.5rem', borderRadius: '8px', border: '1px solid #ef4444', background: 'rgba(239,68,68,0.05)', color: 'var(--text-primary)', fontWeight: '600', cursor: 'pointer' }}
                    >
                      {grp.dangerOptions.map(opt => (
                        <option key={opt.value} value={opt.value}>{opt.label}</option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>
            );
          })}

          <div style={{ marginTop: '1.25rem' }}>
            <label style={{ display: 'block', marginBottom: '0.5rem', fontSize: '0.85rem', fontWeight: '600', color: 'var(--text-secondary)' }}>
              Water Level Alert Trigger <span style={{ color: '#ef4444' }}>*</span>
            </label>
            <select
              value={formData.waterLevelTrigger || 'Low'}
              onChange={(e) => {
                const val = e.target.value;
                setFormData(prev => ({
                  ...prev,
                  waterLevelTrigger: val,
                  waterLimitLow: val
                }));
              }}
              style={{ width: '100%', padding: '0.75rem 1rem', borderRadius: '8px', border: '1px solid #3b82f6', background: 'rgba(59,130,246,0.05)', color: 'var(--text-primary)', fontWeight: '600', cursor: 'pointer' }}
            >
              <option value="Low">Low Water</option>
              <option value="Disabled">Disabled (Off)</option>
            </select>
          </div>
        </>
      )}

      <div className="modal-actions-row" style={{ marginTop: '1.5rem', display: 'flex', gap: '1rem', justifyContent: 'flex-end' }}>
        <button
          type="button"
          onClick={onCancel}
          disabled={isSaving}
          style={{ padding: '0.6rem 1.5rem', border: '1px solid var(--border-color)', background: 'var(--surface-bg)', borderRadius: '999px', cursor: isSaving ? 'not-allowed' : 'pointer', color: 'var(--text-secondary)', fontWeight: '600', fontSize: '0.9rem' }}
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={onSave}
          disabled={isSaving}
          style={{ padding: '0.6rem 1.5rem', border: 'none', background: '#8b5cf6', color: '#ffffff', borderRadius: '999px', cursor: isSaving ? 'wait' : 'pointer', fontWeight: '600', fontSize: '0.9rem', opacity: isSaving ? 0.75 : 1 }}
        >
          {isSaving ? 'Saving...' : saveLabel}
        </button>
      </div>
    </div>
  );
};

/**
 * Reusable modal container matching Machines.jsx's Register New Machine modal.
 */
export const RegisterMachineModal = ({ isOpen, title = 'Register New Machine', onClose, children }) => {
  if (!isOpen) return null;
  return (
    <div className="modal-overlay" style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(15, 23, 42, 0.75)', backdropFilter: 'blur(8px)', WebkitBackdropFilter: 'blur(8px)', zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center', overflowY: 'auto', padding: '1rem' }}>
      <div className="modal-content" style={{
        background: 'var(--surface-bg)',
        borderRadius: '16px',
        width: '100%',
        maxWidth: '640px',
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
            {title}
          </h2>
          <button onClick={onClose} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--text-secondary)', display: 'flex', alignItems: 'center', padding: '4px', borderRadius: '6px' }}>
            <X size={20} />
          </button>
        </div>

        <div className="modal-scroll-body" style={{ padding: '1.5rem 1.75rem', overflowY: 'auto', flex: 1 }}>
          {children}
        </div>
      </div>
    </div>
  );
};

export default RegisterMachineFormFields;
