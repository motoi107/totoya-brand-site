/* Keep only public host names and short campaign labels before crossing the network boundary. */
const label = /^[\p{L}\p{N}][\p{L}\p{N} ._-]{0,79}$/u;
const identifier = /(?:\d[\s._-]*){7}|[0-9a-f]{12,}|[a-z0-9]{26,}|\bwww\.|\.\./i;
const hostName = /^(?=.{3,120}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/;
function safeHost(value) {
  const host = typeof value === 'string' ? value.toLowerCase().trim().replace(/\.$/, '') : '';
  if (!hostName.test(host) || /(?:^|\.)(?:localhost|local|internal|private|test|invalid|example|home|lan|onion)$/.test(host) ||
      /(?:^|\.)totoyahawaii\.com$/.test(host) || identifier.test(host.replace(/^www\./, ''))) return '';
  return host;
}
function safeLabel(value) {
  if (typeof value !== 'string') return '';
  const result = value.normalize('NFKC').trim().toLowerCase().replace(/ +/g, ' ');
  return label.test(result) && !identifier.test(result) ? result : '';
}
export function trafficValues(source = {}) {
  return {referrerHost: safeHost(source.referrerHost), utmSource: safeLabel(source.utmSource),
    utmMedium: safeLabel(source.utmMedium), utmCampaign: safeLabel(source.utmCampaign)};
}
