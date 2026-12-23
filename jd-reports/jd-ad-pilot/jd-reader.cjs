'use strict';
// Run in a worker. No network, scheduler, renderer IPC or local export of business records.
const fs = require('node:fs');
const path = require('node:path');

function check(ok, code) {
  if (!ok) throw Object.assign(new Error(code), { reason: code });
}
function id(x) {
  check((typeof x === 'string' || Number.isSafeInteger(x)) && /^[0-9]{1,24}$/.test(String(x)), 'INVALID_ID');
  return String(x);
}
function metric(v) {
  if (v == null || v === '' || v === '--') return null;
  return /^(0|[1-9]\d*)(\.\d+)?$/.test(String(v)) ? String(v) : null;
}
function measures(r) {
  return {
    cost: metric(r.cost), sales: metric(r.totalOrderSum), orders: metric(r.totalOrderCnt),
    clicks: metric(r.clicks), impressions: metric(r.impressions), carts: metric(r.totalCartCnt)
  };
}
function unique(rows, key) {
  const keys = new Set(rows.map(key));
  check(keys.size === rows.length, 'DUPLICATE_KEY');
  return keys;
}
const planKey = r => r.accountId + '/' + r.planId;
const skuKey = r => r.accountId + '/' + r.skuId;
const label = v => typeof v === 'string' ? v.slice(0,256) : null;
function imagePath(value) {
  if(typeof value!=='string'||value.length>512)return null;
  const match=value.trim().match(/^(?:(?:https?:)?\/\/img\d{1,2}\.360buyimg\.com\/n\d{1,2}\/(?:s\d+x\d+_)?)?(jfs\/(?:[\w-]+\/)*[\w.-]+\.(?:png|jpe?g|webp|avif))(?:[?#].*)?$/i);
  return match && !match[1].includes('..') ? match[1] : null;
}

function normalize(shopId, s, hub) {
  check(s && /^\d{4}-\d\d-\d\d$/.test(s.day) && Number.isFinite(Date.parse(s.at)) &&
    s.at.startsWith(s.day) && Array.isArray(s.plans) && Array.isArray(s.accounts) &&
    Array.isArray(s.ads), 'BAD_SNAPSHOT');
  check(s.channel_scope === 'jzt_non_sitewide_intelligent_v1' && s.report_source === 'miaoshou', 'UNKNOWN_SCOPE');
  const accounts = s.accounts.map(r => ({
    accountId:id(r.account_id), name:label(r.name), ...measures(r.metrics || {})
  }));
  const accountIds = unique(accounts, r => r.accountId);
  function owner(r) {
    check(id(r.shopInfoId) === shopId, 'SHOP_MISMATCH');
    const accountId = id(r.accessTokenId);
    check(accountIds.has(accountId), 'ACCOUNT_MISMATCH');
    return accountId;
  }
  const plans = s.plans.map(r => ({
    accountId:owner(r), planId:id(r.campaignId), name:label(r.campaignName),
    status:metric(r.status), budget:metric(r.budget), ...measures(r)
  }));
  const planIds = unique(plans, planKey);
  const creatives = s.ads.map(r => ({
    accountId:owner(r), planId:id(r.campaignId), creativeId:id(r.adId), skuId:id(r.skuId),
    status:metric(r.status),imagePath:imagePath(r.imgUrl), ...measures(r.retrievalType0 || r)
  }));
  check(creatives.every(r => planIds.has(planKey(r))), 'PLAN_MISMATCH');
  unique(creatives, r => planKey(r) + '/' + r.creativeId);
  let products = null;
  if (hub) {
    check(hub.first_day === s.day && hub.end_day === s.day && Array.isArray(hub.rows) &&
      hub.caliber === 'jzt:non_sitewide:click15:gift0:order1:sku:v2' &&
      Number.isFinite(Date.parse(hub.at)), 'BAD_PRODUCT_WINDOW');
    products = hub.rows.map(r => {
      const accountId = owner(r);
      check(id(r.account_id) === accountId, 'SKU_ACCOUNT_MISMATCH');
      return {accountId, skuId:id(r.id), name:label(r.name),imagePath:imagePath(r.miaoshou_image_url), ...measures(r)};
    });
    unique(products, skuKey);
  }
  return { shopId, day:s.day, snapshotAt:s.at, accountsAt:s.accounts_at || null,
    productAt:hub?.at || null, accounts, plans, creatives, products,
    additionalPlans:(s.intelligent_plans || []).length };
}

function checkedFile(file) {
  check(fs.realpathSync.native(file).toLowerCase() === path.resolve(file).toLowerCase()
    && fs.lstatSync(file).isFile(), 'UNEXPECTED_PATH');
  return file;
}
function summary(batch) {
  const {accounts,plans,creatives,products} = batch;
  const map = new Map();
  for (const r of creatives) {
    const k = skuKey(r);
    if (!map.has(k)) map.set(k,new Set());
    map.get(k).add(r.planId);
  }
  const keys = products && new Set(products.map(skuKey));
  return { day:batch.day, snapshotAt:batch.snapshotAt, productsAt:batch.productAt,
    accounts:accounts.length, plans:plans.length, otherPlansExcluded:batch.additionalPlans,
    creatives:creatives.length, skuRows:products?.length ?? null,
    uniqueSkus:products ? new Set(products.map(r=>r.skuId)).size : null,
    accountSkuPairs:map.size, pairsOnMultiplePlans:[...map.values()].filter(g=>g.size>1).length,
    productRowsWithoutCreative:products ? products.filter(r=>!map.has(skuKey(r))).length : null,
    creativesWithoutProduct:keys ? creatives.filter(r=>!keys.has(skuKey(r))).length : null };
}
module.exports = {summary, normalize, checkedFile, measures, id, imagePath};
