// 单据作废：不改账本格式，只加 voidedAt/voidReason；余额和报表靠 Store.vouchers 过滤。

const VOIDABLE_TYPES = new Set(['expense', 'income']);

function activeRefunds(store, voucherId) {
  return store
    .vouchers(null, { includeVoided: false })
    .filter((voucher) => voucher.type === 'refund' && voucher.refundOf === voucherId);
}

function signatureOf(voucher) {
  const categories = (voucher.entries || [])
    .filter((entry) => entry.target === 'category')
    .map((entry) => `${entry.id}:${entry.side}:${entry.amountCents}`)
    .sort();
  return `${voucher.date}|${voucher.type}|${categories.join('|')}`;
}

function missingReferences(store, voucher) {
  const missing = [];
  for (const entry of voucher.entries || []) {
    if (entry.target === 'account' && !store.accounts.some((account) => account.id === entry.id)) {
      missing.push(`账户 ${entry.name || entry.id}`);
    }
    if (entry.target === 'category' && !store.categories.some((category) => category.id === entry.id)) {
      missing.push(`类别 ${entry.name || entry.id}`);
    }
  }
  return [...new Set(missing)];
}

export function voidVoucher(store, voucherId, options = {}) {
  const found = store.findVoucher(voucherId);
  if (!found) return { ok: false, errors: [{ code: 'NOT_FOUND', message: `找不到单据 ${voucherId}` }] };
  const voucher = found.voucher;

  if (voucher.voidedAt) return { ok: true, voucher, already: true };
  if (!VOIDABLE_TYPES.has(voucher.type)) {
    return {
      ok: false,
      errors: [
        {
          code: 'VOID_TYPE',
          message: `${voucher.type} 是系统/业务单据，不能直接作废；请走对应的修改入口。`,
        },
      ],
    };
  }
  const refunds = activeRefunds(store, voucher.id);
  if (refunds.length) {
    return {
      ok: false,
      errors: [
        {
          code: 'DOWNSTREAM',
          message: `这张单后面还挂着退款：${refunds.map((item) => item.id).join('、')}。先处理退款再作废。`,
        },
      ],
    };
  }

  const before = { voidedAt: voucher.voidedAt || null, voidReason: voucher.voidReason || null };
  voucher.voidedAt = new Date().toISOString();
  voucher.voidReason = options.reason || '用户要求作废';
  store.replaceVoucher(voucher, voucher.date);
  store.audit({
    action: 'void-voucher',
    voucherId: voucher.id,
    before,
    after: { voidedAt: voucher.voidedAt, voidReason: voucher.voidReason },
    at: new Date().toISOString(),
  });
  return { ok: true, voucher, already: false };
}

/** 仅给计划级操作内部用（如 0 已摊的待摊误记撤销）；不挂到 whale_void 工具上。 */
export function voidBusinessVoucher(store, voucherId, options = {}) {
  const found = store.findVoucher(voucherId);
  if (!found) return { ok: false, errors: [{ code: 'NOT_FOUND', message: `找不到单据 ${voucherId}` }] };
  const voucher = found.voucher;
  if (voucher.voidedAt) return { ok: true, voucher, already: true };
  const refunds = activeRefunds(store, voucher.id);
  if (refunds.length) {
    return {
      ok: false,
      errors: [
        {
          code: 'DOWNSTREAM',
          message: `这张单后面还挂着退款：${refunds.map((item) => item.id).join('、')}。先处理退款再作废。`,
        },
      ],
    };
  }
  const before = { voidedAt: voucher.voidedAt || null, voidReason: voucher.voidReason || null };
  voucher.voidedAt = new Date().toISOString();
  voucher.voidReason = options.reason || '待摊误记撤销';
  store.replaceVoucher(voucher, voucher.date);
  store.audit({
    action: 'void-voucher',
    voucherId: voucher.id,
    before,
    after: { voidedAt: voucher.voidedAt, voidReason: voucher.voidReason },
    via: options.via || 'prepaid-cancel',
    at: new Date().toISOString(),
  });
  return { ok: true, voucher, already: false };
}

export function unvoidVoucher(store, voucherId, options = {}) {
  const found = store.findVoucher(voucherId);
  if (!found) return { ok: false, errors: [{ code: 'NOT_FOUND', message: `找不到单据 ${voucherId}` }] };
  const voucher = found.voucher;
  if (!voucher.voidedAt) return { ok: true, voucher, already: true };

  const missing = missingReferences(store, voucher);
  if (missing.length) {
    return {
      ok: false,
      errors: [
        {
          code: 'MISSING_REFERENCE',
          message: `这张单引用的${missing.join('、')}已不存在，没法恢复；先恢复账户/类别或改到现有账户/类别。`,
        },
      ],
    };
  }

  const similar = store
    .vouchers(null, { includeVoided: false })
    .filter((candidate) => candidate.id !== voucher.id && signatureOf(candidate) === signatureOf(voucher));
  if (similar.length && !options.confirmUnvoid) {
    return {
      ok: false,
      needsConfirm: true,
      similar,
      errors: [
        {
          code: 'SIMILAR_EXISTS',
          message: `已经有一张同日期、同类别、同金额的有效单（${similar.map((item) => item.id).join('、')}），确认要恢复吗？`,
        },
      ],
    };
  }

  const before = { voidedAt: voucher.voidedAt, voidReason: voucher.voidReason || null };
  delete voucher.voidedAt;
  delete voucher.voidReason;
  store.replaceVoucher(voucher, voucher.date);
  store.audit({
    action: 'unvoid-voucher',
    voucherId: voucher.id,
    before,
    after: { voidedAt: null },
    at: new Date().toISOString(),
  });
  return { ok: true, voucher, already: false, similar };
}
