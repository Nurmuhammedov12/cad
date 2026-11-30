import { API_BASE } from '../config';
import type { DesignDocument } from '../types/schema';

export type ExportFormat = 'svg' | 'dxf';

async function request(path: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(`${API_BASE}${path}`, init);
  if (!res.ok) throw new Error(`${init?.method ?? 'GET'} ${path} -> HTTP ${res.status}`);
  return res;
}

export async function fetchFixture(signal?: AbortSignal): Promise<DesignDocument> {
  const res = await request('/api/fixture', { signal });
  return (await res.json()) as DesignDocument;
}

export async function exportDesign(format: ExportFormat): Promise<void> {
  const res = await request(`/api/export/${format}`);
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `microfluidic-design.${format}`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
