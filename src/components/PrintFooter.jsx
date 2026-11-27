import React from 'react';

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

const PrintFooter = () => (
  <div className="print-only" style={{ display: 'none', width: '100%', marginTop: '35px', pageBreakInside: 'avoid', breakInside: 'avoid', fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, sans-serif" }}>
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
      <div style={{ textAlign: 'left' }}>
        <div>AARYA INNOVTECH PVT. LTD. CIN: U29305MH2019PTC327551 | +91 9359604384 | https://aaryainnovtech.com/</div>
        <div>Nashik Office: Flat No.4A, Sayali Darshan A-Wing, Makhamalabad Road, Nashik-422003.</div>
      </div>
      <div style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
        <div>Generated on: {formatPrintTimestamp()}</div>
      </div>
    </div>
  </div>
);

export default PrintFooter;
