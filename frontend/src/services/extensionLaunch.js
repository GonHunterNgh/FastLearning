export function parseExtensionLaunch(search) {
  const params = new URLSearchParams(search);
  if (params.get('source') !== 'extension') return null;
  if (params.get('review') === 'today') return {kind:'today'};
  const setId = params.get('open_set');
  if (setId && setId.length <= 100 && params.get('study') === 'all') return {kind:'set',setId,scope:'all'};
  return null;
}
