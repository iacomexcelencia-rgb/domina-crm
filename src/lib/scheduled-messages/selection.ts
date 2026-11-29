const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MODES = new Set(['manual', 'tags', 'stages', 'all']);

/** Normalize a user selection before any service-role audience query. */
export function scheduledAudience(body: Record<string, unknown>) {
  const mode = String(body.mode || '');
  const contactIds = Array.isArray(body.contactIds) ? body.contactIds : [];
  const tagIds = Array.isArray(body.tagIds) ? body.tagIds : [];
  const stageIds = Array.isArray(body.stageIds) ? body.stageIds : [];
  const pipelineId = typeof body.pipelineId === 'string' ? body.pipelineId : null;
  if (!MODES.has(mode) ||
    contactIds.length > 5000 || tagIds.length > 100 || stageIds.length > 100 ||
    [...contactIds, ...tagIds, ...stageIds].some((id) => typeof id !== 'string' || !UUID.test(id)) ||
    (pipelineId !== null && !UUID.test(pipelineId)) ||
    (mode === 'manual' && contactIds.length === 0) ||
    (mode === 'tags' && tagIds.length === 0) ||
    (mode === 'stages' && (!pipelineId || stageIds.length === 0))) {
    return null;
  }
  return {
    p_mode: mode,
    p_contact_ids: mode === 'manual' ? [...new Set(contactIds as string[])] : [],
    p_tag_ids: mode === 'tags' ? [...new Set(tagIds as string[])] : [],
    p_pipeline_id: mode === 'stages' ? pipelineId : null,
    p_stage_ids: mode === 'stages' ? [...new Set(stageIds as string[])] : [],
  };
}

/** Store a single canonical marker so the existing Mirror dispatcher renders it per recipient. */
export function normalizeScheduledTemplate(body: string) {
  return body.replaceAll('{nome}', '{primeiro_nome}');
}

export function previewScheduledText(body: string, name: string | null | undefined) {
  const firstName = name?.trim().split(/\s+/)[0] || 'você';
  return normalizeScheduledTemplate(body).replaceAll('{primeiro_nome}', firstName);
}
