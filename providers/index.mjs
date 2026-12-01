import { windy } from './windy.mjs';

export const providers = Object.freeze([
  windy,
  { id: 'feratel', name: 'Feratel' },
  { id: 'skylinewebcams', name: 'SkylineWebcams' },
  { id: 'earthcam', name: 'EarthCam' },
  { id: 'roundshot', name: 'Roundshot' },
  { id: 'panomax', name: 'PANOMAX' }
]);

export function providerStatus(provider, env) {
  if (!provider.search) return 'pending_integration';
  return provider.configured(env) ? 'configured' : 'not_configured';
}
