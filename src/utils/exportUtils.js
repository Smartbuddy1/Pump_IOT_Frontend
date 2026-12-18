import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import html2canvas from 'html2canvas';
import QRCode from 'qrcode';
import { LOGO_RIGHT_BASE64 } from './logoAssets';

const invokeAutoTable = (doc, cfg) => {
  const fn = typeof autoTable === 'function'
    ? autoTable
    : (typeof autoTable?.default === 'function' ? autoTable.default : null);
  if (fn) return fn(doc, cfg);
  if (typeof doc.autoTable === 'function') return doc.autoTable(cfg);
  return undefined;
};

const formatFooterTimestamp = (date = new Date()) => {
  const d = date instanceof Date ? date : new Date(date);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const yyyy = d.getFullYear();
  const hours24 = d.getHours();
  const ampm = hours24 >= 12 ? 'PM' : 'AM';
  const hh = String(hours24 % 12 === 0 ? 12 : hours24 % 12).padStart(2, '0');
  const min = String(d.getMinutes()).padStart(2, '0');
  return `${dd}-${mm}-${yyyy} ${hh}:${min} ${ampm}`;
};

/**
 * Draws the official signature and credentials footer on PDF pages
 * Matching the standard Aarya Innovtech corporate footer format across all PDFs.
 */
export const drawSignatureFooter = (doc, pageNum, totalPages, pageWidth, pageHeight, generatedAt = null) => {
  // Only show signature lines and titles on the LAST page of the document
  if (pageNum === totalPages) {
    const sigLineY = pageHeight - 22;
    const sigTextY = pageHeight - 17.5;
    const sigWidth = 46;

    doc.setDrawColor(148, 163, 184); // Subtle gray signature line
    doc.setLineWidth(0.35);

    // Left: System Administrator Line & Label
    doc.line(14, sigLineY, 14 + sigWidth, sigLineY);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.setTextColor(71, 85, 105); // Slate 600
    doc.text("System Administrator", 14 + (sigWidth / 2), sigTextY, { align: 'center' });

    // Right: Authorized Signatory Line & Label
    doc.line(pageWidth - 14 - sigWidth, sigLineY, pageWidth - 14, sigLineY);
    doc.text("Authorized Signatory", pageWidth - 14 - (sigWidth / 2), sigTextY, { align: 'center' });
  }

  // Bottom Border Separator
  doc.setDrawColor(226, 232, 240); // Slate 200
  doc.setLineWidth(0.25);
  doc.line(14, pageHeight - 13.5, pageWidth - 14, pageHeight - 13.5);

  const footerTextY1 = pageHeight - 9.5;
  const footerTextY2 = pageHeight - 5.5;
  const timestampStr = generatedAt || formatFooterTimestamp(new Date());

  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.5);
  doc.setTextColor(100, 116, 139); // Slate 500

  // Left: Company CIN, Phone, Website & Nashik Office Address
  doc.text(
    "AARYA INNOVTECH PVT. LTD. CIN: U29305MH2019PTC327551 | +91 9359604384 | https://aaryainnovtech.com/",
    14,
    footerTextY1
  );
  doc.text(
    "Nashik Office: Flat No.4A, Sayali Darshan A-Wing, Makhamalabad Road, Nashik-422003.",
    14,
    footerTextY2
  );

  // Right: Page numbering & Generation Timestamp
  doc.text(`Page ${pageNum} of ${totalPages}`, pageWidth - 14, footerTextY1, { align: 'right' });
  doc.text(`Generated on: ${timestampStr}`, pageWidth - 14, footerTextY2, { align: 'right' });
};

/**
 * Universal PDF Exporter with high-resolution Branding & Logos
 * @param {string} title - Report Title
 * @param {Array<string>} columns - Table Header Titles
 * @param {Array<Array<any>>} rows - Table Row Data
 * @param {Object} options - Filter context & styling options
 */
export const exportToPDF = (title, columns, rows, options = {}) => {
  try {
    // Standard A4 Portrait by default for all PDFs
    const orientation = options.orientation === 'landscape' ? 'landscape' : 'portrait';

    const doc = new jsPDF({
      compress: true,
      orientation,
      unit: 'mm',
      format: 'a4'
    });

    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();

    // 1. Draw Logos in Header
    // Aspect ratio 1.7:1 (e.g. 32mm width x 18mm height)
    const logoW = 32;
    const logoH = 18;
    const logoY = 6.5;

    if (options.reportLogo?.startsWith('data:image/jpeg;base64,')) {
      try {
        const { width, height } = doc.getImageProperties(options.reportLogo);
        const scale = Math.min(logoW / width, logoH / height);
        const w = width * scale;
        const h = height * scale;
        doc.addImage(options.reportLogo, 'JPEG', 14 + (logoW - w) / 2, logoY + (logoH - h) / 2, w, h);
      } catch (error) {
        console.warn('Could not render outlet logo', error);
      }
    }

    // Right logo is the platform brand.
    try {
      doc.addImage(LOGO_RIGHT_BASE64, 'PNG', pageWidth - 14 - logoW, logoY, logoW, logoH);
    } catch (e) {
      console.warn("Right logo draw error:", e);
    }

    // 2. Header Text (Centered safely between both logos, width ~108mm)
    const centerX = pageWidth / 2;
    const maxCenterWidth = pageWidth - (14 + logoW + 5) * 2; // ~108mm safe width between logos

    doc.setTextColor(5, 150, 105); // Emerald Green
    doc.setFont("helvetica", "bold");
    doc.setFontSize(12.5);
    doc.text("SMARTBUDDY PETROLEUM IOT PLATFORM", centerX, 12.8, { align: 'center', maxWidth: maxCenterWidth });

    const titleStr = String(title || 'SYSTEM TELEMETRY REPORT').toUpperCase();
    const titleFontSize = titleStr.length > 32 ? 9 : (titleStr.length > 24 ? 9.5 : 10.5);
    doc.setTextColor(30, 41, 59); // Slate 800
    doc.setFont("helvetica", "bold");
    doc.setFontSize(titleFontSize);
    doc.text(titleStr, centerX, 18.5, { align: 'center', maxWidth: maxCenterWidth });

    // Metadata lines (OMC, RO, Machine, Period) - Placed safely BELOW the logos (Y > 25mm)
    // to guarantee ZERO overlap with left or right logos across full page width
    const metaParts = [];
    const targetMId = options.machineId || (options.machineName && options.machineName !== 'All' ? options.machineName : null);
    if (targetMId) metaParts.push(`Machine ID: ${targetMId}`);
    if (options.clientName && options.clientName !== 'All') metaParts.push(`OMC: ${options.clientName}`);
    if (options.roName && options.roName !== 'All') metaParts.push(`RO: ${options.roName}`);
    if (options.dateRange && !options.dateRange.toLowerCase().includes('total machine')) metaParts.push(`Period: ${options.dateRange}`);

    let currentY = logoY + logoH + 3.5; // Starts at Y = 28mm (strictly below the 24.5mm logo bottom)
    if (metaParts.length > 0) {
      doc.setFont("helvetica", "bold");
      doc.setFontSize(9);
      doc.setTextColor(30, 41, 59); // Slate 800
      const metaText = metaParts.join('   |   ');
      const metaLines = doc.splitTextToSize(metaText, pageWidth - 28);
      doc.text(metaLines, centerX, currentY, { align: 'center' });
      currentY += (metaLines.length * 4.2) + 0.5;
    }

    const genTimestamp = new Date().toLocaleString('en-IN', {
      day: '2-digit', month: 'short', year: 'numeric',
      hour: '2-digit', minute: '2-digit', hour12: true
    });
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    const roleText = options.generatedBy || 'Super Admin';
    const recordCountText = options.hideTable
      ? ''
      : `   |   Records: ${rows ? rows.length : 0}`;
    doc.text(`Date: ${genTimestamp}   |   ${roleText}${recordCountText}`, centerX, currentY, { align: 'center', maxWidth: pageWidth - 28 });

    // Decorative Accent Line
    const lineY = currentY + 3.5;
    doc.setDrawColor(5, 150, 105);
    doc.setLineWidth(0.7);
    doc.line(14, lineY, pageWidth - 14, lineY);

    // 3. Render Table ONLY if not hidden and rows exist
    if (!options.hideTable && Array.isArray(columns) && columns.length > 0 && Array.isArray(rows) && rows.length > 0) {
      const safeRows = rows.map(row =>
        row.map(cell => {
          if (cell === null || cell === undefined || cell === '') return '-';
          let str = cell.toString().replace(/★/g, 'Stars').replace(/°/g, ' deg ');
          // If string contains non-ASCII script (e.g. Marathi/Devanagari) that jsPDF Helvetica cannot render, prefer ASCII text
          if (/[^\x20-\x7E]/.test(str)) {
            const bracketMatches = Array.from(str.matchAll(/\(([^)]+)\)/g))
              .map(m => m[1].trim())
              .filter(m => m && !/[^\x00-\x7F]/.test(m));
            const stripped = str.replace(/[^\x20-\x7E]/g, ' ').replace(/\s+/g, ' ').trim();
            if (!stripped && bracketMatches.length > 0) {
              return bracketMatches.join(', ');
            }
            str = stripped;
          }
          return str || '-';
        })
      );

      const startTableY = lineY + 5;
      const tableFontSize = columns.length >= 7 ? 7.5 : (columns.length >= 5 ? 8 : 8.5);
      const tablePadding = columns.length >= 7 ? 1.8 : 2.2;

      const tableConfig = {
        head: [columns],
        body: safeRows,
        startY: startTableY,
        theme: 'grid',
        styles: {
          fontSize: tableFontSize,
          cellPadding: tablePadding,
          textColor: [30, 41, 59],
          lineColor: [226, 232, 240],
          lineWidth: 0.1,
          font: 'helvetica',
          valign: 'middle',
          overflow: 'linebreak'
        },
        headStyles: {
          fillColor: [5, 150, 105], // Emerald Green #059669
          textColor: [255, 255, 255],
          fontStyle: 'bold',
          fontSize: tableFontSize,
          halign: 'center'
        },
        alternateRowStyles: {
          fillColor: [248, 250, 252] // Slate 50
        },
        margin: { top: 24, left: 14, right: 14, bottom: 30 }
      };

      invokeAutoTable(doc, tableConfig);
    }

    // 4.5. Embed Graphical Charts if provided (preserve natural aspect ratio, crisp 2-col pagination)
    if (Array.isArray(options.chartImages) && options.chartImages.length > 0) {
      let currentY = (doc.lastAutoTable && doc.lastAutoTable.finalY) ? doc.lastAutoTable.finalY + 8 : (lineY + 6);

      const maxContentY = pageHeight - 30; // Leave space for signature footer (sigLineY is pageHeight - 22)
      const checkPageBreak = (neededHeight) => {
        if (currentY + neededHeight > maxContentY) {
          doc.addPage();
          currentY = 18;
          return true;
        }
        return false;
      };

      checkPageBreak(12);
      doc.setFont("helvetica", "bold");
      doc.setFontSize(10.5);
      doc.setTextColor(30, 41, 59);
      doc.text("GRAPHICAL SENSOR ANALYSIS & TRENDS", centerX, currentY, { align: 'center' });
      currentY += 5.5;

      const normalizeChart = (entry) => {
        if (!entry) return null;
        if (typeof entry === 'string') return { src: entry, width: 0, height: 0 };
        if (typeof entry === 'object' && entry.src) return { src: entry.src, width: Number(entry.width) || 0, height: Number(entry.height) || 0 };
        return null;
      };

      const charts = options.chartImages.map(normalizeChart).filter(Boolean);
      const colWidth = 88;
      const maxBoxH = options.hideTable ? 68 : 54;
      const gapY = options.hideTable ? 5 : 4;

      const getDrawSize = (chart) => {
        if (chart.width > 0 && chart.height > 0) {
          const aspect = chart.width / chart.height;
          let drawW = colWidth;
          let drawH = drawW / aspect;
          if (drawH > maxBoxH) {
            drawH = maxBoxH;
            drawW = drawH * aspect;
          }
          return { drawW, drawH };
        }
        return { drawW: colWidth, drawH: options.hideTable ? 57 : 48 };
      };

      for (let i = 0; i < charts.length; i += 2) {
        const leftChart = charts[i];
        const rightChart = charts[i + 1] || null;
        const leftSize = getDrawSize(leftChart);
        const rightSize = rightChart ? getDrawSize(rightChart) : { drawW: 0, drawH: 0 };
        const rowHeight = Math.max(leftSize.drawH, rightSize.drawH);

        checkPageBreak(rowHeight + 2);

        if (rightChart) {
          const leftX = 14 + (colWidth - leftSize.drawW) / 2;
          const rightX = 108 + (colWidth - rightSize.drawW) / 2;
          doc.addImage(leftChart.src, 'PNG', leftX, currentY, leftSize.drawW, leftSize.drawH);
          doc.addImage(rightChart.src, 'PNG', rightX, currentY, rightSize.drawW, rightSize.drawH);
        } else {
          const centeredX = (pageWidth - leftSize.drawW) / 2;
          doc.addImage(leftChart.src, 'PNG', centeredX, currentY, leftSize.drawW, leftSize.drawH);
        }

        currentY += rowHeight + gapY;
      }
    }

    // Draw official signatures & footer on every page
    const totalPages = doc.internal.getNumberOfPages();
    const footerTimestamp = formatFooterTimestamp(new Date());
    for (let p = 1; p <= totalPages; p++) {
      doc.setPage(p);
      drawSignatureFooter(doc, p, totalPages, pageWidth, pageHeight, footerTimestamp);
    }

    // 5. Save PDF File
    const sanitizedTitle = (title || 'SmartBuddy_Report').replace(/[^a-zA-Z0-9_-]/g, '_');
    const dateStr = new Date().toISOString().split('T')[0];
    const filename = `${sanitizedTitle}_${dateStr}.pdf`;
    doc.save(filename);

  } catch (error) {
    console.error("PDF Generation Error: ", error);
    alert("Error generating PDF: " + error.message);
  }
};

/**
 * Superadmin Executive Dashboard PDF Exporter
 * Generates an executive summary of OMCs, ROs, Machines, Sensor Health, and Alerts.
 */
export const exportDashboardPDF = (data = {}) => {
  try {
    const JsPdfCtor = jsPDF?.jsPDF || jsPDF;
    const doc = new JsPdfCtor({
      orientation: 'portrait',
      unit: 'mm',
      format: 'a4'
    });

    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();

    // 1. Logo (Right Side only to avoid duplicate Aarya Innovtech header logo)
    const logoW = 32;
    const logoH = 18;
    const logoY = 6.5;

    try {
      doc.addImage(LOGO_RIGHT_BASE64, 'PNG', pageWidth - 14 - logoW, logoY, logoW, logoH);
    } catch (e) { }

    // 2. Header
    const centerX = pageWidth / 2;
    doc.setTextColor(5, 150, 105);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(13.5);
    doc.text("SMARTBUDDY PETROLEUM IOT PLATFORM", centerX, 13, { align: 'center' });

    doc.setTextColor(30, 41, 59);
    doc.setFontSize(11);
    doc.text("SUPERADMIN EXECUTIVE OVERVIEW REPORT", centerX, 19, { align: 'center' });

    const genTimestamp = new Date().toLocaleString('en-IN', {
      day: '2-digit', month: 'short', year: 'numeric',
      hour: '2-digit', minute: '2-digit', hour12: true
    });
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(`Generated on: ${genTimestamp}   |   Generated by: ${data.generatedBy || 'Administrator'}`, centerX, 28, { align: 'center', maxWidth: pageWidth - 28 });

    doc.setDrawColor(5, 150, 105);
    doc.setLineWidth(0.7);
    doc.line(14, 32, pageWidth - 14, 32);

    // 3. KPI Summary Table
    const kpiColumns = ['METRIC', 'VALUE', 'STATUS / DETAILS'];
    const kpiRows = [
      ['Total OMCs Registered', String(data.omcsCount ?? 0), 'Active Petroleum Clients'],
      ['Total ROs Registered', String(data.rosCount ?? 0), 'Retail Outlets Deployed'],
      ['Total IoT Machines', String(data.machinesCount ?? 0), `${data.activeMachinesCount ?? 0} Online, ${data.inactiveMachinesCount ?? 0} Offline`],
      ['Active System Alerts', String(data.activeAlertsCount ?? 0), data.activeAlertsCount > 0 ? 'Requires Maintenance Action' : 'All Systems Nominal'],
      ['Today\'s Machine Users', String(data.usersToday ?? 0), 'Total Footfall Across All Machines'],
      ['Water Level Status', data.waterLowCount > 0 ? `${data.waterLowCount} Low` : 'Normal', 'Adequate supply across stations'],
    ];

    invokeAutoTable(doc, {
      head: [kpiColumns],
      body: kpiRows,
      startY: 36,
      theme: 'grid',
      styles: { fontSize: 8.5, cellPadding: 2.2, textColor: [30, 41, 59] },
      headStyles: { fillColor: [5, 150, 105], textColor: [255, 255, 255], fontStyle: 'bold' },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      margin: { left: 14, right: 14, bottom: 30 }
    });

    // 4. Recent Alerts Table
    const alertsStartY = (doc.lastAutoTable?.finalY ?? 150) + 8;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    doc.setTextColor(30, 41, 59);
    doc.text("RECENT SYSTEM TELEMETRY ALERTS", 14, alertsStartY);

    const alertColumns = ['MACHINE ID', 'DATE & TIME', 'SEVERITY', 'ALERT DETAILS'];
    const recentAlerts = data.recentAlerts || [];
    const alertRows = recentAlerts.length > 0
      ? recentAlerts.slice(0, 15).map(a => [
        a.machineName || a.machine_id || 'Machine',
        a.time ? `${a.date || ''} ${a.time}` : (a.timestamp || new Date().toLocaleString()),
        a.severity || 'Medium',
        a.message || a.issue || 'Telemetry event'
      ])
      : [['No Active Alerts', '-', 'Normal', 'All IoT machines functioning properly']];

    invokeAutoTable(doc, {
      head: [alertColumns],
      body: alertRows,
      startY: alertsStartY + 3,
      theme: 'grid',
      styles: { fontSize: 8, cellPadding: 2, textColor: [30, 41, 59] },
      headStyles: { fillColor: [5, 150, 105], textColor: [255, 255, 255], fontStyle: 'bold' },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      margin: { left: 14, right: 14, bottom: 30 }
    });

    // Draw official signatures & footer on every page
    const totalPages = doc.internal.getNumberOfPages();
    const footerTimestamp = formatFooterTimestamp(new Date());
    for (let p = 1; p <= totalPages; p++) {
      doc.setPage(p);
      drawSignatureFooter(doc, p, totalPages, pageWidth, pageHeight, footerTimestamp);
    }

    const filename = `Superadmin_Dashboard_Report_${new Date().toISOString().split('T')[0]}.pdf`;
    doc.save(filename);

  } catch (err) {
    console.error("Dashboard PDF Export error:", err);
    alert("Error generating Dashboard PDF: " + err.message);
  }
};

/**
 * Universal CSV/Excel exporter with UTF-8 BOM encoding for proper Marathi & English characters
 */
const escapeCsvCell = (cell) => {
  if (cell === null || cell === undefined || cell === '') return '"-"';
  let str = String(cell);
  const isSignedNumber = typeof cell === 'number' || /^-\d+(\.\d+)?$/.test(str);
  if (!isSignedNumber && /^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  return `"${str.replace(/"/g, '""')}"`;
};

export const exportToExcel = (title, columns, rows) => {
  try {
    const safeHeaders = columns.map(col => escapeCsvCell(col)).join(',');
    const safeRows = rows.map(row =>
      row.map(cell => escapeCsvCell(cell)).join(',')
    );
    const csvContent = '\uFEFF' + [safeHeaders, ...safeRows].join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement("a");
    const url = URL.createObjectURL(blob);

    link.setAttribute("href", url);
    link.setAttribute("download", `${title.replace(/\s+/g, '_')}_${new Date().toISOString().split('T')[0]}.csv`);
    link.style.visibility = 'hidden';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  } catch (error) {
    console.error("Excel Generation Error: ", error);
    alert("Error generating Excel file: " + error.message);
  }
};

export const handlePrint = () => {
  window.print();
};

/**
 * High-Definition Multi-Page PDF Exporter using native browser HTML/Canvas rendering
 * Fully preserves Hindi, Marathi, Devanagari ligatures, emojis, and styling with 100% fidelity.
 */
export const exportHtmlReportToPDF = async (element, filename = 'Report.pdf', options = {}) => {
  try {
    if (!element) return;
    const orientation = options.orientation === 'landscape' ? 'landscape' : 'portrait';
    const pdf = new jsPDF({
      orientation,
      unit: 'mm',
      format: 'a4'
    });

    const pageWidth = orientation === 'landscape' ? 297 : 210;
    const pageHeight = orientation === 'landscape' ? 210 : 297;
    const margin = options.margin !== undefined ? options.margin : 10;
    const footerHeight = options.hideFooter ? 0 : 28; // Reserve 28mm for signature & metadata footer at true bottom
    const contentWidth = pageWidth - (margin * 2);
    const contentHeight = pageHeight - (margin * 2) - footerHeight;

    const canvas = await html2canvas(element, {
      scale: 2, // 2x for sharp HD text
      useCORS: true,
      logging: false,
      backgroundColor: '#ffffff'
    });

    const canvasWidth = canvas.width;
    const canvasHeight = canvas.height;
    const pageCanvasHeight = (contentHeight * canvasWidth) / contentWidth;

    let currentY = 0;
    let pageIndex = 0;

    while (currentY < canvasHeight) {
      if (pageIndex > 0) {
        pdf.addPage('a4', orientation);
      }

      const sliceHeight = Math.min(pageCanvasHeight, canvasHeight - currentY);
      const sliceCanvas = document.createElement('canvas');
      sliceCanvas.width = canvasWidth;
      sliceCanvas.height = sliceHeight;
      const ctx = sliceCanvas.getContext('2d');

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, sliceCanvas.width, sliceHeight);

      ctx.drawImage(
        canvas,
        0, currentY, canvasWidth, sliceHeight,
        0, 0, canvasWidth, sliceHeight
      );

      const imgData = sliceCanvas.toDataURL('image/jpeg', 0.96);
      const renderHeight = (sliceHeight * contentWidth) / canvasWidth;
      pdf.addImage(imgData, 'JPEG', margin, margin, contentWidth, renderHeight);

      currentY += sliceHeight;
      pageIndex++;
    }

    // Draw official signature footer at the true bottom of each page
    if (!options.hideFooter) {
      const totalPages = pdf.internal.getNumberOfPages();
      const footerTimestamp = formatFooterTimestamp(new Date());
      for (let p = 1; p <= totalPages; p++) {
        pdf.setPage(p);
        drawSignatureFooter(pdf, p, totalPages, pageWidth, pageHeight, footerTimestamp);
      }
    }

    pdf.save(filename);
  } catch (err) {
    console.error("HTML to PDF error:", err);
    throw err;
  }
};

/**
 * Generates a compact, strictly 1-page A4 Machine Installation & Onboarding Manual PDF
 * containing a unique Machine ID QR code (scannable in RO Manager -> Scan to assign the unit),
 * machine description, sensor threshold specifications, and corporate footer.
 */
export const exportMachineManualPDF = async (machine = {}, options = {}) => {
  try {
    const machineId = String(machine?.name || machine?.machine_id || machine?.id || '').trim();
    if (!machineId) {
      console.error('Manual PDF export skipped: missing machine ID');
      return false;
    }
    const roLabel = options.roName && options.roName !== 'Unassigned'
      ? options.roName
      : (machine?.assigned_ro_name || machine?.roName || 'Unassigned / Ready for Scan');
    const omcLabel = options.omcName && options.omcName !== 'OMC'
      ? options.omcName
      : (machine?.assigned_omc_name || machine?.omcName || 'OMC Network');
    const qrToken = options.qrToken || machine?.qr_token || machine?.qrToken || '';

    const origin = (typeof window !== 'undefined' && window.location?.origin) ? window.location.origin : '';
    const baseUrl = (typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL) ? import.meta.env.BASE_URL : '/p2t/';
    const normalizedBase = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
    const querySuffix = qrToken
      ? `machineId=${encodeURIComponent(machineId)}&token=${encodeURIComponent(qrToken)}`
      : `machineId=${encodeURIComponent(machineId)}`;
    const qrPayload = options.qrPayload || (origin ? `${origin}${normalizedBase}scan?${querySuffix}` : querySuffix);

    const qrDataUrl = await QRCode.toDataURL(qrPayload, {
      width: 640,
      margin: 3,
      errorCorrectionLevel: 'M',
      color: { dark: '#000000', light: '#FFFFFF' }
    });

    const JsPdfCtor = jsPDF?.jsPDF || jsPDF;
    const doc = new JsPdfCtor({
      orientation: 'portrait',
      unit: 'mm',
      format: 'a4'
    });

    const pageWidth = doc.internal.pageSize.getWidth();   // 210mm
    const pageHeight = doc.internal.pageSize.getHeight(); // 297mm
    const centerX = pageWidth / 2;

    // 1. Header Logo (Right side only)
    const logoW = 30;
    const logoH = 17;
    try {
      doc.addImage(LOGO_RIGHT_BASE64, 'PNG', pageWidth - 14 - logoW, 6.5, logoW, logoH);
    } catch (e) {
      console.warn('Manual right logo draw error:', e);
    }

    // Header Titles
    const headerMaxW = pageWidth - (14 + logoW + 6) * 2;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(5, 150, 105);
    doc.text('SMARTBUDDY PETROLEUM IOT PLATFORM', centerX, 11.5, { align: 'center', maxWidth: headerMaxW });

    doc.setFontSize(10);
    doc.setTextColor(30, 41, 59);
    doc.text('MACHINE INSTALLATION & ONBOARDING MANUAL', centerX, 17, { align: 'center', maxWidth: headerMaxW });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139);
    doc.text(`Machine ID: ${machineId}`, centerX, 22, { align: 'center', maxWidth: headerMaxW });

    doc.setDrawColor(5, 150, 105);
    doc.setLineWidth(0.7);
    doc.line(14, 25.5, pageWidth - 14, 25.5);

    // 2. Hero Card: Unique Onboarding QR Code + Quick Assignment Steps (y = 29..78)
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.35);
    doc.roundedRect(14, 29, 182, 49, 2.5, 2.5, 'FD');

    // Left emerald accent bar
    doc.setFillColor(5, 150, 105);
    doc.rect(14, 29, 2, 49, 'F');

    // White QR Frame (generous size & quiet zone for crisp fast camera scanning)
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(18, 31, 43, 45.5, 2, 2, 'FD');
    doc.addImage(qrDataUrl, 'PNG', 19, 31.8, 41, 41);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(15, 23, 42);
    doc.text(`ID: ${machineId}`, 39.5, 74.8, { align: 'center', maxWidth: 41 });

    // Right side Onboarding Steps
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(5, 150, 105);
    doc.text('SCAN UNIQUE QR TO ASSIGN MACHINE TO RO', 64, 35.5);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.8);
    doc.setTextColor(71, 85, 105);
    const metaLine = qrToken
      ? `Unique QR Token: ${qrToken}   |   RO Status: ${roLabel}`
      : `OMC: ${omcLabel}   |   RO Status: ${roLabel}`;
    doc.text(metaLine, 64, 40.5, { maxWidth: 128 });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(30, 41, 59);
    const onboardingSteps = [
      '1. Power ON the SmartBuddy unit and verify WiFi / power supply availability at the station.',
      '2. Log in as RO Manager on the SmartBuddy Portal and open the "Scan" menu from the sidebar.',
      '3. Scan this unique QR code (or upload image) - Machine ID, OMC & RO auto-fill automatically.',
      '4. Enter Installation Date & WiFi Name/Password (optional), then click Save to assign this machine.'
    ];
    onboardingSteps.forEach((step, idx) => {
      doc.text(step, 64, 47 + idx * 7, { maxWidth: 128 });
    });

    // 3. Machine Description & Capabilities (y = 83..123)
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(30, 41, 59);
    doc.text('MACHINE DESCRIPTION & OVERVIEW', 14, 85);
    doc.setDrawColor(5, 150, 105);
    doc.setLineWidth(0.4);
    doc.line(14, 86.8, 76, 86.8);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.2);
    doc.setTextColor(51, 65, 85);
    const defaultDesc =
      `The SmartBuddy Petroleum IoT Unit (${machineId}) is an industrial washroom sanitation, air-quality, ` +
      `and visitor footfall telemetry controller built for retail fuel outlets (OMCs & ROs). Every 30 seconds it publishes ` +
      `real-time telemetry to the SmartBuddy cloud platform, tracks live hygiene scores automatically, ` +
      `and feeds daily usage & compliance reports across RO, OMC, and Super Admin portals.`;
    const customDescRaw = String(options.description || machine?.description || '').trim();
    const cleanDesc = (customDescRaw || defaultDesc).replace(/[^\x20-\x7E]/g, ' ').replace(/\s+/g, ' ').trim();
    const wrappedDesc = doc.splitTextToSize(cleanDesc, 182);
    const descLines = wrappedDesc.length > 4 ? [...wrappedDesc.slice(0, 3), `${wrappedDesc[3].slice(0, 95)}...`] : wrappedDesc;
    doc.text(descLines, 14, 91.5, { lineHeightFactor: 1.35 });

    // 2x2 Capability Grid (y = 109..123)
    const capabilities = [
      { title: 'Real-Time Cloud Telemetry', desc: 'Continuous environmental & unit health synchronization' },
      { title: 'Single-Scan QR Onboarding', desc: 'One-time unique QR links unit directly to assigned RO' },
      { title: 'Compact Industrial Enclosure', desc: 'Wall-mounted hardware engineered for 24/7 station use' },
      { title: 'QR Feedback & Footfall Analytics', desc: 'Daily user visits counter & customer CSAT scoring' }
    ];
    capabilities.forEach((cap, idx) => {
      const col = idx % 2;
      const row = Math.floor(idx / 2);
      const boxX = col === 0 ? 14 : 107;
      const boxY = 108 + row * 10.5;
      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(226, 232, 240);
      doc.setLineWidth(0.25);
      doc.roundedRect(boxX, boxY, 89, 8.8, 1.5, 1.5, 'FD');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.8);
      doc.setTextColor(5, 150, 105);
      doc.text(cap.title, boxX + 3, boxY + 3.8);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.2);
      doc.setTextColor(71, 85, 105);
      doc.text(cap.desc, boxX + 3, boxY + 7.2);
    });

    // 4. Machine Specification & Onboarding Summary (No sensor alert thresholds)
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(30, 41, 59);
    doc.text('MACHINE SPECIFICATION & CONNECTIVITY SUMMARY', 14, 134.5);

    const specRows = [
      ['Machine ID', machineId, 'Unique hardware identifier encoded in this manual QR'],
      ['OMC / RO Mapping', `${omcLabel}  |  ${roLabel}`, 'Auto-assigned to the scanning RO Manager outlet'],
      ['Network Connectivity', 'WiFi (SSID & Password)', 'Configured during QR registration for live MQTT sync'],
      ['Telemetry Sync Cycle', 'Every 30 Seconds', 'Streams live sanitation, footfall, and unit health data'],
      ['QR Onboarding Lock', 'Single-Use Unique Token', 'Locks immediately after first scan to prevent duplicates']
    ];

    invokeAutoTable(doc, {
      head: [['PARAMETER', 'SPECIFICATION', 'DETAILS']],
      body: specRows,
      startY: 137.5,
      theme: 'grid',
      styles: {
        fontSize: 7.8,
        cellPadding: 2.1,
        textColor: [30, 41, 59],
        lineColor: [226, 232, 240],
        lineWidth: 0.15,
        font: 'helvetica',
        valign: 'middle'
      },
      headStyles: {
        fillColor: [5, 150, 105],
        textColor: [255, 255, 255],
        fontStyle: 'bold',
        fontSize: 7.8,
        halign: 'center'
      },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      margin: { left: 14, right: 14, bottom: 29 },
      pageBreak: 'avoid'
    });

    // 5. Compact Installation & Maintenance Notes Box (fits strictly above footer signature line)
    const tableEndY = doc.lastAutoTable?.finalY || 205;
    const notesY = Math.min(tableEndY + 5, 232);
    const notesH = 26;
    if (notesY + notesH < pageHeight - 26) {
      doc.setFillColor(240, 253, 244);
      doc.setDrawColor(167, 243, 208);
      doc.setLineWidth(0.3);
      doc.roundedRect(14, notesY, 182, notesH, 2, 2, 'FD');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.2);
      doc.setTextColor(4, 120, 87);
      doc.text('INSTALLATION & MAINTENANCE GUIDELINES', 18, notesY + 5.5);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(30, 41, 59);
      doc.text('1. Mounting: Install wall-mounted unit 5-6 ft above floor level, away from direct water jets or heavy dust.', 18, notesY + 11, { maxWidth: 174 });
      doc.text('2. Network & WiFi: Ensure stable WiFi credentials (SSID/Password) during QR registration for uninterrupted MQTT sync.', 18, notesY + 16.5, { maxWidth: 174 });
      doc.text('3. Activation: Unit shows "Inactive" until first live packet; once active, telemetry appears on portal dashboards.', 18, notesY + 22, { maxWidth: 174 });
    }

    // 6. Standard Single-Page Corporate Signature & Company Footer
    const footerTimestamp = formatFooterTimestamp(new Date());
    drawSignatureFooter(doc, 1, 1, pageWidth, pageHeight, footerTimestamp);

    if (options.returnDoc) {
      return doc;
    }

    const safeId = machineId.replace(/[^a-zA-Z0-9_-]/g, '_');
    doc.save(`Machine_Manual_${safeId}.pdf`);
    return doc;
  } catch (error) {
    console.error('Machine Manual PDF Error:', error);
    if (typeof alert === 'function') alert('Error generating Machine Manual PDF: ' + error.message);
    return null;
  }
};


