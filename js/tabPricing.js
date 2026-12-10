function fmtRpPrice(n) { return 'Rp ' + (Number(n) || 0).toLocaleString('id-ID'); }
function getPricingState() {
  const s = window.AppState;
  if (!s.pricingConfigCache) s.pricingConfigCache = { rules: [], productOverrides: {} };
  if (!Array.isArray(s.pricingProductsCache)) s.pricingProductsCache = [];
  return s;
}
function escapeJsAttr(val) {
  return escapeHtml(String(val ?? '').replace(/\\/g, '\\\\').replace(/'/g, "\\'"));
}

async function loadPricingConfig(forceRefresh = false) {
  const _targetBot = window.AppState?.ACTIVE_BOT_ID || 'bot_utama';
  if (window.AppState) window.AppState.pricingConfigBotId = _targetBot;
  const s = getPricingState();
  const alertEl = document.getElementById('pricingStatusAlert');
  try {
    const qStr = forceRefresh ? '&refresh=1' : '';
    const data = await apiFetch('/api/pricing-config?bot_id=' + encodeURIComponent(s.ACTIVE_BOT_ID) + qStr);
    if (data && data.ok) {
      if (alertEl) {
        alertEl.classList.add('hidden');
        alertEl.textContent = '';
      }
      s.pricingConfigCache = data.pricingConfig || { rules: [], productOverrides: {} };
      s.pricingProductsCache = Array.isArray(data.products) ? data.products : [];
      renderPricingTab();
      if (typeof renderFeatureSidebar === 'function') renderFeatureSidebar();
    }
  } catch (err) {
    if (alertEl) {
      alertEl.classList.remove('hidden');
      alertEl.textContent = 'Gagal memuat data harga: ' + err.message;
    }
  }
}
async function persistPricingConfig(toastMsg = 'Pengaturan harga & promo berhasil disimpan!') {
  const s = getPricingState();
  const data = await apiFetch('/api/pricing-config', {
    method: 'POST',
    body: JSON.stringify({ bot_id: s.ACTIVE_BOT_ID, rules: s.pricingConfigCache.rules || [], productOverrides: s.pricingConfigCache.productOverrides || {} })
  });
  if (data && data.ok) {
    s.pricingConfigCache = data.pricingConfig || s.pricingConfigCache;
    s.pricingProductsCache = Array.isArray(data.products) ? data.products : s.pricingProductsCache;
    renderPricingTab();
    if (typeof renderFeatureSidebar === 'function') renderFeatureSidebar();
    alert(toastMsg);
  }
}
function togglePricingTargetInput() {
  const t = document.getElementById('prRuleTargetType')?.value || 'all';
  const wrap = document.getElementById('prRuleTargetValueWrap');
  if (wrap) wrap.classList.toggle('hidden', t === 'all');
}
async function savePricingRuleItem() {
  const s = getPricingState();
  const name = (document.getElementById('prRuleName')?.value || '').trim() || 'Penyesuaian Harga';
  const targetType = document.getElementById('prRuleTargetType')?.value || 'all';
  const targetValue = (document.getElementById('prRuleTargetValue')?.value || '').trim();
  const adjustType = document.getElementById('prRuleAdjustType')?.value || 'subtract';
  const amount = Number(document.getElementById('prRuleAmount')?.value || 0);
  const applyTo = document.getElementById('prRuleApplyTo')?.value || 'both';
  if (targetType !== 'all' && !targetValue) return alert('Isi nama kategori atau produk target terlebih dahulu.');
  s.pricingConfigCache.rules.push({ id: 'rule_' + Date.now(), name, enabled: true, targetType, targetValue, adjustType, amount, applyTo });
  document.getElementById('prRuleName').value = '';
  document.getElementById('prRuleTargetValue').value = '';
  document.getElementById('prRuleAmount').value = '';
  await persistPricingConfig('Aturan penyesuaian harga berhasil ditambahkan!');
}
async function togglePricingRuleItem(idx) {
  const s = getPricingState();
  if (!s.pricingConfigCache.rules[idx]) return;
  s.pricingConfigCache.rules[idx].enabled = !s.pricingConfigCache.rules[idx].enabled;
  await persistPricingConfig('Status aturan diperbarui.');
}
async function deletePricingRuleItem(idx) {
  const s = getPricingState();
  s.pricingConfigCache.rules.splice(idx, 1);
  await persistPricingConfig('Aturan penyesuaian harga dihapus.');
}
function selectProductForOverride(prodIdOrName) {
  const s = getPricingState();
  const sel = document.getElementById('prOvProductSelect');
  if (sel && prodIdOrName) sel.value = prodIdOrName;
  const key = sel ? sel.value : prodIdOrName;
  const prod = s.pricingProductsCache.find((p) => String(p.id || p.name) === String(key));
  const infoEl = document.getElementById('prOvDbInfo');
  if (!prod) { if (infoEl) infoEl.textContent = 'Pilih produk untuk melihat harga asli database.'; return; }
  const ov = (s.pricingConfigCache.productOverrides || {})[String(prod.id || prod.name)] || {};
  if (infoEl) infoEl.innerHTML = 'Harga DB: <strong>' + fmtRpPrice(prod.dbPrice) + '</strong> | Promo DB: <strong>' + (prod.dbIsPromo ? fmtRpPrice(prod.dbPromoPrice) : 'Tidak Aktif') + '</strong>';
  document.getElementById('prOvCustomPrice').value = ov.customPrice !== undefined && ov.customPrice !== null ? ov.customPrice : '';
  document.getElementById('prOvPromoMode').value = ov.promoMode || 'inherit';
  document.getElementById('prOvPromoPrice').value = ov.promoPrice ?? prod.dbPromoPrice ?? '';
  document.getElementById('prOvMinPromo').value = ov.minPromoOrder ?? prod.dbMinPromoOrder ?? 1;
  document.getElementById('prOvMaxPromo').value = ov.maxPromoOrder ?? prod.dbMaxPromoOrder ?? '';
  document.getElementById('prOvPromoTerms').value = ov.promoTerms ?? prod.dbPromoTerms ?? '';
  toggleOvPromoFields();
  if (typeof focusFeatureCard === 'function') focusFeatureCard('pricingProductOverrideCard');
}
function toggleOvPromoFields() {
  const mode = document.getElementById('prOvPromoMode')?.value || 'inherit';
  const box = document.getElementById('prOvPromoFieldsBox');
  if (box) box.classList.toggle('hidden', mode !== 'override');
}
async function saveProductOverrideItem() {
  const s = getPricingState();
  const key = document.getElementById('prOvProductSelect')?.value || '';
  if (!key) return alert('Pilih produk terlebih dahulu.');
  const rawCustom = (document.getElementById('prOvCustomPrice')?.value || '').trim();
  const promoMode = document.getElementById('prOvPromoMode')?.value || 'inherit';
  const rawMax = (document.getElementById('prOvMaxPromo')?.value || '').trim();
  s.pricingConfigCache.productOverrides[key] = {
    customPrice: rawCustom !== '' ? Number(rawCustom) : null,
    promoMode,
    promoPrice: Number(document.getElementById('prOvPromoPrice')?.value || 0),
    minPromoOrder: Math.max(1, Number(document.getElementById('prOvMinPromo')?.value || 1)),
    maxPromoOrder: rawMax !== '' ? Number(rawMax) : null,
    promoTerms: (document.getElementById('prOvPromoTerms')?.value || '').trim()
  };
  await persistPricingConfig('Pengaturan harga & promo produk berhasil disimpan!');
}
async function deleteProductOverrideItem(key) {
  const s = getPricingState();
  delete s.pricingConfigCache.productOverrides[key];
  await persistPricingConfig('Override produk dihapus, kembali mengikuti aturan umum.');
}
function renderPricingTab() {
  const s = getPricingState();
  if (!s.pricingProductsCache.length && !s._pricingLoading) {
    s._pricingLoading = true;
    loadPricingConfig(false).finally(() => { s._pricingLoading = false; });
    return;
  }
  const rulesBox = document.getElementById('prRulesListBox');
  const rules = s.pricingConfigCache.rules || [];
  if (rulesBox) {
    const modeLbl = {
      subtract: 'Kurangi (-Rp)',
      add: 'Tambah (+Rp)',
      percent_discount: 'Diskon (%)',
      percent_markup: 'Markup (%)',
      set_price: 'Set Harga'
    };
    rulesBox.innerHTML = rules.length
      ? rules
          .map(
            (r, i) =>
              '<div class="queue-item" style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px;"><div><strong>' +
              escapeHtml(r.name) +
              '</strong><div style="font-size:0.8rem;color:#64748b;">Target: ' +
              escapeHtml(r.targetType + (r.targetValue ? ' (' + r.targetValue + ')' : '')) +
              ' | ' +
              (modeLbl[r.adjustType] || r.adjustType) +
              ': <strong>' +
              Number(r.amount).toLocaleString('id-ID') +
              '</strong> (' +
              escapeHtml(r.applyTo || 'both') +
              ')</div></div><div style="display:flex;gap:6px;"><button type="button" class="secondary sm" onclick="togglePricingRuleItem(' +
              i +
              ')">' +
              (r.enabled !== false ? '✅ Aktif' : '⏸️ Nonaktif') +
              '</button><button type="button" class="danger sm" onclick="deletePricingRuleItem(' +
              i +
              ')">🗑️</button></div></div>'
          )
          .join('')
      : '<div style="font-size:0.84rem;color:#64748b;">Belum ada aturan penyesuaian harga global/kategori.</div>';
  }

  const ovSel = document.getElementById('prOvProductSelect');
  if (Array.isArray(s.pricingProductsCache)) {
    s.pricingProductsCache = s.pricingProductsCache.map((p) => {
      const dbP = Number(p.dbPrice ?? p.db_price ?? p.base_price ?? p.harga ?? p.price ?? 0);
      const dispP = Number(p.price ?? p.display_price ?? dbP);
      const dbPr = Number(p.dbPromoPrice ?? p.db_promo_price ?? p.harga_promo ?? 0);
      const dispPr = Number(p.promoPrice ?? p.display_promo_price ?? dbPr);
      return {
        ...p,
        name: p.name || p.nama || '',
        category: p.category || p.kategori || '',
        dbPrice: dbP,
        price: dispP,
        dbPromoPrice: dbPr,
        promoPrice: dispPr,
        isPromo: Boolean(p.isPromo ?? p.display_is_promo ?? p.is_promo),
        minPromoOrder: Number(p.minPromoOrder ?? p.min_promo ?? p.min_pemesanan_promo ?? 1) || 1,
        maxPromoOrder: p.maxPromoOrder ?? p.max_promo ?? p.max_pemesanan_promo ?? null,
        hasProductOverride: Boolean(p.hasProductOverride ?? p.has_override)
      };
    });
  }

  if (ovSel) {
    const cur = ovSel.value;
    ovSel.innerHTML =
      '<option value="">-- Pilih Produk Katalog --</option>' +
      s.pricingProductsCache
        .map(
          (p) =>
            '<option value="' +
            escapeHtml(String(p.id || p.name)) +
            '">' +
            escapeHtml(p.name + ' [' + p.category + '] — DB: ' + fmtRpPrice(p.dbPrice)) +
            '</option>'
        )
        .join('');
    if (cur) ovSel.value = cur;
  }

  const ovBox = document.getElementById('prOverridesListBox');
  const ovMap = s.pricingConfigCache.productOverrides || {};
  const ovKeys = Object.keys(ovMap);
  if (ovBox) {
    ovBox.innerHTML = ovKeys.length
      ? ovKeys
          .map((k) => {
            const ov = ovMap[k];
            const p = s.pricingProductsCache.find((x) => String(x.id || x.name) === k);
            return (
              '<div class="queue-item" style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:6px;"><div><strong>' +
              escapeHtml(p ? p.name : k) +
              '</strong><div style="font-size:0.8rem;color:#64748b;">' +
              (ov.customPrice !== null && ov.customPrice !== undefined ? 'Harga Khusus: ' + fmtRpPrice(ov.customPrice) + ' | ' : '') +
              'Promo: ' +
              escapeHtml(ov.promoMode || 'inherit') +
              (ov.promoMode === 'override' ? ' (' + fmtRpPrice(ov.promoPrice) + ')' : '') +
              '</div></div><button type="button" class="danger sm" onclick="deleteProductOverrideItem(\'' +
              escapeJsAttr(k) +
              '\')">🗑️ Hapus</button></div>'
            );
          })
          .join('')
      : '<div style="font-size:0.84rem;color:#64748b;">Belum ada pengaturan khusus per produk.</div>';
  }

  const qTxt = (document.getElementById('prSearchInput')?.value || '').toLowerCase().trim();
  const flt = document.getElementById('prFilterSelect')?.value || 'all';
  const rows = s.pricingProductsCache.filter(
    (p) =>
      (!qTxt || p.name.toLowerCase().includes(qTxt) || p.category.toLowerCase().includes(qTxt)) &&
      (flt !== 'adjusted' || p.price !== p.dbPrice || p.promoPrice !== p.dbPromoPrice) &&
      (flt !== 'promo' || p.isPromo) &&
      (flt !== 'override' || p.hasProductOverride)
  );
  const tbody = document.getElementById('prComparisonTbody');
  if (tbody) {
    tbody.innerHTML = rows.length
      ? rows
          .map((p) => {
            const diff = p.price - p.dbPrice;
            const diffBadge =
              diff === 0
                ? '<span class="sync-pill">Sama</span>'
                : '<span class="sync-pill ' + (diff < 0 ? 'ok' : 'ai') + '">' + (diff > 0 ? '+' : '') + fmtRpPrice(diff) + '</span>';
            const promoTxt = p.isPromo
              ? '<strong>' +
                fmtRpPrice(p.promoPrice) +
                '</strong><div style="font-size:0.75rem;color:#64748b;">Min ' +
                p.minPromoOrder +
                (p.maxPromoOrder ? ', Maks ' + p.maxPromoOrder : '') +
                '</div>'
              : '<span style="color:#94a3b8;">-</span>';
            return (
              '<tr style="border-bottom:1px solid #e2e8f0;"><td style="padding:8px;"><strong>' +
              escapeHtml(p.name) +
              '</strong><div style="font-size:0.75rem;color:#64748b;">' +
              escapeHtml(p.category) +
              '</div></td><td style="padding:8px;">' +
              fmtRpPrice(p.dbPrice) +
              '</td><td style="padding:8px;"><strong>' +
              fmtRpPrice(p.price) +
              '</strong> ' +
              diffBadge +
              '</td><td style="padding:8px;">' +
              promoTxt +
              '</td><td style="padding:8px;"><button type="button" class="secondary sm" onclick="selectProductForOverride(\'' +
              escapeJsAttr(String(p.id || p.name)) +
              '\')">✏️ Atur</button></td></tr>'
            );
          })
          .join('')
      : '<tr><td colspan="5" style="padding:12px;text-align:center;color:#64748b;">Tidak ada produk yang cocok.</td></tr>';
  }
}
window.loadPricingConfig = loadPricingConfig; window.persistPricingConfig = persistPricingConfig; window.togglePricingTargetInput = togglePricingTargetInput; window.savePricingRuleItem = savePricingRuleItem; window.togglePricingRuleItem = togglePricingRuleItem; window.deletePricingRuleItem = deletePricingRuleItem; window.selectProductForOverride = selectProductForOverride; window.toggleOvPromoFields = toggleOvPromoFields; window.saveProductOverrideItem = saveProductOverrideItem; window.deleteProductOverrideItem = deleteProductOverrideItem; window.renderPricingTab = renderPricingTab;
