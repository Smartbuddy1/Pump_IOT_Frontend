export const isSuperAdminUser = (user) => String(user?.role || '').trim().toLowerCase() === 'super admin';

export const isOmcAdminUser = (user) => {
  if (isSuperAdminUser(user)) return false;
  const role = String(user?.role || '').trim().toLowerCase();
  return role === 'omc admin' || role === 'omc';
};

export const isOperatorUser = (user) => String(user?.role || '').trim().toLowerCase() === 'operator';

export const isRoLevelUser = (user) => {
  if (isSuperAdminUser(user) || isOmcAdminUser(user)) return false;
  const role = String(user?.role || '').trim().toLowerCase();
  return ['ro manager', 'ro user', 'ro', 'operator'].includes(role) ||
    Boolean(user?.roId || user?.ro_id);
};

export const getGeneratedByLabel = (user) => {
  const actor = user?.name || user?.username;
  if (actor && user?.role) return `${actor} (${user.role})`;
  if (actor) return String(actor);
  if (isOmcAdminUser(user)) return 'OMC Admin';
  if (isRoLevelUser(user)) return user?.role || 'RO User';
  return 'Super Admin';
};

export const resolveAssignedOmc = (user, omcList = [], roList = []) => {
  if (!user || isSuperAdminUser(user)) return null;
  const userOmcId = user?.omcId ?? user?.omc_id;
  if (userOmcId !== undefined && userOmcId !== null && String(userOmcId).trim() !== '') {
    const match = omcList.find(
      (o) => String(o.id) === String(userOmcId) || String(o.db_id) === String(userOmcId)
    );
    if (match) return match;
  }

  const userRoId = user?.roId ?? user?.ro_id;
  if (userRoId !== undefined && userRoId !== null && String(userRoId).trim() !== '') {
    const matchedRo = roList.find(
      (r) => String(r.id) === String(userRoId) || String(r.db_id) === String(userRoId)
    );
    const parentOmcId = matchedRo?.omc_id ?? matchedRo?.omcId;
    if (parentOmcId !== undefined && parentOmcId !== null) {
      const match = omcList.find(
        (o) => String(o.id) === String(parentOmcId) || String(o.db_id) === String(parentOmcId)
      );
      if (match) return match;
      if (matchedRo?.omcName || matchedRo?.omc_name) {
        return { id: parentOmcId, name: matchedRo.omcName || matchedRo.omc_name };
      }
    }
  }

  const userContact = String(user?.mobile || user?.username || '').trim();
  if (userContact) {
    const match = omcList.find(
      (o) =>
        String(o.contact || '').trim() === userContact ||
        String(o.credentials?.username || '').trim() === userContact
    );
    if (match) return match;
  }

  if (userOmcId !== undefined && userOmcId !== null && String(userOmcId).trim() !== '') {
    return { id: userOmcId, name: user?.omcName || 'Assigned OMC' };
  }
  return null;
};
