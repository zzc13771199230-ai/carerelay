import { button, el } from './lib/web.js';
import { ACCESS_ORIGIN } from './config.js';

export function summary(selection, caller) {
  const { service, slot } = selection;
  const box = el('div');
  box.append(el('p', 'Requested by ' + caller), el('p', 'Signed at ' + ACCESS_ORIGIN),
    el('h3', service.label + ' · ' + service.borough), el('p', slot.label + ' · Version ' + slot.version),
    el('p', 'No fee. A simulated intent only. No provider is contacted and no place is reserved.', 'note'));
  return box;
}

export function downloadButton(receipt) {
  return button('Download signed receipt JSON', () => {
    const file = new Blob([JSON.stringify(receipt, null, 2)], { type: 'application/json' });
    const a = el('a');
    a.href = URL.createObjectURL(file);
    a.download = 'careaccess-' + receipt.payload.id + '.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  });
}

export function refusal(reason) {
  return reason + ' · Open CareAccess Directory and refresh the available times before trying again.';
}
