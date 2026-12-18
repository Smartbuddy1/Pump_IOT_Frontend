// Offline devices keep their recorded data. Only live values depend on connectivity.
export function isOffline(machine) {
  return /^(inactive|offline)$/i.test(String(machine?.status ?? '').trim());
}

export function isOutletInactive(machine, ros = [], omcs = []) {
  if (!machine) return false;
  const inactive = status => String(status ?? '').trim().toLowerCase() === 'inactive';
  if (inactive(machine.ro_status) || inactive(machine.omc_status)) return true;

  const roId = machine.ro_id ?? machine.roId;
  const matches = (row, id) => id != null && (String(row.id) === String(id) || String(row.db_id) === String(id));
  const ro = ros.find(r => roId != null ? matches(r, roId) : machine.roName && r.name === machine.roName);
  if (inactive(ro?.status)) return true;
  const omcId = ro?.omc_id ?? ro?.omcId ?? machine.omc_id ?? machine.omcId;
  return inactive(omcs.find(o => matches(o, omcId))?.status);
}
