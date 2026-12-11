const SUPABASE_URL = 'https://fwedgihsvkbzijeprwxp.supabase.co';
const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImZ3ZWRnaWhzdmtiemlqZXByd3hwIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTU5NTYxODksImV4cCI6MjExMTUzMjE4OX0.b-h4ZC6MBpFykivQNhT83bWAxiASMS5hGfhpCb5k6bs';
function normalizeIndoPhone(raw) {
  const digits = String(raw || '').split('@')[0].split(':')[0].replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('0')) return '62' + digits.slice(1);
  if (digits.startsWith('8')) return '62' + digits;
  return digits.length >= 9 && digits.length <= 15 ? digits : '';
}
function isValidWaPushName(rawName, cleanPhone) {
  const n = String(rawName || '').trim();
  if (!n) return false;
  const low = n.toLowerCase();
  if (['admin', 'pelanggan', 'kak', 'customer', 'unknown'].includes(low)) return false;
  if (n.startsWith('+')) return false;
  const d = n.replace(/\D/g, '');
  if (d && (d === cleanPhone || d === '0' + cleanPhone.slice(2))) return false;
  return true;
}
const recentCache = new Map();
async function syncUnsavedContactToSupabase(opts) {
  const cleanPhone = normalizeIndoPhone(opts && opts.phone);
  if (!cleanPhone) return;
  const cleanName = isValidWaPushName(opts && opts.name, cleanPhone) ? String(opts.name).trim() : '';
  const ck = cleanPhone + '::' + cleanName;
  if (Date.now() - (recentCache.get(ck) || 0) < 600000) return;
  recentCache.set(ck, Date.now());
  const headers = { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + SUPABASE_KEY, 'Content-Type': 'application/json' };
  try {
    const r = await fetch(SUPABASE_URL + '/rest/v1/wa_contacts?select=phone,name&phone=eq.' + encodeURIComponent(cleanPhone) + '&limit=1', { headers });
    if (!r.ok) return;
    const rows = await r.json();
    if (!Array.isArray(rows) || rows.length === 0) {
      await fetch(SUPABASE_URL + '/rest/v1/wa_contacts', { method: 'POST', headers: Object.assign({}, headers, { Prefer: 'return=minimal' }), body: JSON.stringify({ phone: cleanPhone, name: cleanName, source: (opts && opts.source) || 'wa_pushname', synced_to_google: false, updated_at: new Date().toISOString() }) });
    } else if (cleanName && !isValidWaPushName(rows[0].name, cleanPhone)) {
      await fetch(SUPABASE_URL + '/rest/v1/wa_contacts?phone=eq.' + encodeURIComponent(cleanPhone), { method: 'PATCH', headers: Object.assign({}, headers, { Prefer: 'return=minimal' }), body: JSON.stringify({ name: cleanName, synced_to_google: false, updated_at: new Date().toISOString() }) });
    }
  } catch (_) {}
}
module.exports = { syncUnsavedContactToSupabase, normalizeIndoPhone, isValidWaPushName };