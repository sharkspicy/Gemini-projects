async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, { credentials: 'same-origin', ...options });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && data?.auth_required) {
    window.dispatchEvent(new CustomEvent('xtools:unauthorized'));
  }
  if (!res.ok) {
    throw new Error(data.error || `请求失败 (${res.status})`);
  }
  return data as T;
}

async function postSse(
  url: string,
  body: Record<string, any>,
  onEvent: (event: Record<string, any>) => void
): Promise<void> {
  const res = await fetch(url, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    if (res.status === 401 && err?.auth_required) {
      window.dispatchEvent(new CustomEvent('xtools:unauthorized'));
    }
    throw new Error(err.error || `请求失败 (${res.status})`);
  }
  const reader = res.body?.getReader();
  if (!reader) return;
  const decoder = new TextDecoder();
  let buffer = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const parts = buffer.split('\n\n');
    buffer = parts.pop() || '';
    for (const part of parts) {
      const line = part.split('\n').find((l) => l.startsWith('data: '));
      if (line) {
        try {
          onEvent(JSON.parse(line.slice(6)));
        } catch {
          // ignore malformed chunk
        }
      }
    }
  }
}

export const api = {
  // Auth
  getAuthStatus: () => request<{ auth_enabled: boolean; authenticated: boolean; demo_mode?: boolean }>('/api/auth/status'),
  login: (password: string) =>
    request<{ ok: boolean; auth_enabled: boolean }>('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ password }),
    }),
  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  // Dashboard & Hiring Records
  getDashboard: (params?: Record<string, string>) => {
    const clean: Record<string, string> = {};
    if (params) {
      for (const [k, v] of Object.entries(params)) {
        if (v !== undefined && v !== null && String(v).trim() !== '' && v !== 'all') {
          clean[k] = String(v);
        }
      }
    }
    const qs = Object.keys(clean).length ? '?' + new URLSearchParams(clean).toString() : '';
    return request<any>(`/api/dashboard/summary${qs}`);
  },
  getHiringRecords: (params?: Record<string, string>) => {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    return request<{ records: any[]; total: number }>(`/api/dashboard/hiring-records${qs}`);
  },
  importHiringExcel: (file: File, mode: 'append' | 'replace' = 'append') => {
    const fd = new FormData();
    fd.append('file', file);
    fd.append('mode', mode);
    return request<{ imported: number; fileName: string }>('/api/dashboard/hiring-records/import', {
      method: 'POST',
      body: fd,
    });
  },
  syncHiringToPool: () =>
    request<{ created: number; skipped: number; total: number }>('/api/dashboard/hiring-records/sync-to-pool', {
      method: 'POST',
    }),
  generateWeeklyReportAi: (draft: string, periodLabel: string) =>
    request<{ report: string }>('/api/dashboard/report-ai', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ draft, period_label: periodLabel }),
    }),
  addHiringRecord: (body: any) =>
    request('/api/dashboard/hiring-records', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  deleteHiringRecord: (id: string) =>
    request(`/api/dashboard/hiring-records/${id}`, { method: 'DELETE' }),

  // Candidates
  getCandidates: (params?: Record<string, string>) => {
    const qs = params ? '?' + new URLSearchParams(params).toString() : '';
    return request<{ candidates: any[]; total: number }>(`/api/candidates${qs}`);
  },
  getCandidateDetail: (id: string) =>
    request<{ candidate: any; followups: any[]; applications: any[] }>(`/api/candidates/${id}`),
  uploadResumes: (
    files: FileList | File[],
    jobId?: string,
    useDeepSeek = false,
    duplicateStrategy: 'merge' | 'skip' | 'create_new' = 'merge'
  ) => {
    const fd = new FormData();
    Array.from(files).forEach((f) => fd.append('files', f));
    if (jobId) fd.append('job_id', jobId);
    if (useDeepSeek) fd.append('use_deepseek', 'true');
    fd.append('duplicate_strategy', duplicateStrategy);
    return request<{ uploaded: any[]; count: number; importedCount: number; mergedCount: number; skippedCount: number }>(
      '/api/candidates/upload',
      {
        method: 'POST',
        body: fd,
      }
    );
  },
  scanLocalFolderStream: (
    body: { folder_path: string; job_id?: string; duplicate_strategy?: string; force_reimport?: boolean },
    onEvent: (ev: Record<string, any>) => void
  ) => postSse('/api/candidates/scan-folder', body, onEvent),
  createCandidate: (body: any) =>
    request<{ candidate: any }>('/api/candidates', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  updateCandidate: (id: string, body: any) =>
    request<{ candidate: any }>(`/api/candidates/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  refineCandidateWithDeepSeek: (id: string) =>
    request<{ candidate: any; message: string }>(`/api/candidates/${id}/deepseek-refine`, {
      method: 'POST',
    }),
  addFollowup: (candidateId: string, body: any) =>
    request(`/api/candidates/${candidateId}/followups`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  deleteCandidate: (id: string) =>
    request(`/api/candidates/${id}`, { method: 'DELETE' }),
  batchDeleteCandidates: (ids: string[]) =>
    request<{ deleted: number }>('/api/candidates/batch-delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids }),
    }),

  // Jobs & Applications (一人多岗)
  getJobs: () => request<{ jobs: any[] }>('/api/jobs'),
  createJob: (body: any) =>
    request<{ job: any }>('/api/jobs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  updateJob: (id: string, body: any) =>
    request<{ job: any }>(`/api/jobs/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  deleteJob: (id: string) => request(`/api/jobs/${id}`, { method: 'DELETE' }),
  getJobApplications: (jobId: string) =>
    request<{ applications: any[] }>(`/api/jobs/${jobId}/applications`),
  scoreJobCandidates: (jobId: string, candidateIds: string[] = [], useAi = false) =>
    request<{ count: number; scored: any[] }>(`/api/jobs/${jobId}/score`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ candidate_ids: candidateIds, use_ai: useAi }),
    }),
  scoreJobCandidatesStream: (
    jobId: string,
    candidateIds: string[],
    useAi: boolean,
    onEvent: (ev: Record<string, any>) => void
  ) => postSse(`/api/jobs/${jobId}/score?stream=true`, { candidate_ids: candidateIds, use_ai: useAi }, onEvent),
  updateApplication: (appId: string, body: any) =>
    request(`/api/jobs/applications/${appId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  generateRecommendationAi: (appId: string) =>
    request<{ brief: string }>(`/api/jobs/applications/${appId}/recommend-ai`, {
      method: 'POST',
    }),
  deleteApplication: (appId: string) =>
    request(`/api/jobs/applications/${appId}`, { method: 'DELETE' }),

  // Settings, Benchmarks, Sync, Snapshots
  getSettings: () => request<any>('/api/settings'),
  saveSettings: (body: any) =>
    request('/api/settings', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  testDeepSeek: () => request<{ success: boolean; reply: string; model: string }>('/api/settings/test-deepseek', { method: 'POST' }),
  getBenchmarks: () => request<{ benchmarks: any[] }>('/api/settings/benchmarks'),
  addBenchmark: (body: any) =>
    request('/api/settings/benchmarks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }),
  deleteBenchmark: (id: string) => request(`/api/settings/benchmarks/${id}`, { method: 'DELETE' }),
  restoreSyncZip: (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return request<{ success: boolean; message: string }>('/api/settings/sync/restore', {
      method: 'POST',
      body: fd,
    });
  },
  getSnapshots: () => request<{ snapshots: any[] }>('/api/settings/snapshots'),
  createSnapshot: (reason = '手动快照') =>
    request<{ snapshot: any; snapshots: any[] }>('/api/settings/snapshots', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason }),
    }),
  restoreSnapshot: (fileName: string) =>
    request<{ success: boolean; message: string }>('/api/settings/snapshots/restore', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ file_name: fileName }),
    }),
  rotateBridgeToken: () =>
    request<{ bridge_token: string }>('/api/settings/bridge-token/rotate', {
      method: 'POST',
    }),
};
