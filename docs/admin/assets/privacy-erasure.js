'use strict';

const endpoint = '/api/staff/audit/erasures';
const body = document.getElementById('erasure-jobs');
const status = document.getElementById('erasure-status');
const next = document.getElementById('erasure-next');
const refresh = document.getElementById('erasure-refresh');
const results = document.getElementById('erasure-results');
const hold = document.getElementById('erasure-hold');
const holdSummary = document.getElementById('erasure-hold-summary');
const holdDates = document.getElementById('erasure-hold-dates');
const labels = {
  pending: '待处理', restored: '已恢复', erasing: '处理中', erased: '已完成', failed: '执行失败',
  processing: '处理中', retry_pending: '等待重试', manual_review: '需要人工核对', completed: '已完成',
  stripe: 'Stripe 核验', local: '本地擦除', local_transaction_failed: '本地事务已回滚',
  stripe_unavailable: 'Stripe 暂不可用', stripe_not_configured: 'Stripe 配置未就绪',
  stripe_confirmation_missing: 'Stripe 未确认取消', stripe_plan_changed: '订阅状态变化，待重新核对',
  ambiguous_stripe_owner: '订阅归属有冲突', account_state_changed: '账户状态变化',
  media_inventory_required: '需要核对媒体资源', shared_content_required: '需要核对团队或多人内容归属',
  unreconciled_invoice: '发票待对账', financial_refund_open: '退款仍在处理',
  legacy_partial_state: '旧任务可能有部分写入，需核对历史证据', lease_expired: '工作进程停止，租约已过期',
};
let currentBefore = null;
let nextBefore = null;

function cell(row, value) {
  const element = row.insertCell();
  element.textContent = value ?? '—';
  return element;
}

async function requeue(job, button) {
  button.disabled = true;
  try {
    const response = await fetch(`${endpoint}/${job.seq}/retry`, { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: '{}', credentials: 'same-origin' });
    if (!response.ok) throw new Error('requeue rejected');
    await load(currentBefore);
  } catch {
    status.textContent = '无法重试。请核对权限或任务状态。';
  } finally {
    button.disabled = false;
  }
}

function renderHold(state) {
  hold.hidden = !state?.active;
  if (hold.hidden) return;
  holdSummary.textContent = `最终擦除已暂停。共有 ${state.pendingCount} 项待处理，其中 ${state.dueCount} 项已到恢复截止，${state.unverifiedDeadlineCount} 项需核对截止时间。重新入队的任务仍会等待。`;
  const date = value => value ? new Date(value).toLocaleString() : '未记录';
  holdDates.textContent = `暂停开始 ${date(state.startedAt)} · 复核截止 ${date(state.reviewBy)} · 最早已到期 ${state.oldestDueAt ? date(state.oldestDueAt) : '暂无'}`;
}

async function load(before = null) {
  refresh.disabled = true;
  next.disabled = true;
  status.textContent = '正在读取任务…';
  try {
    const response = await fetch(endpoint + (before ? '?before=' + encodeURIComponent(before) : ''),
      { cache: 'no-store', credentials: 'same-origin' });
    if (!response.ok) {
      results.hidden = true;
      next.hidden = true;
      hold.hidden = true;
      body.replaceChildren();
      status.textContent = response.status === 401 || response.status === 403 ? '请使用具有审计权限的员工账户登录。' : '任务暂时无法读取。';
      return;
    }
    const data = await response.json();
    renderHold(data.hold);
    body.replaceChildren();
    for (const job of data.jobs) {
      const row = body.insertRow();
      cell(row, job.id);
      cell(row, labels[job.state || job.status]);
      cell(row, job.restore_by ? new Date(job.restore_by).toLocaleString() : null);
      cell(row, labels[job.stage]);
      cell(row, job.attempts || 0);
      cell(row, labels[job.last_error_code]);
      cell(row, job.next_attempt_at);
      cell(row, job.updated_at);
      const action = cell(row, '');
      if (data.canRetry && job.state === 'manual_review' && job.last_error_code !== 'legacy_partial_state') {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'cr-btn';
        button.textContent = '加入重试队列';
        button.addEventListener('click', () => requeue(job, button));
        action.append(button);
      }
    }
    currentBefore = before;
    nextBefore = data.nextBefore;
    next.hidden = !nextBefore;
    results.hidden = data.jobs.length === 0;
    status.textContent = data.jobs.length ? '' : '暂无账户擦除任务。';
  } catch {
    hold.hidden = true;
    status.textContent = '任务暂时无法读取。';
  } finally {
    refresh.disabled = false;
    next.disabled = false;
  }
}

refresh.addEventListener('click', () => load());
next.addEventListener('click', () => load(nextBefore));
load();
