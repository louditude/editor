/**
 * Resolve static asset URLs for both HTTP dev server and Electron file:// builds.
 * Webpack's process.env.BASE_URL is often '/' even when publicPath is './', which
 * makes '/font/...' resolve to file:///C:/font/... under file://.
 */
export function getAssetBaseUrl() {
  if (typeof window !== 'undefined') {
    const href = window.location.href.split('#')[0].split('?')[0];
    if (window.location.protocol === 'file:') {
      return href.slice(0, href.lastIndexOf('/') + 1);
    }
  }

  const envBase = process.env.BASE_URL;
  if (typeof envBase === 'string' && envBase.length > 0) {
    if (envBase === './' || envBase === '.') {
      if (typeof window !== 'undefined') {
        const href = window.location.href.split('#')[0].split('?')[0];
        return href.slice(0, href.lastIndexOf('/') + 1);
      }
      return './';
    }
    return envBase.endsWith('/') ? envBase : `${envBase}/`;
  }

  if (typeof window !== 'undefined') {
    const href = window.location.href.split('#')[0].split('?')[0];
    return href.slice(0, href.lastIndexOf('/') + 1);
  }

  return '/';
}

export function assetUrl(relativePath) {
  const base = getAssetBaseUrl();
  const path = String(relativePath || '').replace(/^\/+/, '');
  return `${base}${path}`;
}
