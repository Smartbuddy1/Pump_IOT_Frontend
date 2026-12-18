// The report-logo endpoint accepts JPEG data URLs up to 90,000 characters.
const maxLogoLength = 90000;

export function encodeReportLogo(image) {
  const canvas = document.createElement('canvas');
  let scale = Math.min(1, 480 / image.width, 300 / image.height);
  while (true) {
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    const logo = canvas.toDataURL('image/jpeg', 0.82);
    if (!logo.startsWith('data:image/jpeg;base64,')) {
      throw new Error('Could not convert this logo to JPEG');
    }
    if (logo.length <= maxLogoLength) return logo;
    scale *= 0.8;
  }
}

// An "All ROs" report must never pick the first logo in the list.
export function resolveReportOutlet(ros, machines, selectedRo, selectedMachine) {
  let id = selectedRo;
  if (!id || id === 'All') {
    if (!selectedMachine || selectedMachine === 'All') return null;
    const machine = machines.find(m => String(m.name || m.id) === String(selectedMachine));
    id = machine?.ro_id ?? machine?.roId;
  }
  if (id == null) return null;
  return ros.find(ro => String(ro.id) === String(id) || String(ro.db_id) === String(id)) ?? null;
}
