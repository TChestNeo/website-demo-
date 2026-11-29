'use strict';

const SUPPORT_RANK = Object.freeze({ urgent: 0, high: 1, normal: 2, low: 3 });
const PRIORITY_LEVELS = Object.freeze({ P0: 'urgent', P1: 'high', P2: 'normal', P3: 'low', P4: 'low' });

function supportRank(value) {
  return Object.hasOwn(SUPPORT_RANK, value) ? SUPPORT_RANK[value] : SUPPORT_RANK.low;
}

function isCriticalPriority(value) {
  return Object.hasOwn(PRIORITY_LEVELS, value) && supportRank(PRIORITY_LEVELS[value]) <= SUPPORT_RANK.high;
}

module.exports = { supportRank, PRIORITY_LEVELS, isCriticalPriority };
