function entry(serviceId, label, borough, service, access) {
  return {
    serviceId, label, borough, service, access, simulation: true,
    sourceUrl: 'https://eldercare.acl.gov/',
    slots: ['Tuesday 10 AM ET', 'Thursday 2 PM ET'].map((time, i) => ({
      slotId: serviceId + '-' + (i + 1), label: time + ' (simulation)', version: 1,
    })),
  };
}

export const PUBLIC_SERVICES = [
  entry('day-queens', 'Orchard Day Club', 'Queens', 'DAY', 'STEP_FREE'),
  entry('day-bronx', 'Riverbend Day Center', 'Bronx', 'DAY', 'LIFT'),
  entry('respite-brooklyn', 'Garden Respite House', 'Brooklyn', 'RESPITE', 'STEP_FREE'),
  entry('respite-manhattan', 'Elm Respite Room', 'Manhattan', 'RESPITE', 'LIFT'),
  entry('transit-staten', 'Harbor Shuttle', 'Staten Island', 'TRANSIT', 'LIFT'),
  entry('transit-queens', 'Meadow Low-Floor Shuttle', 'Queens', 'TRANSIT', 'STEP_FREE'),
  entry('day-brooklyn', 'Birch Day Group', 'Brooklyn', 'DAY', 'ANY'),
];

export function findServices(catalog, { service, access }) {
  return catalog.filter(item => item.service === service && (access === 'ANY' || item.access === access));
}

export function validateVisitSelection(catalog, { serviceId, slotId, expectedVersion, currentVersions }) {
  const service = catalog.find(item => item.serviceId === serviceId);
  const slot = service?.slots.find(item => item.slotId === slotId);
  if (!slot) return { ok: false, reason: 'INVALID_PAIR' };

  // Slot IDs are globally unique in the public snapshot.
  const current = currentVersions instanceof Map ? currentVersions.get(slotId) : currentVersions?.[slotId];
  if (!Number.isInteger(expectedVersion) || expectedVersion < 1 || expectedVersion > 2147483647 ||
      expectedVersion !== (current === undefined ? slot.version : current)) {
    return { ok: false, reason: 'STALE_VERSION' };
  }
  return { ok: true, service, slot: { ...slot, version: expectedVersion } };
}
