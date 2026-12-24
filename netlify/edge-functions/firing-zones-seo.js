// JDJ-88 — production RC, fail closed on unpublished/unavailable or preview hosts.
// Public read-only credentials; never use a service-role key.
const SUPABASE_URL = Netlify.env.get('JDJ_SUPABASE_URL');
const SUPABASE_KEY = Netlify.env.get('JDJ_SUPABASE_KEY');
const PROD_SUPABASE = 'https://edjmwcnxsqnsxqrcsjxp.supabase.co';
const DEFAULT_TITLE = "תיאום כניסה לשטחי אש | מסלולי הג'יפים של מדבר יהודה";
const DEFAULT_DESCRIPTION = "מדריך לתיאום כניסה לשטחי אש, פרטי המתא״מים ומחולל בקשה לטיול.";
const DEFAULT_ALT = "הדמיית שלט אזהרה בכניסה לשטח אש במדבר";
const CANONICAL = 'https://jdj.co.il/firing-zones';

const clean = (value, fallback) => typeof value === 'string' && value.trim() ? value.trim() : fallback;
const escapeHtml = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function bannerUrl(value, origin) {
  if (typeof value === 'string' && value.trim()) {
    try {
      const url = new URL(value.trim(), origin);
      if (url.protocol === 'https:' && !url.username && !url.password) return url.href;
    } catch {}
  }
  return origin + '/firing-zones-banner.webp';
}
export function renderMetadata(html, content, origin, unavailable = false, indexable = false) {
  const title = unavailable ? 'המדריך אינו זמין כרגע | מסלולי הג\'יפים של מדבר יהודה' : clean(content?.seo_title, DEFAULT_TITLE).replaceAll('הג׳יפים',"הג'יפים");
  const description = unavailable ? 'המדריך אינו זמין כרגע.' : clean(content?.seo_description, DEFAULT_DESCRIPTION);
  const image = bannerUrl(content?.banner_url, origin);
  const alt = clean(content?.banner_alt, DEFAULT_ALT);
  const meta = (attribute, key, value) => '<meta '+attribute+'="'+key+'" content="'+escapeHtml(value)+'">';
  const tags = [
    '<title>'+escapeHtml(title)+'</title>',
    meta('name','description',description), meta('name','robots',indexable?'index,follow':'noindex,nofollow'),
    '<link rel="canonical" href="'+CANONICAL+'">',
    meta('property','og:type','article'), meta('property','og:url',CANONICAL),
    meta('property','og:title',title), meta('property','og:description',description),
    meta('property','og:image',image), meta('property','og:image:alt',alt),
    meta('property','og:site_name',"מסלולי הג'יפים של מדבר יהודה"), meta('property','og:locale','he_IL'),
    ...(image === origin+'/firing-zones-banner.webp' ? [meta('property','og:image:width','1250'),meta('property','og:image:height','500')] : []),
    meta('name','twitter:card','summary_large_image'), meta('name','twitter:title',title),
    meta('name','twitter:description',description), meta('name','twitter:image',image), meta('name','twitter:image:alt',alt)
  ];
  // Replace only SEO tags in the head. Keep CSP, fonts, scripts and shell unchanged.
  return html.replace(/<head\b[^>]*>[\s\S]*?<\/head>/i, head => head
    .replace(/<title\b[^>]*>[\s\S]*?<\/title>/i, '')
    .replace(/<meta\b[^>]*>/gi, tag => /\b(?:name|property)\s*=\s*["'](?:description|robots|og:[^"']+|twitter:[^"']+)["']/i.test(tag) ? '' : tag)
    .replace(/<link\b[^>]*>/gi, tag => /\brel\s*=\s*["']canonical["']/i.test(tag) ? '' : tag)
    .replace(/<\/head>/i, () => tags.join('\n    ')+'\n</head>'));
}
export default async function handler(request, context) {
  const url = new URL(request.url);
  const productionHost = url.hostname === 'jdj.co.il' || url.hostname === 'www.jdj.co.il';
  const response = await context.next();
  if (!response.ok || !response.headers.get('content-type')?.includes('text/html')) return response;
  let content, state = 'FALLBACK';
  // The admin iframe receives draft content via its existing postMessage flow.
  // Never fetch draft content or write visitor data.
  if (url.searchParams.get('admin-preview') === '1') state = 'PREVIEW';
  else if (SUPABASE_URL === PROD_SUPABASE && SUPABASE_KEY) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 2500);
    try {
      const source = SUPABASE_URL + '/rest/v1/firing_zones_page?id=eq.main&is_published=eq.true&select=content,is_published';
      const result = await fetch(source, {method:'GET', headers:{apikey:SUPABASE_KEY, Authorization:'Bearer '+SUPABASE_KEY},signal:controller.signal,cache:'no-store'});
      if (result.ok) {
        const rows = await result.json();
        if (Array.isArray(rows) && rows.length === 0) state = 'UNPUBLISHED';
        else if (rows?.[0]?.is_published === true && rows[0].content && typeof rows[0].content === 'object') {
          content = rows[0].content; state = 'LIVE';
        }
      }
    } catch {} finally { clearTimeout(timeout); }
  }
  const indexable = productionHost && state === 'LIVE';
  const html = renderMetadata(await response.text(), content, productionHost ? 'https://jdj.co.il' : url.origin, state === 'UNPUBLISHED', indexable);
  const headers = new Headers(response.headers);
  for (const name of ['content-length','content-encoding','etag','last-modified']) headers.delete(name);
  headers.set('Cache-Control','no-store');
  headers.set('Netlify-CDN-Cache-Control','no-store');
  if (indexable) headers.delete('X-Robots-Tag'); else headers.set('X-Robots-Tag','noindex, nofollow');
  headers.set('X-JDJ-Firing-SEO',state);
  return new Response(html,{status:productionHost && state === 'UNPUBLISHED' ? 404 : productionHost && state === 'FALLBACK' ? 503 : response.status,headers});
}
export const config = {path:'/firing-zones', method:'GET', onError:'bypass'};
