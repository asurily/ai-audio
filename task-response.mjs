const terminalStatuses = new Set(['completed', 'succeeded', 'success', 'done', 'failed', 'error', 'canceled', 'cancelled']);

function taskData(data) {
  return data?.data && typeof data.data === 'object' ? data.data : data;
}

export function taskId(data) {
  const value = taskData(data)?.task_id ?? taskData(data)?.id ?? data?.task_id ?? data?.id;
  return typeof value === 'string' || typeof value === 'number' ? String(value) : null;
}

export function taskStatus(data) {
  return String(taskData(data)?.status ?? data?.status ?? 'queued').toLowerCase();
}

export function taskError(data) {
  const detail = taskData(data)?.error ?? data?.error;
  if (typeof detail === 'string') return detail;
  if (detail && typeof detail === 'object') return detail.message || detail.code || '';
  return '';
}

export function isTerminal(status) {
  return terminalStatuses.has(String(status).toLowerCase());
}
