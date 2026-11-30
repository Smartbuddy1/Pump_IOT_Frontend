import React from "react";
import { LOGO_RIGHT_BASE64 } from '../utils/logoAssets';

const PrintTemplate = ({ 
  title, 
  children, 
  isTable = true,
  clientName,
  toiletId,
  location,
  clientLogo
}) => {
  const currentDate = new Date();
  const dateStr = currentDate.toLocaleDateString();
  const timeStr = currentDate.toLocaleTimeString();
  const reportId = `RPT-${Math.floor(Math.random() * 100000000)}`;

  const Header = () => (
    <div className="print-header-content" style={{ display: 'flex', flexDirection: 'column', width: '100%', marginBottom: '20px', fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px', width: '100%' }}>
        {/* Left Side: Custom Client Logo Only (avoid duplicate Aarya branding) */}
        <div style={{ width: '180px', display: 'flex', alignItems: 'center', justifyContent: 'flex-start' }}>
          {clientLogo && (
            <img src={clientLogo} alt="Client Logo" style={{ maxHeight: '75px', maxWidth: '170px', objectFit: 'contain' }} />
          )}
        </div>

        {/* Center: Title & Details exactly matching HD PDF */}
        <div style={{ textAlign: 'center', flexGrow: 1, padding: '0 15px' }}>
          <h2 style={{ margin: '0 0 6px 0', color: '#059669', fontSize: '17pt', fontWeight: '800', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
            {title}
          </h2>
          {clientName && (
            <div style={{ color: '#1d4ed8', fontSize: '11pt', fontWeight: '700', marginBottom: '6px' }}>
              Client Name: {clientName}
            </div>
          )}
          {(toiletId || location) && (
            <div style={{ color: '#334155', fontSize: '10pt', fontWeight: '600', marginBottom: '6px' }}>
              {toiletId && <span>Toilet ID: <strong style={{ color: '#0f172a' }}>{toiletId}</strong></span>}
              {toiletId && location && <span style={{ margin: '0 10px', color: '#cbd5e1' }}>|</span>}
              {location && <span>Location: <strong style={{ color: '#0f172a' }}>{location}</strong></span>}
            </div>
          )}
          <div style={{ fontSize: '8.5pt', color: '#64748b', marginTop: '4px', fontWeight: '500' }}>
            Report ID: <span style={{ fontFamily: 'monospace' }}>{reportId}</span> &nbsp;|&nbsp; Generated Date: {dateStr}, {timeStr}
          </div>
        </div>

        {/* Right Side: SmartBuddy Modern HD Logo */}
        <div style={{ width: '180px', display: 'flex', alignItems: 'center', justifyContent: 'flex-end' }}>
          <img src={LOGO_RIGHT_BASE64 || `${import.meta.env.BASE_URL}logo_new.png`} alt="SmartBuddy Logo" style={{ maxHeight: '75px', maxWidth: '170px', objectFit: 'contain' }} />
        </div>
      </div>
      <div style={{ borderBottom: '2.5px solid #059669' }}></div>
    </div>
  );

  const formatPrintTimestamp = (date = new Date()) => {
    const dd = String(date.getDate()).padStart(2, '0');
    const mm = String(date.getMonth() + 1).padStart(2, '0');
    const yyyy = date.getFullYear();
    const hours24 = date.getHours();
    const ampm = hours24 >= 12 ? 'PM' : 'AM';
    const hh = String(hours24 % 12 === 0 ? 12 : hours24 % 12).padStart(2, '0');
    const min = String(date.getMinutes()).padStart(2, '0');
    return `${dd}-${mm}-${yyyy} ${hh}:${min} ${ampm}`;
  };

  const Footer = () => (
    <div className="print-footer-content" style={{ width: '100%', marginTop: '40px', fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '16px' }}>
        <div style={{ textAlign: 'center', width: '175px' }}>
          <div style={{ width: '100%', borderTop: '1px solid #94a3b8', marginBottom: '5px' }}></div>
          <span style={{ fontSize: '9pt', fontWeight: '500', color: '#475569' }}>System Administrator</span>
        </div>
        <div style={{ textAlign: 'center', width: '175px' }}>
          <div style={{ width: '100%', borderTop: '1px solid #94a3b8', marginBottom: '5px' }}></div>
          <span style={{ fontSize: '9pt', fontWeight: '500', color: '#475569' }}>Authorized Signatory</span>
        </div>
      </div>
      <div style={{ borderTop: '1px solid #e2e8f0', paddingTop: '8px', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', fontSize: '8pt', color: '#64748b', lineHeight: '1.5' }}>
        <div style={{ textAlign: 'left', flex: 1, paddingRight: '15px' }}>
          <div>AARYA INNOVTECH PVT. LTD. CIN: U29305MH2019PTC327551 | +91 9359604384 | https://aaryainnovtech.com/</div>
          <div>Nashik Office: Flat No.4A, Sayali Darshan A-Wing, Makhamalabad Road, Nashik-422003.</div>
        </div>
        <div style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
          <div>Generated on: {formatPrintTimestamp(currentDate)}</div>
        </div>
      </div>
    </div>
  );

  return (
    <div className="print-template-wrapper" style={{ fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif" }}>
      <img className="print-only" src={LOGO_RIGHT_BASE64 || `${import.meta.env.BASE_URL}logo_new.png`} alt="Watermark" style={{ position: 'fixed', top: '50%', left: '50%', transform: 'translate(-50%, -50%)', width: '420px', opacity: 0.04, zIndex: -1, pointerEvents: 'none' }} />
      
      <div style={{ width: '100%' }}>
        <div className="print-only"><Header /></div>
        <div className="print-body-content" style={{ marginTop: '10px' }}>
          {children}
        </div>
        <div className="print-only" style={{ marginTop: '30px', pageBreakInside: 'avoid', breakInside: 'avoid' }}><Footer /></div>
      </div>
    </div>
  );
};

export default PrintTemplate;
