import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const migration = readFileSync('supabase/migrations/20261025010000_security_rpc_permissions.sql', 'utf8');
describe('security RPC migration contract', () => {
  it('preserves the pre-release definitions and isolates the recovery schema', () => {
    expect(migration).toContain('pg_get_functiondef(p.oid)');
    expect(migration).toContain('REVOKE ALL ON SCHEMA domina_security FROM PUBLIC, anon, authenticated');
    expect(migration).toContain('ON CONFLICT DO NOTHING');
    expect(migration).toContain('ALTER TABLE domina_security.release_snapshots ENABLE ROW LEVEL SECURITY');
    expect(migration).not.toMatch(/DELETE FROM|DROP TABLE|TRUNCATE|UPDATE public\.(accounts|whatsapp_config)/i);
  });
  it('does not rely on revoking PUBLIC alone and retains service execution', () => {
    expect(migration).toContain('FROM PUBLIC, anon, authenticated');
    expect(migration).toContain('TO service_role');
    expect(migration).toContain("'activate_domina_subscription'");
    expect(migration).toContain("'grant_radar_credits'");
    expect(migration).toContain("'process_first_inbound_lead'");
  });
  it('makes knowledge retrieval obey caller RLS while retaining user functions', () => {
    expect(migration).toContain('match_ai_knowledge_fts(uuid,text,integer) SECURITY INVOKER');
    expect(migration).toContain('match_ai_knowledge_semantic(uuid,text,integer) SECURITY INVOKER');
    expect(migration).toContain('TO authenticated, service_role');
    expect(migration).toContain("'refresh_appointment_reminders'");
  });
});
